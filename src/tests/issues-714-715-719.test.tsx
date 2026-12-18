import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { fetchLiveLeaderboardRankings } from "../lib/affiliateLeaderboard";
import { fetchTelegramCampaigns } from "../components/affiliate/TelegramCampaignBrowser";
import { SalesList, calculateClearing } from "../components/affiliate/SalesList";

describe("Issue #714: Live AffiliateLeaderboard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ranks live affiliates from /api/leaderboard by claimed volume", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", claimedVolume: 500, verifiedSalesCount: 5 },
        { address: "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", claimedVolume: 1200, verifiedSalesCount: 12 },
      ],
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchLiveLeaderboardRankings("monthly", "", "sales");
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/leaderboard?timeframe=monthly"));
    expect(result.items).toHaveLength(2);
    expect(result.items[0].address).toBe("GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB");
    expect(result.items[0].rank).toBe(1);
    expect(result.items[1].rank).toBe(2);
  });

  it("returns empty list without mock fallback when /api/leaderboard returns empty or fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [],
      }),
    );

    const emptyResult = await fetchLiveLeaderboardRankings("monthly");
    expect(emptyResult.items).toEqual([]);
    expect(emptyResult.stats.activeAffiliatesCount).toBe(0);

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));
    const errorResult = await fetchLiveLeaderboardRankings("monthly");
    expect(errorResult.items).toEqual([]);
  });
});

describe("Issue #715: Live TelegramCampaignBrowser", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches active campaigns from /api/campaigns?status=active without mock fallback", async () => {
    const liveCampaigns = [
      {
        id: "camp-live-1",
        name: "Live Soroban Campaign",
        advertiser: "StormSale",
        category: "DeFi",
        asset: "USDC",
        commissionRate: "10%",
        clearingPeriod: "7 Days",
        totalPool: "10,000 USDC",
        activeAffiliates: 5,
        contractAddress: "CLIVE_CONTRACT_01",
        description: "Live funded campaign",
      },
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => liveCampaigns,
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchTelegramCampaigns();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/campaigns?status=active"));
    expect(result).toEqual(liveCampaigns);
  });

  it("returns empty array when /api/campaigns fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
    const result = await fetchTelegramCampaigns();
    expect(result).toEqual([]);
  });
});

describe("Issue #719: SalesList live get_sale refresh and clearing countdown", () => {
  it("computes clearing countdown and transitions to unlocked at 0s", () => {
    const sale = { timestamp: 1000, clearingPeriod: 600 };
    const inClearing = calculateClearing(sale, 1200);
    expect(inClearing.isUnlocked).toBe(false);
    expect(inClearing.remainingSeconds).toBe(400);

    const matured = calculateClearing(sale, 1600);
    expect(matured.isUnlocked).toBe(true);
    expect(matured.remainingSeconds).toBe(0);
    expect(matured.countdownText).toBe("0s");
  });

  it("invokes onRefreshSales when clicking Refresh get_sale button", async () => {
    const onRefreshSales = vi.fn().mockResolvedValue(undefined);
    const now = Math.floor(Date.now() / 1000);
    render(
      <SalesList
        sales={[
          {
            id: 42,
            affiliate: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
            saleAmount: "100",
            commissionAmount: "10",
            timestamp: now - 700,
            clearingPeriod: 600,
            claimed: false,
          },
        ]}
        onRefreshSales={onRefreshSales}
      />,
    );

    const refreshBtn = screen.getByRole("button", { name: /refresh live get_sale state/i });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(onRefreshSales).toHaveBeenCalledTimes(1);
    });
  });
});
