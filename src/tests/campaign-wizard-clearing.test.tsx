// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const web3 = vi.hoisted(() => ({
  userAddress: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  createCampaignOnChain: vi.fn(),
}));

vi.mock("../hooks/useWeb3", () => ({
  useSafeWeb3: () => web3,
  useWeb3: () => web3,
}));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: vi.fn() }),
}));

import { CreateCampaignWizard } from "../components/advertiser/CreateCampaignWizard";

async function goToClearingStep() {
  render(<CreateCampaignWizard />);
  await act(async () => {
    fireEvent.click(screen.getByTestId("wizard-next-step-1"));
  });
}

beforeEach(() => {
  web3.createCampaignOnChain.mockReset().mockResolvedValue({
    success: true,
    campaignId: 42,
    txHash: "c".repeat(64),
  });
});
afterEach(cleanup);

describe("CreateCampaignWizard clearing period presets (#701)", () => {
  it("offers the five presets and deploys an Instant campaign with clearing_period = 0", async () => {
    await goToClearingStep();
    const presets = screen.getByTestId("wizard-clearing-presets");
    expect(Array.from(presets.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
      "Instant (0s — Testnet / Fast Payout)",
      "1 Hour",
      "24 Hours",
      "7 Days",
      "14 Days",
    ]);

    fireEvent.click(screen.getByRole("button", { name: /Instant \(0s/ }));
    expect(screen.getByRole("button", { name: /Instant \(0s/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect((screen.getByTestId("wizard-clearing-period") as HTMLInputElement).value).toBe("0");

    await act(async () => {
      fireEvent.click(screen.getByTestId("wizard-next-step-2"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("wizard-sign-escrow"));
    });

    expect(web3.createCampaignOnChain).toHaveBeenCalledTimes(1);
    expect(web3.createCampaignOnChain.mock.calls[0][3]).toBe(0);
  });

  it("passes the selected preset instead of a hardcoded 24 hours", async () => {
    await goToClearingStep();
    fireEvent.click(screen.getByRole("button", { name: "14 Days" }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("wizard-next-step-2"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("wizard-sign-escrow"));
    });
    expect(web3.createCampaignOnChain.mock.calls[0][3]).toBe(1209600);
  });

  it("blocks a negative clearing period", async () => {
    await goToClearingStep();
    fireEvent.change(screen.getByTestId("wizard-clearing-period"), { target: { value: "-60" } });
    expect(screen.getByRole("alert").textContent).toBe("Clearing period cannot be negative");
    expect((screen.getByTestId("wizard-next-step-2") as HTMLButtonElement).disabled).toBe(true);
  });
});
