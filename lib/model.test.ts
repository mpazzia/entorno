import { describe, expect, it } from "vitest";
import {
  HorizonExpiredError,
  addMonths,
  arsFactor,
  bondEquivalentToEffective,
  compareQuote,
  computeModel,
  daysBetween,
  inflationPath,
  interpolateParYield,
  lastCompleteMonth,
  monthlyAverage,
  projectLevels,
  tamarPath,
  tem,
  trailingAverage,
  type ModelInputs,
  type ModelParams,
  type Obs,
} from "./model";

const params: ModelParams = {
  anchorFx: 42.54,
  anchorMonth: "2019-07",
  pasoDate: "2019-08-11",
  horizon: "2027-12",
  horizonDate: "2027-12-31",
  baseSeriesId: 71,
  m2SeriesId: 109,
  remStat: "median",
  t0Criterion: "lastCompleteMonth",
  tamarInterpolation: "linear",
};

describe("fechas", () => {
  it("suma meses cruzando el ano", () => {
    expect(addMonths("2026-11", 2)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
  });
  it("cuenta dias entre fechas", () => {
    expect(daysBetween("2026-12-18", "2027-12-31")).toBe(378);
  });
});

describe("TEM del REM", () => {
  it("24,0% TNA equivale a 1,97% TEM", () => {
    expect(tem(24.0) * 100).toBeCloseTo(1.97, 2);
  });
  it("22,5% TNA equivale a 1,85% TEM", () => {
    expect(tem(22.5) * 100).toBeCloseTo(1.85, 2);
  });
});

describe("inflacion", () => {
  const remMonthly = {
    "2026-12": 1.942886458996332,
    "2027-01": 1.8,
    "2027-02": 1.7,
    "2027-03": 1.8,
    "2027-04": 1.7,
    "2027-05": 1.6,
  };
  const remAnnual = { 2026: 31.08, 2027: 23.21 };

  it("con t0 = noviembre 2026, F_pi = (1 + pi_dic2026) x (1 + pi_2027)", () => {
    const { factor, months } = inflationPath({
      t0: "2026-11",
      horizon: "2027-12",
      realized: {},
      remMonthly,
      remAnnual,
    });
    expect(months).toHaveLength(13);
    expect(factor).toBeCloseTo((1 + 1.942886458996332 / 100) * (1 + 23.21 / 100), 12);
  });

  it("reparte en forma geometrica los 7 meses que el REM no cubre", () => {
    const { months } = inflationPath({ t0: "2026-11", horizon: "2027-12", realized: {}, remMonthly, remAnnual });
    const spread = months.filter((m) => m.source === "spread");
    expect(spread.map((m) => m.ym)).toEqual([
      "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12",
    ]);
    const p = [1.8, 1.7, 1.8, 1.7, 1.6].reduce((a, x) => a * (1 + x / 100), 1);
    const each = Math.pow(1.2321 / p, 1 / 7) - 1;
    for (const m of spread) expect(m.pct / 100).toBeCloseTo(each, 12);
  });

  it("la inflacion realizada tiene prioridad sobre el REM", () => {
    const { months } = inflationPath({
      t0: "2026-11",
      horizon: "2027-12",
      realized: { "2026-12": 2.5 },
      remMonthly,
      remAnnual,
    });
    expect(months[0]).toMatchObject({ ym: "2026-12", pct: 2.5, source: "realized" });
  });

  it("con t0 dentro del ano, el reparto usa los meses realizados del ano en el producto P", () => {
    const realized = { "2027-01": 2.0, "2027-02": 1.9 };
    const { months, factor } = inflationPath({
      t0: "2027-02",
      horizon: "2027-12",
      realized,
      remMonthly: { "2027-03": 1.8 },
      remAnnual: { 2027: 23.21 },
    });
    // el producto de todo el ano 2027 debe dar la inflacion anual del REM
    const yearFactor = 1.02 * 1.019 * factor;
    expect(yearFactor).toBeCloseTo(1.2321, 12);
    expect(months.filter((m) => m.source === "spread")).toHaveLength(9);
  });

  it("falla si falta la inflacion anual necesaria para repartir", () => {
    expect(() =>
      inflationPath({ t0: "2026-11", horizon: "2027-12", realized: {}, remMonthly, remAnnual: {} }),
    ).toThrow(/inflacion anual 2027/);
  });

  it("avisa horizonte vencido cuando t0 llega al horizonte", () => {
    expect(() =>
      inflationPath({ t0: "2027-12", horizon: "2027-12", realized: {}, remMonthly: {}, remAnnual: {} }),
    ).toThrow(HorizonExpiredError);
  });
});

describe("base y M2", () => {
  it("M2_m = M2_t0 x (B_m / B_t0) y el multiplicador queda constante", () => {
    const levels = projectLevels(100, 250, [
      { ym: "2026-12", pct: 2, source: "rem" },
      { ym: "2027-01", pct: 3, source: "rem" },
    ]);
    expect(levels[1].base).toBeCloseTo(100 * 1.02 * 1.03, 12);
    expect(levels[1].m2 / levels[1].base).toBeCloseTo(2.5, 12);
  });
});

describe("series diarias", () => {
  const s: Obs[] = [
    { date: "2026-10-30", value: 10 },
    { date: "2026-11-02", value: 20 },
    { date: "2026-11-30", value: 40 },
    { date: "2026-12-01", value: 50 },
  ];
  it("promedio mensual", () => {
    expect(monthlyAverage(s, "2026-11")).toEqual({ mean: 30, n: 2 });
  });
  it("ultimo mes completo es el anterior al de la ultima fecha", () => {
    expect(lastCompleteMonth(s)).toBe("2026-11");
  });
  it("un mes con dato en su ultimo dia calendario cuenta como completo", () => {
    expect(lastCompleteMonth(s.slice(0, 3))).toBe("2026-11");
  });
  it("promedio de los ultimos 30 dias calendario", () => {
    const r = trailingAverage(s, "2026-12-01", 30);
    expect(r.from).toBe("2026-11-02");
    expect(r.mean).toBeCloseTo((20 + 40 + 50) / 3, 12);
  });
});

describe("TAMAR esperada", () => {
  const pts = [
    { ym: "2026-12", tna: 24 },
    { ym: "2027-02", tna: 22 },
  ];
  it("interpola linealmente en TNA y mantiene constante despues del ultimo punto", () => {
    const path = tamarPath(pts, "2026-12", "2027-04");
    expect(path.map((p) => p.tna)).toEqual([24, 23, 22, 22, 22]);
    expect(path.map((p) => p.kind)).toEqual(["rem", "interpolated", "rem", "held-constant", "held-constant"]);
  });
  it("rechaza puntos duplicados", () => {
    expect(() => tamarPath([pts[0], pts[0]], "2026-12", "2027-01")).toThrow(/duplicada/);
  });
});

describe("factor en pesos", () => {
  it("cuenta exactamente los dias del intervalo (valuacion, horizonte]", () => {
    const path = tamarPath([{ ym: "2026-12", tna: 24 }], "2026-12", "2027-12");
    const r = arsFactor(path, "2026-12-18", "2027-12-31");
    expect(r.totalDays).toBe(378);
    expect(r.rows[0].days).toBe(13);
    expect(r.rows[r.rows.length - 1].days).toBe(31);
  });
});

describe("tasa de EE.UU.", () => {
  const curve = { "1 Yr": 4.74, "2 Yr": 4.81, "6 Mo": 4.61 };
  it("interpola linealmente entre 1 Yr y 2 Yr", () => {
    const r = interpolateParYield(curve, 1.5);
    expect(r.lower.label).toBe("1 Yr");
    expect(r.upper.label).toBe("2 Yr");
    expect(r.parYieldPct).toBeCloseTo(4.775, 12);
  });
  it("convierte bond-equivalent a efectivo anual", () => {
    expect(bondEquivalentToEffective(4.74)).toBeCloseTo(Math.pow(1 + 0.0474 / 2, 2) - 1, 12);
  });
  it("falla fuera de la curva", () => {
    expect(() => interpolateParYield(curve, 3)).toThrow(/fuera de la curva/);
  });
  it("ignora vertices sin dato", () => {
    const r = interpolateParYield({ "1 Yr": 4, "2 Yr": null, "3 Yr": 6 }, 2);
    expect(r.parYieldPct).toBeCloseTo(5, 12);
  });
});

describe("comparacion", () => {
  it("brecha y porcentaje internalizado", () => {
    const r = compareQuote(1500, 2000, 42.54);
    expect(r.gap).toBeCloseTo(-0.25, 12);
    expect(r.internalized).toBeCloseTo((1500 - 42.54) / (2000 - 42.54), 12);
  });
});

function syntheticInputs(tnaFlat: number, treasuryYield: number): ModelInputs {
  const mk = (v: number): Obs[] => {
    const out: Obs[] = [];
    for (const d of ["2019-07-01", "2019-07-31", "2026-11-02", "2026-11-30", "2026-12-15"]) {
      out.push({ date: d, value: v });
    }
    return out;
  };
  return {
    base: mk(100),
    m2: [
      { date: "2019-07-01", value: 10 },
      { date: "2019-07-31", value: 10 },
      { date: "2026-11-02", value: 400 },
      { date: "2026-11-30", value: 400 },
      { date: "2026-12-15", value: 410 },
    ],
    fxWholesale: [
      { date: "2019-07-01", value: 42.54 },
      { date: "2026-12-18", value: 1600 },
    ],
    realizedInflation: {},
    rem: {
      forecastDate: "2026-11-30",
      stat: "median",
      inflationMonthly: { "2026-12": 2 },
      inflationAnnual: { 2027: 20 },
      tamarPoints: [{ ym: "2026-12", tna: tnaFlat }],
    },
    treasury: { date: "2026-12-18", curve: { "1 Yr": treasuryYield, "2 Yr": treasuryYield } },
    valuationDate: "2026-12-18",
    params,
  };
}

describe("modelo completo", () => {
  it("E_eq(2027-12) = 42,54 x M2_2027-12 / M2_jul2019 y M2 crece con F_pi", () => {
    const r = computeModel(syntheticInputs(24, 4.7));
    expect(r.t0).toBe("2026-11");
    expect(r.m2Horizon).toBeCloseTo(400 * r.inflation.factor, 9);
    expect(r.m2Ratio).toBeCloseTo((400 * r.inflation.factor) / 10, 9);
    expect(r.eqFxHorizon).toBeCloseTo((42.54 * 400 * r.inflation.factor) / 10, 9);
  });

  it("si i_ARS = i_USD, E_eq(hoy) = E_eq(2027-12)", () => {
    const y = 4.7;
    const iUsd = bondEquivalentToEffective(y);
    // TNA constante cuyo factor capitalizado por 30/365 iguala (1 + i_USD)^(dias/365)
    const temEq = Math.pow(1 + iUsd, 30 / 365) - 1;
    const tna = ((temEq * 365) / 30) * 100;
    const r = computeModel(syntheticInputs(tna, y));
    expect(r.eqFxToday / r.eqFxHorizon).toBeCloseTo(1, 10);
    expect(r.arsEffectiveAnnual).toBeCloseTo(iUsd, 10);
  });

  it("con TAMAR mas alta, E_eq(hoy) baja; con mas baja, sube", () => {
    const base = computeModel(syntheticInputs(24, 4.7)).eqFxToday;
    expect(computeModel({ ...syntheticInputs(24, 4.7), tamarShiftPp: 2 }).eqFxToday).toBeLessThan(base);
    expect(computeModel({ ...syntheticInputs(24, 4.7), tamarShiftPp: -2 }).eqFxToday).toBeGreaterThan(base);
  });

  it("un punto mas de TAMAR baja E_eq(hoy) en forma exacta ((1+TEM0)/(1+TEM1))^(dias/30), cerca de 1,0%", () => {
    // El prompt original dice "alrededor de 0,8%". Con TAMAR 24% TNA y tau = 378 dias,
    // la caida es 1,0% (d ln F = tau x dTNA / (1 + TEM)); ver informe de diferencias.
    const a = computeModel(syntheticInputs(24, 4.7)).eqFxToday;
    const b = computeModel({ ...syntheticInputs(24, 4.7), tamarShiftPp: 1 }).eqFxToday;
    const days = 378;
    const expected = 1 - Math.pow((1 + tem(24)) / (1 + tem(25)), days / 30);
    expect(1 - b / a).toBeCloseTo(expected, 3);
    expect(1 - b / a).toBeGreaterThan(0.0095);
    expect(1 - b / a).toBeLessThan(0.0106);
  });

  it("falla con horizonte vencido", () => {
    const inp = syntheticInputs(24, 4.7);
    inp.params = { ...params, horizon: "2026-11" };
    expect(() => computeModel(inp)).toThrow(HorizonExpiredError);
  });
});
