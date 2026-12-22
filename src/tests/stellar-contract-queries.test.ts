import { describe, it, expect, vi, beforeEach } from "vitest";
import { rpc, nativeToScVal } from "@stellar/stellar-sdk";
import {
  simulateContractRead,
  getCampaignContractQuery,
  getSaleContractQuery,
  getRoleContractQuery,
  isPausedContractQuery,
  getSplitContractQuery,
} from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";

vi.mock("../lib/rpcFallback", () => ({
  rpcFallbackManager: {
    executeWithFallback: vi.fn(),
  },
}));

describe("Stellar Contract Queries & Read-Only Failover Helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("successfully executes contract simulation through rpcFallbackManager", async () => {
    const mockServer = {
      getAccount: vi.fn().mockResolvedValue({}),
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: { value: 123 } },
      }),
    };

    vi.spyOn(rpc.Api, "isSimulationSuccess").mockReturnValue(true);
    (rpcFallbackManager.executeWithFallback as any).mockImplementation(async (cb: any) => cb(mockServer));

    const res = await simulateContractRead("test_method");
    expect(res).toBeDefined();
  });

  it("decodes Campaign struct correctly via getCampaignContractQuery", async () => {
    const mockServer = {
      getAccount: vi.fn().mockResolvedValue({}),
      simulateTransaction: vi.fn().mockResolvedValue({
        result: {
          retval: {
            id: 101,
            advertiser: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
            commission_rate_percent: 5,
            clearing_period_secs: 86400,
            budget_stroops: 1000000000n,
            remaining_stroops: 900000000n,
            active: true,
          },
        },
      }),
    };

    vi.spyOn(rpc.Api, "isSimulationSuccess").mockReturnValue(true);
    (rpcFallbackManager.executeWithFallback as any).mockImplementation(async (cb: any) => cb(mockServer));

    const campaign = await getCampaignContractQuery(101);
    expect(campaign).toMatchObject({
      id: 101,
      commissionRatePercent: 5,
      active: true,
    });
    expect(campaign?.budgetStroops).toBe(1000000000n);
  });

  it("decodes Sale record correctly via getSaleContractQuery", async () => {
    const mockServer = {
      getAccount: vi.fn().mockResolvedValue({}),
      simulateTransaction: vi.fn().mockResolvedValue({
        result: {
          retval: {
            id: "1",
            campaign_id: 101,
            affiliate: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
            amount_stroops: 10000000n,
            commission_stroops: 500000n,
            timestamp_secs: 1700000000,
            clearing_period_secs: 86400,
            audited: true,
            claimed: false,
          },
        },
      }),
    };

    vi.spyOn(rpc.Api, "isSimulationSuccess").mockReturnValue(true);
    (rpcFallbackManager.executeWithFallback as any).mockImplementation(async (cb: any) => cb(mockServer));

    const sale = await getSaleContractQuery(1);
    expect(sale).toMatchObject({
      id: "1",
      campaignId: 101,
      audited: true,
      claimed: false,
    });
  });

  it("queries Role and Pause status with failover handling", async () => {
    const mockServer = {
      getAccount: vi.fn().mockResolvedValue({}),
      simulateTransaction: vi.fn().mockResolvedValue({
        result: { retval: ["Advertiser"] },
      }),
    };

    vi.spyOn(rpc.Api, "isSimulationSuccess").mockReturnValue(true);
    (rpcFallbackManager.executeWithFallback as any).mockImplementation(async (cb: any) => cb(mockServer));

    const role = await getRoleContractQuery("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
    expect(role).toBe("Advertiser");

    const paused = await isPausedContractQuery();
    expect(paused).toBeDefined();
  });

  it("queries and decodes SplitRecord via getSplitContractQuery", async () => {
    const mockServer = {
      getAccount: vi.fn().mockResolvedValue({}),
      simulateTransaction: vi.fn().mockResolvedValue({
        result: {
          retval: nativeToScVal({
            split_id: "split-123",
            recipients: ["GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"],
            shares: [10000],
            total_amount: 50000000n,
          }),
        },
      }),
    };

    vi.spyOn(rpc.Api, "isSimulationSuccess").mockReturnValue(true);
    (rpcFallbackManager.executeWithFallback as any).mockImplementation(async (cb: any) => cb(mockServer));

    const split = await getSplitContractQuery(123);
    expect(split).toBeDefined();
    expect(split?.recipients).toEqual(["GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"]);
    expect(split?.shares).toEqual([10000]);
    expect(split?.totalAmount).toBe(50000000n); await getSplitContractQuery(123);
    expect(split).toMatchObject({
      splitId: "split-123",
      recipients: ["GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"],
      shares: [10000],
      totalAmount: 50000000n,
    });
    expect(split?.recipients).toEqual(["GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"]);
    expect(split?.shares).toEqual([10000]);
    expect(split?.totalAmount).toBe(50000000n);
  });
});
