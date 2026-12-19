import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeModel,
  defaultValuationDate,
  lastCompleteMonth,
  monthlyAverage,
  type ModelInputs,
  type Obs,
  type RemEdition,
} from "./model";
import { PARAMS } from "../config";

const FX = path.resolve(import.meta.dirname, "../fixtures");

function bcra(id: number): Obs[] {
  const d = JSON.parse(readFileSync(path.join(FX, `bcra-${id}-p0.json`), "utf8"));
  return (d.results[0].detalle as { fecha: string; valor: number }[])
    .map((x) => ({ date: x.fecha, value: x.valor }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

const base = bcra(71);
const m2 = bcra(109);
const fx = bcra(5);
const inflation: Record<string, number> = {};
for (const o of bcra(27)) inflation[o.date.slice(0, 7)] = o.value;

// Valores del REM de noviembre 2026 (mediana) copiados de fixtures/rem-tablas-2026-11.xlsx.
// El parser que los lee del XLSX llega en la etapa 3 y se prueba contra el mismo archivo.
const rem: RemEdition = {
  forecastDate: "2026-11-30",
  stat: "median",
  inflationMonthly: {
    "2026-11": 1.8,
    "2026-12": 1.942886458996332,
    "2027-01": 1.8,
    "2027-02": 1.7,
    "2027-03": 1.8,
    "2027-04": 1.7,
    "2027-05": 1.6,
  },
  inflationAnnual: { 2026: 31.08, 2027: 23.21, 2028: 17.05 },
  tamarPoints: [
    { ym: "2026-12", tna: 24 },
    { ym: "2027-01", tna: 24.07509157509158 },
    { ym: "2027-02", tna: 23.9286503678941 },
    { ym: "2027-03", tna: 23.8 },
    { ym: "2027-04", tna: 23.67 },
    { ym: "2027-05", tna: 23.5 },
    { ym: "2027-11", tna: 26 },
    { ym: "2027-12", tna: 22.45 },
  ],
};

const treasury = {
  date: "2026-12-18",
  curve: { "1 Yr": 4.74, "2 Yr": 4.81, "6 Mo": 4.61, "3 Yr": 4.82 },
};

const inputs: ModelInputs = {
  base,
  m2,
  fxWholesale: fx,
  realizedInflation: inflation,
  rem,
  treasury,
  valuationDate: "2026-12-18",
  params: PARAMS,
};

describe("chequeos de la seccion 8 con datos reales del BCRA", () => {
  it("promedio de julio 2019 de la serie 5: 21 observaciones, 42,5434", () => {
    const r = monthlyAverage(fx, "2019-07");
    expect(r.n).toBe(21);
    expect(r.mean).toBeCloseTo(42.5434, 4);
    expect(r.mean).toBeCloseTo(PARAMS.anchorFx, 2);
  });

  it("promedio de julio 2019 de la serie 109: 21 observaciones, 2.061.231,9", () => {
    const r = monthlyAverage(m2, "2019-07");
    expect(r.n).toBe(21);
    expect(r.mean).toBeCloseTo(2061231.9, 1);
  });

  it("control de unidades con el M2 del 15/12/2026: razon 49,81 y 42,54 x razon = 2.118,9", () => {
    const last = m2.find((o) => o.date === "2026-12-15")!;
    expect(last.value).toBe(102671247);
    const ratio = last.value / monthlyAverage(m2, "2019-07").mean;
    expect(ratio).toBeCloseTo(49.81, 2);
    expect(42.54 * ratio).toBeCloseTo(2118.9, 1);
  });

  it("las series 71 y 15 difieren como mucho 0,5 millones de pesos en las fechas comunes", () => {
    // Medido: 6 de 1.807 fechas difieren, maximo 0,4 millones (redondeo de decimales).
    const b15 = new Map(bcra(15).map((o) => [o.date, o.value]));
    let common = 0;
    for (const o of base) {
      const v = b15.get(o.date);
      if (v === undefined) continue;
      common++;
      expect(Math.abs(v - o.value)).toBeLessThan(0.5);
    }
    expect(common).toBe(1807);
  });

  it("el ultimo mes completo es noviembre 2026", () => {
    expect(lastCompleteMonth(base, m2)).toBe("2026-11");
  });

  it("la fecha de valuacion por defecto es la ultima del mayorista: 2026-12-18", () => {
    expect(defaultValuationDate(fx)).toBe("2026-12-18");
  });
});

describe("modelo con los datos de fixtures (caso base, todos los puntos de TAMAR)", () => {
  const r = computeModel(inputs);

  it("usa t0 = 2026-11 con 17 datos diarios y F_pi = (1 + pi_dic26)(1 + pi_2027)", () => {
    expect(r.t0).toBe("2026-11");
    expect(r.m20Source.n).toBe(17);
    expect(r.inflation.factor).toBeCloseTo(1.019428864589963 * 1.2321, 10);
  });

  it("tau = 378 dias y la curva interpola 1 Yr y 2 Yr", () => {
    expect(r.tauDays).toBe(378);
    expect(r.usd.lower.label).toBe("1 Yr");
    expect(r.usd.upper.label).toBe("2 Yr");
    expect(r.usd.effectiveAnnual).toBeCloseTo(0.04798721, 6);
  });

  it("E_eq(2027-12) y E_eq(hoy) coinciden con el calculo independiente de la etapa 1", () => {
    expect(r.eqFxHorizon).toBeCloseTo(2508.73, 1);
    expect(r.eqFxToday).toBeCloseTo(2053.64, 1);
  });

  it("el mercado esta por debajo del equilibrio: brecha negativa contra el CCL", () => {
    expect(1748.2 / r.eqFxToday - 1).toBeLessThan(0);
  });
});
