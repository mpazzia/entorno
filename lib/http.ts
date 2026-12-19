/** Cliente HTTP con timeout y reintentos con espera creciente. */

export interface FetchOptions {
  timeoutMs?: number;
  retries?: number;
  baseDelayMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class HttpError extends Error {
  constructor(public url: string, public status: number, message?: string) {
    super(message ?? `HTTP ${status} en ${url}`);
    this.name = "HttpError";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function retryable(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * GET con timeout por intento y hasta `retries` reintentos (errores de red, 408, 425,
 * 429 y 5xx) con espera exponencial: baseDelayMs x 2^intento. Un 4xx distinto lanza HttpError.
 */
export async function fetchWithRetry(url: string, opts: FetchOptions = {}): Promise<Response> {
  const { timeoutMs = 20_000, retries = 3, baseDelayMs = 500, headers, fetchImpl = fetch, sleep = defaultSleep } = opts;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
      if (res.ok) return res;
      if (!retryable(res.status)) throw new HttpError(url, res.status);
      lastError = new HttpError(url, res.status);
    } catch (e) {
      if (e instanceof HttpError && !retryable(e.status)) throw e;
      lastError = e;
    }
    if (attempt < retries) await sleep(baseDelayMs * 2 ** attempt);
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchText(url: string, opts?: FetchOptions): Promise<string> {
  return (await fetchWithRetry(url, opts)).text();
}

export async function fetchJson(url: string, opts?: FetchOptions): Promise<unknown> {
  return (await fetchWithRetry(url, opts)).json();
}

export async function fetchBuffer(url: string, opts?: FetchOptions): Promise<Buffer> {
  return Buffer.from(await (await fetchWithRetry(url, opts)).arrayBuffer());
}
