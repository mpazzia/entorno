/** Formato es-AR: punto de miles y coma decimal. */

const nf = new Map<number, Intl.NumberFormat>();
function fmt(d: number): Intl.NumberFormat {
  let f = nf.get(d);
  if (!f) {
    f = new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
    nf.set(d, f);
  }
  return f;
}

export function num(x: number, decimals = 2): string {
  return fmt(decimals).format(x);
}

/** fraccion -> "12,3%" */
export function pct(x: number, decimals = 1): string {
  return `${fmt(decimals).format(x * 100)}%`;
}

/** puntos porcentuales ya expresados en % -> "1,8%" */
export function pctPoints(x: number, decimals = 2): string {
  return `${fmt(decimals).format(x)}%`;
}

export function signedPct(x: number, decimals = 1): string {
  const s = fmt(decimals).format(x * 100);
  return `${x > 0 ? "+" : ""}${s}%`;
}

/** "2026-12-18" -> "18/12/2026" */
export function date(d: string | null | undefined): string {
  if (!d) return "sin dato";
  const [y, m, day] = d.slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
}

/** "2026-11" -> "nov 2026" */
export function month(ym: string): string {
  const names = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const [y, m] = ym.split("-");
  return `${names[Number(m) - 1]} ${y}`;
}

/** millones de pesos -> billones de pesos (10^12) */
export function billones(millones: number): number {
  return millones / 1_000_000;
}

export function dateTimeAr(iso: string): string {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}
