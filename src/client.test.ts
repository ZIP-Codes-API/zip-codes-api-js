import { describe, it, expect } from "vitest";
import {
  ZipCodesClient,
  ValidationError,
  AuthenticationError,
  RateLimitError,
  NotFoundError,
} from "./index.js";

interface Canned {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

function fakeFetch(responses: Canned[]) {
  const queue = [...responses];
  const calls: Array<{ url: string; init: any }> = [];
  const fn = (async (url: string, init: any) => {
    calls.push({ url, init });
    const r = queue.shift()!;
    return {
      ok: r.status < 400,
      status: r.status,
      headers: new Headers(r.headers ?? {}),
      json: async () => r.body,
    } as unknown as Response;
  }) as unknown as typeof fetch & { calls: typeof calls };
  (fn as any).calls = calls;
  return fn as typeof fetch & { calls: typeof calls };
}

function makeClient(responses: Canned[]) {
  const f = fakeFetch(responses);
  const client = new ZipCodesClient({ apiKey: "zc_test_key", fetch: f, maxRetries: 2 });
  return { client, fetch: f };
}

describe("ZipCodesClient", () => {
  it("requires an apiKey", () => {
    expect(() => new ZipCodesClient({ apiKey: "" })).toThrow(/apiKey/);
  });

  it("zip() returns the first result, normalizes include, sets lastMeta", async () => {
    const { client, fetch } = makeClient([
      { status: 200, body: { success: true, results: [{ code: "90210", city: "Beverly Hills" }], meta: { credits: { used: 1, remaining: 9 } } } },
    ]);
    const rec: any = await client.zip("90210", { include: ["acs_demographic", "timezone"] });
    expect(rec.city).toBe("Beverly Hills");
    expect(client.lastMeta?.credits?.used).toBe(1);
    expect(fetch.calls[0].url).toContain("include=acs_demographic%2Ctimezone");
    expect(fetch.calls[0].url).not.toContain("min=");
  });

  it("raw returns the whole envelope", async () => {
    const { client } = makeClient([
      { status: 200, body: { success: true, results: [{ code: "90210" }], meta: { credits: { used: 2 } } } },
    ]);
    const env: any = await client.zip("90210", { raw: true });
    expect(env.meta.credits.used).toBe(2);
  });

  it("suggest() exposes matches", async () => {
    const { client, fetch } = makeClient([
      { status: 200, body: { success: true, results: [{ total_matched: 2, matches: [{ name: "90210" }, { name: "90211" }] }], meta: {} } },
    ]);
    const res: any = await client.suggest("9021", { limit: 5 });
    expect(res.matches).toHaveLength(2);
    expect(fetch.calls[0].url).toContain("/v2/suggest");
    expect(fetch.calls[0].url).toContain("limit=5");
  });

  it("address() validates and standardizes", async () => {
    const { client, fetch } = makeClient([
      { status: 200, body: { success: true, results: [{ matches: [{ zip4: "1234" }] }], meta: {} } },
    ]);
    const res: any = await client.address("200 N Spring St, Los Angeles, CA 90012");
    expect(res.matches[0].zip4).toBe("1234");
    expect(decodeURIComponent(fetch.calls[0].url)).toContain("/v2/address");
  });

  it("distance() maps from/to", async () => {
    const { client, fetch } = makeClient([
      { status: 200, body: { success: true, results: [{ distance: { miles: 2451 } }], meta: {} } },
    ]);
    const res: any = await client.distance("90210", "10001");
    expect(res.distance.miles).toBe(2451);
    expect(fetch.calls[0].url).toContain("from=90210");
    expect(fetch.calls[0].url).toContain("to=10001");
  });

  it("throws ValidationError on 400 with code/requestId", async () => {
    const { client } = makeClient([
      { status: 400, body: { success: false, error: { code: "VALIDATION_MISSING_PARAM", message: "Missing required parameter: code" }, meta: { request_id: "RID" } } },
    ]);
    const err = await client.zip("").catch((e) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err).toMatchObject({
      code: "VALIDATION_MISSING_PARAM",
      status: 400,
      requestId: "RID",
    });
  });

  it("throws AuthenticationError on 401 and NotFoundError on 404", async () => {
    const { client: c1 } = makeClient([{ status: 401, body: { success: false, error: { code: "AUTH_MISSING_KEY", message: "x" } } }]);
    await expect(c1.zip("90210")).rejects.toBeInstanceOf(AuthenticationError);
    const { client: c2 } = makeClient([{ status: 404, body: { success: false, error: { code: "NOT_FOUND", message: "x" } } }]);
    await expect(c2.zip("00000")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("retries 429 then succeeds, honoring Retry-After: 0", async () => {
    const { client, fetch } = makeClient([
      { status: 429, body: { success: false, error: { code: "RATE_LIMIT_MINUTE", message: "slow" } }, headers: { "retry-after": "0" } },
      { status: 200, body: { success: true, results: [{ code: "90210" }], meta: {} } },
    ]);
    const rec: any = await client.zip("90210");
    expect(rec.code).toBe("90210");
    expect(fetch.calls.length).toBe(2);
  });

  it("raises RateLimitError with retryAfter when exhausted", async () => {
    const rl: Canned = { status: 429, body: { success: false, error: { code: "RATE_LIMIT_MINUTE", message: "x" } }, headers: { "retry-after": "0" } };
    const { client } = makeClient([rl, rl, rl]);
    await expect(client.zip("90210")).rejects.toMatchObject({ name: "RateLimitError", retryAfter: 0 });
  });

  it("batch builds the items payload", async () => {
    const { client, fetch } = makeClient([
      { status: 200, body: { success: true, results: [{ code: "90210" }, { code: "10001" }], meta: {} } },
    ]);
    const out: any = await client.zipBatch(["90210", "10001"], { include: "timezone" });
    expect(out).toHaveLength(2);
    const sent = JSON.parse(fetch.calls[0].init.body);
    expect(sent.items).toEqual([{ code: "90210" }, { code: "10001" }]);
    expect(sent.include).toBe("timezone");
  });
});
