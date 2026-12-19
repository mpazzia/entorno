import * as XLSX from "xlsx";
import { z } from "zod";
import { SOURCES } from "@/config";
import { fetchBuffer, fetchText, type FetchOptions } from "@/lib/http";
import { endOfMonth, type ISODate, type RemEdition, type TamarPoint, type YM } from "@/lib/model";

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

type Cell = string | number | boolean | null;
export type RemStat = "median" | "top10";

function norm(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS_ES: Record<string, string> = {
  ene: "01", feb: "02", mar: "03", abr: "04", may: "05", jun: "06",
  jul: "07", ago: "08", sep: "09", set: "09", oct: "10", nov: "11", dic: "12",
};
const MONTH_NAMES: Record<string, string> = {
  enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06",
  julio: "07", agosto: "08", septiembre: "09", setiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
};

/** "TNA; %; nov-27" -> "2027-11"; null si la referencia no trae mes-ano. */
export function monthFromRef(ref: string): YM | null {
  const m = norm(ref).match(/;\s*([a-z]{3})-(\d{2})\s*$/);
  if (!m || !MONTHS_ES[m[1]]) return null;
  return `20${m[2]}-${MONTHS_ES[m[1]]}`;
}

function serialToISO(n: number): ISODate {
  const d = XLSX.SSF.parse_date_code(n);
  if (!d) throw new Error(`Fecha serial invalida: ${n}`);
  return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
}

function isSerial(c: Cell): c is number {
  return typeof c === "number" && c > 20000 && c < 80000;
}

function readRows(wb: XLSX.WorkBook, sheetPredicate: (normName: string) => boolean): { name: string; rows: Cell[][] } {
  const name = wb.SheetNames.find((n) => sheetPredicate(norm(n)));
  if (!name) throw new Error(`No se encontro la hoja esperada. Hojas: ${wb.SheetNames.join(", ")}`);
  const rows = XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[name], { header: 1, raw: true, defval: null });
  return { name, rows };
}

/* ------------------------------------------------------------------ */
/* Registros normalizados                                              */
/* ------------------------------------------------------------------ */

interface RemRecord {
  variable: string;
  ref: string;
  /** mes (AAAA-MM) si el periodo es una fecha; si no, el texto original del periodo */
  period: { month: YM } | { label: string };
  value: number;
}

function periodOf(c: Cell): RemRecord["period"] | null {
  if (c === null || c === "") return null;
  if (isSerial(c)) return { month: serialToISO(c).slice(0, 7) };
  return { label: String(c).trim() };
}

function isInflationHeadline(variable: string): boolean {
  const v = norm(variable);
  return v.startsWith("precios minoristas (ipc nivel general") && !v.includes("gba");
}

export interface BuildDiagnostics {
  warnings: string[];
}

function buildEdition(
  records: RemRecord[],
  meta: { forecastDate: ISODate; stat: RemStat },
  diag: BuildDiagnostics,
): RemEdition {
  const inflationMonthly: Record<YM, number> = {};
  const inflationAnnual: Record<number, number> = {};
  const tamarMonthly = new Map<YM, number>();
  const tamarLabeled = new Map<YM, number>();
  const fxMonthly: Record<YM, number> = {};
  const fxAnnual: Record<number, number> = {};

  for (const r of records) {
    const ref = norm(r.ref);
    const labelMonth = monthFromRef(r.ref);
    if (isInflationHeadline(r.variable)) {
      if ("month" in r.period && ref.startsWith("var. % mensual")) inflationMonthly[r.period.month] = r.value;
      else if (labelMonth && labelMonth.endsWith("-12") && ref.startsWith("var. % i.a.")) {
        inflationAnnual[Number(labelMonth.slice(0, 4))] = r.value;
      }
    } else if (norm(r.variable) === "tasa de interes (tamar)") {
      if ("month" in r.period && ref.startsWith("tna")) tamarMonthly.set(r.period.month, r.value);
      else if (labelMonth) tamarLabeled.set(labelMonth, r.value);
    } else if (norm(r.variable) === "tipo de cambio nominal") {
      if ("month" in r.period) fxMonthly[r.period.month] = r.value;
      else if (labelMonth) {
        fxMonthly[labelMonth] ??= r.value;
        if (labelMonth.endsWith("-12")) fxAnnual[Number(labelMonth.slice(0, 4))] = r.value;
      }
    }
  }

  const points = new Map<YM, number>(tamarMonthly);
  for (const [ym, v] of tamarLabeled) {
    const existing = points.get(ym);
    if (existing === undefined) points.set(ym, v);
    else if (Math.abs(existing - v) > 1e-6) {
      diag.warnings.push(`TAMAR ${ym}: la fila mensual (${existing}) difiere de la fila etiquetada (${v}); se usa la mensual`);
    }
  }
  const tamarPoints: TamarPoint[] = [...points.entries()]
    .map(([ym, tna]) => ({ ym, tna }))
    .sort((a, b) => (a.ym < b.ym ? -1 : 1));

  return { forecastDate: meta.forecastDate, stat: meta.stat, inflationMonthly, inflationAnnual, tamarPoints, fxMonthly, fxAnnual };
}

const EditionSchema = z.object({
  forecastDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stat: z.enum(["median", "top10"]),
  inflationMonthly: z.record(z.string(), z.number()),
  inflationAnnual: z.record(z.string(), z.number()),
  tamarPoints: z.array(z.object({ ym: z.string(), tna: z.number() })),
});

/** Valida que la edicion tenga lo minimo que el modelo necesita. Lanza con el detalle de lo que falta. */
export function validateEdition(e: RemEdition, horizonYear: number): void {
  EditionSchema.parse(e);
  const problems: string[] = [];
  if (Object.keys(e.inflationMonthly).length === 0) problems.push("sin inflacion mensual");
  if (e.inflationAnnual[horizonYear] === undefined) problems.push(`sin inflacion anual ${horizonYear}`);
  if (e.tamarPoints.length === 0) problems.push("sin puntos de TAMAR");
  for (const [ym, v] of Object.entries(e.inflationMonthly)) {
    if (!(v > -5 && v < 60)) problems.push(`inflacion mensual ${ym} fuera de rango: ${v}`);
  }
  for (const p of e.tamarPoints) {
    if (!(p.tna > 0 && p.tna < 500)) problems.push(`TAMAR ${p.ym} fuera de rango: ${p.tna}`);
  }
  if (problems.length) throw new Error(`REM ${e.forecastDate} (${e.stat}) incompleto: ${problems.join("; ")}`);
}

/* ------------------------------------------------------------------ */
/* Tablas mensuales (bloques por rotulo)                               */
/* ------------------------------------------------------------------ */

interface Block {
  title: string;
  cols: Record<string, number>;
  rows: Cell[][];
}

function findBlocks(rows: Cell[][]): Block[] {
  const blocks: Block[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].map(norm);
    const pIdx = cells.indexOf("periodo");
    const rIdx = cells.indexOf("referencia");
    if (pIdx < 0 || rIdx < 0) continue;
    // titulo: la fila no vacia mas cercana hacia arriba
    let title = "";
    for (let j = i - 1; j >= 0; j--) {
      const t = rows[j].find((c) => typeof c === "string" && c.trim() !== "");
      if (t) {
        title = String(t).trim();
        break;
      }
    }
    const cols: Record<string, number> = {};
    cells.forEach((c, k) => {
      if (c) cols[c] = k;
    });
    const data: Cell[][] = [];
    for (let k = i + 1; k < rows.length; k++) {
      const row = rows[k];
      if (row[pIdx] === null || row[pIdx] === "" || row[rIdx] === null) break;
      data.push(row);
    }
    blocks.push({ title, cols, rows: data });
  }
  return blocks;
}

export interface ParsedEdition {
  edition: RemEdition;
  editionYm: YM;
  warnings: string[];
}

/** Parser de las tablas mensuales ("Cuadros de resultados" para la mediana, "Resultados TOP 10" para el Top 10). */
export function parseRemTablas(buf: Buffer | Uint8Array, stat: RemStat): ParsedEdition {
  const wb = XLSX.read(buf, { type: "buffer" });
  const { rows } = readRows(wb, (n) => (stat === "median" ? n.includes("cuadros") : n.includes("top 10")));

  let editionYm: YM | null = null;
  for (const row of rows.slice(0, 12)) {
    for (const c of row) {
      const m = typeof c === "string" ? norm(c).match(/(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(\d{4})/) : null;
      if (m) editionYm = `${m[2]}-${MONTH_NAMES[m[1]]}`;
    }
  }
  if (!editionYm) throw new Error("No se pudo leer el mes de la edicion en el titulo de la hoja");

  const statLabel = stat === "median" ? "mediana" : "promedio";
  const records: RemRecord[] = [];
  for (const b of findBlocks(rows)) {
    const sIdx = b.cols[statLabel];
    const pIdx = b.cols["periodo"];
    const rIdx = b.cols["referencia"];
    if (sIdx === undefined) throw new Error(`El bloque "${b.title}" no tiene la columna "${statLabel}"`);
    for (const row of b.rows) {
      const period = periodOf(row[pIdx]);
      const value = row[sIdx];
      if (!period || typeof value !== "number") continue;
      records.push({ variable: b.title, ref: String(row[rIdx]), period, value });
    }
  }
  const diag: BuildDiagnostics = { warnings: [] };
  const edition = buildEdition(records, { forecastDate: endOfMonth(editionYm), stat }, diag);
  return { edition, editionYm, warnings: diag.warnings };
}

/* ------------------------------------------------------------------ */
/* Historico (formato largo)                                           */
/* ------------------------------------------------------------------ */

/** Todas las ediciones del archivo historico para el estadistico pedido, indexadas por AAAA-MM de la fecha de pronostico. */
export function parseRemHistorico(buf: Buffer | Uint8Array, stat: RemStat): Map<YM, ParsedEdition> {
  const wb = XLSX.read(buf, { type: "buffer" });
  const { rows } = readRows(wb, (n) => (stat === "median" ? n.includes("base de datos completa") : n.includes("top")));
  const headerIdx = rows.findIndex((r) => r.map(norm).includes("fecha de pronostico"));
  if (headerIdx < 0) throw new Error("No se encontro la fila de encabezado del historico");
  const h = rows[headerIdx].map(norm);
  const col = (name: string) => {
    const k = h.indexOf(name);
    if (k < 0) throw new Error(`El historico no tiene la columna "${name}"`);
    return k;
  };
  const cDate = col("fecha de pronostico");
  const cVar = col("variable");
  const cRef = col("referencia");
  const cPer = col("periodo");
  const cStat = col(stat === "median" ? "mediana" : "promedio");

  const byDate = new Map<ISODate, RemRecord[]>();
  for (const row of rows.slice(headerIdx + 1)) {
    const d = row[cDate];
    const value = row[cStat];
    if (!isSerial(d) || typeof value !== "number") continue;
    const period = periodOf(row[cPer]);
    if (!period) continue;
    const iso = serialToISO(d);
    const list = byDate.get(iso) ?? [];
    list.push({ variable: String(row[cVar] ?? ""), ref: String(row[cRef] ?? ""), period, value });
    byDate.set(iso, list);
  }

  const out = new Map<YM, ParsedEdition>();
  for (const [iso, records] of [...byDate.entries()].sort()) {
    const diag: BuildDiagnostics = { warnings: [] };
    const edition = buildEdition(records, { forecastDate: iso, stat }, diag);
    out.set(iso.slice(0, 7), { edition, editionYm: iso.slice(0, 7), warnings: diag.warnings });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Pagina del REM                                                      */
/* ------------------------------------------------------------------ */

export interface RemLinks {
  tablasUrl: string;
  tablasEditionYm: YM | null;
  historicoUrl: string | null;
  publishedDate: ISODate | null;
}

function textOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
}

/** Toma de la pagina del REM los links vigentes de tablas e historico, y la fecha de publicacion del informe. */
export function parseRemPage(html: string): RemLinks {
  const hrefs = [...html.matchAll(/href="([^"]+\.xlsx)"/gi)].map((m) => m[1]);
  const abs = (h: string) => (h.startsWith("http") ? h : new URL(h, SOURCES.remBase).toString());
  const tablas = hrefs.filter((h) => norm(h).includes("tablas"));
  if (tablas.length === 0) throw new Error("La pagina del REM no tiene un XLSX de tablas");
  const withYm = tablas.map((h) => {
    const m = h.match(/(\d{4})-(\d{2})\.xlsx/i);
    return { h, ym: m ? `${m[1]}-${m[2]}` : null };
  });
  withYm.sort((a, b) => (a.ym ?? "") < (b.ym ?? "") ? 1 : -1);
  const historico = hrefs.find((h) => norm(h).includes("historico"));
  const pub = textOf(html).match(/publicado el d[ií]a (\d{1,2}) de ([a-záéíóú]+) de (\d{4})/i);
  let publishedDate: ISODate | null = null;
  if (pub) {
    const mm = MONTH_NAMES[norm(pub[2])];
    if (mm) publishedDate = `${pub[3]}-${mm}-${pub[1].padStart(2, "0")}`;
  }
  return {
    tablasUrl: abs(withYm[0].h),
    tablasEditionYm: withYm[0].ym,
    historicoUrl: historico ? abs(historico) : null,
    publishedDate,
  };
}

export interface RemTablas {
  median: ParsedEdition;
  top10: ParsedEdition | null;
  raw: Buffer;
}

/** Descarga y parsea el XLSX de tablas mensuales (mediana y Top 10). */
export async function fetchRemTablas(url: string, expectedEditionYm?: YM | null, opts?: FetchOptions): Promise<RemTablas> {
  const raw = await fetchBuffer(url, { timeoutMs: 60_000, ...opts });
  const median = parseRemTablas(raw, "median");
  let top10: ParsedEdition | null = null;
  try {
    top10 = parseRemTablas(raw, "top10");
  } catch {
    top10 = null;
  }
  if (expectedEditionYm && expectedEditionYm !== median.editionYm) {
    throw new Error(`El link dice edicion ${expectedEditionYm} pero el archivo dice ${median.editionYm}`);
  }
  return { median, top10, raw };
}

export interface RemFetch extends RemTablas {
  links: RemLinks;
  page: string;
}

export async function fetchRemLatest(opts?: FetchOptions): Promise<RemFetch> {
  const page = await fetchText(SOURCES.remPage, opts);
  const links = parseRemPage(page);
  const t = await fetchRemTablas(links.tablasUrl, links.tablasEditionYm, opts);
  return { ...t, links, page };
}

export async function fetchRemHistorico(url: string, opts?: FetchOptions): Promise<Buffer> {
  return fetchBuffer(url, { timeoutMs: 90_000, ...opts });
}
