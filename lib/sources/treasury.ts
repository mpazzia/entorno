import { z } from "zod";
import { SOURCES } from "@/config";
import { fetchText, type FetchOptions } from "@/lib/http";
import { addMonths, ymOf, type ISODate, type TreasuryCurve } from "@/lib/model";

const TAGS: Record<string, string> = {
  BC_1MONTH: "1 Mo",
  BC_1_5MONTH: "1.5 Month",
  BC_2MONTH: "2 Mo",
  BC_3MONTH: "3 Mo",
  BC_4MONTH: "4 Mo",
  BC_6MONTH: "6 Mo",
  BC_1YEAR: "1 Yr",
  BC_2YEAR: "2 Yr",
  BC_3YEAR: "3 Yr",
  BC_5YEAR: "5 Yr",
  BC_7YEAR: "7 Yr",
  BC_10YEAR: "10 Yr",
  BC_20YEAR: "20 Yr",
  BC_30YEAR: "30 Yr",
};

const Entry = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  curve: z.record(z.string(), z.number().nullable()),
});

/** Lee el feed XML del Tesoro (Daily Treasury Par Yield Curve). */
export function parseTreasuryXml(xml: string): TreasuryCurve[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const out: TreasuryCurve[] = [];
  for (const e of entries) {
    const date = e.match(/<d:NEW_DATE[^>]*>(\d{4}-\d{2}-\d{2})/)?.[1];
    if (!date) continue;
    const curve: Record<string, number | null> = {};
    for (const [tag, label] of Object.entries(TAGS)) {
      const m = e.match(new RegExp(`<d:${tag}\\b([^>]*)>([^<]*)<`));
      if (!m) {
        curve[label] = null;
        continue;
      }
      const v = m[2].trim();
      curve[label] = v === "" || /m:null="true"/.test(m[1]) ? null : Number(v);
    }
    out.push(Entry.parse({ date, curve }));
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Alternativa CSV (daily-treasury-rates.csv) con las mismas columnas. */
export function parseTreasuryCsv(csv: string): TreasuryCurve[] {
  const lines = csv.trim().split(/\r?\n/);
  const header = lines[0].split(",").map((h) => h.replace(/"/g, "").trim());
  const out: TreasuryCurve[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(",").map((c) => c.replace(/"/g, "").trim());
    const m = cells[0].match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) continue;
    const curve: Record<string, number | null> = {};
    for (const label of Object.values(TAGS)) {
      const idx = header.indexOf(label);
      const v = idx >= 0 ? cells[idx] : "";
      curve[label] = v === "" || v === undefined ? null : Number(v);
    }
    out.push(Entry.parse({ date: `${m[3]}-${m[1]}-${m[2]}`, curve }));
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Ultima curva con fecha menor o igual a la de valuacion. */
export function pickCurve(curves: TreasuryCurve[], valuationDate: ISODate): TreasuryCurve | undefined {
  return [...curves].reverse().find((c) => c.date <= valuationDate);
}

export async function fetchTreasuryCurve(
  valuationDate: ISODate,
  opts?: FetchOptions,
): Promise<{ curve: TreasuryCurve; raw: string; url: string }> {
  let month = ymOf(valuationDate);
  for (let i = 0; i < 2; i++) {
    const url = `${SOURCES.treasury}${month.replace("-", "")}`;
    const raw = await fetchText(url, opts);
    const curve = pickCurve(parseTreasuryXml(raw), valuationDate);
    if (curve) return { curve, raw, url };
    month = addMonths(month, -1);
  }
  throw new Error(`Sin curva del Tesoro hasta ${valuationDate}`);
}
