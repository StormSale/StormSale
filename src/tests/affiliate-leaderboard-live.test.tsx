// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  web3: {
    userAddress: null as string | null,
    isConnected: true,
    connectorType: "freighter" as string | null,
  },
}));

vi.mock("../context/Web3Context", () => ({
  useWeb3: () => mocks.web3,
  Web3Provider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: vi.fn() }),
}));
vi.mock("../lib/stellar", () => ({ mintMilestoneBadgeContractCall: vi.fn() }));
vi.mock("../config/stellar", () => ({ STELLAR_CONFIG: { network: "TESTNET" } }));
vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    tr: ({ children, ...props }: any) => <tr {...props}>{children}</tr>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}));

import { AffiliateLeaderboard } from "../components/affiliate/AffiliateLeaderboard";
import {
  affiliateExplorerUrl,
  fetchLiveLeaderboard,
  parseLeaderboardEntry,
  rankLiveLeaderboard,
} from "../lib/liveLeaderboard";
import { setAffiliatePrivacy } from "../lib/affiliateLeaderboard";

const A = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const B = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const C = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  mocks.web3 = { userAddress: null, isConnected: true, connectorType: "freighter" };
  fetchSpy = vi.spyOn(globalThis, "fetch");
});
afterEach(() => {
  cleanup();
  fetchSpy.mockRestore();
});

describe("live leaderboard data (#714)", () => {
  it("parses entries, dropping malformed rows and converting stroops", () => {
    expect(parseLeaderboardEntry({ address: A, claimedVolume: 12.5, payoutCount: 2 })).toEqual({
      address: A,
      claimedVolume: 12.5,
      payoutCount: 2,
      lastClaimedAt: undefined,
    });
    expect(
      parseLeaderboardEntry({ address: A, claimedVolume: "12500000000", payoutCount: 1 }, true),
    ).toMatchObject({ claimedVolume: 1250 });
    expect(
      parseLeaderboardEntry({ address: "seed-affiliate", claimedVolume: 1, payoutCount: 1 }),
    ).toBeNull();
    expect(parseLeaderboardEntry({ address: A, claimedVolume: -1, payoutCount: 1 })).toBeNull();
    expect(parseLeaderboardEntry({ address: A, claimedVolume: 1, payoutCount: 1.5 })).toBeNull();
    expect(parseLeaderboardEntry(null)).toBeNull();
  });

  it("fetches by timeframe and throws on failures", async () => {
    fetchSpy.mockResolvedValueOnce(
      json(200, {
        unit: "stroops",
        entries: [{ address: A, claimedVolume: "50000000", payoutCount: 1 }],
      }),
    );
    await expect(fetchLiveLeaderboard("weekly")).resolves.toEqual([
      { address: A, claimedVolume: 5, payoutCount: 1, lastClaimedAt: undefined },
    ]);
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/leaderboard\?timeframe=weekly$/);

    fetchSpy.mockResolvedValueOnce(json(502, {}));
    await expect(fetchLiveLeaderboard("monthly")).rejects.toThrow("HTTP 502");
    fetchSpy.mockResolvedValueOnce(json(200, { rows: [] }));
    await expect(fetchLiveLeaderboard("monthly")).rejects.toThrow("unexpected response");
  });

  it("ranks by claimed volume, or by payout count, and searches", () => {
    const entries = [
      { address: A, claimedVolume: 10, payoutCount: 5 },
      { address: B, claimedVolume: 30, payoutCount: 1 },
      { address: C, claimedVolume: 20, payoutCount: 2 },
    ];
    const byVolume = rankLiveLeaderboard(entries);
    expect(byVolume.items.map((i) => [i.rank, i.address])).toEqual([
      [1, B],
      [2, C],
      [3, A],
    ]);
    expect(byVolume.stats).toMatchObject({
      totalMonthlyVolume: 60,
      activeAffiliatesCount: 3,
      topAffiliateMonthlyVolume: 30,
    });
    expect(rankLiveLeaderboard(entries, { sortBy: "conversions" }).items[0].address).toBe(A);
    expect(rankLiveLeaderboard(entries, { search: "gcez" }).items.map((i) => i.address)).toEqual([
      B,
    ]);
    expect(rankLiveLeaderboard(entries, { search: "3" }).items.some((i) => i.rank === 3)).toBe(
      true,
    );
    expect(rankLiveLeaderboard([]).items).toEqual([]);
  });

  it("links to the testnet account page", () => {
    expect(affiliateExplorerUrl(A)).toBe(`https://stellar.expert/explorer/testnet/account/${A}`);
  });
});

describe("AffiliateLeaderboard live mode (#714)", () => {
  it("ranks live affiliates with Stellar Expert links and no seeded rows", async () => {
    setAffiliatePrivacy(C, true);
    fetchSpy.mockResolvedValue(
      json(200, {
        entries: [
          { address: A, claimedVolume: 100, payoutCount: 3 },
          { address: B, claimedVolume: 250, payoutCount: 4 },
          { address: C, claimedVolume: 50, payoutCount: 1 },
        ],
      }),
    );
    render(<AffiliateLeaderboard />);

    const links = await screen.findAllByRole("link", { name: /on Stellar Expert/ });
    const hrefs = links.map((l) => l.getAttribute("href"));
    expect(hrefs).toContain(`https://stellar.expert/explorer/testnet/account/${A}`);
    expect(hrefs).toContain(`https://stellar.expert/explorer/testnet/account/${B}`);
    // The masked affiliate keeps their address off the page.
    expect(hrefs.some((h) => h?.includes(C))).toBe(false);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText(B)).toBeTruthy();
    expect(screen.getAllByText("250 XLM").length).toBeGreaterThan(0);
    expect(screen.queryByText("+24.5% vs last month")).toBeNull();
  });

  it("shows a clean empty state when no payouts exist yet", async () => {
    fetchSpy.mockResolvedValue(json(200, { entries: [] }));
    render(<AffiliateLeaderboard />);
    expect(await screen.findByText(/No payouts have been claimed on-chain yet/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /on Stellar Expert/ })).toBeNull();
  });

  it("reports a failed load and retries, refetching on timeframe changes", async () => {
    fetchSpy.mockResolvedValueOnce(json(503, {}));
    render(<AffiliateLeaderboard />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/HTTP 503/);

    fetchSpy.mockResolvedValue(
      json(200, { entries: [{ address: A, claimedVolume: 7, payoutCount: 1 }] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findAllByRole("link", { name: /on Stellar Expert/ })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "This Week" }));
    await waitFor(() =>
      expect(String(fetchSpy.mock.calls.at(-1)?.[0])).toMatch(/timeframe=weekly$/),
    );
  });

  it("keeps the seeded board for the mock connector", () => {
    mocks.web3 = { userAddress: null, isConnected: true, connectorType: "mock" };
    render(<AffiliateLeaderboard />);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByText(/No payouts have been claimed/)).toBeNull();
  });
});
