/**
 * Boundary tests for issue #712: CustomLinksManager short links are wired to
 * the live same-origin /api/custom-links/* endpoints backed by Upstash Redis.
 *
 * - Client lib: every operation hits its same-origin endpoint; a 503
 *   REDIS_NOT_CONFIGURED propagates as a typed error carrying the missing
 *   env-var names + setup guidance; failures never fall back to the session
 *   cache.
 * - API routes: with a mocked Redis client, resolve increments the atomic
 *   click counter, list merges the authoritative counter, delete removes the
 *   counter key; with no Redis env vars, all five routes answer a distinct
 *   503 instead of throwing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Keypair } from "@stellar/stellar-sdk";
import {
  CustomLinksApiError,
  checkSlugAvailabilityRemote,
  createCustomShortLink,
  deleteCustomShortLink,
  fetchAllCustomLinks,
  fetchCustomLinkBySlug,
  getCustomLinkBySlug,
  resetCustomLinksStore,
  saveCustomLinks,
} from "../lib/customLinks";
import type { CustomShortLink } from "../types/affiliateLink";
import {
  _resetRedisClient,
  _setRedisClientForTesting,
  clickKey,
  slugKey,
} from "../../api/_lib/redis";
import availabilityHandler from "../../api/custom-links/availability";
import deleteHandler from "../../api/custom-links/delete";
import listHandler from "../../api/custom-links/list";
import registerHandler from "../../api/custom-links/register";
import resolveHandler from "../../api/custom-links/resolve";

const wallet = Keypair.random().publicKey();

const sampleLink: CustomShortLink = {
  id: "csl_test",
  slug: "tech-deals",
  affiliateWallet: wallet,
  walletFingerprint: "wf_test",
  campaignId: "1",
  campaignName: "Campaign #1",
  destinationUrl: "https://merchant.example/product",
  trackingParams: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  clickCount: 3,
};

const CONFIG_BODY = {
  error:
    "Redis store is not configured: missing required environment variable(s) " +
    "UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN. Set UPSTASH_REDIS_REST_URL " +
    "and UPSTASH_REDIS_REST_TOKEN in the Vercel project environment variables " +
    "(or .env.local for local development) — connect an Upstash Redis database " +
    "from the Vercel Marketplace (Integrations -> Storage -> Upstash Redis) — " +
    "then redeploy.",
  code: "REDIS_NOT_CONFIGURED",
  missingEnvVars: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
  guidance:
    "Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in the Vercel " +
    "project environment variables (or .env.local for local development) — " +
    "connect an Upstash Redis database from the Vercel Marketplace " +
    "(Integrations -> Storage -> Upstash Redis) — then redeploy.",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("custom-links client lib -> live same-origin API (#712)", () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetCustomLinksStore();
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetCustomLinksStore();
  });

  it("list hits GET /api/custom-links/list?wallet= and returns the live list (even empty)", async () => {
    saveCustomLinks([sampleLink]);
    fetchMock.mockResolvedValue(jsonResponse([]));

    await expect(fetchAllCustomLinks(wallet)).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/custom-links/list?wallet=${encodeURIComponent(wallet)}`,
      undefined,
    );
  });

  it("availability hits GET /api/custom-links/availability?slug=", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ slug: "fresh-slug", available: true }));

    const result = await checkSlugAvailabilityRemote("Fresh-Slug");
    expect(result.isAvailable).toBe(true);
    expect(result.normalizedSlug).toBe("fresh-slug");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/custom-links/availability?slug=fresh-slug",
      undefined,
    );
  });

  it("resolve hits GET /api/custom-links/resolve?slug= and returns the server-counted link", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ...sampleLink, clickCount: 4 }));

    const link = await fetchCustomLinkBySlug("tech-deals");
    expect(link?.clickCount).toBe(4);
    expect(fetchMock).toHaveBeenCalledWith("/api/custom-links/resolve?slug=tech-deals", undefined);
  });

  it("register POSTs to /api/custom-links/register and delete DELETEs /api/custom-links/delete", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(sampleLink, 201));
    const created = await createCustomShortLink({
      slug: "tech-deals",
      affiliateWallet: wallet,
      campaignId: "1",
      destinationUrl: "https://merchant.example/product",
    });
    expect(created.slug).toBe("tech-deals");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/custom-links/register");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });

    fetchMock.mockResolvedValueOnce(jsonResponse({ deleted: true, slug: "tech-deals" }));
    await expect(deleteCustomShortLink("tech-deals", wallet)).resolves.toBe(true);
    expect(fetchMock.mock.calls[1][0]).toBe(
      `/api/custom-links/delete?slug=tech-deals&wallet=${encodeURIComponent(wallet)}`,
    );
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "DELETE" });
  });

  it.each([
    ["list", () => fetchAllCustomLinks(wallet)],
    ["resolve", () => fetchCustomLinkBySlug("tech-deals")],
    ["availability", () => checkSlugAvailabilityRemote("tech-deals")],
    [
      "register",
      () =>
        createCustomShortLink({
          slug: "tech-deals",
          affiliateWallet: wallet,
          campaignId: "1",
          destinationUrl: "https://merchant.example/product",
        }),
    ],
    ["delete", () => deleteCustomShortLink("tech-deals", wallet)],
  ])(
    "%s propagates the 503 Redis-config error with env-var names and guidance",
    async (_op, run) => {
      // A cached copy exists: it must NOT be served as a fallback.
      saveCustomLinks([sampleLink]);
      fetchMock.mockResolvedValue(jsonResponse(CONFIG_BODY, 503));

      const err = await run().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CustomLinksApiError);
      const apiErr = err as CustomLinksApiError;
      expect(apiErr.status).toBe(503);
      expect(apiErr.code).toBe("REDIS_NOT_CONFIGURED");
      expect(apiErr.isConfigError).toBe(true);
      expect(apiErr.missingEnvVars).toEqual(["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]);
      expect(apiErr.message).toContain("UPSTASH_REDIS_REST_URL");
      expect(apiErr.message).toContain("UPSTASH_REDIS_REST_TOKEN");
      expect(apiErr.message).toContain(".env.local");
    },
  );

  it("resolve network failure throws instead of returning the cached link (click would be lost)", async () => {
    saveCustomLinks([sampleLink]);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const err = await fetchCustomLinkBySlug("tech-deals").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CustomLinksApiError);
    expect((err as CustomLinksApiError).status).toBe(0);
    // Cache is untouched but was not served as the resolve result.
    expect(getCustomLinkBySlug("tech-deals")?.clickCount).toBe(3);
  });

  it("list failure throws the parsed server error instead of a bare status", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Redis exploded" }, 500));
    await expect(fetchAllCustomLinks(wallet)).rejects.toThrow("Redis exploded");
  });
});

// ---------------------------------------------------------------------------
// API routes with a mocked Redis client
// ---------------------------------------------------------------------------

interface ResponseState {
  status: number;
  body: unknown;
}

function createResponse(): { res: VercelResponse; state: ResponseState } {
  const state: ResponseState = { status: 0, body: undefined };
  const res = {
    setHeader: vi.fn(() => res),
    status: vi.fn((status: number) => {
      state.status = status;
      return res;
    }),
    json: vi.fn((body: unknown) => {
      state.body = body;
      return res;
    }),
  };
  return { res: res as unknown as VercelResponse, state };
}

function createRequest(
  method: string,
  options: { body?: unknown; query?: Record<string, string> } = {},
): VercelRequest {
  return {
    method,
    body: options.body,
    headers: {},
    query: options.query ?? {},
  } as unknown as VercelRequest;
}

/** Minimal in-memory stand-in for the Upstash Redis REST client. */
function createFakeRedis() {
  const kv = new Map<string, unknown>();
  const sets = new Map<string, Set<string>>();
  return {
    kv,
    sets,
    get: vi.fn(async (key: string) => kv.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown, opts?: { nx?: boolean }) => {
      if (opts?.nx && kv.has(key)) return null;
      kv.set(key, value);
      return "OK";
    }),
    del: vi.fn(async (key: string) => (kv.delete(key) ? 1 : 0)),
    exists: vi.fn(async (key: string) => (kv.has(key) ? 1 : 0)),
    incr: vi.fn(async (key: string) => {
      const next = (typeof kv.get(key) === "number" ? (kv.get(key) as number) : 0) + 1;
      kv.set(key, next);
      return next;
    }),
    sadd: vi.fn(async (key: string, member: string) => {
      const set = sets.get(key) ?? new Set<string>();
      set.add(member);
      sets.set(key, set);
      return 1;
    }),
    srem: vi.fn(async (key: string, member: string) => {
      sets.get(key)?.delete(member);
      return 1;
    }),
    smembers: vi.fn(async (key: string) => [...(sets.get(key) ?? [])]),
  };
}

describe("custom-links API routes with mocked Redis (#712)", () => {
  let redis: ReturnType<typeof createFakeRedis>;

  beforeEach(() => {
    redis = createFakeRedis();
    _setRedisClientForTesting(redis as never);
  });

  afterEach(() => {
    _resetRedisClient();
  });

  it("register stores the slug (SET NX) and indexes it under the wallet; duplicate is 409", async () => {
    const body = {
      slug: "tech-deals",
      affiliateWallet: wallet,
      walletFingerprint: "wf_test",
      campaignId: "1",
      destinationUrl: "https://merchant.example/product",
    };
    const first = createResponse();
    await registerHandler(createRequest("POST", { body }), first.res);
    expect(first.state.status).toBe(201);
    expect(redis.kv.has(slugKey("tech-deals"))).toBe(true);

    const second = createResponse();
    await registerHandler(createRequest("POST", { body }), second.res);
    expect(second.state.status).toBe(409);
  });

  it("availability reports taken vs free slugs without touching the click counter", async () => {
    redis.kv.set(slugKey("tech-deals"), sampleLink);

    const taken = createResponse();
    await availabilityHandler(createRequest("GET", { query: { slug: "tech-deals" } }), taken.res);
    expect(taken.state).toEqual({
      status: 200,
      body: { slug: "tech-deals", available: false },
    });

    const free = createResponse();
    await availabilityHandler(createRequest("GET", { query: { slug: "fresh" } }), free.res);
    expect(free.state.body).toEqual({ slug: "fresh", available: true });
    expect(redis.incr).not.toHaveBeenCalled();
  });

  it("resolve increments the atomic click counter on every call", async () => {
    redis.kv.set(slugKey("tech-deals"), sampleLink);
    redis.kv.set(clickKey("tech-deals"), 3);

    const first = createResponse();
    await resolveHandler(createRequest("GET", { query: { slug: "tech-deals" } }), first.res);
    expect(first.state.status).toBe(200);
    expect((first.state.body as CustomShortLink).clickCount).toBe(4);

    const second = createResponse();
    await resolveHandler(createRequest("GET", { query: { slug: "tech-deals" } }), second.res);
    expect((second.state.body as CustomShortLink).clickCount).toBe(5);
    expect(redis.kv.get(clickKey("tech-deals"))).toBe(5);
  });

  it("list merges the authoritative click counter over a lagging record", async () => {
    redis.kv.set(slugKey("tech-deals"), { ...sampleLink, clickCount: 3 });
    redis.kv.set(clickKey("tech-deals"), 9);
    redis.sets.set(`sl:wallet:${wallet}`, new Set(["tech-deals"]));

    const { res, state } = createResponse();
    await listHandler(createRequest("GET", { query: { wallet } }), res);
    expect(state.status).toBe(200);
    const links = state.body as CustomShortLink[];
    expect(links).toHaveLength(1);
    expect(links[0].clickCount).toBe(9);
  });

  it("delete removes the record, the click counter, and the wallet index entry", async () => {
    redis.kv.set(slugKey("tech-deals"), sampleLink);
    redis.kv.set(clickKey("tech-deals"), 9);
    redis.sets.set(`sl:wallet:${wallet}`, new Set(["tech-deals"]));

    const { res, state } = createResponse();
    await deleteHandler(createRequest("DELETE", { query: { slug: "tech-deals", wallet } }), res);
    expect(state.status).toBe(200);
    expect(redis.kv.has(slugKey("tech-deals"))).toBe(false);
    expect(redis.kv.has(clickKey("tech-deals"))).toBe(false);
    expect(redis.sets.get(`sl:wallet:${wallet}`)?.size).toBe(0);
  });
});

describe("custom-links API routes without Redis configuration (#712)", () => {
  const savedEnv = {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  };

  beforeEach(() => {
    _resetRedisClient();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });

  afterEach(() => {
    _resetRedisClient();
    if (savedEnv.url !== undefined) process.env.UPSTASH_REDIS_REST_URL = savedEnv.url;
    if (savedEnv.token !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = savedEnv.token;
  });

  it.each([
    [
      "availability",
      (res: VercelResponse) =>
        availabilityHandler(createRequest("GET", { query: { slug: "tech-deals" } }), res),
    ],
    [
      "list",
      (res: VercelResponse) => listHandler(createRequest("GET", { query: { wallet } }), res),
    ],
    [
      "resolve",
      (res: VercelResponse) =>
        resolveHandler(createRequest("GET", { query: { slug: "tech-deals" } }), res),
    ],
    [
      "delete",
      (res: VercelResponse) =>
        deleteHandler(createRequest("DELETE", { query: { slug: "tech-deals", wallet } }), res),
    ],
    [
      "register",
      (res: VercelResponse) =>
        registerHandler(
          createRequest("POST", {
            body: {
              slug: "tech-deals",
              affiliateWallet: wallet,
              campaignId: "1",
              destinationUrl: "https://merchant.example/product",
            },
          }),
          res,
        ),
    ],
  ])(
    "%s answers 503 REDIS_NOT_CONFIGURED with guidance instead of throwing",
    async (_name, run) => {
      const { res, state } = createResponse();
      await run(res);
      expect(state.status).toBe(503);
      const body = state.body as {
        error: string;
        code: string;
        missingEnvVars: string[];
        guidance: string;
      };
      expect(body.code).toBe("REDIS_NOT_CONFIGURED");
      expect(body.missingEnvVars).toEqual(["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]);
      expect(body.error).toContain("UPSTASH_REDIS_REST_URL");
      expect(body.guidance).toContain("UPSTASH_REDIS_REST_TOKEN");
      expect(body.guidance).toContain(".env.local");
    },
  );
});
