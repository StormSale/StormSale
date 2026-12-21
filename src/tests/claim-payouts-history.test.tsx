import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({
    userAddress: "GAFFILIATE1234567890",
    batchClaimPayoutsOnChain: vi.fn(),
    claimPayoutOnChain: vi.fn(),
    refreshBalances: vi.fn(),
  }),
}));

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({
    showNotification: vi.fn(),
  }),
}));

describe("ClaimPayouts Live Payout History Hydration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            id: "p1",
            campaignId: 101,
            amount: "150.00",
            asset: "USDC",
            timestamp: 1730000000000,
            txHash: "abcd1234efgh5678",
          },
        ],
      }),
    );
  });

  it("renders live payout history table with dates, campaign IDs, amounts, assets, and stellar expert links", async () => {
    render(<ClaimPayouts />);

    expect(screen.getByText(/Live Payout History/i)).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText("#101")).toBeDefined();
      expect(screen.getByText("150.00")).toBeDefined();
      expect(screen.getByText("USDC")).toBeDefined();
      const txLink = screen.getByText(/View Tx/i).closest("a");
      expect(txLink).toBeDefined();
      expect(txLink?.getAttribute("href")).toContain("stellar.expert/explorer/testnet/tx/abcd1234efgh5678");
    });
  });
});
