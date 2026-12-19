import { BCRA, PARAMS } from "@/config";
import {
  HorizonExpiredError,
  addDays,
  compareQuote,
  computeModel,
  defaultValuationDate,
  lastObs,
  sensitivity,
  type ISODate,
  type ModelInputs,
  type ModelParams,
  type ModelResult,
  type Obs,
  type RemEdition,
  type SensitivityRow,
  type TreasuryCurve,
  type YM,
} from "@/lib/model";
import { getJson, putJson, type Store } from "@/lib/store";
import {
  fetchMethodology,
  fetchSeries,
  inflationByMonth,
  mergeSeries,
  verifyVariable,
  type BcraSeriesSpec,
} from "@/lib/sources/bcra";
import { fetchDolarApi, type Casa, type DolarQuote } from "@/lib/sources/dolar";
import { fetchRemTablas, parseRemPage, validateEdition, type ParsedEdition, type RemLinks } from "@/lib/sources/rem";
import { fetchTreasuryCurve } from "@/lib/sources/treasury";
import { fetchText } from "@/lib/http";
import { SOURCES } from "@/config";

/* ------------------------------------------------------------------ */
/* Tipos del snapshot                                                  */
/* ------------------------------------------------------------------ */

export interface SourceStatus {
  source: string;
  ok: boolean;
  /** fecha del dato mas reciente que usa el calculo */
  asOf: string | null;
  /** desde cuando se usa el ultimo dato bueno, si la fuente fallo */
  staleSince?: string;
  error?: string;
}

export interface RemRecord {
  editionYm: YM;
  forecastDate: ISODate;
  publishedDate: ISODate | null;
  tablasUrl: string;
  historicoUrl: string | null;
  processedAt: string;
  median: RemEdition;
  top10: RemEdition | null;
  warnings: string[];
}

export interface ComparisonRow {
  key: "mayorista_bcra" | "mayorista_dolarapi" | "oficial" | "mep" | "ccl";
  label: string;
  price: number;
  asOf: string;
  source: string;
  gap: number;
  internalized: number;
}

export interface HistoryRow {
  editionYm: YM;
  publishedDate: ISODate | null;
  valuationDate: ISODate;
  eqFxHorizon: number;
  eqFxToday: number;
  ccl: number | null;
  cclAsOf: string | null;
}

export interface Snapshot {
  schemaVersion: 1;
  generatedAt: string;
  executionId: string | null;
  params: ModelParams;
  valuationDate: ISODate;
  rem: RemRecord & { isNew: boolean };
  series: {
    base: Obs[];
    m2: Obs[];
    fx: Obs[];
    tamarObserved: Obs[];
    inflationRealized: Record<YM, number>;
  };
  methodology: { m2: string; base: string };
  treasury: TreasuryCurve & { url: string };
  quotes: Record<Casa, DolarQuote>;
  horizonExpired: boolean;
  result: ModelResult | null;
  resultTop10: ModelResult | null;
  /** motivo por el que no se pudo calcular con el promedio del Top 10, si no se pudo */
  top10Unavailable: string | null;
  sensitivity: SensitivityRow[];
  comparison: ComparisonRow[];
  sources: SourceStatus[];
  notices: string[];
  history: HistoryRow[];
}

/* ------------------------------------------------------------------ */
/* Dependencias inyectables                                            */
/* ------------------------------------------------------------------ */

export interface RemDownload {
  median: ParsedEdition;
  top10: ParsedEdition | null;
}

export interface Fetchers {
  bcraVerify(spec: BcraSeriesSpec): Promise<unknown>;
  bcraSeries(id: number, desde: string, hasta: string): Promise<{ obs: Obs[]; raw: unknown[] }>;
  bcraMethodology(id: number): Promise<string>;
  remPage(): Promise<{ html: string }>;
  remDownload(url: string): Promise<RemDownload & { raw: Buffer }>;
  treasury(valuationDate: ISODate): Promise<{ curve: TreasuryCurve; raw: string; url: string }>;
  quotes(): Promise<{ quotes: Record<Casa, DolarQuote>; raw: unknown }>;
}

export const defaultFetchers: Fetchers = {
  bcraVerify: (spec) => verifyVariable(spec),
  bcraSeries: (id, d, h) => fetchSeries(id, d, h),
  bcraMethodology: (id) => fetchMethodology(id),
  remPage: async () => ({ html: await fetchText(SOURCES.remPage) }),
  remDownload: (url) => fetchRemTablas(url, expectedEditionFromUrl(url)),
  treasury: (d) => fetchTreasuryCurve(d),
  quotes: () => fetchDolarApi(),
};

function expectedEditionFromUrl(url: string): YM | null {
  const m = url.match(/(\d{4})-(\d{2})\.xlsx$/i);
  return m ? `${m[1]}-${m[2]}` : null;
}

export interface UpdateDeps {
  store: Store;
  fetchers?: Fetchers;
  now?: Date;
  executionId?: string | null;
  params?: ModelParams;
}

export interface UpdateOutcome {
  status: "updated" | "skipped-duplicate";
  snapshot: Snapshot;
  newRem: boolean;
}

/* ------------------------------------------------------------------ */
/* Actualizacion                                                       */
/* ------------------------------------------------------------------ */

const LATEST = "snapshots/latest.json";
const remPath = (ym: YM) => `snapshots/rem-${ym}.json`;

/** Fecha calendario en Buenos Aires (UTC-3) para el instante dado. */
function argDate(now: Date): ISODate {
  return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

function dateOf(ts: string): string {
  return ts.slice(0, 10);
}

export async function runUpdate(deps: UpdateDeps): Promise<UpdateOutcome> {
  const { store } = deps;
  const f = deps.fetchers ?? defaultFetchers;
  const now = deps.now ?? new Date();
  const params = deps.params ?? PARAMS;
  const executionId = deps.executionId ?? null;
  const today = argDate(now);
  const runId = now.toISOString().replace(/[:.]/g, "-");

  const prev = await getJson<Snapshot>(store, LATEST);
  if (prev && executionId && prev.executionId === executionId) {
    return { status: "skipped-duplicate", snapshot: prev, newRem: false };
  }

  const sources: SourceStatus[] = [];
  const raws: { name: string; body: string | Buffer; type: string }[] = [];
  const keepRaw = (name: string, body: unknown) =>
    raws.push({ name, body: typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body), type: typeof body === "string" ? "text/plain" : Buffer.isBuffer(body) ? "application/octet-stream" : "application/json" });

  /** Ejecuta una fuente; si falla y hay snapshot previo, conserva el ultimo dato bueno. */
  async function attempt<T>(source: string, run: () => Promise<T>, fallback: (() => T) | null, asOf: (v: T) => string | null): Promise<T> {
    try {
      const v = await run();
      sources.push({ source, ok: true, asOf: asOf(v) });
      return v;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!fallback) throw new Error(`${source}: ${msg}`);
      const v = fallback();
      const prevStatus = prev?.sources.find((s) => s.source === source);
      sources.push({ source, ok: false, asOf: asOf(v), staleSince: prevStatus?.staleSince ?? prev?.generatedAt ?? now.toISOString(), error: msg });
      return v;
    }
  }

  /* --- BCRA --- */
  const S = BCRA.series;
  const bcra = await attempt(
    "BCRA estadísticas monetarias",
    async () => {
      for (const spec of [S.base, S.m2, S.fx, S.inflation, S.tamar]) await f.bcraVerify(spec);
      const since = (series: Obs[] | undefined) => (series && series.length ? addDays(lastObs(series).date, -14) : BCRA.since);
      const [base, m2, fx, infl, tamar, m2Meth, baseMeth] = await Promise.all([
        f.bcraSeries(S.base.id, since(prev?.series.base), today),
        f.bcraSeries(S.m2.id, since(prev?.series.m2), today),
        f.bcraSeries(S.fx.id, since(prev?.series.fx), today),
        f.bcraSeries(S.inflation.id, "2025-01-01", today),
        f.bcraSeries(S.tamar.id, addDays(today, -400), today),
        f.bcraMethodology(S.m2.id),
        f.bcraMethodology(S.base.id),
      ]);
      keepRaw("bcra-71.json", base.raw);
      keepRaw("bcra-109.json", m2.raw);
      keepRaw("bcra-5.json", fx.raw);
      keepRaw("bcra-27.json", infl.raw);
      keepRaw("bcra-44.json", tamar.raw);
      return {
        base: mergeSeries(prev?.series.base ?? [], base.obs),
        m2: mergeSeries(prev?.series.m2 ?? [], m2.obs),
        fx: mergeSeries(prev?.series.fx ?? [], fx.obs),
        inflationRealized: { ...(prev?.series.inflationRealized ?? {}), ...inflationByMonth(infl.obs) },
        tamarObserved: mergeSeries(prev?.series.tamarObserved ?? [], tamar.obs),
        methodology: { m2: m2Meth, base: baseMeth },
      };
    },
    prev
      ? () => ({ base: prev.series.base, m2: prev.series.m2, fx: prev.series.fx, inflationRealized: prev.series.inflationRealized, tamarObserved: prev.series.tamarObserved, methodology: prev.methodology })
      : null,
    (v) => lastObs(v.fx).date,
  );

  /* --- REM --- */
  let rem: RemRecord;
  let isNewRem = false;
  type RemOutcome =
    | { reuse: true; links: RemLinks | null }
    | { reuse: false; links: RemLinks; dl: RemDownload & { raw: Buffer } };
  const remResult = await attempt<RemOutcome>(
    "BCRA REM",
    async () => {
      const page = await f.remPage();
      keepRaw("rem-page.html", page.html);
      const links = parseRemPage(page.html);
      if (prev && prev.rem.tablasUrl === links.tablasUrl) {
        return { reuse: true, links };
      }
      const dl = await f.remDownload(links.tablasUrl);
      validateEdition(dl.median.edition, Number(params.horizon.slice(0, 4)));
      keepRaw(`rem-tablas-${dl.median.editionYm}.xlsx`, dl.raw);
      return { reuse: false, links, dl };
    },
    prev ? () => ({ reuse: true as const, links: null }) : null,
    () => null,
  );
  if (remResult.reuse) {
    rem = prev!.rem;
  } else {
    const { links, dl } = remResult;
    const warnings = [...dl.median.warnings, ...(dl.top10?.warnings ?? [])];
    rem = {
      editionYm: dl.median.editionYm,
      forecastDate: dl.median.edition.forecastDate,
      publishedDate: links.publishedDate,
      tablasUrl: links.tablasUrl,
      historicoUrl: links.historicoUrl,
      processedAt: now.toISOString(),
      median: dl.median.edition,
      top10: dl.top10 ? dl.top10.edition : null,
      warnings,
    };
    isNewRem = !prev || prev.rem.editionYm !== rem.editionYm;
  }
  const remStatus = sources.find((s) => s.source === "BCRA REM");
  if (remStatus) remStatus.asOf = rem.publishedDate ?? rem.forecastDate;

  /* --- Fecha de valuacion y demas fuentes --- */
  const valuationDate = defaultValuationDate(bcra.fx);

  const treasury = await attempt(
    "Tesoro de EE.UU.",
    async () => {
      const t = await f.treasury(valuationDate);
      keepRaw(`treasury-${t.curve.date}.xml`, t.raw);
      return { ...t.curve, url: t.url };
    },
    prev ? () => prev.treasury : null,
    (v) => v.date,
  );

  const quotes = await attempt(
    "dolarapi",
    async () => {
      const q = await f.quotes();
      keepRaw("dolarapi.json", q.raw);
      return q.quotes;
    },
    prev ? () => prev.quotes : null,
    (v) => dateOf(v.contadoconliqui.fechaActualizacion),
  );

  /* --- Calculo --- */
  const notices: string[] = [];
  const inputs: ModelInputs = {
    base: bcra.base,
    m2: bcra.m2,
    fxWholesale: bcra.fx,
    realizedInflation: bcra.inflationRealized,
    rem: rem.median,
    treasury,
    valuationDate,
    params,
  };

  let result: ModelResult | null = null;
  let horizonExpired = false;
  try {
    result = computeModel(inputs);
  } catch (e) {
    if (e instanceof HorizonExpiredError) {
      horizonExpired = true;
      notices.push(`${e.message}. Hay que definir un horizonte nuevo en config.ts.`);
    } else throw e;
  }

  let resultTop10: ModelResult | null = null;
  let top10Unavailable: string | null = null;
  if (result) {
    if (!rem.top10) {
      top10Unavailable = "El archivo del REM no trae la hoja del Top 10.";
    } else {
      try {
        resultTop10 = computeModel({ ...inputs, rem: rem.top10 });
      } catch (e) {
        top10Unavailable = `El Top 10 no publica un dato que el modelo necesita: ${e instanceof Error ? e.message : String(e)}.`;
      }
    }
  }

  let sens: SensitivityRow[] = [];
  if (result) {
    sens = sensitivity(inputs, resultTop10 && rem.top10 ? rem.top10 : undefined);
  }

  /* --- Comparacion --- */
  const comparison: ComparisonRow[] = [];
  if (result) {
    const lastFx = lastObs(bcra.fx);
    const add = (key: ComparisonRow["key"], label: string, price: number, asOf: string, source: string) => {
      const c = compareQuote(price, result!.eqFxToday, params.anchorFx);
      comparison.push({ key, label, price, asOf, source, gap: c.gap, internalized: c.internalized });
    };
    add("mayorista_bcra", "Oficial mayorista (Com. A 3500)", lastFx.value, lastFx.date, "BCRA serie 5");
    add("mayorista_dolarapi", "Mayorista (dolarapi)", quotes.mayorista.venta!, dateOf(quotes.mayorista.fechaActualizacion), "dolarapi");
    add("oficial", "Oficial minorista", quotes.oficial.venta!, dateOf(quotes.oficial.fechaActualizacion), "dolarapi");
    add("mep", "MEP", quotes.bolsa.venta!, dateOf(quotes.bolsa.fechaActualizacion), "dolarapi");
    add("ccl", "Contado con liquidación", quotes.contadoconliqui.venta!, dateOf(quotes.contadoconliqui.fechaActualizacion), "dolarapi");
  }

  /* --- Avisos de insumos de fechas distintas o desactualizados --- */
  for (const s of sources.filter((x) => !x.ok)) {
    notices.push(`${s.source} no respondió: se usa el último dato bueno (${s.asOf ?? "sin fecha"}) desde ${s.staleSince?.slice(0, 10)}. Error: ${s.error}`);
  }
  if (treasury.date !== valuationDate) {
    notices.push(`La curva del Tesoro es del ${treasury.date} y la fecha de valuación es ${valuationDate}.`);
  }
  const quoteDates = comparison.filter((c) => c.asOf !== valuationDate && c.key !== "mayorista_bcra");
  if (quoteDates.length) {
    notices.push(
      `Cotizaciones con fecha distinta de la de valuación (${valuationDate}): ${quoteDates.map((c) => `${c.label} ${c.asOf}`).join("; ")}.`,
    );
  }
  for (const w of rem.warnings) notices.push(`REM: ${w}`);
  if (result && Math.abs(result.anchorFxRecomputed.mean - params.anchorFx) > 0.01) {
    notices.push(
      `El ancla recalculada (${result.anchorFxRecomputed.mean.toFixed(4)}) difiere del parámetro (${params.anchorFx}) en mas de 0,01.`,
    );
  }

  /* --- Historial por edicion del REM --- */
  const cclNow = comparison.find((c) => c.key === "ccl");
  if (result && (isNewRem || !(await store.getText(remPath(rem.editionYm))))) {
    const row: HistoryRow = {
      editionYm: rem.editionYm,
      publishedDate: rem.publishedDate,
      valuationDate,
      eqFxHorizon: result.eqFxHorizon,
      eqFxToday: result.eqFxToday,
      ccl: cclNow?.price ?? null,
      cclAsOf: cclNow?.asOf ?? null,
    };
    // idempotente: una edicion se registra una sola vez
    if (!(await store.getText(remPath(rem.editionYm)))) {
      await putJson(store, remPath(rem.editionYm), { rem, history: row });
    }
  }
  const history: HistoryRow[] = [];
  for (const p of await store.list("snapshots/rem-")) {
    const rec = await getJson<{ history: HistoryRow }>(store, p);
    if (rec?.history) history.push(rec.history);
  }
  history.sort((a, b) => (a.editionYm < b.editionYm ? 1 : -1));

  const snapshot: Snapshot = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    executionId,
    params,
    valuationDate,
    rem: { ...rem, isNew: isNewRem },
    series: {
      base: bcra.base,
      m2: bcra.m2,
      fx: bcra.fx,
      tamarObserved: bcra.tamarObserved,
      inflationRealized: bcra.inflationRealized,
    },
    methodology: bcra.methodology,
    treasury,
    quotes,
    horizonExpired,
    result,
    resultTop10,
    top10Unavailable,
    sensitivity: sens,
    comparison,
    sources,
    notices,
    history,
  };

  for (const r of raws) await store.putText(`raw/${runId}/${r.name}`, r.body, r.type);
  await putJson(store, LATEST, snapshot);
  return { status: "updated", snapshot, newRem: isNewRem };
}

export async function readLatest(store: Store): Promise<Snapshot | null> {
  return getJson<Snapshot>(store, LATEST);
}
