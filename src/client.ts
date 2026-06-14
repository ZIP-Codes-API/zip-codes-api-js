/** Isomorphic client for the ZIP Codes API (browser + Node 18+, uses native fetch). */
import { APIError, errorFromResponse } from "./errors.js";

export interface ClientOptions {
  /** Your API key (`zc_live_...`, or the public demo key for demo codes only). */
  apiKey: string;
  /** API host. Defaults to https://api.zip-codes.com */
  baseUrl?: string;
  /** Per-request timeout in milliseconds (default 30000). */
  timeoutMs?: number;
  /** Retries on 429 / 5xx, honoring Retry-After (default 2). */
  maxRetries?: number;
  /** Override the fetch implementation (e.g. a polyfill). Defaults to global fetch. */
  fetch?: typeof fetch;
  /** Custom User-Agent (Node only; browsers ignore it). */
  userAgent?: string;
}

export interface Credits {
  used: number;
  remaining: number;
  breakdown?: Record<string, unknown>;
}
export interface Meta {
  request_id?: string;
  version?: string;
  timing_ms?: number;
  credits?: Credits;
  notices?: Array<{ code?: string; message?: string }>;
}
export interface Envelope<T = any> {
  success: boolean;
  request?: unknown;
  results?: T[];
  meta?: Meta;
  error?: { code?: string; message?: string; retryable?: boolean };
}

export type Include = string | readonly string[] | undefined;
/** Result objects are returned as-is from the API (hundreds of possible ACS fields). */
export type Result = Record<string, any>;

export interface RadiusOptions {
  /** Outer radius in miles, or "auto" / "auto-commute". */
  max?: number | string;
  /** Inner radius (donut hole) in miles. */
  min?: number;
  /** "centroid" (default) or "spatial" (boundary-accurate, coverage-weighted ACS). */
  mode?: "centroid" | "spatial";
  include?: Include;
  limit?: number;
  raw?: boolean;
}

export interface SuggestOptions {
  limit?: number;
  include?: Include;
  state?: string;
  country?: string;
  proximity?: string;
  raw?: boolean;
}

const DEFAULT_BASE_URL = "https://api.zip-codes.com";
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

function csv(include: Include): string | undefined {
  if (include == null) return undefined;
  return Array.isArray(include) ? include.join(",") : String(include);
}

function buildQuery(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class ZipCodesClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;
  /** The `meta` of the most recent successful response (includes `credits`). */
  lastMeta?: Meta;

  constructor(opts: ClientOptions) {
    if (!opts || !opts.apiKey) throw new Error("apiKey is required");
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 30000;
    this.maxRetries = opts.maxRetries ?? 2;
    const f = opts.fetch ?? globalThis.fetch;
    if (!f) {
      throw new Error("global fetch is unavailable; pass options.fetch (Node < 18 needs a polyfill)");
    }
    this.fetchImpl = f;
    this.userAgent = opts.userAgent ?? "zip-codes-api-js/0.1.0";
  }

  private backoff(attempt: number): number {
    return Math.min(500 * 2 ** attempt, 8000);
  }

  private async request<T = any>(
    method: string,
    path: string,
    init: { query?: Record<string, unknown>; body?: unknown } = {},
  ): Promise<Envelope<T>> {
    const url = this.baseUrl + path + (init.query ? buildQuery(init.query) : "");
    const headers: Record<string, string> = {
      "X-Api-Key": this.apiKey,
      Accept: "application/json",
    };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    // Node sets a fetch UA; browsers forbid setting User-Agent (it's silently dropped).
    if (typeof window === "undefined") headers["User-Agent"] = this.userAgent;

    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let resp: Response;
      try {
        resp = await this.fetchImpl(url, {
          method,
          headers,
          body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
          signal: controller.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        if (attempt < this.maxRetries) {
          await sleep(this.backoff(attempt));
          attempt++;
          continue;
        }
        throw new APIError(`request failed: ${(e as Error).message}`, { retryable: true });
      }
      clearTimeout(timer);

      let body: any = undefined;
      try {
        body = await resp.json();
      } catch {
        body = {};
      }

      const ok = resp.ok && body && (body.success === undefined || body.success === true);
      if (ok) {
        this.lastMeta = body.meta;
        return body as Envelope<T>;
      }

      if (RETRY_STATUS.has(resp.status) && attempt < this.maxRetries) {
        let wait = this.backoff(attempt);
        const ra = resp.headers.get("retry-after");
        if (resp.status === 429 && ra && !Number.isNaN(Number(ra))) {
          wait = Math.min(Number(ra) * 1000, 30000);
        }
        await sleep(wait);
        attempt++;
        continue;
      }

      throw errorFromResponse(resp.status, body, resp.headers);
    }
  }

  private one(env: Envelope): Result | null {
    return env.results && env.results.length ? env.results[0] : null;
  }
  private list(env: Envelope): Result[] {
    return env.results ?? [];
  }

  // ---- address & autocomplete (the web-dev workhorses) ----

  /** US address validation + standardization with ZIP+4. `result.matches` holds
   * candidate standardizations (more than one if ambiguous). 1 credit. */
  async address(address: string, opts: { include?: Include; raw?: boolean } = {}) {
    const env = await this.request("GET", "/v2/address", {
      query: { address, include: csv(opts.include) },
    });
    return opts.raw ? env : this.one(env);
  }

  /** Typo-tolerant autocomplete for ZIP/postal codes and places. `result.matches`
   * holds the suggestions — ideal for a debounced typeahead. */
  async suggest(q: string, opts: SuggestOptions = {}) {
    const env = await this.request("GET", "/v2/suggest", {
      query: {
        q,
        limit: opts.limit,
        include: csv(opts.include),
        state: opts.state,
        country: opts.country,
        proximity: opts.proximity,
      },
    });
    return opts.raw ? env : this.one(env);
  }

  // ---- postal lookups ----

  /** Lightweight lookup: city, state, county, coordinates, type. */
  async quickZip(code: string, opts: { include?: Include; raw?: boolean } = {}) {
    const env = await this.request("GET", "/v2/quick-zip", {
      query: { code, include: csv(opts.include) },
    });
    return opts.raw ? env : this.one(env);
  }

  /** Full lookup with optional enrichments (ACS demographics, districts, timezone...). */
  async zip(code: string, opts: { include?: Include; raw?: boolean } = {}) {
    const env = await this.request("GET", "/v2/zip", {
      query: { code, include: csv(opts.include) },
    });
    return opts.raw ? env : this.one(env);
  }

  /** Distance between two ZIP/ZIP+4/FSA/postal codes or `lat,lon` points. */
  async distance(from: string, to: string, opts: { raw?: boolean } = {}) {
    const env = await this.request("GET", "/v2/distance", { query: { from, to } });
    return opts.raw ? env : this.one(env);
  }

  /** Postal codes within a radius. In `mode: "spatial"` the ACS aggregate in
   * `result.stats` is coverage-weighted by each ZIP's `pct_inside`. */
  async radius(code: string, opts: RadiusOptions = {}) {
    const env = await this.request("GET", "/v2/radius", {
      query: {
        code,
        max: opts.max,
        min: opts.min,
        mode: opts.mode,
        include: csv(opts.include),
        limit: opts.limit,
      },
    });
    return opts.raw ? env : this.one(env);
  }

  // ---- batch (requires a paid subscription key) ----

  private async batch(path: string, items: Array<string | Record<string, unknown>>, include: Include, raw?: boolean) {
    const payload: Record<string, unknown> = {
      items: items.map((it) => (typeof it === "string" ? { code: it } : it)),
    };
    const inc = csv(include);
    if (inc) payload.include = inc;
    const env = await this.request("POST", path, { body: payload });
    return raw ? env : this.list(env);
  }

  zipBatch(items: Array<string | Record<string, unknown>>, opts: { include?: Include; raw?: boolean } = {}) {
    return this.batch("/v2/zip/batch", items, opts.include, opts.raw);
  }
  quickZipBatch(items: Array<string | Record<string, unknown>>, opts: { include?: Include; raw?: boolean } = {}) {
    return this.batch("/v2/quick-zip/batch", items, opts.include, opts.raw);
  }
  radiusBatch(items: Array<string | Record<string, unknown>>, opts: { include?: Include; raw?: boolean } = {}) {
    return this.batch("/v2/radius/batch", items, opts.include, opts.raw);
  }
  distanceBatch(items: Array<Record<string, unknown>>, opts: { raw?: boolean } = {}) {
    return this.batch("/v2/distance/batch", items, undefined, opts.raw);
  }
}
