import { cacheLife, cacheTag } from "next/cache";
import { getStore, hasBlobCredentials } from "@/lib/store";
import { readLatest, type Snapshot } from "@/lib/snapshot";

export const SNAPSHOT_TAG = "snapshot";

/**
 * Lee el ultimo snapshot guardado. La pagina nunca llama a las fuentes: solo lee esto.
 * Queda en cache hasta que la tarea programada invalide la etiqueta (o pasen unas horas).
 */
export async function getSnapshot(): Promise<Snapshot | null> {
  "use cache";
  cacheTag(SNAPSHOT_TAG);
  cacheLife("hours");
  // En Vercel sin store conectado (p. ej. el primer build) no hay nada que leer todavia.
  if (process.env.VERCEL && !hasBlobCredentials()) return null;
  try {
    return await readLatest(await getStore());
  } catch (e) {
    // Durante el build una falla de lectura no debe tirar el deploy: la pagina se regenera al primer pedido.
    if (process.env.NEXT_PHASE === "phase-production-build") {
      console.warn("No se pudo leer el snapshot durante el build:", e instanceof Error ? e.message : e);
      return null;
    }
    throw e;
  }
}
