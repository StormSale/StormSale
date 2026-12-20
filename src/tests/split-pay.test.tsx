// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SplitPay } from "../pages/SplitPay";

const { useWeb3Mock, executeSplitMock, isPausedMock } = vi.hoisted(() => ({
  useWeb3Mock: vi.fn(),
  executeSplitMock: vi.fn(),
  isPausedMock: vi.fn(),
}));

vi.mock("../context/Web3Context", () => ({
  useWeb3: useWeb3Mock,
}));

vi.mock("../lib/stellar", () => ({
  decodeSorobanContractError: (err: unknown) =>
    err instanceof Error ? err.message : String(err),
  executeSplitContractCall: executeSplitMock,
  isPausedContractQuery: isPausedMock,
}));

describe("SplitPay page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isPausedMock.mockResolvedValue(false);
    useWeb3Mock.mockReturnValue({
      userAddress: "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      connectorType: "freighter",
      isConnected: true,
    });
  });

  afterEach(cleanup);

  it("reviews an equal split and renders a confirmation receipt", async () => {
    executeSplitMock.mockResolvedValueOnce({ success: true, txHash: "tx-split-123" });

    render(<SplitPay />);

    await waitFor(() => {
      expect(isPausedMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /Equal Split/i }));

    const addressInputs = screen.getAllByPlaceholderText("G... Stellar address");
    fireEvent.change(addressInputs[0], {
      target: { value: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" },
    });
    fireEvent.change(addressInputs[1], {
      target: { value: "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ" },
    });
    fireEvent.change(addressInputs[2], {
      target: { value: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" },
    });

    const reviewButton = screen.getByRole("button", { name: /Review Split/i });
    await waitFor(() => {
      expect(reviewButton).toHaveProperty("disabled", false);
    });
    fireEvent.submit(reviewButton.closest("form")!);
    expect(await screen.findByTestId("split-pay-review")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Confirm Split/i }));

    await waitFor(() => {
      expect(executeSplitMock).toHaveBeenCalled();
    });

    expect(await screen.findByTestId("split-pay-receipt")).toBeDefined();
    expect(screen.getByText(/tx-split-123/)).toBeDefined();
  });
});
