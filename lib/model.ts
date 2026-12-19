/**
 * Modelo de tipo de cambio de equilibrio (enfoque monetario) y su valor presente
 * por paridad descubierta de tasas. Funciones puras: sin red, sin fechas del reloj.
 *
 * Convenciones:
 * - Fechas como texto ISO "AAAA-MM-DD"; meses como "AAAA-MM". Toda la aritmética de
 *   fechas se hace en UTC para no depender de la zona horaria del servidor.
 * - Porcentajes de entrada en puntos porcentuales (1,8 = 1,8%). Los factores y
 *   tasas de salida son fracciones (0,018 = 1,8%) salvo que el nombre diga "Pct".
 */

export type ISODate = string;
export type YM = string;

export interface Obs {
  date: ISODate;
  value: number;
}

/* ------------------------------------------------------------------ */
/* Fechas                                                              */
/* ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;

function utc(d: ISODate): number {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
}

export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS);
}

export function addDays(d: ISODate, n: number): ISODate {
  return new Date(utc(d) + n * DAY_MS).toISOString().slice(0, 10);
}

export function ymOf(d: ISODate): YM {
  return d.slice(0, 7);
}

export function addMonths(ym: YM, n: number): YM {
  const [y, m] = ym.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function monthDiff(a: YM, b: YM): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

export function daysInMonth(ym: YM): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function endOfMonth(ym: YM): ISODate {
  return `${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;
}

export function firstOfMonth(ym: YM): ISODate {
  return `${ym}-01`;
}

export function monthsRange(fromExclusive: YM, toInclusive: YM): YM[] {
  const out: YM[] = [];
  for (let m = addMonths(fromExclusive, 1); monthDiff(m, toInclusive) >= 0; m = addMonths(m, 1)) {
    out.push(m);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Series diarias                                                      */
/* ------------------------------------------------------------------ */

export function sortSeries(series: Obs[]): Obs[] {
  return [...series].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function lastObs(series: Obs[]): Obs {
  if (series.length === 0) throw new Error("Serie vacia");
  return sortSeries(series)[series.length - 1];
}

export function monthlyAverage(series: Obs[], ym: YM): { mean: number; n: number } {
  const xs = series.filter((o) => ymOf(o.date) === ym);
  if (xs.length === 0) throw new Error(`Sin datos en ${ym}`);
  return { mean: xs.reduce((s, o) => s + o.value, 0) / xs.length, n: xs.length };
}

/** Promedio de los datos de los `days` dias calendario que terminan en `end` (inclusive). */
export function trailingAverage(
  series: Obs[],
  end: ISODate,
  days: number,
): { mean: number; n: number; from: ISODate; to: ISODate } {
  const from = addDays(end, -(days - 1));
  const xs = series.filter((o) => o.date >= from && o.date <= end);
  if (xs.length === 0) throw new Error(`Sin datos entre ${from} y ${end}`);
  return { mean: xs.reduce((s, o) => s + o.value, 0) / xs.length, n: xs.length, from, to: end };
}

/**
 * Ultimo mes calendario completo con datos en todas las series dadas.
 * Un mes se considera completo si la ultima fecha comun publicada cae en un mes
 * posterior, o es el ultimo dia calendario del mes.
 */
export function lastCompleteMonth(...seriesList: Obs[][]): YM {
  const lastDate = seriesList
    .map((s) => lastObs(s).date)
    .reduce((a, b) => (a < b ? a : b));
  const ym = ymOf(lastDate);
  const candidate = lastDate === endOfMonth(ym) ? ym : addMonths(ym, -1);
  for (const s of seriesList) monthlyAverage(s, candidate); // lanza si falta
  return candidate;
}

/* ------------------------------------------------------------------ */
/* Inflacion (pasos b y d)                                             */
/* ------------------------------------------------------------------ */

export class HorizonExpiredError extends Error {
  constructor(public t0: YM, public horizon: YM) {
    super(`Horizonte vencido: el mes ancla ${t0} es igual o posterior al horizonte ${horizon}`);
    this.name = "HorizonExpiredError";
  }
}

export type InflationSource = "realized" | "rem" | "spread";

export interface InflationMonth {
  ym: YM;
  pct: number; // % mensual
  source: InflationSource;
}

export interface InflationInputs {
  t0: YM;
  horizon: YM;
  /** Inflacion mensual publicada por INDEC (serie BCRA 27), % */
  realized: Record<YM, number>;
  /** Inflacion mensual esperada por el REM, % */
  remMonthly: Record<YM, number>;
  /** Inflacion anual esperada por el REM (diciembre contra diciembre), % por ano */
  remAnnual: Record<number, number>;
}

/**
 * Factor de inflacion F_pi desde t0+1 hasta el horizonte, con prioridad:
 * 1) inflacion realizada, 2) REM mensual, 3) reparto geometrico de lo que falta para
 * alcanzar la inflacion anual del REM (dic contra dic) en los meses de cada ano que
 * ninguna de las dos fuentes cubre.
 * Para el ano de un reparto, el producto P incluye todos los meses de ese ano ya
 * cubiertos, tambien los anteriores o iguales a t0 (que deben tener inflacion realizada).
 */
export function inflationPath(i: InflationInputs): { months: InflationMonth[]; factor: number } {
  if (monthDiff(i.t0, i.horizon) <= 0) throw new HorizonExpiredError(i.t0, i.horizon);
  const months = monthsRange(i.t0, i.horizon);
  const result = new Map<YM, InflationMonth>();
  const uncovered: YM[] = [];

  for (const ym of months) {
    if (i.realized[ym] !== undefined) result.set(ym, { ym, pct: i.realized[ym], source: "realized" });
    else if (i.remMonthly[ym] !== undefined) result.set(ym, { ym, pct: i.remMonthly[ym], source: "rem" });
    else uncovered.push(ym);
  }

  const years = [...new Set(uncovered.map((ym) => Number(ym.slice(0, 4))))];
  for (const year of years) {
    const annual = i.remAnnual[year];
    if (annual === undefined) {
      throw new Error(`El REM no informa la inflación anual ${year} y hay meses de ${year} sin cubrir`);
    }
    const unc = uncovered.filter((ym) => ym.startsWith(`${year}-`));
    let p = 1;
    for (let m = 1; m <= 12; m++) {
      const ym = `${year}-${String(m).padStart(2, "0")}`;
      if (unc.includes(ym)) continue;
      const known = result.get(ym);
      if (known) {
        p *= 1 + known.pct / 100;
      } else if (monthDiff(ym, i.t0) >= 0) {
        // mes anterior o igual a t0: requiere inflacion realizada
        if (i.realized[ym] === undefined) {
          throw new Error(`Falta inflación realizada de ${ym} para repartir la inflación anual ${year}`);
        }
        p *= 1 + i.realized[ym] / 100;
      } else {
        throw new Error(`Mes ${ym} fuera del camino y sin dato`);
      }
    }
    const each = Math.pow((1 + annual / 100) / p, 1 / unc.length) - 1;
    for (const ym of unc) result.set(ym, { ym, pct: each * 100, source: "spread" });
  }

  const ordered = months.map((ym) => result.get(ym)!);
  const factor = ordered.reduce((acc, m) => acc * (1 + m.pct / 100), 1);
  return { months: ordered, factor };
}

/* ------------------------------------------------------------------ */
/* Base, M2 y equilibrio (pasos b a f)                                 */
/* ------------------------------------------------------------------ */

export interface MonthlyLevel {
  ym: YM;
  cumulative: number; // factor acumulado desde t0
  base: number;
  m2: number;
}

export function projectLevels(
  base0: number,
  m20: number,
  months: InflationMonth[],
): MonthlyLevel[] {
  let cum = 1;
  return months.map((m) => {
    cum *= 1 + m.pct / 100;
    const base = base0 * cum;
    return { ym: m.ym, cumulative: cum, base, m2: m20 * (base / base0) };
  });
}

export function equilibriumFx(anchorFx: number, m2Target: number, m2Anchor: number): number {
  return (anchorFx * m2Target) / m2Anchor;
}

/* ------------------------------------------------------------------ */
/* TAMAR esperada y factor en pesos (paso g)                           */
/* ------------------------------------------------------------------ */

export interface TamarPoint {
  ym: YM;
  tna: number; // % TNA
}

export interface TamarMonth {
  ym: YM;
  tna: number;
  kind: "rem" | "interpolated" | "held-constant" | "held-back";
}

/** Tasa efectiva mensual segun la convencion del REM: TEM = TNA x 30 / 365 (fraccion). */
export function tem(tnaPct: number): number {
  return ((tnaPct / 100) * 30) / 365;
}

/**
 * TNA mes a mes entre `from` y `to` (inclusive). Usa el valor del REM donde existe,
 * interpola linealmente en TNA entre puntos conocidos y mantiene constante la TNA
 * despues del ultimo punto (y antes del primero, si el camino empieza antes).
 */
export function tamarPath(points: TamarPoint[], from: YM, to: YM): TamarMonth[] {
  if (points.length === 0) throw new Error("Sin puntos de TAMAR");
  const pts = [...points].sort((a, b) => (a.ym < b.ym ? -1 : 1));
  for (let k = 1; k < pts.length; k++) {
    if (pts[k].ym === pts[k - 1].ym) throw new Error(`TAMAR duplicada en ${pts[k].ym}`);
  }
  const out: TamarMonth[] = [];
  for (let ym = from; monthDiff(ym, to) >= 0; ym = addMonths(ym, 1)) {
    const exact = pts.find((p) => p.ym === ym);
    if (exact) {
      out.push({ ym, tna: exact.tna, kind: "rem" });
      continue;
    }
    if (ym < pts[0].ym) {
      out.push({ ym, tna: pts[0].tna, kind: "held-back" });
      continue;
    }
    const last = pts[pts.length - 1];
    if (ym > last.ym) {
      out.push({ ym, tna: last.tna, kind: "held-constant" });
      continue;
    }
    const hi = pts.findIndex((p) => p.ym > ym);
    const a = pts[hi - 1];
    const b = pts[hi];
    const w = monthDiff(a.ym, ym) / monthDiff(a.ym, b.ym);
    out.push({ ym, tna: a.tna + w * (b.tna - a.tna), kind: "interpolated" });
  }
  return out;
}

export interface ArsFactorRow {
  ym: YM;
  tna: number;
  tem: number;
  days: number;
  factor: number;
  kind: TamarMonth["kind"];
}

/**
 * Factor_ARS = producto de (1 + TEM_m)^(dias_m / 30) sobre los dias del intervalo
 * (valuationDate, horizonDate]. En el mes en curso y en el ultimo se cuentan solo los
 * dias que caen dentro del intervalo.
 */
export function arsFactor(
  path: TamarMonth[],
  valuationDate: ISODate,
  horizonDate: ISODate,
): { factor: number; totalDays: number; rows: ArsFactorRow[] } {
  const start = addDays(valuationDate, 1);
  const rows: ArsFactorRow[] = [];
  let factor = 1;
  let totalDays = 0;
  for (const p of path) {
    const lo = start > firstOfMonth(p.ym) ? start : firstOfMonth(p.ym);
    const hiEnd = endOfMonth(p.ym);
    const hi = horizonDate < hiEnd ? horizonDate : hiEnd;
    const days = Math.max(0, daysBetween(lo, hi) + 1);
    if (days === 0) continue;
    const t = tem(p.tna);
    const f = Math.pow(1 + t, days / 30);
    factor *= f;
    totalDays += days;
    rows.push({ ym: p.ym, tna: p.tna, tem: t, days, factor: f, kind: p.kind });
  }
  return { factor, totalDays, rows };
}

/* ------------------------------------------------------------------ */
/* Tasa de EE.UU. (paso g)                                             */
/* ------------------------------------------------------------------ */

/** Vertices de la curva par del Tesoro, en anos. */
export const TREASURY_TENORS: Record<string, number> = {
  "1 Mo": 1 / 12,
  "1.5 Month": 1.5 / 12,
  "2 Mo": 2 / 12,
  "3 Mo": 3 / 12,
  "4 Mo": 4 / 12,
  "6 Mo": 6 / 12,
  "1 Yr": 1,
  "2 Yr": 2,
  "3 Yr": 3,
  "5 Yr": 5,
  "7 Yr": 7,
  "10 Yr": 10,
  "20 Yr": 20,
  "30 Yr": 30,
};

export interface ParYieldInterpolation {
  tauYears: number;
  lower: { label: string; years: number; yieldPct: number };
  upper: { label: string; years: number; yieldPct: number };
  parYieldPct: number; // rendimiento par interpolado, base bond-equivalent
  effectiveAnnual: number; // fraccion
}

/** Convierte un rendimiento bond-equivalent (capitalizacion semestral) a efectivo anual. */
export function bondEquivalentToEffective(yPct: number): number {
  return Math.pow(1 + yPct / 200, 2) - 1;
}

export function interpolateParYield(
  curve: Record<string, number | null | undefined>,
  tauYears: number,
): ParYieldInterpolation {
  const vertices = Object.entries(TREASURY_TENORS)
    .map(([label, years]) => ({ label, years, yieldPct: curve[label] }))
    .filter((v): v is { label: string; years: number; yieldPct: number } => typeof v.yieldPct === "number")
    .sort((a, b) => a.years - b.years);
  if (vertices.length < 2) throw new Error("Curva del Tesoro sin vertices suficientes");
  if (tauYears < vertices[0].years || tauYears > vertices[vertices.length - 1].years) {
    throw new Error(`Plazo ${tauYears.toFixed(3)} anos fuera de la curva del Tesoro`);
  }
  let hi = vertices.findIndex((v) => v.years >= tauYears);
  if (hi === 0) hi = 1;
  const lower = vertices[hi - 1];
  const upper = vertices[hi];
  const w = (tauYears - lower.years) / (upper.years - lower.years);
  const parYieldPct = lower.yieldPct + w * (upper.yieldPct - lower.yieldPct);
  return { tauYears, lower, upper, parYieldPct, effectiveAnnual: bondEquivalentToEffective(parYieldPct) };
}

/* ------------------------------------------------------------------ */
/* Comparacion (paso h)                                                */
/* ------------------------------------------------------------------ */

export function compareQuote(eMarket: number, eEqToday: number, anchorFx: number) {
  return {
    gap: eMarket / eEqToday - 1,
    internalized: (eMarket - anchorFx) / (eEqToday - anchorFx),
  };
}

/* ------------------------------------------------------------------ */
/* Orquestacion                                                        */
/* ------------------------------------------------------------------ */

export interface ModelParams {
  anchorFx: number; // 42,54
  anchorMonth: YM; // 2019-07
  pasoDate: ISODate; // 2019-08-11
  horizon: YM; // 2027-12
  horizonDate: ISODate; // 2027-12-31
  baseSeriesId: number;
  m2SeriesId: number;
  remStat: "median" | "top10";
  t0Criterion: "lastCompleteMonth" | "last30days";
  tamarInterpolation: "linear";
}

export interface RemEdition {
  /** Fecha de pronostico (fin del relevamiento), p. ej. 2026-11-30 */
  forecastDate: ISODate;
  /** Fecha de publicacion, si se la pudo leer */
  publishedDate?: ISODate;
  stat: "median" | "top10";
  inflationMonthly: Record<YM, number>;
  inflationAnnual: Record<number, number>;
  tamarPoints: TamarPoint[];
  fxMonthly?: Record<YM, number>;
  fxAnnual?: Record<number, number>;
}

export interface TreasuryCurve {
  date: ISODate;
  curve: Record<string, number | null | undefined>;
}

export interface ModelInputs {
  base: Obs[]; // serie 71, millones de ARS
  m2: Obs[]; // serie 109, millones de ARS
  fxWholesale: Obs[]; // serie 5, $/USD
  realizedInflation: Record<YM, number>; // serie 27
  rem: RemEdition;
  treasury: TreasuryCurve;
  valuationDate: ISODate;
  params: ModelParams;
  t0Criterion?: ModelParams["t0Criterion"];
  tamarShiftPp?: number;
}

export interface ModelResult {
  t0: YM;
  t0Criterion: ModelParams["t0Criterion"];
  base0: number;
  base0Source: { mean: number; n: number; from?: ISODate; to?: ISODate };
  m20: number;
  m20Source: { mean: number; n: number; from?: ISODate; to?: ISODate };
  lastBase: Obs;
  lastM2: Obs;
  anchorFxParam: number;
  anchorFxRecomputed: { mean: number; n: number };
  m2Anchor: { mean: number; n: number };
  inflation: { months: InflationMonth[]; factor: number };
  levels: MonthlyLevel[];
  baseHorizon: number;
  baseGrowthPct: number; // fraccion
  baseEmission: number; // millones de ARS
  m2Horizon: number;
  m2Ratio: number; // M2_horizonte / M2_jul2019
  eqFxHorizon: number;
  valuationDate: ISODate;
  tauYears: number;
  tauDays: number;
  usd: ParYieldInterpolation & { curveDate: ISODate };
  tamar: TamarMonth[];
  ars: { factor: number; totalDays: number; rows: ArsFactorRow[] };
  arsEffectiveAnnual: number; // TAMAR efectiva anual implicita del camino
  usdFactor: number; // (1 + i_USD)^tau
  discountFactor: number; // usdFactor / arsFactor
  eqFxToday: number;
}

export function computeModel(inp: ModelInputs): ModelResult {
  const p = inp.params;
  const t0Criterion = inp.t0Criterion ?? p.t0Criterion;
  const lastBase = lastObs(inp.base);
  const lastM2 = lastObs(inp.m2);
  const t0 = lastCompleteMonth(inp.base, inp.m2);

  let base0Source: ModelResult["base0Source"];
  let m20Source: ModelResult["m20Source"];
  if (t0Criterion === "lastCompleteMonth") {
    base0Source = monthlyAverage(inp.base, t0);
    m20Source = monthlyAverage(inp.m2, t0);
  } else {
    base0Source = trailingAverage(inp.base, lastBase.date, 30);
    m20Source = trailingAverage(inp.m2, lastM2.date, 30);
  }

  const m2Anchor = monthlyAverage(inp.m2, p.anchorMonth);
  const anchorFxRecomputed = monthlyAverage(inp.fxWholesale, p.anchorMonth);

  const inflation = inflationPath({
    t0,
    horizon: p.horizon,
    realized: inp.realizedInflation,
    remMonthly: inp.rem.inflationMonthly,
    remAnnual: inp.rem.inflationAnnual,
  });
  const levels = projectLevels(base0Source.mean, m20Source.mean, inflation.months);
  const end = levels[levels.length - 1];
  const m2Horizon = end.m2;
  const eqFxHorizon = equilibriumFx(p.anchorFx, m2Horizon, m2Anchor.mean);

  const tauDays = daysBetween(inp.valuationDate, p.horizonDate);
  if (tauDays <= 0) throw new Error("La fecha de valuacion es posterior al horizonte");
  const tauYears = tauDays / 365;

  const treasuryDate = inp.treasury.date;
  const usd = { ...interpolateParYield(inp.treasury.curve, tauYears), curveDate: treasuryDate };

  const shift = inp.tamarShiftPp ?? 0;
  const points = inp.rem.tamarPoints.map((x) => ({ ym: x.ym, tna: x.tna + shift }));
  const tamar = tamarPath(points, ymOf(inp.valuationDate), ymOf(p.horizonDate));
  const ars = arsFactor(tamar, inp.valuationDate, p.horizonDate);
  const usdFactor = Math.pow(1 + usd.effectiveAnnual, tauYears);
  const discountFactor = usdFactor / ars.factor;
  const eqFxToday = eqFxHorizon * discountFactor;

  return {
    t0,
    t0Criterion,
    base0: base0Source.mean,
    base0Source,
    m20: m20Source.mean,
    m20Source,
    lastBase,
    lastM2,
    anchorFxParam: p.anchorFx,
    anchorFxRecomputed,
    m2Anchor,
    inflation,
    levels,
    baseHorizon: end.base,
    baseGrowthPct: end.base / base0Source.mean - 1,
    baseEmission: end.base - base0Source.mean,
    m2Horizon,
    m2Ratio: m2Horizon / m2Anchor.mean,
    eqFxHorizon,
    valuationDate: inp.valuationDate,
    tauYears,
    tauDays,
    usd,
    tamar,
    ars,
    arsEffectiveAnnual: Math.pow(ars.factor, 365 / ars.totalDays) - 1,
    usdFactor,
    discountFactor,
    eqFxToday,
  };
}

/** Ultima fecha de la serie del mayorista: fecha de valuacion por defecto. */
export function defaultValuationDate(fxWholesale: Obs[]): ISODate {
  return lastObs(fxWholesale).date;
}

export interface SensitivityRow {
  label: string;
  eqFxHorizon: number;
  eqFxToday: number;
}

/** Sensibilidad de E_eq(hoy) a estadistico del REM, criterio de t0 y TAMAR. */
export function sensitivity(
  inp: ModelInputs,
  remTop10?: RemEdition,
): SensitivityRow[] {
  const rows: SensitivityRow[] = [];
  const run = (label: string, mod: Partial<ModelInputs>) => {
    const r = computeModel({ ...inp, ...mod });
    rows.push({ label, eqFxHorizon: r.eqFxHorizon, eqFxToday: r.eqFxToday });
  };
  run("Caso base", {});
  if (remTop10) run("REM: promedio del Top 10", { rem: remTop10 });
  run("t0 = último mes completo", { t0Criterion: "lastCompleteMonth" });
  run("t0 = últimos 30 días", { t0Criterion: "last30days" });
  run("TAMAR esperada +2 puntos", { tamarShiftPp: 2 });
  run("TAMAR esperada -2 puntos", { tamarShiftPp: -2 });
  return rows;
}
