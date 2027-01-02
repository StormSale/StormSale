import { describe, it, expect, vi, afterEach } from "vitest";
import { Account, SorobanDataBuilder } from "@stellar/stellar-sdk";
import {
  normalizeApiBase,
  postCampaignMetadata,
  fetchCampaignMetadata,
  fetchCampaignMetadataMap,
  mergeCampaignMetadata,
  parseCampaignMetadata,
  hashWebhookSecret,
  registerWebhook,
  dispatchWebhookViaBackend,
  parseBackendDispatchResult,
} from "../lib/api";
import { decodeSorobanContractError } from "../lib/stellar";
import {
  buildTTLTransaction,
  computeContractTTLInfo,
  extendContractInstanceTTL,
  simulateExtendContractTTL,
} from "../lib/contractTTL";
import {
  getRegisteredEndpoints,
  registerWebhookEndpoint,
  dispatchTestDummyPayload,
  resetWebhookEngineStore,
  clearWebhookDeliveries,
  saveWebhookEndpoint,
  retryDeliveryNow,
  getWebhookDeliveries,
} from "../lib/webhookEngine";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("#702 campaign metadata API", () => {
  it("normalises VITE_API_URL to exactly one /api segment", () => {
    expect(normalizeApiBase("http://localhost:3000")).toBe("http://localhost:3000/api");
    expect(normalizeApiBase("http://localhost:3000/api")).toBe("http://localhost:3000/api");
    expect(normalizeApiBase("http://localhost:3000/api/")).toBe("http://localhost:3000/api");
    expect(normalizeApiBase("")).toBe("/api");
    expect(normalizeApiBase(undefined)).toBe("/api");
  });

  it("POSTs metadata keyed by (campaignId, txHash) to /api/campaigns", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ campaignId: 42, name: "Summer Sale" }, 201));
    const saved = await postCampaignMetadata(
      {
        campaignId: 42,
        txHash: "abc123",
        name: "Summer Sale",
        description: "Desc",
        productUrl: "https://example.com/p",
        brand: "Acme",
        commissionTiers: {
          baseRatePercent: 10,
          tiers: [{ minSales: 100, ratePercent: 15 }],
          onChainMapping: [
            { minSales: 0, rateBasisPoints: 1000 },
            { minSales: 100, rateBasisPoints: 1500 },
          ],
        },
      },
      fetchFn as never,
      "http://localhost:3000/api",
    );
    expect(saved.name).toBe("Summer Sale");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:3000/api/campaigns");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      campaignId: 42,
      txHash: "abc123",
      name: "Summer Sale",
      description: "Desc",
      productUrl: "https://example.com/p",
      brand: "Acme",
      commissionTiers: {
        baseRatePercent: 10,
        tiers: [{ minSales: 100, ratePercent: 15 }],
        onChainMapping: [
          { minSales: 0, rateBasisPoints: 1000 },
          { minSales: 100, rateBasisPoints: 1500 },
        ],
      },
    });
  });

  it("throws on backend failure so callers can warn without recreating", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: "db down" }, 500));
    await expect(
      postCampaignMetadata(
        { campaignId: 1, txHash: "h", name: "N" },
        fetchFn as never,
        "http://x.test",
      ),
    ).rejects.toThrow("db down");
  });

  it("fetches and parses envelope + field variants; null when unavailable", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: { campaign_id: 7, title: "T", product_url: "https://e.com", brand_name: "B" },
      }),
    );
    await expect(fetchCampaignMetadata(7, fetchFn as never, "http://x.test")).resolves.toEqual({
      campaignId: 7,
      txHash: undefined,
      name: "T",
      description: undefined,
      productUrl: "https://e.com",
      brand: "B",
    });
    const missing = vi.fn(async () => jsonResponse({}, 404));
    await expect(fetchCampaignMetadata(7, missing as never, "http://x.test")).resolves.toBeNull();
    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(fetchCampaignMetadata(7, down as never, "http://x.test")).resolves.toBeNull();
  });

  it("builds a metadata map and merges with Campaign #<id> fallback", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith("/campaigns/1")
        ? jsonResponse({ campaignId: 1, name: "One", description: "First" })
        : jsonResponse({}, 404),
    );
    const map = await fetchCampaignMetadataMap([1, 2, 2], fetchFn as never, "http://x.test");
    expect(map.get(1)?.name).toBe("One");
    expect(map.has(2)).toBe(false);
    expect(mergeCampaignMetadata(1, map.get(1))).toEqual({
      name: "One",
      description: "First",
      productUrl: undefined,
      brand: undefined,
    });
    expect(mergeCampaignMetadata(2, map.get(2)).name).toBe("Campaign #2");
    expect(parseCampaignMetadata(null)).toBeNull();
  });
});

describe("#703 decoded Soroban errors", () => {
  it("decodes every code #1-#16 into human-readable text with recovery hints", () => {
    for (let code = 1; code <= 16; code++) {
      const message = decodeSorobanContractError(new Error(`HostError: Error(Contract, #${code})`));
      expect(message).not.toContain("HostError");
      expect(message).not.toContain("Error(Contract");
      expect(message.length).toBeGreaterThan(20);
    }
    expect(decodeSorobanContractError(new Error("Error(Contract, #10)"))).toContain(
      "Top Up Budget",
    );
    expect(decodeSorobanContractError(new Error("Error(Contract, #3)"))).toContain("Request Role");
  });

  it("never surfaces raw HostError for unknown codes; passes validation through", () => {
    const unknown = decodeSorobanContractError(new Error("HostError: Error(Contract, #99) x"));
    expect(unknown).not.toContain("HostError");
    expect(unknown).toContain("#99");
    expect(decodeSorobanContractError(new Error("HostError: something"))).not.toContain(
      "HostError",
    );
    expect(decodeSorobanContractError(new Error("Amount is required"))).toBe("Amount is required");
  });
});

describe("#704 live TTL calculation and op building", () => {
  const contractId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const caller = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

  it("computes remaining ledgers and days exactly", () => {
    const info = computeContractTTLInfo(contractId, 1000, 1000 + 17280);
    expect(info.remainingLedgers).toBe(17280);
    expect(info.remainingDays).toBeCloseTo(1);
    expect(computeContractTTLInfo(contractId, 1000, null).status).toBe("archived");
  });

  it("builds extendFootprintTtl for live entries and restoreFootprint for archived", () => {
    const account = new Account(caller, "100");
    const extend = buildTTLTransaction({
      contractId,
      account,
      archived: false,
      extendToLedgers: 500000,
    });
    expect(extend.operations[0].type).toBe("extendFootprintTtl");
    const restore = buildTTLTransaction({
      contractId,
      account: new Account(caller, "100"),
      archived: true,
    });
    expect(restore.operations[0].type).toBe("restoreFootprint");
  });
});

describe("#705 backend webhook registration and dispatch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetWebhookEngineStore();
    clearWebhookDeliveries();
  });

  it("hashes the secret and registers only the hash via /api/webhooks", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ id: "wh_backend_1" }, 201));
    const result = await registerWebhook(
      {
        name: "CRM",
        url: "https://crm.example.com/hook",
        secret: "whsec_testsecret",
        events: ["conversion.confirmed"],
      },
      fetchFn as never,
      "http://localhost:3000",
    );
    expect(result.backendId).toBe("wh_backend_1");
    expect(result.secretHash).toBe(await hashWebhookSecret("whsec_testsecret"));
    expect(result.secretHash).toMatch(/^[a-f0-9]{64}$/);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:3000/api/webhooks");
    const body = JSON.parse(String(init.body));
    expect(body.secretHash).toBe(result.secretHash);
    expect(body).not.toHaveProperty("secret");
    expect(JSON.stringify(body)).not.toContain("whsec_testsecret");
  });

  it("test dispatch hits backend /test and returns real status + retry logs", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        httpStatusCode: 503,
        statusText: "Service Unavailable",
        signatureHeader: "t=1,v1=abc,nonce=n",
        attempts: [
          { attempt: 1, statusCode: 500, statusText: "Internal Server Error", durationMs: 10 },
          { attempt: 2, statusCode: 503, statusText: "Service Unavailable", durationMs: 12 },
        ],
      }),
    );
    const result = await dispatchWebhookViaBackend(
      { webhookId: "wh_backend_1", event: "ping.test", payload: { a: 1 }, isTest: true },
      fetchFn as never,
      "http://localhost:3000/api",
    );
    const [url] = fetchFn.mock.calls[0] as unknown as [string];
    expect(url).toBe("http://localhost:3000/api/webhooks/wh_backend_1/test");
    expect(result.httpStatusCode).toBe(503);
    expect(result.attempts.map((a) => a.httpStatusCode)).toEqual([500, 503]);
    expect(parseBackendDispatchResult({ data: { status_code: 201 } }, 200).httpStatusCode).toBe(
      201,
    );
  });

  it("engine has no seeded demo endpoints and test delivery uses backend logs", async () => {
    resetWebhookEngineStore();
    expect(getRegisteredEndpoints()).toEqual([]);

    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith("/api/webhooks")) return jsonResponse({ id: "wh_backend_9" }, 201);
      return jsonResponse({
        httpStatusCode: 200,
        statusText: "OK",
        responseBody: "{}",
        signatureHeader: "t=1,v1=abc,nonce=n",
        retryLogs: [
          { attemptNumber: 1, httpStatusCode: 503, statusText: "Service Unavailable" },
          { attemptNumber: 2, httpStatusCode: 200, statusText: "OK" },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchFn);

    const endpoints = await registerWebhookEndpoint({
      id: "wh_local_9",
      name: "CRM",
      url: "https://crm.example.com/hook",
      secret: "whsec_testsecret",
      events: ["conversion.confirmed"],
      isActive: true,
      createdAt: new Date().toISOString(),
      failureCount: 0,
      totalDeliveries: 0,
    });
    expect(endpoints[0].backendId).toBe("wh_backend_9");
    expect(endpoints[0].secretHash).toMatch(/^[a-f0-9]{64}$/);

    const delivery = await dispatchTestDummyPayload("wh_local_9", "conversion.confirmed");
    expect(delivery?.status).toBe("delivered");
    expect(delivery?.logs.map((l) => l.httpStatusCode)).toEqual([503, 200]);
    const urls = fetchFn.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith("/api/webhooks/wh_backend_9/test"))).toBe(true);
    expect(urls.some((u) => u.includes("crm.example.com"))).toBe(false);
  });

  it("backend failure is recorded honestly, never as fake success", async () => {
    saveWebhookEndpoint({
      id: "wh_down",
      name: "Down",
      url: "https://crm.example.com/hook",
      secret: "whsec_testsecret",
      events: ["conversion.confirmed"],
      isActive: true,
      createdAt: new Date().toISOString(),
      failureCount: 0,
      totalDeliveries: 0,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("backend offline");
      }),
    );
    const delivery = await dispatchTestDummyPayload("wh_down", "conversion.confirmed");
    expect(delivery?.status).not.toBe("delivered");
    expect(delivery?.logs[0].httpStatusCode).toBe(0);
    expect(delivery?.logs[0].error).toContain("backend offline");
  });
});

describe("CodeRabbit review fixes (#787)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetWebhookEngineStore();
    clearWebhookDeliveries();
  });

  const endpoint = {
    id: "wh_cr",
    name: "CRM",
    url: "https://crm.example.com/hook",
    secret: "whsec_testsecret",
    events: ["conversion.confirmed"] as const,
    isActive: true,
    createdAt: new Date().toISOString(),
    failureCount: 0,
    totalDeliveries: 0,
    backendId: "wh_backend_cr",
  };

  it("rejects metadata whose reported campaign id differs from the requested id", async () => {
    expect(parseCampaignMetadata({ campaignId: 99, name: "Wrong" }, 42)).toBeNull();
    const fetchFn = vi.fn(async () => jsonResponse({ campaignId: 99, name: "Wrong" }));
    await expect(fetchCampaignMetadata(42, fetchFn as never, "http://x.test")).resolves.toBeNull();
  });

  it("backend HTTP 200 with no destination status is unknown, never delivered", async () => {
    const parsed = parseBackendDispatchResult({}, 200);
    expect(parsed.httpStatusCode).toBe(0);
    expect(parsed.backendHttpStatus).toBe(200);
    expect(parsed.destinationStatusKnown).toBe(false);

    saveWebhookEndpoint({ ...endpoint, events: [...endpoint.events] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({})),
    );
    const delivery = await dispatchTestDummyPayload("wh_cr", "conversion.confirmed");
    expect(delivery?.status).not.toBe("delivered");
    expect(delivery?.logs[0].httpStatusCode).toBe(0);
    expect(delivery?.logs[0].error).toContain("did not report a destination status");
  });

  it("backend-level 410 without destination status does not deactivate the endpoint", async () => {
    saveWebhookEndpoint({ ...endpoint, events: [...endpoint.events] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "gone" }, 410)),
    );
    const delivery = await dispatchTestDummyPayload("wh_cr", "conversion.confirmed");
    expect(delivery?.status).not.toBe("delivered");
    expect(getRegisteredEndpoints().find((ep) => ep.id === "wh_cr")?.isActive).toBe(true);
  });

  it("test deliveries retry through /test on manual retry", async () => {
    saveWebhookEndpoint({ ...endpoint, events: [...endpoint.events] });
    const urls: string[] = [];
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(String(url));
        calls += 1;
        return calls === 1
          ? jsonResponse({ httpStatusCode: 503, statusText: "Service Unavailable" })
          : jsonResponse({ httpStatusCode: 200, statusText: "OK" });
      }),
    );
    const first = await dispatchTestDummyPayload("wh_cr", "conversion.confirmed");
    expect(first?.isTest).toBe(true);
    expect(first?.status).toBe("retrying");
    const retried = await retryDeliveryNow(first!.id);
    expect(retried?.status).toBe("delivered");
    expect(urls).toHaveLength(2);
    expect(urls.every((u) => u.endsWith("/api/webhooks/wh_backend_cr/test"))).toBe(true);
  });

  it("automatic retry fires after multiple failed backend attempts", async () => {
    vi.useFakeTimers();
    saveWebhookEndpoint({ ...endpoint, events: [...endpoint.events] });
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return calls === 1
          ? jsonResponse({
              httpStatusCode: 503,
              statusText: "Service Unavailable",
              attempts: [
                { attempt: 1, statusCode: 500, statusText: "Internal Server Error" },
                { attempt: 2, statusCode: 503, statusText: "Service Unavailable" },
              ],
            })
          : jsonResponse({ httpStatusCode: 200, statusText: "OK" });
      }),
    );
    const first = await dispatchTestDummyPayload("wh_cr", "conversion.confirmed");
    expect(first?.attempts).toBe(2);
    expect(first?.status).toBe("retrying");
    await vi.advanceTimersByTimeAsync(10_000);
    const after = getWebhookDeliveries().find((d) => d.id === first!.id);
    expect(calls).toBe(2);
    expect(after?.status).toBe("delivered");
  });

  it("does not redirect a retry to a changed registration", async () => {
    saveWebhookEndpoint({ ...endpoint, events: [...endpoint.events] });
    const fetchFn = vi.fn(async () =>
      jsonResponse({ httpStatusCode: 503, statusText: "Service Unavailable" }),
    );
    vi.stubGlobal("fetch", fetchFn);
    const first = await dispatchTestDummyPayload("wh_cr", "conversion.confirmed");
    expect(first?.status).toBe("retrying");
    // Operator edits the endpoint to a different destination/backend id.
    saveWebhookEndpoint({
      ...endpoint,
      events: [...endpoint.events],
      url: "https://other.example.com/hook",
      backendId: "wh_backend_other",
    });
    const retried = await retryDeliveryNow(first!.id);
    expect(retried?.status).toBe("failed");
    expect(retried?.logs.at(-1)?.error).toContain("registration changed");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("TTL: confirmed transaction is preserved when the refresh read fails", async () => {
    const contractId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const caller = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    let reads = 0;
    const server = {
      getLatestLedger: vi.fn(async () => {
        reads += 1;
        if (reads > 1) throw new Error("RPC refresh down");
        return { sequence: 1_000_000 };
      }),
      getLedgerEntries: vi.fn(async () => ({
        latestLedger: 1_000_000,
        entries: [{ liveUntilLedgerSeq: 1_008_500 }],
      })),
      getAccount: vi.fn(async () => new Account(caller, "100")),
      simulateTransaction: vi.fn(async () => ({
        minResourceFee: "1000",
        latestLedger: 1_000_000,
        transactionData: new SorobanDataBuilder().build(),
        result: { auth: [] },
      })),
      sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "ttl-confirmed-hash" })),
      getTransaction: vi.fn(async () => ({ status: "SUCCESS" })),
    };
    const result = await extendContractInstanceTTL({
      contractId,
      callerAddress: caller,
      walletType: "passkey",
      server: server as never,
      signTransaction: async (xdr) => xdr,
      pollIntervalMs: 0,
    });
    expect(result.success).toBe(true);
    expect(result.txHash).toBe("ttl-confirmed-hash");
    expect(result.newLiveUntil).toBeNull();
    expect(result.refreshError).toContain("RPC refresh down");
  });

  it("TTL: restore simulation does not invent an expiration from extendTo", async () => {
    const contractId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const caller = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    const server = {
      getLatestLedger: vi.fn(async () => ({ sequence: 1_000_000 })),
      getLedgerEntries: vi.fn(async () => ({ latestLedger: 1_000_000, entries: [] })),
      getAccount: vi.fn(async () => new Account(caller, "100")),
      simulateTransaction: vi.fn(async () => ({
        minResourceFee: "1000",
        latestLedger: 1_000_000,
        transactionData: new SorobanDataBuilder().build(),
        result: { auth: [] },
      })),
    };
    const sim100k = await simulateExtendContractTTL(contractId, caller, 100_000, server as never);
    const sim500k = await simulateExtendContractTTL(contractId, caller, 500_000, server as never);
    expect(sim100k.operation).toBe("restoreFootprint");
    expect(sim100k.simulatedLiveUntil).toBeNull();
    expect(sim500k.simulatedLiveUntil).toBeNull();
  });
});
