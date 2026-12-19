import { mkdtemp } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PARAMS } from "../config";
import { createFsStore, getJson } from "./store";
import { runUpdate, type Fetchers, type Snapshot } from "./snapshot";
import { parseRemTablas } from "./sources/rem";
import { parseDolarApi } from "./sources/dolar";
import { parseTreasuryXml, pickCurve } from "./sources/treasury";
import type { Obs } from "./model";

const FX = path.resolve(import.meta.dirname, "../fixtures");
const buf = (n: string) => readFileSync(path.join(FX, n));
const txt = (n: string) => buf(n).toString("utf8");

function series(id: number): Obs[] {
  const d = JSON.parse(txt(`bcra-${id}-p0.json`));
  return d.results[0].detalle.map((x: { fecha: string; valor: number }) => ({ date: x.fecha, value: x.valor }));
}

function makeFetchers(over: Partial<Fetchers> = {}) {
  const calls = { series: [] as { id: number; desde: string }[], remDownload: 0 };
  const fetchers: Fetchers = {
    bcraVerify: async () => ({}),
    bcraSeries: async (id, desde, hasta) => {
      calls.series.push({ id, desde });
      const obs = series(id).filter((o) => o.date >= desde && o.date <= hasta).sort((a, b) => (a.date < b.date ? -1 : 1));
      return { obs, raw: [] };
    },
    bcraMethodology: async (id) => JSON.parse(txt(`bcra-metodologia-${id}.json`)).results[0].detalle,
    remPage: async () => ({ html: txt("rem-page.html") }),
    remDownload: async () => {
      calls.remDownload++;
      const raw = buf("rem-tablas-2026-11.xlsx");
      return { median: parseRemTablas(raw, "median"), top10: parseRemTablas(raw, "top10"), raw };
    },
    treasury: async (d) => ({
      curve: pickCurve(parseTreasuryXml(txt("treasury-202612.xml")), d)!,
      raw: txt("treasury-202612.xml"),
      url: "https://example.test/treasury",
    }),
    quotes: async () => {
      const raw = JSON.parse(txt("dolarapi-dolares.json"));
      return { quotes: parseDolarApi(raw), raw };
    },
    ...over,
  };
  return { fetchers, calls };
}

async function tmpStore() {
  return createFsStore(await mkdtemp(path.join(os.tmpdir(), "entorno-store-")));
}

const NOW = new Date("2026-12-19T15:00:00Z");

describe("runUpdate", () => {
  it("primera corrida: calcula, guarda latest, registra la edicion del REM y su historial", async () => {
    const store = await tmpStore();
    const { fetchers } = makeFetchers();
    const out = await runUpdate({ store, fetchers, now: NOW, executionId: "exec-1" });
    expect(out.status).toBe("updated");
    expect(out.newRem).toBe(true);
    const s = out.snapshot;
    expect(s.valuationDate).toBe("2026-12-18");
    expect(s.result!.t0).toBe("2026-11");
    expect(s.result!.eqFxHorizon).toBeCloseTo(2508.73, 1);
    expect(s.result!.eqFxToday).toBeCloseTo(2053.64, 1);
    expect(s.rem).toMatchObject({ editionYm: "2026-11", publishedDate: "2026-12-04", isNew: true });
    expect(s.comparison.map((c) => c.key)).toEqual(["mayorista_bcra", "mayorista_dolarapi", "oficial", "mep", "ccl"]);
    const ccl = s.comparison.find((c) => c.key === "ccl")!;
    expect(ccl.gap).toBeCloseTo(ccl.price / s.result!.eqFxToday - 1, 12);
    expect(s.history).toHaveLength(1);
    expect(s.history[0].ccl).toBe(1748.2);
    // El Top 10 del REM no publica la inflacion anual 2027: no se calcula y se explica por que
    expect(s.resultTop10).toBeNull();
    expect(s.top10Unavailable).toMatch(/inflacion anual 2027/);
    expect(s.sensitivity.map((r) => r.label)).not.toContain("REM: promedio Top 10");
    expect(s.sensitivity.map((r) => r.label)).toEqual([
      "Caso base", "t0 = ultimo mes completo", "t0 = ultimos 30 dias", "TAMAR esperada +2 puntos", "TAMAR esperada -2 puntos",
    ]);
    expect(await getJson<Snapshot>(store, "snapshots/latest.json")).not.toBeNull();
    expect(await store.getText("snapshots/rem-2026-11.json")).not.toBeNull();
    expect((await store.list("raw/")).some((p) => p.endsWith("rem-tablas-2026-11.xlsx"))).toBe(true);
  });

  it("es idempotente: repetir el mismo executionId no cambia nada", async () => {
    const store = await tmpStore();
    const { fetchers, calls } = makeFetchers();
    await runUpdate({ store, fetchers, now: NOW, executionId: "exec-1" });
    const callsBefore = calls.series.length;
    const again = await runUpdate({ store, fetchers, now: new Date(NOW.getTime() + 60_000), executionId: "exec-1" });
    expect(again.status).toBe("skipped-duplicate");
    expect(calls.series.length).toBe(callsBefore);
  });

  it("segunda corrida con otro executionId: BCRA incremental, REM no se vuelve a bajar, historial sin duplicados", async () => {
    const store = await tmpStore();
    const { fetchers, calls } = makeFetchers();
    await runUpdate({ store, fetchers, now: NOW, executionId: "exec-1" });
    calls.series.length = 0;
    const second = await runUpdate({ store, fetchers, now: new Date(NOW.getTime() + 3_600_000), executionId: "exec-2" });
    expect(second.newRem).toBe(false);
    expect(second.snapshot.rem.isNew).toBe(false);
    expect(calls.remDownload).toBe(1);
    const fx = calls.series.find((c) => c.id === 5)!;
    expect(fx.desde).toBe("2026-12-04"); // ultima fecha 2026-12-18 menos 14 dias
    expect(second.snapshot.series.fx.length).toBeGreaterThan(1700);
    expect(second.snapshot.history).toHaveLength(1);
    expect((await store.list("snapshots/rem-")).length).toBe(1);
  });

  it("si una fuente falla conserva el ultimo dato bueno, lo marca y avisa", async () => {
    const store = await tmpStore();
    await runUpdate({ store, fetchers: makeFetchers().fetchers, now: NOW, executionId: "exec-1" });
    const { fetchers } = makeFetchers({ treasury: async () => { throw new Error("503 Service Unavailable"); } });
    const out = await runUpdate({ store, fetchers, now: new Date(NOW.getTime() + 3_600_000), executionId: "exec-2" });
    const st = out.snapshot.sources.find((s) => s.source === "Tesoro de EE.UU.")!;
    expect(st.ok).toBe(false);
    expect(st.asOf).toBe("2026-12-18");
    expect(st.staleSince).toBeTruthy();
    expect(out.snapshot.notices.some((n) => n.includes("Tesoro de EE.UU. no respondio"))).toBe(true);
    expect(out.snapshot.result!.eqFxToday).toBeCloseTo(2053.64, 1);
  });

  it("si falla una fuente y no hay snapshot previo, falla en vez de inventar", async () => {
    const store = await tmpStore();
    const { fetchers } = makeFetchers({ quotes: async () => { throw new Error("boom"); } });
    await expect(runUpdate({ store, fetchers, now: NOW })).rejects.toThrow(/dolarapi: boom/);
    expect(await store.getText("snapshots/latest.json")).toBeNull();
  });

  it("rechaza una edicion nueva del REM invalida y conserva la anterior", async () => {
    const store = await tmpStore();
    await runUpdate({ store, fetchers: makeFetchers().fetchers, now: NOW, executionId: "exec-1" });
    const html = txt("rem-page.html").replace(/tablas-2026-11\.xlsx/g, "tablas-2026-12.xlsx");
    const bad = makeFetchers({
      remPage: async () => ({ html }),
      remDownload: async () => { throw new Error("XLSX corrupto"); },
    });
    const out = await runUpdate({ store, fetchers: bad.fetchers, now: new Date(NOW.getTime() + 3_600_000), executionId: "exec-2" });
    expect(out.snapshot.rem.editionYm).toBe("2026-11");
    expect(out.newRem).toBe(false);
    expect(out.snapshot.sources.find((s) => s.source === "BCRA REM")!.ok).toBe(false);
  });

  it("horizonte vencido: guarda el snapshot sin resultado y con aviso", async () => {
    const store = await tmpStore();
    const out = await runUpdate({
      store,
      fetchers: makeFetchers().fetchers,
      now: NOW,
      params: { ...PARAMS, horizon: "2026-11", horizonDate: "2026-11-30" },
    });
    expect(out.snapshot.horizonExpired).toBe(true);
    expect(out.snapshot.result).toBeNull();
    expect(out.snapshot.notices.join(" ")).toMatch(/Horizonte vencido/);
  });
});

describe("tiempos", () => {
  it("usa la fecha de Buenos Aires para pedir datos al BCRA", async () => {
    const store = await tmpStore();
    const { fetchers } = makeFetchers();
    const spy = vi.spyOn(fetchers, "bcraSeries");
    await runUpdate({ store, fetchers, now: new Date("2026-12-19T01:30:00Z") });
    expect(spy.mock.calls[0][2]).toBe("2026-12-18"); // 22:30 del 18 en Buenos Aires
  });
});
