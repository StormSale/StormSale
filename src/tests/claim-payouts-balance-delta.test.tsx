import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";
import { NotificationProvider } from "../context/NotificationContext";

const AFFILIATE = "GAFFILIATE_DELTA_TEST_WALLET_12345";

const mockClaimPayoutOnChain = vi.fn();
const mockRefreshBalances = vi.fn();

let currentXlmBalance = 100.00;

const mockWeb3 = {
  userAddress: AFFILIATE,
  isConnected: true,
  xlmBalance: currentXlmBalance,
  claimPayoutOnChain: (...a: unknown[]) => mockClaimPayoutOnChain(...a),
  batchClaimPayoutsOnChain: vi.fn(),
  refreshBalances: async () => {
    currentXlmBalance = 110.00;
    await mockRefreshBalances();
  },
};

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({
    ...mockWeb3,
    xlmBalance: currentXlmBalance,
  }),
  useSafeWeb3: () => ({
    ...mockWeb3,
    xlmBalance: currentXlmBalance,
  }),
}));

describe("ClaimPayouts live post-claim XLM balance delta", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    currentXlmBalance = 100.00;
    mockClaimPayoutOnChain.mockResolvedValue({ success: true, txHash: "0xdelta123456" });
  });

  it("displays live post-claim XLM balance delta after refreshBalances confirms settlement", async () => {
    render(
      React.createElement(
        NotificationProvider,
        null,
        React.createElement(ClaimPayouts),
      ),
    );

    await waitFor(() => expect(screen.getByTestId("btn-claim-single-101")).toBeTruthy());

    fireEvent.click(screen.getByTestId("btn-claim-single-101"));

    await waitFor(() => {
      const deltaBadge = screen.getByTestId("live-balance-delta");
      expect(deltaBadge).toBeTruthy();
      expect(deltaBadge.textContent).toContain("+10.00 XLM");
    });
  });
});
