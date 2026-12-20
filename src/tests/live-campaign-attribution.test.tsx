import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BRAND_CONFIG } from "../lib/branding";
import { Web3Context } from "../context/Web3Context";
import {
  ATTRIBUTION_STORAGE_KEY,
  captureReferralAttributionFromUrl,
  clearReferralAttribution,
  getCheckoutAffiliateAttribution,
  getStoredReferralAttribution,
  parseCampaignIdParam,
  resolveAttributionWindowDays,
} from "../lib/referralAttribution";
import { normalizeCampaignContractData, type CampaignContractData } from "../lib/stellar";
import { SUPPORTED_ESCROW_ASSETS } from "../config/stellar";

const mocks = vi.hoisted(() => ({
  getCampaignContractQuery: vi.fn(),
  fetchCampaign: vi.fn(),
}));

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return { ...actual, getCampaignContractQuery: mocks.getCampaignContractQuery };
});

vi.mock("../utils/api", () => ({ fetchCampaign: mocks.fetchCampaign }));

import {
  BrandedCampaignView,
  formatCampaignBudget,
  formatCampaignCommission,
  formatClearingPeriod,
  getCampaignAvailability,
} from "../components/shared/BrandedCampaignView";

// Checksum-valid Stellar public keys (Circle issuer accounts from config).
const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const BUYER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const OTHER_AFFILIATE = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const DAY_MS = 24 * 60 * 60 * 1000;

function campaign(overrides: Record<string, unknown> = {}): CampaignContractData {
  const normalized = normalizeCampaignContractData(
    {
      id: 7,
      advertiser: BUYER,
      commission_rate: 2500,
      clearing_period: 604800,
      budget: 50_000_000_000n,
      active: true,
      ...overrides,
    },
    7,
  );
  if (!normalized) throw new Error("fixture campaign did not normalize");
  return normalized;
}

function renderBranded(userAddress: string | null = BUYER) {
  const logSaleOnChain = vi.fn().mockResolvedValue({ success: true, txHash: "abc123hash" });
  const web3 = {
    isConnected: Boolean(userAddress),
    userAddress,
    logSaleOnChain,
  } as unknown as React.ContextType<typeof Web3Context>;
  const view = render(
    <Web3Context.Provider value={web3}>
      <BrandedCampaignView brandConfig={DEFAULT_BRAND_CONFIG} isStandalone />
    </Web3Context.Provider>,
  );
  return { ...view, logSaleOnChain };
}

beforeEach(() => {
  localStorage.clear();
  clearReferralAttribution();
  mocks.getCampaignContractQuery.mockReset();
  mocks.fetchCampaign.mockReset();
  mocks.fetchCampaign.mockResolvedValue(null);
  window.history.pushState({}, "", "/");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearReferralAttribution();
  vi.unstubAllEnvs();
  window.history.pushState({}, "", "/");
});

describe("campaign contract normalization (#706)", () => {
  it("normalizes the on-chain struct fields", () => {
    const normalized = campaign();
    expect(normalized).toMatchObject({
      id: 7,
      commission_rate: 2500,
      commissionRatePercent: 25,
      clearing_period: 604800,
      remaining_budget: 50_000_000_000n,
      active: true,
    });
    expect(getCampaignAvailability(normalized)).toEqual({ purchasable: true, label: "Active" });
  });

  it("derives remaining budget from budget/spent and resolves the asset code", () => {
    const normalized = normalizeCampaignContractData(
      {
        commission_rate: "1250",
        clearing_period: 3600,
        budget: "10000000000",
        spent: "2500000000",
        active: true,
        asset: SUPPORTED_ESCROW_ASSETS.USDC.contractAddress,
      },
      9,
    );
    expect(normalized?.id).toBe(9);
    expect(normalized?.remaining_budget).toBe(7_500_000_000n);
    expect(normalized?.assetCode).toBe("USDC");
    expect(normalized?.commissionRatePercent).toBe(12.5);
  });

  it("rejects values that are not campaign structs", () => {
    expect(normalizeCampaignContractData(null, 7)).toBeNull();
    expect(normalizeCampaignContractData(5, 7)).toBeNull();
    expect(
      normalizeCampaignContractData({ commission_rate: 2500, clearing_period: 60 }, 7),
    ).toBeNull();
    expect(
      normalizeCampaignContractData(
        { commission_rate: 20_000, clearing_period: 60, budget: 1n, active: true },
        7,
      ),
    ).toBeNull();
  });

  it("formats commission, budget and clearing period for display", () => {
    expect(formatCampaignCommission(2500)).toBe("25%");
    expect(formatCampaignCommission(1250)).toBe("12.5%");
    expect(formatCampaignBudget(50_000_000_000n)).toBe("5,000 XLM");
    expect(formatCampaignBudget(12_345_678n, "USDC")).toBe("1.2345678 USDC");
    expect(formatCampaignBudget(0n)).toBe("0 XLM");
    expect(formatClearingPeriod(604800)).toBe("7 days");
    expect(formatClearingPeriod(90061)).toBe("1 day 1 hour");
    expect(formatClearingPeriod(0)).toBe("Immediate");
  });

  it("marks closed and out-of-budget campaigns unpurchasable", () => {
    expect(getCampaignAvailability(campaign({ active: false }))).toEqual({
      purchasable: false,
      label: "Closed",
    });
    expect(getCampaignAvailability(campaign({ budget: 0n }))).toEqual({
      purchasable: false,
      label: "Out of Budget",
    });
  });
});

describe("referral attribution capture (#707)", () => {
  it("captures a valid ref + campaign to localStorage for 30 days", () => {
    const now = 1_800_000_000_000;
    const result = captureReferralAttributionFromUrl(
      `https://stormsale.example/?brand=acme&c=7&ref=${AFFILIATE}`,
      { now },
    );

    expect(result.success).toBe(true);
    expect(result.affiliateAddress).toBe(AFFILIATE);
    expect(result.campaignId).toBe(7);
    expect(result.attribution?.expiresAt).toBe(now + 30 * DAY_MS);
    expect(result.attribution?.windowDays).toBe(30);

    const raw = localStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toMatchObject({
      refCode: AFFILIATE,
      referrerAddress: AFFILIATE,
      campaignId: "7",
    });

    // A later read (refresh / sign-in) still credits the same affiliate.
    expect(
      getCheckoutAffiliateAttribution({ campaignId: 7, currentUserAddress: BUYER, now: now + 1000 })
        ?.affiliateAddress,
    ).toBe(AFFILIATE);
  });

  it("supports a configurable expiry window", () => {
    const now = 1_800_000_000_000;
    const result = captureReferralAttributionFromUrl(`/?c=7&ref=${AFFILIATE}`, {
      now,
      expiryDays: 7,
    });
    expect(result.attribution?.windowDays).toBe(7);
    expect(result.attribution?.expiresAt).toBe(now + 7 * DAY_MS);
    expect(
      getCheckoutAffiliateAttribution({ campaignId: 7, now: now + 7 * DAY_MS + 1 }),
    ).toBeNull();
    expect(getStoredReferralAttribution(now + 7 * DAY_MS + 1)).toBeNull();

    vi.stubEnv("VITE_REFERRAL_ATTRIBUTION_DAYS", "14");
    expect(resolveAttributionWindowDays()).toBe(14);
    expect(resolveAttributionWindowDays(3)).toBe(3);
    expect(resolveAttributionWindowDays(0)).toBe(14);
  });

  it("ignores invalid refs and campaign ids without disturbing a valid touch", () => {
    const now = 1_800_000_000_000;
    captureReferralAttributionFromUrl(`/?c=7&ref=${AFFILIATE}`, { now });

    const badRef = captureReferralAttributionFromUrl("/?c=7&ref=GNOTAREALADDRESS", {
      now: now + 1,
    });
    expect(badRef.success).toBe(false);
    expect(getCheckoutAffiliateAttribution({ campaignId: 7, now: now + 2 })?.affiliateAddress).toBe(
      AFFILIATE,
    );

    const badCampaign = captureReferralAttributionFromUrl(`/?c=seven&ref=${OTHER_AFFILIATE}`, {
      now: now + 3,
    });
    expect(badCampaign.success).toBe(false);
    expect(getCheckoutAffiliateAttribution({ campaignId: 7, now: now + 4 })?.affiliateAddress).toBe(
      AFFILIATE,
    );

    expect(parseCampaignIdParam("7")).toBe(7);
    expect(parseCampaignIdParam("0")).toBeNull();
    expect(parseCampaignIdParam("-1")).toBeNull();
    expect(parseCampaignIdParam("4294967296")).toBeNull();
    expect(parseCampaignIdParam("7.5")).toBeNull();
  });

  it("blocks self-referral at capture and again at sign-in", () => {
    const now = 1_800_000_000_000;
    const selfCapture = captureReferralAttributionFromUrl(`/?c=7&ref=${AFFILIATE}`, {
      now,
      currentUserAddress: AFFILIATE,
    });
    expect(selfCapture.success).toBe(false);
    expect(selfCapture.isSelfReferralBlocked).toBe(true);
    expect(getStoredReferralAttribution(now)).toBeNull();

    // Captured while signed out, then the affiliate signs in: no credit.
    captureReferralAttributionFromUrl(`/?c=7&ref=${AFFILIATE}`, { now });
    expect(
      getCheckoutAffiliateAttribution({ campaignId: 7, currentUserAddress: AFFILIATE, now }),
    ).toBeNull();
    expect(getStoredReferralAttribution(now)).toBeNull();
  });

  it("does not credit a touch captured for a different campaign", () => {
    captureReferralAttributionFromUrl(`/?c=7&ref=${AFFILIATE}`);
    expect(getCheckoutAffiliateAttribution({ campaignId: 8 })).toBeNull();
    expect(getCheckoutAffiliateAttribution({ campaignId: 7 })?.affiliateAddress).toBe(AFFILIATE);
  });
});

describe("BrandedCampaignView live campaign (#706 + #707)", () => {
  it("loads ?c= from the contract, shows live terms and credits the affiliate", async () => {
    mocks.getCampaignContractQuery.mockResolvedValue(campaign());
    mocks.fetchCampaign.mockResolvedValue({
      id: 7,
      name: "Acme Launch",
      description: "Live backend metadata",
    });
    window.history.pushState({}, "", `/?brand=acme&c=7&ref=${AFFILIATE}`);

    const { logSaleOnChain } = renderBranded();

    expect(await screen.findByTestId("live-campaign-card")).toBeTruthy();
    expect(mocks.getCampaignContractQuery).toHaveBeenCalledWith(7);
    expect(mocks.fetchCampaign).toHaveBeenCalledWith("7");
    expect(screen.getByText("Acme Launch")).toBeTruthy();
    expect(screen.getByText("Live backend metadata")).toBeTruthy();
    expect(screen.getAllByText("25%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("5,000 XLM").length).toBeGreaterThan(0);
    expect(screen.getAllByText("7 days").length).toBeGreaterThan(0);
    expect(screen.getByTestId("live-campaign-status").textContent).toContain("Active");
    expect(screen.queryByText(/Apex Ultra Pro/)).toBeNull();
    expect(screen.queryByText(/Quantum Enterprise/)).toBeNull();

    const affiliateBox = screen.getByTestId("checkout-affiliate");
    expect(affiliateBox.textContent).toContain("Affiliate credited at checkout");
    expect(affiliateBox.textContent).toContain(`${AFFILIATE.slice(0, 6)}…${AFFILIATE.slice(-4)}`);
    expect(getStoredReferralAttribution()?.referrerAddress).toBe(AFFILIATE);

    fireEvent.click(screen.getByTestId("live-campaign-test-purchase"));
    await waitFor(() =>
      expect(logSaleOnChain).toHaveBeenCalledWith(7, AFFILIATE, 100, undefined, 25),
    );
    expect(await screen.findByText(/Sale recorded/)).toBeTruthy();
  });

  it("falls back to a generic title when backend metadata is absent", async () => {
    mocks.getCampaignContractQuery.mockResolvedValue(campaign());
    window.history.pushState({}, "", "/?brand=acme&c=7");
    renderBranded();
    expect(await screen.findByText("Campaign #7")).toBeTruthy();
    expect(screen.getByTestId("checkout-affiliate").textContent).toContain(
      "No affiliate attributed yet",
    );
  });

  it("shows a Closed badge and disables the test purchase when inactive", async () => {
    mocks.getCampaignContractQuery.mockResolvedValue(campaign({ active: false }));
    window.history.pushState({}, "", "/?brand=acme&c=7");
    renderBranded();
    expect(await screen.findByTestId("live-campaign-card")).toBeTruthy();
    expect(screen.getByTestId("live-campaign-status").textContent).toContain("Closed");
    expect((screen.getByTestId("live-campaign-test-purchase") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows an Out of Budget badge and disables the test purchase at zero budget", async () => {
    mocks.getCampaignContractQuery.mockResolvedValue(campaign({ budget: 0n }));
    window.history.pushState({}, "", "/?brand=acme&c=7");
    renderBranded();
    expect(await screen.findByTestId("live-campaign-card")).toBeTruthy();
    expect(screen.getByTestId("live-campaign-status").textContent).toContain("Out of Budget");
    expect((screen.getByTestId("live-campaign-test-purchase") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows an empty state without fetching when no campaign id is present", async () => {
    window.history.pushState({}, "", "/?brand=acme");
    renderBranded();
    expect(await screen.findByTestId("live-campaign-missing")).toBeTruthy();
    expect(mocks.getCampaignContractQuery).not.toHaveBeenCalled();
    expect(screen.queryByText(/Apex Ultra Pro/)).toBeNull();
  });

  it("rejects a malformed campaign id without fetching", async () => {
    window.history.pushState({}, "", "/?brand=acme&c=not-a-campaign");
    renderBranded();
    expect(await screen.findByTestId("live-campaign-invalid")).toBeTruthy();
    expect(mocks.getCampaignContractQuery).not.toHaveBeenCalled();
  });

  it("shows not-found, and retries after a contract read error", async () => {
    mocks.getCampaignContractQuery.mockResolvedValueOnce(null);
    window.history.pushState({}, "", "/?brand=acme&c=7");
    const first = renderBranded();
    expect(await screen.findByTestId("live-campaign-unavailable")).toBeTruthy();
    expect(screen.getByText(/was not found on-chain/)).toBeTruthy();
    first.unmount();

    mocks.getCampaignContractQuery
      .mockRejectedValueOnce(new Error("RPC unavailable"))
      .mockResolvedValueOnce(campaign());
    renderBranded();
    expect(await screen.findByText("RPC unavailable")).toBeTruthy();
    fireEvent.click(screen.getByText("Retry"));
    expect(await screen.findByTestId("live-campaign-card")).toBeTruthy();
  });

  it("surfaces a stored affiliate after refresh and blocks self-referral", async () => {
    captureReferralAttributionFromUrl(`/?c=7&ref=${AFFILIATE}`);
    mocks.getCampaignContractQuery.mockResolvedValue(campaign());
    // Refresh: the ref is no longer in the URL, attribution comes from storage.
    window.history.pushState({}, "", "/?brand=acme&c=7");
    const { logSaleOnChain, unmount } = renderBranded();
    expect(await screen.findByTestId("live-campaign-card")).toBeTruthy();
    expect(screen.getByTestId("checkout-affiliate").textContent).toContain(
      "Affiliate credited at checkout",
    );
    fireEvent.click(screen.getByTestId("live-campaign-test-purchase"));
    await waitFor(() =>
      expect(logSaleOnChain).toHaveBeenCalledWith(7, AFFILIATE, 100, undefined, 25),
    );
    unmount();

    // The affiliate opening their own link cannot credit themselves.
    window.history.pushState({}, "", `/?brand=acme&c=7&ref=${AFFILIATE}`);
    renderBranded(AFFILIATE);
    expect(await screen.findByTestId("live-campaign-card")).toBeTruthy();
    expect(screen.getByTestId("checkout-affiliate").textContent).toContain(
      "Self-referral is not allowed",
    );
    expect((screen.getByTestId("live-campaign-test-purchase") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(getStoredReferralAttribution()).toBeNull();
  });
});
