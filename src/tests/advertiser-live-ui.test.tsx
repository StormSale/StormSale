// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Campaign } from "../features/b2b/campaigns/types";

vi.mock("../config/stellar", () => ({
  STELLAR_CONFIG: {
    network: "TESTNET",
    networkPassphrase: "Test SDF Network ; September 2015",
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/testnet",
    contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    nativeAsset: "XLM",
    nativeDecimals: 7,
  },
  SUPPORTED_ESCROW_ASSETS: {
    XLM: {
      code: "XLM",
      name: "Stellar Lumens",
      decimals: 7,
      contractAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    },
  },
  NETWORK_ESCROW_ASSETS: { TESTNET: {}, PUBLIC: {} },
}));

const ADVERTISER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const TX = "b".repeat(64);

const wallet = vi.hoisted(() => ({
  userAddress: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" as string | null,
  isConnected: true,
  connectorType: "passkey" as string | null,
  tokenAllowance: 0,
  topUpCampaignEscrow: vi.fn(),
  refundCampaignEscrow: vi.fn(),
  approveTokenAllowance: vi.fn(),
  refreshTokenAllowance: vi.fn(),
  refreshBalances: vi.fn(),
}));

const notifications = vi.hoisted(() => ({ showNotification: vi.fn() }));

vi.mock("../hooks/useWeb3", () => {
  const value = () => ({ ...wallet });
  return { useWeb3: value, useSafeWeb3: value };
});

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: notifications.showNotification }),
}));

const live = vi.hoisted(() => ({
  fetchAdvertiserCampaigns: vi.fn(),
  fetchOnChainCampaignState: vi.fn(),
}));

vi.mock("../lib/advertiserCampaigns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/advertiserCampaigns")>();
  return {
    ...actual,
    fetchAdvertiserCampaigns: live.fetchAdvertiserCampaigns,
    fetchOnChainCampaignState: live.fetchOnChainCampaignState,
  };
});

import { MyCampaignsList } from "../components/advertiser/MyCampaignsList";
import { CampaignEscrowBudgets } from "../components/advertiser/CampaignEscrowBudgets";
import { toDashboardCampaign } from "../lib/advertiserCampaigns";
import { getLocalStorage } from "../lib/storage";

const liveCampaign = (id: number, budget: number, initial: number, active = true): Campaign =>
  toDashboardCampaign(
    {
      campaignId: id,
      advertiser: ADVERTISER,
      commissionRateBps: 750,
      clearingPeriodSecs: 0,
      budget,
      active,
    },
    { onChainId: id, title: `Live Campaign ${id}`, budget: initial },
  );

beforeEach(() => {
  getLocalStorage().clear();
  notifications.showNotification.mockReset();
  wallet.userAddress = ADVERTISER;
  wallet.isConnected = true;
  wallet.connectorType = "passkey";
  wallet.refundCampaignEscrow.mockReset().mockResolvedValue({ success: true, txHash: TX });
  wallet.topUpCampaignEscrow.mockReset().mockResolvedValue({ success: true, txHash: TX });
  wallet.refreshBalances.mockReset().mockResolvedValue(undefined);
  live.fetchAdvertiserCampaigns.mockReset();
  live.fetchOnChainCampaignState.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("MyCampaignsList live mode (#691)", () => {
  it("shows the wallet's on-chain campaigns and none of the fixtures", async () => {
    live.fetchAdvertiserCampaigns.mockResolvedValue([liveCampaign(12, 900, 1000)]);
    render(<MyCampaignsList />);

    expect(screen.getByRole("status").textContent).toMatch(/Loading your on-chain campaigns/);
    expect(await screen.findByText("Live Campaign 12")).toBeTruthy();
    expect(live.fetchAdvertiserCampaigns).toHaveBeenCalledWith(ADVERTISER);
    expect(screen.queryByText("Tech Gadgets Pro")).toBeNull();
    expect(screen.getByText(/7.5%/)).toBeTruthy();
    expect(screen.getByText(/Instant clearing/)).toBeTruthy();
  });

  it("shows an honest empty state when the wallet has no on-chain campaigns", async () => {
    live.fetchAdvertiserCampaigns.mockResolvedValue([]);
    render(<MyCampaignsList />);
    expect(await screen.findByText("Create your first live campaign")).toBeTruthy();
    expect(screen.queryByText("Tech Gadgets Pro")).toBeNull();
  });

  it("reports a load failure and retries without falling back to fixtures", async () => {
    live.fetchAdvertiserCampaigns
      .mockRejectedValueOnce(new Error("Campaign index request failed (HTTP 503)."))
      .mockResolvedValueOnce([liveCampaign(4, 50, 100)]);
    render(<MyCampaignsList />);

    expect((await screen.findByRole("alert")).textContent).toMatch(/HTTP 503/);
    expect(screen.queryByText("Tech Gadgets Pro")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    expect(await screen.findByText("Live Campaign 4")).toBeTruthy();
  });

  it("keeps the sandbox fixtures for the mock connector", async () => {
    wallet.connectorType = "mock";
    render(<MyCampaignsList />);
    expect(screen.getByText("Tech Gadgets Pro")).toBeTruthy();
    expect(live.fetchAdvertiserCampaigns).not.toHaveBeenCalled();
  });
});

describe("refund_escrow confirmation (#693)", () => {
  it("shows the live refundable budget, refunds by on-chain id and marks the campaign closed", async () => {
    live.fetchAdvertiserCampaigns.mockResolvedValue([liveCampaign(12, 900, 1000)]);
    live.fetchOnChainCampaignState.mockResolvedValue({
      campaignId: 12,
      advertiser: ADVERTISER,
      commissionRateBps: 750,
      clearingPeriodSecs: 0,
      budget: 876.5,
      active: true,
    });
    render(<MyCampaignsList />);
    await screen.findByText("Live Campaign 12");

    fireEvent.click(
      screen.getByRole("button", { name: /Close Live Campaign 12 and refund escrow/i }),
    );
    const dialog = screen.getByRole("dialog", { name: /Close campaign and refund escrow/i });
    expect(dialog).toBeTruthy();
    // The amount comes from get_campaign, not the cached 900 on the card.
    expect((await screen.findByTestId("refundable-amount")).textContent).toContain("876.5");
    expect(live.fetchOnChainCampaignState).toHaveBeenCalledWith(12);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirm refund/i }));
    });

    expect(wallet.refundCampaignEscrow).toHaveBeenCalledWith(12);
    expect(wallet.refreshBalances).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(notifications.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "success",
        actionUrl: `https://stellar.expert/explorer/testnet/tx/${TX}`,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Completed/i }));
    const link = screen.getByRole("link", { name: "View tx" }) as HTMLAnchorElement;
    expect(link.href).toBe(`https://stellar.expert/explorer/testnet/tx/${TX}`);
  });

  it("does not mark the campaign closed when no on-chain hash comes back", async () => {
    live.fetchAdvertiserCampaigns.mockResolvedValue([liveCampaign(12, 900, 1000)]);
    live.fetchOnChainCampaignState.mockResolvedValue({
      campaignId: 12,
      advertiser: ADVERTISER,
      commissionRateBps: 750,
      clearingPeriodSecs: 0,
      budget: 900,
      active: true,
    });
    wallet.refundCampaignEscrow.mockResolvedValue({ success: true, txHash: "tx_fake_123" });
    render(<MyCampaignsList />);
    await screen.findByText("Live Campaign 12");

    fireEvent.click(
      screen.getByRole("button", { name: /Close Live Campaign 12 and refund escrow/i }),
    );
    await screen.findByTestId("refundable-amount");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirm refund/i }));
    });

    expect(notifications.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: "Refund Failed" }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText(/Escrow Refunded/)).toBeNull();
  });

  it("disables confirmation while the on-chain budget is zero", async () => {
    live.fetchAdvertiserCampaigns.mockResolvedValue([liveCampaign(12, 10, 1000)]);
    live.fetchOnChainCampaignState.mockResolvedValue({
      campaignId: 12,
      advertiser: ADVERTISER,
      commissionRateBps: 750,
      clearingPeriodSecs: 0,
      budget: 0,
      active: true,
    });
    render(<MyCampaignsList />);
    await screen.findByText("Live Campaign 12");
    fireEvent.click(
      screen.getByRole("button", { name: /Close Live Campaign 12 and refund escrow/i }),
    );
    await screen.findByText(/no remaining escrow/i);
    expect(
      (screen.getByRole("button", { name: /Confirm refund/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("CampaignEscrowBudgets (#700)", () => {
  it("re-reads get_campaign budgets on an interval and warns below 20%", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const loadCampaigns = vi.fn().mockResolvedValue([liveCampaign(3, 500, 1000)]);
    const budgets = [450, 150];
    const readCampaign = vi.fn(async () => ({
      campaignId: 3,
      advertiser: ADVERTISER,
      commissionRateBps: 750,
      clearingPeriodSecs: 0,
      budget: budgets.shift() ?? 150,
      active: true,
    }));
    render(
      <CampaignEscrowBudgets
        pollingIntervalMs={3000}
        loadCampaigns={loadCampaigns}
        readCampaign={readCampaign}
      />,
    );

    expect((await screen.findByTestId("campaign-budget-3")).textContent).toContain("500");
    expect(screen.queryByTestId("low-escrow-warning")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId("campaign-budget-3").textContent).toContain("450");

    // A log_sale deducts commission on-chain; the next poll shows it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId("campaign-budget-3").textContent).toContain("150");
    expect(screen.getByTestId("low-escrow-warning").textContent).toMatch(/below 20%/);
  });

  it("tops up a low campaign through top_up_budget and refreshes", async () => {
    const loadCampaigns = vi.fn().mockResolvedValue([liveCampaign(3, 100, 1000)]);
    const readCampaign = vi.fn(async () => ({
      campaignId: 3,
      advertiser: ADVERTISER,
      commissionRateBps: 750,
      clearingPeriodSecs: 0,
      budget: 600,
      active: true,
    }));
    render(<CampaignEscrowBudgets loadCampaigns={loadCampaigns} readCampaign={readCampaign} />);

    fireEvent.click(await screen.findByRole("button", { name: /Top Up Budget · Live Campaign 3/ }));
    fireEvent.change(screen.getByLabelText("Top-up amount (XLM)"), { target: { value: "500" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit top_up_budget/ }));
    });

    expect(wallet.topUpCampaignEscrow).toHaveBeenCalledWith(3, 500);
    await waitFor(() =>
      expect(screen.getByTestId("campaign-budget-3").textContent).toContain("600"),
    );
    expect(screen.queryByTestId("low-escrow-warning")).toBeNull();
    expect(
      (screen.getByRole("link", { name: /View on Stellar Expert/ }) as HTMLAnchorElement).href,
    ).toContain(TX);
  });

  it("renders nothing for the mock connector", () => {
    wallet.connectorType = "mock";
    const loadCampaigns = vi.fn();
    const { container } = render(<CampaignEscrowBudgets loadCampaigns={loadCampaigns} />);
    expect(container.innerHTML).toBe("");
    expect(loadCampaigns).not.toHaveBeenCalled();
  });
});
