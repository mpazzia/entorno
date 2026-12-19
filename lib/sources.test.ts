import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HttpError, fetchWithRetry } from "./http";
import { fetchSeries, inflationByMonth, mergeSeries, verifyVariable, BcraIdMismatchError } from "./sources/bcra";
import { parseDolarApi } from "./sources/dolar";
import { monthFromRef, parseRemHistorico, parseRemPage, parseRemTablas, validateEdition } from "./sources/rem";
import { parseTreasuryCsv, parseTreasuryXml, pickCurve } from "./sources/treasury";
import { tem } from "./model";

const FX = path.resolve(import.meta.dirname, "../fixtures");
const file = (n: string) => readFileSync(path.join(FX, n));
const text = (n: string) => file(n).toString("utf8");

describe("REM: tablas mensuales de noviembre 2026 (mediana)", () => {
  const { edition, editionYm, warnings } = parseRemTablas(file("rem-tablas-2026-11.xlsx"), "median");

  it("lee la edicion y no produce advertencias", () => {
    expect(editionYm).toBe("2026-11");
    expect(warnings).toEqual([]);
  });
  it("reproduce los valores de control de la seccion 3.2", () => {
    expect(edition.inflationMonthly["2026-11"]).toBe(1.8);
    expect(edition.tamarPoints.find((p) => p.ym === "2026-12")!.tna).toBe(24);
    expect(edition.tamarPoints.find((p) => p.ym === "2027-12")!.tna).toBe(22.45);
    // el informe redondea 22,45 a 22,5; el archivo trae 22,45
    expect(Math.abs(edition.tamarPoints.find((p) => p.ym === "2027-12")!.tna - 22.5)).toBeLessThan(0.0501);
    expect(edition.fxMonthly!["2026-12"]).toBe(1616);
    expect(edition.fxMonthly!["2027-12"]).toBeCloseTo(2028.415, 3);
    expect(edition.fxAnnual![2027]).toBeCloseTo(2028.415, 3);
  });
  it("lee inflacion mensual, anual y los puntos de TAMAR, incluido nov-27", () => {
    expect(Object.keys(edition.inflationMonthly)).toEqual([
      "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05",
    ]);
    expect(edition.inflationAnnual[2026]).toBe(31.08);
    expect(edition.inflationAnnual[2027]).toBe(23.21);
    expect(edition.inflationAnnual[2028]).toBe(17.05);
    expect(edition.tamarPoints.map((p) => p.ym)).toEqual([
      "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-11", "2027-12",
    ]);
    expect(edition.tamarPoints.find((p) => p.ym === "2027-11")!.tna).toBe(26);
  });
  it("la TEM de 24,0 y 22,5 TNA da 1,97 y 1,85", () => {
    expect(tem(24) * 100).toBeCloseTo(1.97, 2);
    expect(tem(22.5) * 100).toBeCloseTo(1.85, 2);
  });
  it("pasa la validacion para el horizonte 2027", () => {
    expect(() => validateEdition(edition, 2027)).not.toThrow();
  });
  it("no mezcla el IPC nucleo con el IPC nivel general", () => {
    // el nucleo de diciembre 2026 es 1,824 y el general 1,943
    expect(edition.inflationMonthly["2026-12"]).toBeCloseTo(1.9429, 3);
  });
});

describe("REM: Top 10 (promedio) ubica las columnas por rotulo", () => {
  const { edition } = parseRemTablas(file("rem-tablas-2026-11.xlsx"), "top10");
  it("usa la columna Promedio, que en esa hoja va antes que la Mediana", () => {
    expect(edition.inflationMonthly["2026-11"]).toBeCloseTo(1.83, 2); // promedio; la mediana es 1,8
    expect(edition.fxMonthly!["2026-12"]).toBeCloseTo(1611.545, 3);
  });
  it("informa lo que realmente publica: TAMAR sin punto dic-27 en esa hoja", () => {
    expect(edition.tamarPoints.some((p) => p.ym === "2027-12")).toBe(false);
    expect(edition.tamarPoints.some((p) => p.ym === "2027-11")).toBe(true);
  });
});

describe("REM: historico", () => {
  const med = parseRemHistorico(file("rem-historico.xlsx"), "median");
  const top = parseRemHistorico(file("rem-historico.xlsx"), "top10");

  it("la edicion 2026-11 coincide con la de las tablas mensuales", () => {
    const a = med.get("2026-11")!.edition;
    const b = parseRemTablas(file("rem-tablas-2026-11.xlsx"), "median").edition;
    expect(a.inflationMonthly).toEqual(b.inflationMonthly);
    expect(a.inflationAnnual).toEqual(b.inflationAnnual);
    expect(a.tamarPoints).toEqual(b.tamarPoints);
    expect(a.forecastDate).toBe("2026-11-30");
  });
  it("el Top 10 del historico coincide con el de las tablas mensuales", () => {
    const a = top.get("2026-11")!.edition;
    const b = parseRemTablas(file("rem-tablas-2026-11.xlsx"), "top10").edition;
    expect(a.inflationMonthly).toEqual(b.inflationMonthly);
    expect(a.tamarPoints).toEqual(b.tamarPoints);
  });
  it("la TAMAR aparece desde la edicion de diciembre 2024", () => {
    const withTamar = [...med.entries()].filter(([, v]) => v.edition.tamarPoints.length > 0).map(([k]) => k);
    expect(withTamar[0]).toBe("2024-12");
    expect(withTamar.length).toBeGreaterThanOrEqual(24);
  });
});

describe("REM: pagina", () => {
  const links = parseRemPage(text("rem-page.html"));
  it("toma los links de la pagina en vez de armarlos por patron", () => {
    expect(links.tablasUrl).toBe(
      "https://www.bcra.gob.ar/archivos/Pdfs/PublicacionesEstadisticas/informes/relevamiento-expectativas-mercado-tablas-2026-11.xlsx",
    );
    expect(links.tablasEditionYm).toBe("2026-11");
    expect(links.historicoUrl).toMatch(/relevamiento-expectativas-mercado-historico\.xlsx$/);
  });
  it("lee la fecha de publicacion del texto del informe", () => {
    expect(links.publishedDate).toBe("2026-12-04");
  });
  it("lanza si no hay XLSX de tablas", () => {
    expect(() => parseRemPage("<html></html>")).toThrow(/tablas/);
  });
});

describe("REM: etiquetas de mes", () => {
  it("interpreta nov-27 y dic-26", () => {
    expect(monthFromRef("TNA; %; nov-27")).toBe("2027-11");
    expect(monthFromRef("var. % i.a.; dic-26")).toBe("2026-12");
    expect(monthFromRef("var. % mensual")).toBeNull();
  });
});

describe("Tesoro", () => {
  const fromXml = parseTreasuryXml(text("treasury-202612.xml"));
  const fromCsv = parseTreasuryCsv(text("treasury-2026.csv"));
  it("XML y CSV coinciden el 2026-12-18", () => {
    const a = pickCurve(fromXml, "2026-12-18")!;
    const b = pickCurve(fromCsv, "2026-12-18")!;
    expect(a.date).toBe("2026-12-18");
    expect(a.curve["1 Yr"]).toBe(4.74);
    expect(a.curve["2 Yr"]).toBe(4.81);
    for (const k of ["6 Mo", "1 Yr", "2 Yr", "10 Yr"]) expect(a.curve[k]).toBe(b.curve[k]);
  });
  it("sin dato en la fecha usa el ultimo anterior", () => {
    expect(pickCurve(fromXml, "2026-12-19")!.date).toBe("2026-12-18");
    expect(pickCurve(fromXml, "2000-01-01")).toBeUndefined();
  });
});

describe("dolarapi", () => {
  it("toma oficial, MEP, CCL y mayorista", () => {
    const q = parseDolarApi(JSON.parse(text("dolarapi-dolares.json")));
    expect(q.oficial.venta).toBe(1650);
    expect(q.bolsa.venta).toBe(1661.3);
    expect(q.contadoconliqui.venta).toBe(1748.2);
    expect(q.mayorista.venta).toBe(1625);
  });
  it("rechaza una casa faltante o un precio invalido", () => {
    expect(() => parseDolarApi([])).toThrow(/oficial/);
  });
});

describe("BCRA", () => {
  const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });
  const noSleep = async () => {};

  it("pagina de a 3000 y ordena ascendente", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      const offset = Number(new URL(url).searchParams.get("offset"));
      const detalle = offset === 0 ? [{ fecha: "2020-01-02", valor: 2 }, { fecha: "2020-01-01", valor: 1 }] : [{ fecha: "2020-01-03", valor: 3 }];
      return new Response(
        JSON.stringify({ metadata: { resultset: { count: 3001, offset, limit: 3000 } }, results: [{ idVariable: 5, detalle }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const { obs } = await fetchSeries(5, "2020-01-01", "2020-12-31", { fetchImpl, sleep: noSleep });
    expect(calls).toHaveLength(2);
    expect(obs.map((o) => o.date)).toEqual(["2020-01-01", "2020-01-02", "2020-01-03"]);
  });

  it("rechaza fechas duplicadas y series de otro id", async () => {
    const mk = (id: number, detalle: { fecha: string; valor: number }[]) =>
      ok({ metadata: { resultset: { count: 2, offset: 0, limit: 3000 } }, results: [{ idVariable: id, detalle }] });
    await expect(
      fetchSeries(5, "a", "b", { fetchImpl: mk(5, [{ fecha: "2020-01-01", valor: 1 }, { fecha: "2020-01-01", valor: 2 }]) as unknown as typeof fetch }),
    ).rejects.toThrow(/duplicada/);
    await expect(
      fetchSeries(5, "a", "b", { fetchImpl: mk(6, [{ fecha: "2020-01-01", valor: 1 }]) as unknown as typeof fetch }),
    ).rejects.toThrow(/llego la 6/);
  });

  it("verifica id, categoria y descripcion contra el catalogo", async () => {
    const row = { idVariable: 109, descripcion: "M2 ", categoria: "Series.xlsm" };
    const fetchImpl = ok({ metadata: { resultset: { count: 1, offset: 0, limit: 1000 } }, results: [row] }) as unknown as typeof fetch;
    await expect(verifyVariable({ id: 109, categoria: "Series.xlsm", descripcion: "M2" }, { fetchImpl })).resolves.toBeTruthy();
    await expect(verifyVariable({ id: 109, categoria: "Principales Variables", descripcion: "M2" }, { fetchImpl })).rejects.toThrow(BcraIdMismatchError);
    await expect(verifyVariable({ id: 109, categoria: "Series.xlsm", descripcion: "Base monetaria" }, { fetchImpl })).rejects.toThrow(/descripcion/);
  });

  it("los ids reales del catalogo guardado cumplen la verificacion", () => {
    const cat = JSON.parse(text("monetarias-catalog.json")).results as { idVariable: number; categoria: string; descripcion: string }[];
    for (const [id, categoria] of [[71, "Series.xlsm"], [109, "Series.xlsm"], [5, "Principales Variables"], [27, "Principales Variables"], [44, "Principales Variables"], [15, "Principales Variables"]] as const) {
      const r = cat.find((x) => x.idVariable === id)!;
      expect(r.categoria).toBe(categoria);
    }
  });

  it("une series y arma la inflacion por mes", () => {
    const merged = mergeSeries(
      [{ date: "2026-01-01", value: 1 }, { date: "2026-01-02", value: 2 }],
      [{ date: "2026-01-02", value: 20 }, { date: "2026-01-03", value: 3 }],
    );
    expect(merged.map((o) => o.value)).toEqual([1, 20, 3]);
    expect(inflationByMonth([{ date: "2026-11-30", value: 1.5 }])).toEqual({ "2026-11": 1.5 });
  });
});

describe("HTTP", () => {
  const noSleep = async () => {};
  it("reintenta errores 5xx con espera creciente y termina bien", async () => {
    const waits: number[] = [];
    let n = 0;
    const fetchImpl = (async () => (++n < 3 ? new Response("x", { status: 503 }) : new Response("ok"))) as unknown as typeof fetch;
    const res = await fetchWithRetry("https://x.test", { fetchImpl, sleep: async (ms) => void waits.push(ms), baseDelayMs: 100 });
    expect(await res.text()).toBe("ok");
    expect(waits).toEqual([100, 200]);
  });
  it("no reintenta un 404", async () => {
    let n = 0;
    const fetchImpl = (async () => (++n, new Response("x", { status: 404 }))) as unknown as typeof fetch;
    await expect(fetchWithRetry("https://x.test", { fetchImpl, sleep: noSleep })).rejects.toThrow(HttpError);
    expect(n).toBe(1);
  });
  it("agota los reintentos ante errores de red", async () => {
    let n = 0;
    const fetchImpl = (async () => { n++; throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
    await expect(fetchWithRetry("https://x.test", { fetchImpl, sleep: noSleep, retries: 2 })).rejects.toThrow(/ECONNRESET/);
    expect(n).toBe(3);
  });
});
