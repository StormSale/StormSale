// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AffiliateOverview } from "../components/affiliate/AffiliateOverview";
import * as conversionAnalytics from "../lib/conversionAnalytics";

const mocks = vi.hoisted(() => ({
  useWeb3: vi.fn(),
  toDataURL: vi.fn(),
  getAffiliateProfile: vi.fn(),
  fetchAffiliateKpis: vi.fn(),
  emptyKpis: {
    pendingXlm: 0,
    readyToClaimXlm: 0,
    totalClaimedXlm: 0,
    salesCount: 0,
    claimCount: 0,
    isEmpty: true,
    recentClaims: [] as unknown[],
  },
}));

const emptyKpis = mocks.emptyKpis;

vi.mock("../context/Web3Context", () => ({ useWeb3: mocks.useWeb3 }));
vi.mock("qrcode", () => ({ default: { toDataURL: mocks.toDataURL } }));
vi.mock("../lib/affiliateLeaderboard", () => ({
  getAffiliateProfile: mocks.getAffiliateProfile,
}));
vi.mock("../lib/affiliateKpis", () => ({
  CLAIM_PAYOUT_EVENT: "stormsale:claim-payout",
  EMPTY_AFFILIATE_KPIS: mocks.emptyKpis,
  fetchAffiliateKpis: mocks.fetchAffiliateKpis,
  formatXlm: (amount: number) => `${(Number.isFinite(amount) ? amount : 0).toFixed(2)} XLM`,
}));

const profileFixture = {
  rank: 7,
  address: "Gaffiliate-wallet",
  maskedAddress: "Gaff...wallet",
  pseudonym: "Affiliate 7",
  isPrivacyMasked: false,
  avatarSeed: "seed",
  weeklyGrossSales: 100,
  monthlyGrossSales: 1200,
  allTimeGrossSales: 5000,
  verifiedSalesCount: 12,
  conversionRate: 3.2,
  commissionEarnedXlm: 400,
  activeCampaigns: 8,
  claimedBadges: [],
  joinedAt: "2025-01-01",
  unlockedTiers: ["1k"],
  nextMilestoneProgress: {
    nextTier: "10k",
    nextTierName: "Rising Star",
    targetSales: 10000,
    currentSales: 1200,
    remainingSales: 8800,
    progressPercentage: 12,
  },
};

describe("AffiliateOverview", () => {
  const writeText = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useWeb3.mockReturnValue({ userAddress: "Gaffiliate-wallet" });
    mocks.getAffiliateProfile.mockReturnValue(profileFixture);
    mocks.fetchAffiliateKpis.mockResolvedValue(emptyKpis);
    mocks.toDataURL.mockResolvedValue("data:image/png;base64,qr");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(1),
      subtle: {
        generateKey: vi.fn().mockResolvedValue({}),
        encrypt: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]).buffer),
        exportKey: vi.fn().mockResolvedValue(new Uint8Array(32).buffer),
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders affiliate metrics and navigates through every quick action", () => {
    const onNavigate = vi.fn();
    const onNavigateToLeaderboard = vi.fn();
    const onNavigateToMilestones = vi.fn();
    render(
      <AffiliateOverview
        onNavigate={onNavigate}
        onNavigateToLeaderboard={onNavigateToLeaderboard}
        onNavigateToMilestones={onNavigateToMilestones}
      />,
    );

    expect(screen.getByText("Affiliate Dashboard")).toBeTruthy();
    expect(screen.getByText("Recent Payouts")).toBeTruthy();
    expect(screen.getByText("Performance Tips")).toBeTruthy();
    expect(screen.getByText("Your QR code appears here")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Affiliate Leaderboard/ }));
    fireEvent.click(screen.getByRole("button", { name: /Milestone Badges/ }));
    fireEvent.click(screen.getByRole("button", { name: /Custom Short Links/ }));
    fireEvent.click(screen.getByRole("button", { name: /Join New Campaign/ }));
    fireEvent.click(screen.getByRole("button", { name: /Track Performance/ }));
    fireEvent.click(screen.getByRole("button", { name: /Withdraw Earnings/ }));
    expect(onNavigateToLeaderboard).toHaveBeenCalledTimes(1);
    expect(onNavigateToMilestones).toHaveBeenCalledTimes(1);
    expect(onNavigate.mock.calls).toEqual([
      ["custom-links"],
      ["join-campaign"],
      ["my-sales"],
      ["claim-payouts"],
    ]);
  });

  it("creates an encrypted link, displays the QR code, and handles clipboard feedback", async () => {
    render(<AffiliateOverview />);
    fireEvent.click(screen.getByRole("button", { name: "Generate link & QR code" }));
    expect(
      screen.getByText("Enter an affiliate account address and campaign ID to create a link."),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Affiliate wallet"), {
      target: { value: "Gcustom-wallet" },
    });
    fireEvent.change(screen.getByLabelText("Campaign ID"), {
      target: { value: "campaign-42" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate link & QR code" }));
    await screen.findByAltText("QR code for encrypted affiliate tracking link");
    expect(screen.getByText("Encrypted link and QR code are ready.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Download QR/ }).getAttribute("download")).toBe(
      "stormsale-affiliate-qr.png",
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy affiliate link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Link copied to clipboard.")).toBeTruthy();
  });

  it("reports secure-context, QR creation, and clipboard errors", async () => {
    const cryptoWithoutSubtle = {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(1),
    };
    vi.stubGlobal("crypto", cryptoWithoutSubtle);
    render(<AffiliateOverview />);
    fireEvent.change(screen.getByLabelText("Campaign ID"), { target: { value: "campaign-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate link & QR code" }));
    await waitFor(() => expect(screen.getByText(/Use a secure \(HTTPS\) connection/)).toBeTruthy());

    vi.stubGlobal("crypto", {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(1),
      subtle: {
        generateKey: vi.fn().mockResolvedValue({}),
        encrypt: vi.fn().mockResolvedValue(new Uint8Array([1]).buffer),
        exportKey: vi.fn().mockResolvedValue(new Uint8Array(32).buffer),
      },
    });
    mocks.toDataURL.mockRejectedValueOnce(new Error("QR unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Generate link & QR code" }));
    await waitFor(() => expect(screen.getByText(/Could not create your link/)).toBeTruthy());

    mocks.toDataURL.mockResolvedValueOnce("data:image/png;base64,qr");
    fireEvent.click(screen.getByRole("button", { name: "Generate link & QR code" }));
    await screen.findByAltText("QR code for encrypted affiliate tracking link");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("Clipboard denied")) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy affiliate link" }));
    await waitFor(() =>
      expect(
        screen.getByText("Clipboard access is unavailable. Select and copy the link below."),
      ).toBeTruthy(),
    );
  });

  it("re-syncs backend conversions when a stormsale:conversion event fires", async () => {
    const wallet = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    mocks.useWeb3.mockReturnValue({ userAddress: wallet });
    const syncSpy = vi
      .spyOn(conversionAnalytics, "syncBackendConversions")
      .mockResolvedValue({ conversions: [], source: "backend", syncedAt: "" });
    render(<AffiliateOverview />);
    await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1));
    // #720: only the connected affiliate's conversions are requested.
    expect(syncSpy).toHaveBeenCalledWith(undefined, { affiliate: wallet });

    window.dispatchEvent(new CustomEvent("stormsale:conversion"));
    await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(2));

    syncSpy.mockRestore();
  });

  it("shows clean 0.00 XLM empty state with Quick Start Guide CTA, never mock fixtures (#710)", async () => {
    localStorage.setItem("stormsale.pendingCommission", "45.50 XLM");
    render(<AffiliateOverview />);

    expect(await screen.findByText(/No sales yet — your balance is 0\.00 XLM/)).toBeTruthy();
    expect(screen.getAllByText("0.00 XLM")).toHaveLength(3);
    expect(screen.getByText("Pending Commission")).toBeTruthy();
    expect(screen.getByText("Ready to Claim")).toBeTruthy();
    expect(screen.getByText("Total Claimed")).toBeTruthy();
    expect(screen.queryByText("45.50 XLM")).toBeNull();
    expect(screen.queryByText("$12,847")).toBeNull();
    expect(screen.queryByText("Tech Gadgets Pro")).toBeNull();
    expect(screen.getByText(/No payouts claimed yet/)).toBeTruthy();
    // Header CTA + empty-state CTA
    expect(screen.getAllByRole("button", { name: /Quick Start Guide/ })).toHaveLength(2);
    localStorage.removeItem("stormsale.pendingCommission");
  });

  it("renders live KPI values and refetches immediately after claim_payout (#710)", async () => {
    mocks.fetchAffiliateKpis
      .mockResolvedValueOnce({
        ...emptyKpis,
        pendingXlm: 5,
        readyToClaimXlm: 20,
        salesCount: 2,
        isEmpty: false,
      })
      .mockResolvedValue({
        ...emptyKpis,
        pendingXlm: 5,
        readyToClaimXlm: 0,
        totalClaimedXlm: 20,
        salesCount: 2,
        claimCount: 1,
        isEmpty: false,
        recentClaims: [
          {
            campaignId: 101,
            affiliate: "Gaffiliate-wallet",
            amountXlm: 20,
            timestampSecs: 1_800_000_000,
          },
        ],
      });
    render(<AffiliateOverview />);

    expect(await screen.findByText("20.00 XLM")).toBeTruthy();
    expect(screen.getByText("5.00 XLM")).toBeTruthy();

    act(() => window.dispatchEvent(new CustomEvent("stormsale:claim-payout")));
    await waitFor(() => expect(mocks.fetchAffiliateKpis).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Campaign #101")).toBeTruthy();
    expect(screen.getByText(/1 payout settled/)).toBeTruthy();
  });

  it("shows 0.00 XLM plus an error (no fake fallback) when live stats fail (#710)", async () => {
    mocks.fetchAffiliateKpis.mockRejectedValue(new Error("RPC down"));
    render(<AffiliateOverview />);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Live affiliate stats could not be loaded: RPC down/)).toBeTruthy();
    expect(screen.getAllByText("0.00 XLM")).toHaveLength(3);
    expect(screen.queryByText("45.50 XLM")).toBeNull();
  });
});
