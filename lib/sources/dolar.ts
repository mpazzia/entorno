import { z } from "zod";
import { SOURCES } from "@/config";
import { fetchJson, type FetchOptions } from "@/lib/http";

const Quote = z.object({
  moneda: z.string(),
  casa: z.string(),
  nombre: z.string(),
  compra: z.number().nullable(),
  venta: z.number().nullable(),
  fechaActualizacion: z.string(),
});
const Quotes = z.array(Quote);

export type DolarQuote = z.infer<typeof Quote>;
export const CASAS = ["oficial", "bolsa", "contadoconliqui", "mayorista"] as const;
export type Casa = (typeof CASAS)[number];

export function parseDolarApi(json: unknown): Record<Casa, DolarQuote> {
  const all = Quotes.parse(json);
  const out = {} as Record<Casa, DolarQuote>;
  for (const casa of CASAS) {
    const q = all.find((x) => x.casa === casa && x.moneda === "USD");
    if (!q) throw new Error(`dolarapi no devolvio la casa "${casa}"`);
    if (q.venta === null || !(q.venta > 0)) throw new Error(`dolarapi: precio de venta invalido para "${casa}"`);
    out[casa] = q;
  }
  return out;
}

export async function fetchDolarApi(opts?: FetchOptions) {
  const raw = await fetchJson(SOURCES.dolarapi, opts);
  return { quotes: parseDolarApi(raw), raw };
}
