import { NuvionApiError, NuvionConnectionError, type Validation } from "./errors.js";
import type { ListParams, Page, Pagination } from "./types.js";

export const VERSION = "0.3.1";

/** Both environments issue keys that start with `nv_live_`, so the key cannot say which one it is for. */
export const HOSTS = {
  sandbox: "https://api.nuvion.dev",
  production: "https://api.nuvion.co",
} as const;

export type Environment = keyof typeof HOSTS;

export interface NuvionOptions {
  /** A secret key. A publishable key (`_pk_`) is refused before anything is sent. */
  apiKey: string;
  /** Required, with no default: `"sandbox"` or `"production"`. */
  environment: Environment;
  /** Pin an API version, such as `"2026-02-06"`. Without it, Nuvion uses its latest. */
  apiVersion?: string;
  /** Milliseconds to wait for each answer. Default 30000. */
  timeout?: number;
  /** How many times a read (GET) is tried again after a network failure, 408, 429 or 5xx. Default 2. Writes are never retried. */
  maxReadRetries?: number;
  /** The first wait between read retries, in milliseconds, doubled each time. Default 500. */
  retryDelay?: number;
  /** A fetch to use instead of the global one. */
  fetch?: typeof fetch;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: object;
  body?: object;
}

const PRINTABLE = /^[!-~]+$/;

export class NuvionClient {
  /** A private field: it is left out of console.log, util.inspect and JSON.stringify. */
  readonly #apiKey: string;
  readonly environment: Environment;
  readonly #baseUrl: string;
  readonly #apiVersion: string | undefined;
  readonly #timeout: number;
  readonly #maxReadRetries: number;
  readonly #retryDelay: number;
  readonly #fetch: typeof fetch;

  constructor(options: NuvionOptions) {
    const key: unknown = options?.apiKey;
    if (typeof key !== "string" || key === "") throw new TypeError("apiKey is required: a Nuvion secret key.");
    // Nuvion answers 401 to a publishable key; say why before sending it.
    if (key.includes("_pk_")) throw new TypeError("This is a publishable key. The Nuvion API needs a secret key.");
    // Spaces or line breaks would break the header, or add one of their own.
    if (!PRINTABLE.test(key)) throw new TypeError("apiKey has spaces or line breaks in it. Copy the key again.");
    const env: unknown = options.environment;
    if (typeof env !== "string" || !Object.hasOwn(HOSTS, env))
      throw new TypeError('environment is required: "sandbox" or "production".');
    if (options.apiVersion !== undefined && !PRINTABLE.test(options.apiVersion))
      throw new TypeError("apiVersion must be a date such as 2026-02-06.");
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") throw new TypeError("No fetch is available: use Node.js 20 or later, or pass one as fetch.");

    this.#apiKey = key;
    this.environment = env as Environment;
    this.#baseUrl = HOSTS[env as Environment];
    this.#apiVersion = options.apiVersion;
    this.#timeout = options.timeout ?? 30_000;
    this.#maxReadRetries = Math.max(0, Math.floor(options.maxReadRetries ?? 2));
    this.#retryDelay = Math.max(0, options.retryDelay ?? 500);
    this.#fetch = f;
  }

  /**
   * Sends a request and returns the response's `data`. Reads are retried on 408, 429, 5xx and network failures;
   * writes are sent once, because a retried write can move money twice or create a second record.
   */
  async request<T = unknown>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    method = method.toUpperCase();
    const { query, body } = options;
    if (body !== undefined) assertIntegerAmounts(body);

    let url = this.#baseUrl + path;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) params.append(k, String(v));
    const qs = params.toString();
    if (qs) url += "?" + qs;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: "application/json",
      "User-Agent": `nuvion-node/${VERSION}`,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.#apiVersion) headers["X-API-Version"] = this.#apiVersion;
    const payload = body === undefined ? undefined : JSON.stringify(body);

    const attempts = method === "GET" ? this.#maxReadRetries + 1 : 1;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await this.#fetch(url, {
          method,
          headers,
          body: payload,
          redirect: "error",
          signal: AbortSignal.timeout(this.#timeout),
        });
      } catch (e) {
        if (attempt < attempts) {
          await this.#pause(attempt, null);
          continue;
        }
        const why = (e as Error)?.name === "TimeoutError" ? "timed out" : "failed";
        throw new NuvionConnectionError(
          `${method} ${path} ${why} with no answer from Nuvion.` +
            (method === "GET" ? "" : " Nuvion may have acted: look the record up before sending it again."),
          { cause: e },
        );
      }

      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      if (retryable && attempt < attempts) {
        await res.body?.cancel();
        await this.#pause(attempt, res.headers.get("retry-after"));
        continue;
      }

      const text = await res.text();
      let json: any;
      try {
        json = text === "" ? undefined : JSON.parse(text);
      } catch {
        json = undefined;
      }
      const requestId = res.headers.get("x-request-id") ?? undefined;
      if (res.ok) {
        if (json === undefined || typeof json !== "object")
          throw new NuvionApiError(res.status, undefined, "Nuvion sent a response that is not JSON.", [], requestId);
        return json.data as T;
      }
      throw toError(res.status, json, requestId);
    }
  }

  /** What JSON.stringify shows: never the key. */
  toJSON() {
    return { environment: this.environment };
  }

  /** One page of a list. */
  async list<T>(path: string, query: object = {}): Promise<Page<T>> {
    return this.request<Page<T>>("GET", path, { query });
  }

  /** Every record of a list, page by page. Stop early with `break`. */
  async *paginate<T>(path: string, query: ListParams = {}): AsyncGenerator<T> {
    let q: ListParams = { ...query };
    for (;;) {
      const page = await this.list<T>(path, q);
      // The card lists name their records `cards` and `payments`, with `pagination` beside them.
      const other = page as Page<T> & { cards?: T[]; payments?: T[]; pagination?: Pagination };
      yield* other.data ?? other.cards ?? other.payments ?? [];
      const p = page.meta?.pagination ?? other.pagination;
      // has_next is the signal; a cursor alone is not.
      if (!p?.has_next || typeof p.next_cursor !== "string" || p.next_cursor === "") return;
      q = { ...q, cursor: p.next_cursor };
    }
  }

  /** @internal The wait before retry `attempt`, with backoff and jitter. */
  backoff(attempt: number): Promise<void> {
    return this.#pause(attempt, null);
  }

  #pause(attempt: number, retryAfter: string | null): Promise<void> {
    const seconds = Number(retryAfter);
    const ms =
      retryAfter !== null && retryAfter.trim() !== "" && Number.isFinite(seconds)
        ? Math.min(Math.max(seconds, 0), 30) * 1000
        : // Random jitter spreads out clients that failed at the same moment.
          this.#retryDelay * 2 ** (attempt - 1) * (0.5 + Math.random() / 2);
    return new Promise((r) => setTimeout(r, ms));
  }
}

function toError(status: number, json: any, requestId: string | undefined): NuvionApiError {
  const type = typeof json?.type === "string" ? json.type : undefined;
  let message = typeof json?.message === "string" ? json.message : `Nuvion returned HTTP ${status}.`;
  const validations: Validation[] = Array.isArray(json?.validations) ? json.validations : [];
  // Name the fields Nuvion objected to: that is what makes a refusal fixable.
  const fields = validations.flatMap((v) =>
    Object.entries(v && typeof v === "object" ? v : {}).map(
      ([field, d]: [string, any]) => `${field}: ${d?.message ?? d?.type ?? "invalid"}`,
    ),
  );
  if (fields.length) message += ` (${fields.join("; ")})`;
  return new NuvionApiError(status, type, message, validations, requestId);
}

/**
 * Amounts are integers in the smallest currency unit. A float would be rounded somewhere along the way, so it is
 * refused before anything is sent.
 */
function assertIntegerAmounts(value: unknown, path = ""): void {
  if (value === null || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value)) {
    const at = Array.isArray(value) ? `${path}[${k}]` : path ? `${path}.${k}` : k;
    if (v !== null && typeof v === "object") assertIntegerAmounts(v, at);
    else if (k.includes("amount") && v !== undefined && v !== null && !Number.isSafeInteger(v))
      throw new TypeError(`${at} must be an integer in the smallest currency unit (10000 is 100.00), not ${JSON.stringify(v)}.`);
  }
}

/** An id for a URL path: required, and encoded so it cannot change the path. */
export function id(value: string): string {
  if (typeof value !== "string" || value === "") throw new TypeError("An id is required.");
  return encodeURIComponent(value);
}
