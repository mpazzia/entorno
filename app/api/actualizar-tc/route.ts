import { handleSchedule } from "@vercel/schedules";
import { revalidateTag } from "next/cache";
import { SNAPSHOT_TAG } from "@/lib/latest";
import { runUpdate } from "@/lib/snapshot";
import { getStore } from "@/lib/store";

export const maxDuration = 300;

/**
 * Tarea programada `actualizar-tc` (ver vercel.json). Es una funcion privada: no tiene URL
 * publica, solo la invoca el programador de Vercel. En cada corrida lee el REM, trae datos
 * nuevos, recalcula y guarda snapshots/latest.json. Es idempotente por `executionId`.
 */
export const POST = handleSchedule(async (meta) => {
  const store = await getStore();
  const out = await runUpdate({ store, executionId: meta.executionId });
  if (out.status === "updated") revalidateTag(SNAPSHOT_TAG, { expire: 0 });
  console.log(
    JSON.stringify({
      schedule: meta.name,
      executionId: meta.executionId,
      scheduledAt: meta.scheduledAt.toISOString(),
      status: out.status,
      newRem: out.newRem,
      remEdition: out.snapshot.rem.editionYm,
      valuationDate: out.snapshot.valuationDate,
      staleSources: out.snapshot.sources.filter((s) => !s.ok).map((s) => s.source),
    }),
  );
});
