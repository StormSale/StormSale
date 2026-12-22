// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const web3 = vi.hoisted(() => ({ value: { userAddress: null as string | null } }));
const notify = vi.hoisted(() => vi.fn());

vi.mock("../hooks/useWeb3", () => ({ useSafeWeb3: () => web3.value }));
vi.mock("../lib/rpcFallback", () => ({ rpcFallbackManager: { executeWithFallback: vi.fn() } }));
vi.mock("../config/stellar", () => ({ STELLAR_CONFIG: { horizonUrl: "https://horizon.test" } }));

import { NotificationContext } from "../context/NotificationContext";
import { SalesList, type Sale } from "../components/affiliate/SalesList";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const XLM = 10_000_000n;
const NOW = Date.parse("2026-12-18T12:00:00Z");
const nowS = NOW / 1000;

const sale = (over: Partial<Sale> = {}): Sale => ({
  id: 1,
  affiliate: AFFILIATE,
  saleAmount: "0",
  commissionAmount: "0",
  timestamp: nowS - 100,
  clearingPeriod: 604800,
  claimed: false,
  campaignId: 7,
  ...over,
});

const renderList = (props: Parameters<typeof SalesList>[0]) =>
  render(
    <NotificationContext.Provider value={{ showNotification: notify } as never}>
      <SalesList {...props} />
    </NotificationContext.Provider>,
  );

const row = () => screen.getAllByRole("row")[1];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  web3.value = { userAddress: AFFILIATE };
  notify.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SalesList live clearing (#719)", () => {
  it("re-reads sales with get_sale / get_campaign and counts down on ledger time", async () => {
    const getSale = vi.fn().mockResolvedValue({
      amount: 200n * XLM,
      commission: 20n * XLM,
      timestamp: BigInt(nowS - 50),
      claimed: false,
    });
    const getCampaign = vi.fn().mockResolvedValue({ clearing_period: 60 });
    // Ledger time is 5 s ahead of this device.
    const loadLedgerOffset = vi.fn().mockResolvedValue(5);
    renderList({ sales: [sale()], clearingDeps: { getSale, getCampaign }, loadLedgerOffset });

    await waitFor(() =>
      expect(screen.getByTestId("ledger-clock-status").textContent).toBe(
        "Countdown on ledger time",
      ),
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("btn-refresh-onchain"));
    });
    expect(getSale).toHaveBeenCalledWith(7, AFFILIATE);
    expect(getCampaign).toHaveBeenCalledWith(7);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Sales Refreshed" }));

    // timestamp + 60 − (now + 5) = 5 s left.
    expect(within(row()).getByText("5s")).toBeTruthy();
    expect(row().textContent).toContain("200");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(within(row()).getAllByText("Ready to Claim").length).toBeGreaterThan(0);
  });

  it("shows an instant (0 s) campaign as ready at once", async () => {
    renderList({
      sales: [sale({ clearingPeriod: 0, timestamp: nowS })],
      loadLedgerOffset: async () => 0,
    });
    expect(within(row()).getAllByText("Ready to Claim").length).toBeGreaterThan(0);
  });

  it("marks a sale claimed on-chain and reports partial failures", async () => {
    const getSale = vi
      .fn()
      .mockResolvedValueOnce({ amount: XLM, commission: XLM, timestamp: 1n, claimed: true })
      .mockRejectedValueOnce(new Error("simulation failed"));
    renderList({
      sales: [sale(), sale({ id: 2, campaignId: 8 })],
      clearingDeps: { getSale, getCampaign: vi.fn().mockResolvedValue({ clearing_period: 0 }) },
      loadLedgerOffset: vi.fn().mockRejectedValue(new Error("horizon down")),
    });
    expect(screen.getByTestId("ledger-clock-status").textContent).toBe("Countdown on device time");
    await act(async () => {
      fireEvent.click(screen.getByTestId("btn-refresh-onchain"));
    });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Refresh Incomplete",
        message: expect.stringContaining("1 of 2 sales refreshed. simulation failed"),
      }),
    );
  });

  it("asks for a wallet and hides the button for sales without a campaign id", async () => {
    web3.value = { userAddress: null };
    const { unmount } = renderList({ sales: [sale()], loadLedgerOffset: async () => 0 });
    await act(async () => {
      fireEvent.click(screen.getByTestId("btn-refresh-onchain"));
    });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Wallet Required" }));
    unmount();

    const loadLedgerOffset = vi.fn();
    renderList({ sales: [sale({ campaignId: undefined })], loadLedgerOffset });
    expect(screen.queryByTestId("btn-refresh-onchain")).toBeNull();
    expect(loadLedgerOffset).not.toHaveBeenCalled();
  });
});
