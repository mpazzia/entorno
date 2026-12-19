import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Almacenamiento de snapshots. En Vercel usa Vercel Blob en modo privado (solo lo leen
 * funciones del servidor). Sin credenciales de Blob usa archivos en `.data/` (solo local).
 */
export interface Store {
  readonly kind: "blob" | "fs";
  getText(pathname: string): Promise<string | null>;
  putText(pathname: string, body: string | Buffer, contentType: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export async function getJson<T>(store: Store, pathname: string): Promise<T | null> {
  const t = await store.getText(pathname);
  return t === null ? null : (JSON.parse(t) as T);
}

export async function putJson(store: Store, pathname: string, data: unknown): Promise<void> {
  await store.putText(pathname, JSON.stringify(data), "application/json");
}

export function createFsStore(root: string): Store {
  const abs = (p: string) => {
    const full = path.resolve(root, p);
    if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error(`Ruta fuera del almacen: ${p}`);
    return full;
  };
  const walk = async (dir: string, base: string): Promise<string[]> => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const e of entries) {
      const rel = path.posix.join(base, e.name);
      if (e.isDirectory()) out.push(...(await walk(path.join(dir, e.name), rel)));
      else out.push(rel);
    }
    return out;
  };
  return {
    kind: "fs",
    async getText(p) {
      try {
        return await readFile(abs(p), "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async putText(p, body) {
      const f = abs(p);
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(f, body);
    },
    async list(prefix) {
      return (await walk(path.resolve(root), "")).filter((p) => p.startsWith(prefix)).sort();
    },
  };
}

export async function createBlobStore(): Promise<Store> {
  const { put, get, list } = await import("@vercel/blob");
  return {
    kind: "blob",
    async getText(p) {
      const r = await get(p, { access: "private", useCache: false });
      if (!r || r.statusCode !== 200) return null;
      return new Response(r.stream).text();
    },
    async putText(p, body, contentType) {
      await put(p, body, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType });
    },
    async list(prefix) {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor });
        out.push(...page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out.sort();
    },
  };
}

/** true si hay un store de Blob conectado (OIDC con BLOB_STORE_ID o token de lectura y escritura). */
export function hasBlobCredentials(): boolean {
  return Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
}

/** Elige el almacen segun el entorno. Fuera de Vercel sin Blob usa `.data/`. */
export async function getStore(): Promise<Store> {
  if (hasBlobCredentials()) return createBlobStore();
  if (process.env.VERCEL) {
    throw new Error("Falta el almacen Blob: conecta un store al proyecto (BLOB_STORE_ID o BLOB_READ_WRITE_TOKEN)");
  }
  return createFsStore(path.resolve(process.cwd(), ".data"));
}
