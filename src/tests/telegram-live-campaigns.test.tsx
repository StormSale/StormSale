// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  web3: {
    userAddress: null as string | null,
    isConnected: true,
    connectorType: "freighter" as string | null,
    xlmBalance: "50",
  },
  copyReferralLink: vi.fn(async (_url: string) => true),
  triggerHaptic: vi.fn(() => true),
  shareReferral: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => mocks.web3 }));
vi.mock("../hooks/useTelegram", () => ({
  useTelegram: () => ({
    isTelegram: true,
    user: { id: 1, first_name: "Ada" },
    platform: "ios",
    shareReferral: mocks.shareReferral,
    copyReferralLink: mocks.copyReferralLink,
    triggerHaptic: mocks.triggerHaptic,
  }),
}));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: mocks.notify }),
}));
vi.mock("../lib/stellar", () => ({ getCampaignContractQuery: vi.fn() }));
vi.mock("../config/stellar", () => ({
  STELLAR_CONFIG: { network: "TESTNET", contractId: "CESCROWCONTRACT" },
}));

import { TelegramCampaignBrowser } from "../components/affiliate/TelegramCampaignBrowser";
import {
  fetchLiveTelegramCampaigns,
  formatClearing,
  toLiveTelegramCampaign,
  type LiveTelegramCampaign,
} from "../lib/liveTelegramCampaigns";
import { setCampaignVisibility } from "../lib/campaignAccess";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const ADVERTISER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";

const chain = (over: Record<string, unknown> = {}) => ({
  id: 12,
  advertiser: ADVERTISER,
  commission_rate: 1250,
  clearing_period: 604800,
  budget: 2_500_000_000n,
  active: true,
  ...over,
});

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

const liveCampaign = (over: Partial<LiveTelegramCampaign> = {}): LiveTelegramCampaign => ({
  id: "12",
  name: "Launch Week",
  advertiser: "GCEZ…74JZ",
  category: "defi",
  asset: "XLM",
  commissionRate: "12.5% on sale",
  clearingPeriod: "7 Days",
  totalPool: "250 XLM",
  activeAffiliates: 0,
  contractAddress: "CESCROWCONTRACT",
  description: "Promote the launch",
  ...over,
});

beforeEach(() => {
  localStorage.clear();
  mocks.web3 = {
    userAddress: AFFILIATE,
    isConnected: true,
    connectorType: "freighter",
    xlmBalance: "50",
  };
  mocks.copyReferralLink.mockClear();
  mocks.notify.mockClear();
  mocks.shareReferral.mockClear();
});
afterEach(cleanup);

describe("live Telegram campaigns (#715)", () => {
  it("builds rows from the index and get_campaign", () => {
    expect(
      toLiveTelegramCampaign(
        {
          onChainId: "12",
          title: "Launch Week",
          tags: "defi, yield",
          currency: "usdc",
          description: "d",
        },
        chain(),
      ),
    ).toEqual({
      id: "12",
      name: "Launch Week",
      advertiser: "GCEZ…74JZ",
      category: "defi",
      asset: "USDC",
      commissionRate: "12.5% on sale",
      clearingPeriod: "7 Days",
      totalPool: "250 USDC",
      activeAffiliates: 0,
      contractAddress: "CESCROWCONTRACT",
      description: "d",
    });
    // Falls back to the index's advertiser and a generic name / category.
    expect(
      toLiveTelegramCampaign(
        { onChainId: "3", advertiser: { walletAddress: "GSHORT" }, currency: "BTC" },
        chain({ id: 3, advertiser: undefined }),
      ),
    ).toMatchObject({
      name: "Campaign #3",
      advertiser: "GSHORT",
      category: "On-chain campaign",
      asset: "XLM",
    });
  });

  it("drops inactive, drained and malformed campaigns", () => {
    expect(toLiveTelegramCampaign({ onChainId: "12" }, chain({ active: false }))).toBeNull();
    expect(toLiveTelegramCampaign({ onChainId: "12" }, chain({ budget: 0n }))).toBeNull();
    expect(toLiveTelegramCampaign({ onChainId: "12" }, chain({ commission_rate: "x" }))).toBeNull();
    expect(toLiveTelegramCampaign({ onChainId: "12" }, null)).toBeNull();
  });

  it("formats clearing periods", () => {
    expect(formatClearing(0)).toBe("Instant");
    expect(formatClearing(86400)).toBe("1 Day");
    expect(formatClearing(3600)).toBe("1 Hour");
    expect(formatClearing(7200)).toBe("2 Hours");
    expect(formatClearing(120)).toBe("2 Min");
    expect(formatClearing(45)).toBe("45s");
  });

  it("loads the index, reads each campaign on-chain and skips failures", async () => {
    const getCampaign = vi.fn(async (id: number) => {
      if (id === 2) throw new Error("rpc");
      if (id === 3) return chain({ id: 3, active: false });
      return chain({ id });
    });
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        json(200, [
          { onChainId: "1", title: "One" },
          { onChainId: "2", title: "Two" },
          { onChainId: "3", title: "Three" },
          { onChainId: "draft", title: "Not deployed" },
          "junk",
        ]),
      );
    const rows = await fetchLiveTelegramCampaigns({ fetchFn, getCampaign });
    expect(rows.map((r) => r.name)).toEqual(["One"]);
    expect(String(fetchFn.mock.calls[0][0])).toMatch(/\/campaigns$/);
    expect(getCampaign).toHaveBeenCalledTimes(3);

    await expect(
      fetchLiveTelegramCampaigns({
        fetchFn: vi.fn().mockResolvedValue(json(500, {})),
        getCampaign,
      }),
    ).rejects.toThrow("HTTP 500");
    await expect(
      fetchLiveTelegramCampaigns({
        fetchFn: vi.fn().mockResolvedValue(json(200, { nope: 1 })),
        getCampaign,
      }),
    ).rejects.toThrow("unexpected response");
    await expect(
      fetchLiveTelegramCampaigns({
        fetchFn: vi.fn().mockResolvedValue(json(200, { campaigns: [] })),
        getCampaign,
      }),
    ).resolves.toEqual([]);
  });
});

describe("TelegramCampaignBrowser live mode (#715)", () => {
  it("lists live campaigns and copies a tracking link bound to the wallet", async () => {
    render(<TelegramCampaignBrowser loadLiveCampaigns={async () => [liveCampaign()]} />);
    expect(await screen.findByText("Launch Week")).toBeTruthy();
    expect(screen.queryByText("Stellar USDC High-Yield Staking")).toBeNull();
    expect(screen.queryByText(/Affiliates$/)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByTestId("btn-copy-campaign-12"));
    });
    const url = new URL(mocks.copyReferralLink.mock.calls[0][0]);
    expect(url.searchParams.get("campaign")).toBe("12");
    expect(url.searchParams.get("ref")).toBe(AFFILIATE);
  });

  it("refuses a link for a private campaign the affiliate is not approved for", async () => {
    setCampaignVisibility(12, ADVERTISER, "private");
    render(<TelegramCampaignBrowser loadLiveCampaigns={async () => [liveCampaign()]} />);
    expect(
      await screen.findByDisplayValue("Apply to this private campaign to get a link"),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByTestId("btn-copy-campaign-12"));
    });
    expect(mocks.copyReferralLink).not.toHaveBeenCalled();
    expect(mocks.triggerHaptic).toHaveBeenCalledWith("error");
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Link Not Available" }),
    );
  });

  it("shows an empty state, and an error with retry", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("index down")).mockResolvedValueOnce([]);
    render(<TelegramCampaignBrowser loadLiveCampaigns={load} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/index down/);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No active funded campaigns on-chain right now.")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the fixture list for the mock connector", async () => {
    mocks.web3 = { ...mocks.web3, connectorType: "mock" };
    const load = vi.fn();
    render(<TelegramCampaignBrowser loadLiveCampaigns={load} />);
    expect(await screen.findByText("Stellar USDC High-Yield Staking")).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });
});
