/**
 * Corre una actualizacion completa contra las fuentes reales y guarda el resultado en
 * `.data/` (o en Vercel Blob si hay credenciales). Uso: npm run update:local
 */
import { getStore } from "../lib/store";
import { runUpdate } from "../lib/snapshot";

async function main() {
  const store = await getStore();
  const out = await runUpdate({ store, executionId: `manual-${Date.now()}` });
  const s = out.snapshot;
  console.log(`almacen: ${store.kind} | estado: ${out.status} | REM nuevo: ${out.newRem}`);
  console.log(`valuacion: ${s.valuationDate} | REM: ${s.rem.editionYm} (publicado ${s.rem.publishedDate})`);
  if (s.result) {
    console.log(`E_eq(2027-12) = ${s.result.eqFxHorizon.toFixed(2)} | E_eq(hoy) = ${s.result.eqFxToday.toFixed(2)}`);
  }
  for (const c of s.comparison) console.log(`  ${c.label}: ${c.price} (${c.asOf}) brecha ${(c.gap * 100).toFixed(1)}%`);
  for (const n of s.notices) console.log(`AVISO: ${n}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
