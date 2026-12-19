import { describe, expect, it } from "vitest";
import { BCRA, PARAMS } from "../config";
import { fetchDolarApi } from "./sources/dolar";
import { fetchMethodology, fetchSeries, verifyVariable } from "./sources/bcra";
import { fetchRemLatest } from "./sources/rem";
import { fetchTreasuryCurve } from "./sources/treasury";
import { validateEdition } from "./sources/rem";

// Pruebas contra los servicios reales. Solo corren con: RUN_LIVE=1 npm test
describe.skipIf(!process.env.RUN_LIVE)("fuentes reales", () => {
  it("los seis ids del BCRA siguen siendo las variables esperadas", async () => {
    for (const spec of Object.values(BCRA.series)) await verifyVariable(spec);
  });
  it("trae la serie 5 desde julio 2019 y el ancla coincide con 42,54", async () => {
    const { obs } = await fetchSeries(5, "2019-07-01", "2019-07-31");
    expect(obs).toHaveLength(21);
    const mean = obs.reduce((s, o) => s + o.value, 0) / obs.length;
    expect(mean).toBeCloseTo(PARAMS.anchorFx, 2);
  });
  it("trae la metodologia de la serie 109", async () => {
    expect(await fetchMethodology(109)).toMatch(/cajas de ahorro/i);
  });
  it("lee el REM vigente de la pagina y lo valida", async () => {
    const rem = await fetchRemLatest();
    validateEdition(rem.median.edition, 2027);
    expect(rem.links.publishedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }, 120_000);
  it("trae la curva del Tesoro y las cotizaciones", async () => {
    const t = await fetchTreasuryCurve("2026-12-18");
    expect(t.curve.curve["1 Yr"]).toBe(4.74);
    const q = await fetchDolarApi();
    expect(q.quotes.contadoconliqui.venta).toBeGreaterThan(0);
  });
});
