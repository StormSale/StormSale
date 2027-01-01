// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WATCHLIST_STORAGE_KEY,
  USER_PROFILE_STORAGE_KEY,
  addCampaignToWatchlist,
  getWatchlistProfileKey,
  isCampaignWatched,
  loadUserProfileRecord,
  loadWatchlist,
  parseDepositEscrowEvent,
  processDepositEscrowEvent,
  removeCampaignFromWatchlist,
  toggleCampaignInWatchlist,
  updateWatchlistEscrow,
} from "../lib/campaignWatchlist";
import { DEFAULT_TOPIC_FILTERS, parseEventTopicName } from "../lib/sorobanEvents";

const browserNotificationMock = vi.hoisted(() => ({
  subscribe: null as null | ((topic: string, cb: (event: Record<string, unknown>) => void) => () => void),
  showNotification: vi.fn(),
}));

vi.mock("../context/SorobanEventsContext", () => ({
  useSorobanEventsActions: () => ({
    reconnect: () => {},
    registerRevalidateListener: () => () => {},
    subscribeToTopic: (topic: string, cb: (event: Record<string, unknown>) => void) => {
      if (browserNotificationMock.subscribe) {
        return browserNotificationMock.subscribe(topic, cb);
      }
      return () => {};
    },
  }),
}));

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: browserNotificationMock.showNotification }),
}));

// BrandedCampaignView is live-only (#706): it loads the ?c= campaign from the
// Soroban contract and merges backend metadata over it. Mock both reads so
// the star toggle bookmarks the merged live campaign, not a demo fixture.
const liveCampaignMock = vi.hoisted(() => ({
  getCampaignContractQuery: vi.fn(),
  fetchCampaign: vi.fn(),
}));

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return { ...actual, getCampaignContractQuery: liveCampaignMock.getCampaignContractQuery };
});

vi.mock("../utils/api", () => ({
  API_URL: "/api",
  fetchCampaign: liveCampaignMock.fetchCampaign,
}));

import { CampaignWatchlist } from "../components/affiliate/CampaignWatchlist";
import { BrandedCampaignView } from "../components/shared/BrandedCampaignView";
import { DEFAULT_BRAND_CONFIG } from "../lib/branding";

const ALICE = "GBOOKMARKALICE";
const ALICE_KEY = getWatchlistProfileKey(ALICE);
const LOCAL_KEY = getWatchlistProfileKey(null);

const sampleCampaign = {
  id: "camp-usdc-101",
  name: "Stellar USDC High-Yield Staking",
  advertiser: "Stellar Lumens DeFi Alliance",
  category: "DeFi & Yield",
  asset: "USDC",
  commissionRate: "12% per deposit",
  clearingPeriod: "7 Days",
  totalPool: "25,000 USDC",
  contractAddress: "CCAMPAIGN_USDC_YIELD_01",
  description: "Promote Circle USDC liquid staking on Soroban.",
  status: "active" as const,
};

beforeEach(() => {
  localStorage.clear();
  browserNotificationMock.showNotification.mockClear();
  browserNotificationMock.subscribe = null;
  liveCampaignMock.getCampaignContractQuery.mockReset();
  liveCampaignMock.fetchCampaign.mockReset().mockResolvedValue(null);
  window.history.pushState({}, "", "/");
});

afterEach(cleanup);

describe("Campaign watchlist persistence (#173)", () => {
  it("persists bookmarks per profile and mirrors them into the user profile", () => {
    const added = addCampaignToWatchlist(ALICE_KEY, sampleCampaign);
    expect(added).toHaveLength(1);
    expect(isCampaignWatched(ALICE_KEY, sampleCampaign.id)).toBe(true);
    // Escrow reserve parsed from totalPool.
    expect(added[0].escrowReserve).toBe(25000);
    expect(added[0].asset).toBe("USDC");

    const profile = loadUserProfileRecord(ALICE_KEY);
    expect(profile?.watchedCampaignIds).toEqual([sampleCampaign.id]);
    expect(loadUserProfileRecord(getWatchlistProfileKey("GBOB"))).toBeNull();

    // Stored in localStorage under the watchlist key too.
    const raw = JSON.parse(localStorage.getItem(WATCHLIST_STORAGE_KEY) || "{}");
    expect(raw[ALICE_KEY]).toHaveLength(1);
    const profiles = JSON.parse(localStorage.getItem(USER_PROFILE_STORAGE_KEY) || "{}");
    expect(profiles[ALICE_KEY].watchedCampaignIds).toEqual([sampleCampaign.id]);
  });

  it("toggles bookmarks and removes them cleanly", () => {
    const on = toggleCampaignInWatchlist(ALICE_KEY, sampleCampaign);
    expect(on.watched).toBe(true);
    expect(loadWatchlist(ALICE_KEY)).toHaveLength(1);

    const off = toggleCampaignInWatchlist(ALICE_KEY, sampleCampaign);
    expect(off.watched).toBe(false);
    expect(loadWatchlist(ALICE_KEY)).toHaveLength(0);
    expect(loadUserProfileRecord(ALICE_KEY)?.watchedCampaignIds).toEqual([]);
  });

  it("updates escrow reserves in delta and set modes", () => {
    addCampaignToWatchlist(ALICE_KEY, sampleCampaign);
    const updated = updateWatchlistEscrow(ALICE_KEY, sampleCampaign.id, 500, "delta");
    expect(updated?.escrowReserve).toBe(25500);
    const reset = updateWatchlistEscrow(ALICE_KEY, sampleCampaign.id, 1000, "set");
    expect(reset?.escrowReserve).toBe(1000);
    expect(removeCampaignFromWatchlist(ALICE_KEY, sampleCampaign.id)).toHaveLength(0);
  });

  it("parses deposit_escrow events from topic arrays and value payloads", () => {
    const parsed = parseDepositEscrowEvent({
      id: "evt-1",
      type: "contract",
      ledger: 4242,
      ledgerClosedAt: "2026-05-01T10:00:00.000Z",
      contractId: "CCAMPAIGN_USDC_YIELD_01",
      topic: ["deposit_escrow", "camp-usdc-101"],
      topicName: "deposit_escrow",
      value: { campaignId: "camp-usdc-101", amount: 2500, asset: "USDC" },
    });
    expect(parsed).toEqual({
      campaignId: "camp-usdc-101",
      contractId: "CCAMPAIGN_USDC_YIELD_01",
      amount: 2500,
      asset: "USDC",
      timestamp: Date.parse("2026-05-01T10:00:00.000Z"),
      txHash: undefined,
      ledger: 4242,
    });

    const stringParsed = parseDepositEscrowEvent({
      topic: ["deposit_escrow", "camp-usdc-101"],
      topicName: "deposit_escrow",
      value: JSON.stringify({ campaign_id: "camp-usdc-101", amount_stroops: "15000000" }),
    });
    expect(stringParsed?.campaignId).toBe("camp-usdc-101");
    expect(stringParsed?.amount).toBe(1.5);
    expect(parseDepositEscrowEvent({ topic: ["create_campaign"], topicName: "create_campaign" })).toBeNull();
  });

  it("normalizes deposit_escrow in the default Soroban topic filters", () => {
    expect(DEFAULT_TOPIC_FILTERS).toContain("deposit_escrow");
    expect(parseEventTopicName(["contract_call", "deposit_escrow"])).toBe("deposit_escrow");
  });

  it("applies deposit events to watched campaigns and produces a notification", () => {
    addCampaignToWatchlist(ALICE_KEY, sampleCampaign);
    const result = processDepositEscrowEvent(ALICE_KEY, {
      topic: ["deposit_escrow", "camp-usdc-101"],
      topicName: "deposit_escrow",
      value: { campaignId: "camp-usdc-101", amount: 1500, asset: "USDC" },
      ledger: 5000,
      ledgerClosedAt: "2026-05-02T12:00:00.000Z",
    });
    expect(result).not.toBeNull();
    expect(result?.campaign.escrowReserve).toBe(26500);
    expect(result?.notification.title).toContain("Stellar USDC High-Yield Staking");
    expect(result?.notification.body).toContain("1,500 USDC");
    expect(result?.notification.body).toContain("26,500 USDC");

    // Unwatched campaigns are ignored.
    expect(
      processDepositEscrowEvent(ALICE_KEY, {
        topic: ["deposit_escrow", "other-campaign"],
        topicName: "deposit_escrow",
        value: { campaignId: "other-campaign", amount: 10 },
      }),
    ).toBeNull();
  });
});

describe("CampaignWatchlist UI and marketplace star (#173)", () => {
  it("renders bookmarked campaigns with active status, commission rate, and escrow reserve", () => {
    addCampaignToWatchlist(LOCAL_KEY, sampleCampaign);
    render(<CampaignWatchlist />);

    expect(screen.getByTestId("campaign-watchlist")).toBeTruthy();
    expect(screen.getByText("Stellar USDC High-Yield Staking")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("12% per deposit")).toBeTruthy();
    expect(screen.getAllByText(/25,000 USDC/).length).toBeGreaterThan(0);
    expect(screen.getByText(/deposit_escrow/)).toBeTruthy();
  });

  it("subscribes to deposit_escrow and surfaces live escrow notifications", async () => {
    addCampaignToWatchlist(LOCAL_KEY, sampleCampaign);
    const depositCallback: { current: ((event: Record<string, unknown>) => void) | null } = {
      current: null,
    };
    browserNotificationMock.subscribe = (_topic, cb) => {
      depositCallback.current = cb;
      return () => {};
    };

    render(<CampaignWatchlist />);
    await waitFor(() => expect(depositCallback.current).not.toBeNull());

    depositCallback.current?.({
      id: "evt-2",
      type: "contract",
      ledger: 999,
      ledgerClosedAt: "2026-05-03T10:00:00.000Z",
      contractId: "CCAMPAIGN_USDC_YIELD_01",
      topic: ["deposit_escrow", "camp-usdc-101"],
      topicName: "deposit_escrow",
      value: { campaignId: "camp-usdc-101", amount: 700, asset: "USDC" },
    });

    await waitFor(() => {
      expect(screen.getByTestId("watchlist-recent-deposits").textContent).toContain(
        "+700 USDC",
      );
    });
    expect(screen.getAllByText(/25,700 USDC/).length).toBeGreaterThan(0);
    expect(browserNotificationMock.showNotification).toHaveBeenCalled();
  });

  it("adds and removes a campaign via the marketplace star toggle", async () => {
    // Live on-chain terms for ?c=101, with backend metadata merged over them:
    // the bookmark must carry the merged name/brand/description, not the
    // brand config's defaults or a "Campaign #101" fallback.
    liveCampaignMock.getCampaignContractQuery.mockResolvedValue({
      id: 101,
      advertiser: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
      commission_rate: 1250,
      commissionRatePercent: 12.5,
      clearing_period: 604800,
      remaining_budget: 50_000_000_000n,
      remainingBudgetStroops: 50_000_000_000n,
      active: true,
      raw: {},
    });
    liveCampaignMock.fetchCampaign.mockResolvedValue({
      id: 101,
      name: "Live Metadata Campaign",
      description: "Merged backend description",
      category: "SaaS",
      brand: "Metadata Brand",
      productUrl: "https://example.com/live-metadata",
    });
    window.history.pushState({}, "", "/?c=101");

    render(<BrandedCampaignView brandConfig={DEFAULT_BRAND_CONFIG} />);

    const star = await screen.findByTestId("branded-watchlist-toggle-101");
    expect(liveCampaignMock.getCampaignContractQuery).toHaveBeenCalledWith(101);
    expect(liveCampaignMock.fetchCampaign).toHaveBeenCalledWith("101");
    expect(screen.getByText("Live Metadata Campaign")).toBeTruthy();
    expect(star.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(star);
    expect(star.getAttribute("aria-pressed")).toBe("true");

    const stored = loadWatchlist(getWatchlistProfileKey(null));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: "101",
      name: "Live Metadata Campaign",
      advertiser: "Metadata Brand",
      category: "SaaS",
      description: "Merged backend description",
      asset: "XLM",
      commissionRate: "12.5%",
      clearingPeriod: "7 days",
      totalPool: "5,000 XLM",
      escrowReserve: 5000,
      status: "active",
    });

    fireEvent.click(star);
    expect(star.getAttribute("aria-pressed")).toBe("false");
    expect(loadWatchlist(getWatchlistProfileKey(null))).toHaveLength(0);
  });
});
