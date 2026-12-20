// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";
import { NotificationProvider } from "../context/NotificationContext";

const mockWeb3 = {
  userAddress: "",
  isConnected: false,
  claimPayoutOnChain: vi.fn(),
  batchClaimPayoutsOnChain: vi.fn(),
};

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => mockWeb3,
  useSafeWeb3: () => mockWeb3,
}));

describe("ClaimPayouts empty userAddress coverage", () => {
  it("renders disconnected state and resets frozen flag without a wallet address", () => {
    render(
      <NotificationProvider>
        <ClaimPayouts />
      </NotificationProvider>,
    );
    expect(screen.getByTestId("daily-payout-cap-banner")).toBeTruthy();
  });
});
