import { describe, expect, it, vi } from "vitest";
import {
  computeAffiliateKpis,
  fetchAffiliateKpis,
  formatXlm,
  normalizeClaimEvent,
  normalizeSaleRecord,
  type RawContractEvent,
} from "../lib/affiliateKpis";

const AFFILIATE = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const OTHER = "GA7QW5KXGPTR4N2K9J2M3N4P5Q6R7S8T9U0V1W2X3Y4Z5A6B7C8D";
const CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const NOW = 1_800_000_000;
const DAY = 86_400;

describe("computeAffiliateKpis bucketing (#710)", () => {
  it("buckets pending vs ready vs claimed", () => {
    const kpis = computeAffiliateKpis({
      affiliateAddress: AFFILIATE,
      nowSecs: NOW,
      sales: [
        // unaudited -> pending even though matured
        {
          id: "1",
          affiliate: AFFILIATE,
          commissionXlm: 10,
          audited: false,
          timestampSecs: NOW - 30 * DAY,
          clearingPeriodSecs: 7 * DAY,
        },
        // audited but still clearing -> pending
        {
          id: "2",
          affiliate: AFFILIATE,
          commissionXlm: 5,
          audited: true,
          timestampSecs: NOW - DAY,
          clearingPeriodSecs: 7 * DAY,
        },
        // audit state unknown -> pending, never assumed ready
        {
          id: "3",
          affiliate: AFFILIATE,
          commissionXlm: 2.5,
          timestampSecs: NOW - 30 * DAY,
          clearingPeriodSecs: 7 * DAY,
        },
        // audited + matured -> ready
        {
          id: "4",
          affiliate: AFFILIATE,
          commissionXlm: 20,
          audited: true,
          timestampSecs: NOW - 30 * DAY,
          clearingPeriodSecs: 7 * DAY,
        },
        // claimed sale -> claimed (no claim events indexed)
        {
          id: "5",
          affiliate: AFFILIATE,
          commissionXlm: 7,
          audited: true,
          claimed: true,
          timestampSecs: NOW - 30 * DAY,
          clearingPeriodSecs: 7 * DAY,
        },
        // other affiliate + duplicate + invalid are ignored
        { id: "6", affiliate: OTHER, commissionXlm: 999, audited: true },
        { id: "4", affiliate: AFFILIATE, commissionXlm: 20, audited: true },
        { id: "7", affiliate: AFFILIATE, commissionXlm: Number.NaN },
      ],
    });
    expect(kpis.pendingXlm).toBe(17.5);
    expect(kpis.readyToClaimXlm).toBe(20);
    expect(kpis.totalClaimedXlm).toBe(7);
    expect(kpis.salesCount).toBe(5);
    expect(kpis.isEmpty).toBe(false);
  });

  it("prefers indexed claim events for Total Claimed without double-counting claimed sales", () => {
    const kpis = computeAffiliateKpis({
      affiliateAddress: AFFILIATE,
      nowSecs: NOW,
      sales: [{ id: "1", affiliate: AFFILIATE, commissionXlm: 20, audited: true, claimed: true }],
      claimEvents: [
        {
          id: "c1",
          affiliate: AFFILIATE,
          amountXlm: 20,
          campaignId: 101,
          timestampSecs: NOW - DAY,
        },
        {
          id: "c1",
          affiliate: AFFILIATE,
          amountXlm: 20,
          campaignId: 101,
          timestampSecs: NOW - DAY,
        },
        { id: "c2", affiliate: OTHER, amountXlm: 500 },
      ],
    });
    expect(kpis.totalClaimedXlm).toBe(20);
    expect(kpis.claimCount).toBe(1);
    expect(kpis.readyToClaimXlm).toBe(0);
    expect(kpis.recentClaims).toHaveLength(1);
  });

  it("returns clean zeros for a brand-new affiliate", () => {
    const kpis = computeAffiliateKpis({ affiliateAddress: AFFILIATE, sales: [], claimEvents: [] });
    expect(kpis).toMatchObject({
      pendingXlm: 0,
      readyToClaimXlm: 0,
      totalClaimedXlm: 0,
      isEmpty: true,
    });
    expect(formatXlm(kpis.pendingXlm)).toBe("0.00 XLM");
    expect(formatXlm(Number.NaN)).toBe("0.00 XLM");
  });
});

describe("normalizeSaleRecord / normalizeClaimEvent", () => {
  it("converts i128 stroops and maps status/audit flags", () => {
    const sale = normalizeSaleRecord({
      sale_id: 9n,
      campaign_id: 101,
      affiliate: AFFILIATE,
      commission: 455_000_000n, // 45.5 XLM in stroops
      timestamp: NOW - 30 * DAY,
      clearing_period: 7 * DAY,
      approved: true,
      claimed: false,
    });
    expect(sale).toMatchObject({
      id: "9",
      campaignId: 101,
      commissionXlm: 45.5,
      audited: true,
      claimed: false,
    });

    expect(
      normalizeSaleRecord(
        { affiliate: AFFILIATE, amountXlm: 200, status: "CLEARED" },
        { commissionRatePercent: 10 },
      ),
    ).toMatchObject({ commissionXlm: 20, audited: true });
    expect(normalizeSaleRecord({ amount: 100 })).toBeNull();
    expect(normalizeClaimEvent([101, AFFILIATE, 200_000_000n])).toMatchObject({
      campaignId: 101,
      amountXlm: 20,
    });
  });
});

describe("fetchAffiliateKpis live path (chain boundary mocked)", () => {
  const saleEvent = (over: Partial<RawContractEvent> = {}): RawContractEvent => ({
    id: "ev-sale-1",
    topicName: "log_sale",
    value: {
      sale_id: 1,
      campaign_id: 101,
      affiliate: AFFILIATE,
      commission: 20,
      timestamp: NOW - 30 * DAY,
      clearing_period: 7 * DAY,
      audited: true,
    },
    ledgerClosedAt: new Date((NOW - 30 * DAY) * 1000).toISOString(),
    ...over,
  });

  it("re-reads sales via get_sale and sums indexed claim_payout events", async () => {
    const getSale = vi.fn().mockResolvedValue({
      sale_id: 1,
      campaign_id: 101,
      affiliate: AFFILIATE,
      commission: 200_000_000n,
      timestamp: NOW - 30 * DAY,
      clearing_period: 7 * DAY,
      audited: true,
      claimed: false,
    });
    const kpis = await fetchAffiliateKpis(AFFILIATE, {
      contractId: CONTRACT,
      nowSecs: NOW,
      fetchEvents: async () => [
        saleEvent(),
        {
          id: "ev-claim-1",
          topicName: "claim_payout",
          value: { campaign_id: 99, affiliate: AFFILIATE, amount: 125_000_000n },
          ledgerClosedAt: new Date((NOW - DAY) * 1000).toISOString(),
          txHash: "abc",
        },
        // another affiliate's sale is skipped without a get_sale read
        saleEvent({ id: "ev-other", value: { sale_id: 2, affiliate: OTHER, commission: 999 } }),
      ],
      getSale,
      getCampaign: vi.fn(),
    });
    expect(getSale).toHaveBeenCalledTimes(1);
    expect(getSale).toHaveBeenCalledWith("1");
    expect(kpis.readyToClaimXlm).toBe(20);
    expect(kpis.pendingXlm).toBe(0);
    expect(kpis.totalClaimedXlm).toBe(12.5);
    expect(kpis.recentClaims[0]).toMatchObject({ campaignId: 99, amountXlm: 12.5 });
  });

  it("reflects a claim on refetch: ready drops, claimed rises (refresh-after-claim)", async () => {
    let claimed = false;
    const deps = {
      contractId: CONTRACT,
      nowSecs: NOW,
      fetchEvents: async (): Promise<RawContractEvent[]> => [
        saleEvent(),
        ...(claimed
          ? [
              {
                id: "ev-claim-1",
                topicName: "claim_payout",
                value: { campaign_id: 101, affiliate: AFFILIATE, amount: 20 },
                ledgerClosedAt: new Date(NOW * 1000).toISOString(),
              } satisfies RawContractEvent,
            ]
          : []),
      ],
      getSale: async () => ({
        sale_id: 1,
        campaign_id: 101,
        affiliate: AFFILIATE,
        commission: 20,
        timestamp: NOW - 30 * DAY,
        clearing_period: 7 * DAY,
        audited: true,
        claimed,
      }),
      getCampaign: vi.fn(),
    };

    const before = await fetchAffiliateKpis(AFFILIATE, deps);
    expect(before).toMatchObject({ readyToClaimXlm: 20, totalClaimedXlm: 0 });

    claimed = true; // claim_payout settles; component refetches on the event
    const after = await fetchAffiliateKpis(AFFILIATE, deps);
    expect(after).toMatchObject({ readyToClaimXlm: 0, pendingXlm: 0, totalClaimedXlm: 20 });
  });

  it("derives commission/clearing from get_campaign when the sale payload omits them", async () => {
    const kpis = await fetchAffiliateKpis(AFFILIATE, {
      contractId: CONTRACT,
      nowSecs: NOW,
      fetchEvents: async () => [
        saleEvent({
          value: {
            campaign_id: 101,
            affiliate: AFFILIATE,
            amount: 200,
            audited: true,
            timestamp: NOW - 30 * DAY,
          },
        }),
      ],
      getSale: vi.fn(),
      getCampaign: async () => ({ commission_rate: 10, clearing_period: 7 * DAY }),
    });
    expect(kpis.readyToClaimXlm).toBe(20);
  });

  it("returns zeros without network for no/implausible wallet, and throws (no fake data) on config/chain failure", async () => {
    const fetchEvents = vi.fn();
    await expect(fetchAffiliateKpis(null, { fetchEvents })).resolves.toMatchObject({
      isEmpty: true,
      pendingXlm: 0,
    });
    await expect(fetchAffiliateKpis("Gaffiliate-wallet", { fetchEvents })).resolves.toMatchObject({
      isEmpty: true,
    });
    expect(fetchEvents).not.toHaveBeenCalled();

    await expect(
      fetchAffiliateKpis(AFFILIATE, {
        contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        fetchEvents,
      }),
    ).rejects.toThrow(/not configured/);

    await expect(
      fetchAffiliateKpis(AFFILIATE, {
        contractId: CONTRACT,
        fetchEvents: async () => {
          throw new Error("RPC down");
        },
      }),
    ).rejects.toThrow("RPC down");
  });
});
