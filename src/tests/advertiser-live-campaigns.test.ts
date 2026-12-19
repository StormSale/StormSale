import { describe, expect, it, vi } from "vitest";
import {
  fetchAdvertiserCampaigns,
  fetchOnChainCampaignState,
  fromTokenUnits,
  isLowEscrow,
  isOnChainTxHash,
  parseCampaignIndex,
  parseOnChainCampaignState,
  toDashboardCampaign,
} from "../lib/advertiserCampaigns";
import {
  CLEARING_PERIOD_PRESETS,
  clearingPeriodError,
  formatClearingPeriod,
} from "../lib/clearingPeriods";

const ADVERTISER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OTHER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const XLM = 10_000_000n;

/** A decoded `get_campaign` value, as scValToNative returns it. */
const chainCampaign = (id: number, overrides: Record<string, unknown> = {}) => ({
  id,
  advertiser: ADVERTISER,
  commission_rate: 500,
  clearing_period: 604800,
  budget: 4_000n * XLM,
  active: true,
  audience: ["B2C"],
  ...overrides,
});

describe("advertiser live campaigns (#691)", () => {
  it("normalizes the contract Campaign struct", () => {
    expect(parseOnChainCampaignState(chainCampaign(7, { budget: 1_234_5678901n }), 7)).toEqual({
      campaignId: 7,
      advertiser: ADVERTISER,
      commissionRateBps: 500,
      clearingPeriodSecs: 604800,
      budget: 1234.5678901,
      active: true,
    });
    expect(parseOnChainCampaignState(null, 7)).toBeNull();
    expect(parseOnChainCampaignState({ advertiser: ADVERTISER }, 7)).toBeNull();
    expect(fromTokenUnits(25n * XLM)).toBe(25);
  });

  it("maps chain state to dashboard rows using on-chain budget, rate and status", () => {
    const state = parseOnChainCampaignState(chainCampaign(3, { active: false, budget: 0n }), 3)!;
    const row = toDashboardCampaign(state, {
      onChainId: 3,
      title: "Spring Promo",
      createdAt: "2026-11-02T10:00:00.000Z",
      budget: 5000,
    });
    expect(row).toMatchObject({
      id: "3",
      onChainId: 3,
      name: "Spring Promo",
      status: "Completed",
      commissionRate: 5,
      clearingPeriod: "7 Days",
      escrowBalance: 0,
      escrowInitial: 5000,
      isRefunded: true,
      createdAt: "2026-11-02",
    });
  });

  it("parses the backend campaign index, skipping rows without a numeric on-chain id", () => {
    expect(
      parseCampaignIndex([
        { onChainId: "4", title: "A", budget: 100 },
        { onChainId: "draft" },
        { onChainId: "4", title: "duplicate" },
        { title: "no id" },
        { onChainId: 9 },
      ]),
    ).toEqual([
      { onChainId: 4, title: "A", budget: 100, createdAt: undefined },
      { onChainId: 9, title: undefined, budget: undefined, createdAt: undefined },
    ]);
    expect(() => parseCampaignIndex({ error: "boom" })).toThrow(/unexpected payload/);
  });

  it("keeps only campaigns the wallet owns or operates, hydrated from get_campaign", async () => {
    const getCampaign = vi.fn(async (id: number) => {
      if (id === 1) return chainCampaign(1);
      if (id === 2) return chainCampaign(2, { advertiser: OTHER });
      if (id === 3) return chainCampaign(3, { advertiser: OTHER, commission_rate: 1000 });
      throw new Error("get_campaign simulation failed on Soroban RPC.");
    });
    const isOperator = vi.fn(async (id: number) => id === 3);

    const rows = await fetchAdvertiserCampaigns(ADVERTISER, {
      listIndexedCampaigns: async () => [
        { onChainId: 1, title: "Mine" },
        { onChainId: 2, title: "Someone else's" },
        { onChainId: 3, title: "Operated" },
        { onChainId: 99, title: "Not on chain" },
      ],
      getCampaign,
      isOperator,
    });

    expect(rows.map((r) => [r.onChainId, r.name, r.commissionRate])).toEqual([
      [3, "Operated", 10],
      [1, "Mine", 5],
    ]);
    expect(rows[1].escrowBalance).toBe(4000);
    // The owner check short-circuits: no operator lookup for campaign #1.
    expect(isOperator).not.toHaveBeenCalledWith(1, ADVERTISER);
  });

  it("returns no rows, not fixtures, when the wallet has no campaigns", async () => {
    const rows = await fetchAdvertiserCampaigns(ADVERTISER, {
      listIndexedCampaigns: async () => [],
      getCampaign: vi.fn(),
      isOperator: vi.fn(),
    });
    expect(rows).toEqual([]);
  });

  it("surfaces index and RPC outages instead of falling back", async () => {
    await expect(
      fetchAdvertiserCampaigns(ADVERTISER, {
        listIndexedCampaigns: async () => {
          throw new Error("Campaign index request failed (HTTP 503).");
        },
      }),
    ).rejects.toThrow("HTTP 503");

    await expect(
      fetchAdvertiserCampaigns(ADVERTISER, {
        listIndexedCampaigns: async () => [{ onChainId: 1 }],
        getCampaign: async () => {
          throw new Error("All RPC endpoints failed");
        },
        isOperator: vi.fn(),
      }),
    ).rejects.toThrow("All RPC endpoints failed");
  });

  it("reads a single campaign and rejects unknown ids", async () => {
    await expect(
      fetchOnChainCampaignState(5, { getCampaign: async () => chainCampaign(5) }),
    ).resolves.toMatchObject({ campaignId: 5, budget: 4000 });
    await expect(fetchOnChainCampaignState(6, { getCampaign: async () => null })).rejects.toThrow(
      "Campaign #6 was not found on-chain.",
    );
  });
});

describe("escrow helpers (#693, #700)", () => {
  it("flags escrow below 20% of the initial budget", () => {
    expect(isLowEscrow(199, 1000)).toBe(true);
    expect(isLowEscrow(200, 1000)).toBe(false);
    expect(isLowEscrow(0, 0)).toBe(false);
  });

  it("only accepts 64-hex Soroban transaction hashes", () => {
    expect(isOnChainTxHash("a".repeat(64))).toBe(true);
    expect(isOnChainTxHash("tx_18c2_ab12")).toBe(false);
    expect(isOnChainTxHash("0x" + "a".repeat(64))).toBe(false);
    expect(isOnChainTxHash(undefined)).toBe(false);
  });
});

describe("clearing period presets (#701)", () => {
  it("offers Instant, 1 Hour, 24 Hours, 7 Days and 14 Days", () => {
    expect(CLEARING_PERIOD_PRESETS.map((p) => [p.label, p.value])).toEqual([
      ["Instant (0s — Testnet / Fast Payout)", "0"],
      ["1 Hour", "3600"],
      ["24 Hours", "86400"],
      ["7 Days", "604800"],
      ["14 Days", "1209600"],
    ]);
    for (const preset of CLEARING_PERIOD_PRESETS) {
      expect(clearingPeriodError(preset.value)).toBeNull();
    }
  });

  it("accepts 0 and rejects negative, fractional and out-of-range values", () => {
    expect(clearingPeriodError("0")).toBeNull();
    expect(clearingPeriodError("-1")).toBe("Clearing period cannot be negative");
    expect(clearingPeriodError("2.5")).toBe("Clearing period must be a whole number of seconds");
    expect(clearingPeriodError("4294967296")).toMatch(/cannot exceed/);
    expect(clearingPeriodError(" ")).toBe("Clearing period is required");
  });

  it("formats seconds for display", () => {
    expect(formatClearingPeriod(0)).toBe("Instant");
    expect(formatClearingPeriod(3600)).toBe("1 Hour");
    expect(formatClearingPeriod(86400)).toBe("24 Hours");
    expect(formatClearingPeriod(1209600)).toBe("14 Days");
    expect(formatClearingPeriod(90)).toBe("90 seconds");
  });
});
