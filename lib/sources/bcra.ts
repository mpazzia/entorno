import { z } from "zod";
import { BCRA } from "@/config";
import { fetchJson, type FetchOptions } from "@/lib/http";
import type { Obs } from "@/lib/model";

const Resultset = z.object({ count: z.number(), offset: z.number(), limit: z.number() });

const CatalogResponse = z.object({
  metadata: z.object({ resultset: Resultset }),
  results: z.array(
    z.object({
      idVariable: z.number(),
      descripcion: z.string(),
      categoria: z.string(),
      tipoSerie: z.string().optional(),
      periodicidad: z.string().optional(),
      unidadExpresion: z.string().optional(),
      primerFechaInformada: z.string().nullable().optional(),
      ultFechaInformada: z.string().nullable().optional(),
    }),
  ),
});

const SeriesResponse = z.object({
  metadata: z.object({ resultset: Resultset }),
  results: z.array(
    z.object({
      idVariable: z.number(),
      detalle: z.array(z.object({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), valor: z.number() })),
    }),
  ),
});

const MethodologyResponse = z.object({
  results: z.array(z.object({ id: z.number(), detalle: z.string() })),
});

export class BcraIdMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BcraIdMismatchError";
  }
}

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type BcraSeriesSpec = { id: number; categoria: string; descripcion: string };

/** Confirma que el id publicado hoy sigue siendo la variable esperada (categoria y descripcion). */
export async function verifyVariable(spec: BcraSeriesSpec, opts?: FetchOptions) {
  const raw = await fetchJson(`${BCRA.baseUrl}/monetarias?idVariable=${spec.id}`, opts);
  const parsed = CatalogResponse.parse(raw);
  const row = parsed.results.find((r) => r.idVariable === spec.id);
  if (!row) throw new BcraIdMismatchError(`La variable ${spec.id} ya no existe en el catalogo del BCRA`);
  if (row.categoria !== spec.categoria) {
    throw new BcraIdMismatchError(`Variable ${spec.id}: categoria "${row.categoria}" distinta de "${spec.categoria}"`);
  }
  if (!normalize(row.descripcion).includes(normalize(spec.descripcion))) {
    throw new BcraIdMismatchError(
      `Variable ${spec.id}: descripcion "${row.descripcion.trim()}" no contiene "${spec.descripcion}"`,
    );
  }
  return row;
}

/** Serie completa entre `desde` y `hasta`, paginando de a 3000 registros. Devuelve orden ascendente. */
export async function fetchSeries(
  id: number,
  desde: string,
  hasta: string,
  opts?: FetchOptions,
): Promise<{ obs: Obs[]; raw: unknown[] }> {
  const obs: Obs[] = [];
  const raw: unknown[] = [];
  const limit = 3000;
  for (let offset = 0; ; offset += limit) {
    const url = `${BCRA.baseUrl}/monetarias/${id}?desde=${desde}&hasta=${hasta}&limit=${limit}&offset=${offset}`;
    const json = await fetchJson(url, opts);
    raw.push(json);
    const page = SeriesResponse.parse(json);
    for (const r of page.results) {
      if (r.idVariable !== id) throw new Error(`Se pidio la serie ${id} y llego la ${r.idVariable}`);
      for (const d of r.detalle) obs.push({ date: d.fecha, value: d.valor });
    }
    if (offset + limit >= page.metadata.resultset.count) break;
  }
  obs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (let k = 1; k < obs.length; k++) {
    if (obs[k].date === obs[k - 1].date) throw new Error(`Fecha duplicada ${obs[k].date} en la serie ${id}`);
  }
  return { obs, raw };
}

export async function fetchMethodology(id: number, opts?: FetchOptions): Promise<string> {
  const json = await fetchJson(`${BCRA.baseUrl}/metodologia/${id}`, opts);
  const parsed = MethodologyResponse.parse(json);
  return parsed.results.find((r) => r.id === id)?.detalle ?? "";
}

/** Une una serie previa con datos nuevos; los nuevos pisan a los viejos en la misma fecha. */
export function mergeSeries(previous: Obs[], fresh: Obs[]): Obs[] {
  const map = new Map(previous.map((o) => [o.date, o.value]));
  for (const o of fresh) map.set(o.date, o.value);
  return [...map.entries()].map(([date, value]) => ({ date, value })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Inflacion mensual (serie 27) como mapa AAAA-MM -> %. */
export function inflationByMonth(obs: Obs[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of obs) out[o.date.slice(0, 7)] = o.value;
  return out;
}
