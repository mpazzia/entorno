import { billones } from "@/lib/format";
import type { ChartPoint } from "@/components/SeriesChart";
import { endOfMonth, lastObs, type MonthlyLevel, type Obs, type SensitivityRow } from "@/lib/model";

const ts = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
};
const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

/** Serie diaria (linea continua) y proyeccion mensual (punteada) en billones de pesos. */
export function chartPoints(daily: Obs[], levels: MonthlyLevel[], key: "base" | "m2"): ChartPoint[] {
  const out: ChartPoint[] = daily.map((o) => ({ ts: ts(o.date), hist: r4(billones(o.value)) }));
  const last = lastObs(daily);
  out[out.length - 1] = { ts: ts(last.date), hist: r4(billones(last.value)), proj: r4(billones(last.value)) };
  for (const l of levels) out.push({ ts: ts(endOfMonth(l.ym)), proj: r4(billones(l[key])) });
  return out;
}

export { ts as dateToTs };

/** Variacion de E_eq(hoy) respecto del caso base para una fila de sensibilidad. */
export function deltaVsBase(rows: SensitivityRow[], label: string): number | null {
  const base = rows.find((r) => r.label === "Caso base");
  const row = rows.find((r) => r.label === label);
  if (!base || !row) return null;
  return row.eqFxToday / base.eqFxToday - 1;
}
