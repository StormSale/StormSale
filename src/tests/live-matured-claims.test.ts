// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { nativeToScVal } from "@stellar/stellar-sdk";

const server = vi.hoisted(() => ({ simulateTransaction: vi.fn() }));
vi.mock("../config/stellar", () => ({
  STELLAR_CONFIG: {
    contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    networkPassphrase: "Test SDF Network ; September 2015",
  },
}));
vi.mock("../lib/rpcFallback", () => ({
  rpcFallbackManager: {
    executeWithFallback: (fn: (s: typeof server) => Promise<unknown>) => fn(server),
  },
}));

import {
  defaultLiveClaimDeps,
  deriveClaimStatus,
  fetchLiveMaturedClaims,
  parseIndexedCampaigns,
  type LiveClaimDeps,
} from "../lib/liveMaturedClaims";
import { fetchAffiliateMaturedClaims } from "../lib/batchClaim";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const ADVERTISER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const XLM = 10_000_000n;
const NOW = 1_800_000_000;

const sale = (over: Record<string, unknown> = {}) => ({
  amount: 1000n * XLM,
  commission: 45n * XLM,
  timestamp: BigInt(NOW - 100),
  claimed: false,
  approved_by_auditor: true,
  ...over,
});

const deps = (over: Partial<LiveClaimDeps> = {}): LiveClaimDeps => ({
  listCampaigns: async () => [
    { id: 1, title: "Matured", currency: "XLM" },
    { id: 2, title: "Unaudited" },
    { id: 3, title: "", currency: "USDC" },
    { id: 4, title: "Claimed" },
    { id: 5, title: "No sale here" },
  ],
  getCampaign: async (id) => ({ advertiser: ADVERTISER, clearing_period: id === 3 ? 3600 : 60 }),
  getSale: async (id) =>
    id === 1
      ? sale()
      : id === 2
        ? sale({ approved_by_auditor: false })
        : id === 3
          ? sale({ commission: 5n * XLM })
          : id === 4
            ? sale({ claimed: true })
            : null,
  nowSeconds: () => NOW,
  ...over,
});

const success = (retval: unknown) => ({
  transactionData: {},
  events: [],
  minResourceFee: "0",
  latestLedger: 1,
  result: { auth: [], retval },
});

describe("deriveClaimStatus (#721)", () => {
  it("follows claim_payout's checks", () => {
    const base = { claimed: false, approved_by_auditor: true, timestamp: 100 };
    expect(deriveClaimStatus({ ...base, claimed: true }, 0, 0)).toBe("claimed");
    expect(deriveClaimStatus({ ...base, approved_by_auditor: false }, 0, 1e9)).toBe(
      "pending_audit",
    );
    expect(deriveClaimStatus(base, 60, 160)).toBe("matured");
    expect(deriveClaimStatus(base, 60, 159)).toBe("in_clearing");
    expect(deriveClaimStatus(base, 0, 100)).toBe("matured");
  });
});

describe("fetchLiveMaturedClaims (#721)", () => {
  it("reads every indexed campaign and derives status on-chain", async () => {
    const items = await fetchLiveMaturedClaims(AFFILIATE, deps());
    expect(items.map((i) => [i.campaignId, i.status, i.claimableXlm])).toEqual([
      [1, "matured", 45],
      [2, "pending_audit", 45],
      [3, "in_clearing", 5],
      [4, "claimed", 45],
    ]);
    expect(items[0]).toMatchObject({
      campaignName: "Matured",
      advertiserAddress: ADVERTISER,
      maturedSalesCount: 1,
      assetCode: "XLM",
      lastSaleDate: new Date((NOW - 100) * 1000).toISOString().slice(0, 10),
    });
    expect(items[2]).toMatchObject({ campaignName: "Campaign #3", assetCode: "USDC" });
  });

  it("throws on RPC or index failures and unreadable sales", async () => {
    await expect(
      fetchLiveMaturedClaims(
        AFFILIATE,
        deps({ getSale: async () => Promise.reject(new Error("rpc down")) }),
      ),
    ).rejects.toThrow("rpc down");
    await expect(
      fetchLiveMaturedClaims(
        AFFILIATE,
        deps({ listCampaigns: async () => Promise.reject(new Error("index down")) }),
      ),
    ).rejects.toThrow("index down");
    await expect(
      fetchLiveMaturedClaims(AFFILIATE, deps({ getCampaign: async () => ({}) })),
    ).rejects.toThrow("unreadable sale");
  });

  it("parses the campaign index", () => {
    expect(
      parseIndexedCampaigns({
        campaigns: [{ onChainId: "9", title: " T ", currency: "eurc" }, { onChainId: "x" }, 4],
      }),
    ).toEqual([{ id: 9, title: "T", currency: "EURC" }]);
    expect(parseIndexedCampaigns([{ onChainId: 2 }])).toEqual([
      { id: 2, title: "", currency: undefined },
    ]);
    expect(() => parseIndexedCampaigns({})).toThrow("unexpected response");
  });

  it("reads through Soroban simulation, treating #6 as no sale", async () => {
    server.simulateTransaction.mockResolvedValueOnce(
      success(
        nativeToScVal({ clearing_period: 60 }, { type: { clearing_period: ["symbol", "u32"] } }),
      ),
    );
    await expect(defaultLiveClaimDeps.getCampaign(1)).resolves.toEqual({ clearing_period: 60 });
    server.simulateTransaction.mockResolvedValueOnce({
      error: "boom",
      events: [],
      latestLedger: 1,
    });
    await expect(defaultLiveClaimDeps.getCampaign(1)).rejects.toThrow("get_campaign(1) failed");

    server.simulateTransaction.mockResolvedValueOnce(
      success(nativeToScVal({ claimed: true }, { type: { claimed: ["symbol", null] } })),
    );
    await expect(defaultLiveClaimDeps.getSale(1, AFFILIATE)).resolves.toEqual({ claimed: true });
    server.simulateTransaction.mockResolvedValueOnce({
      error: "HostError: Error(Contract, #6)",
      events: [],
      latestLedger: 1,
    });
    await expect(defaultLiveClaimDeps.getSale(1, AFFILIATE)).resolves.toBeNull();
    server.simulateTransaction.mockResolvedValueOnce({
      error: "HostError: Error(Contract, #5)",
      events: [],
      latestLedger: 1,
    });
    await expect(defaultLiveClaimDeps.getSale(1, AFFILIATE)).rejects.toThrow("get_sale(1) failed");
    expect(defaultLiveClaimDeps.nowSeconds()).toBeGreaterThan(0);
  });

  it("loads the index over HTTP", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ onChainId: "3" }],
      } as Response)
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({}) } as Response);
    await expect(defaultLiveClaimDeps.listCampaigns()).resolves.toEqual([
      { id: 3, title: "", currency: undefined },
    ]);
    await expect(defaultLiveClaimDeps.listCampaigns()).rejects.toThrow("HTTP 502");
    spy.mockRestore();
  });
});

describe("fetchAffiliateMaturedClaims routing (#721)", () => {
  it("returns fixtures only for the mock connector", async () => {
    const mock = await fetchAffiliateMaturedClaims(AFFILIATE, { connectorType: "mock" });
    expect(mock.map((c) => c.campaignId)).toEqual([101, 204, 309]);

    const live = await fetchAffiliateMaturedClaims(AFFILIATE, {
      connectorType: "freighter",
      deps: deps(),
    });
    expect(live.map((c) => c.campaignId)).toEqual([1, 2, 3, 4]);
    await expect(fetchAffiliateMaturedClaims("not-a-wallet", { deps: deps() })).resolves.toEqual(
      [],
    );
  });
});
