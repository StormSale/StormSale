import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SplitPay } from "../pages/SplitPay";

const mockShowNotification = vi.fn();
const mockUseWeb3 = vi.fn();

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => mockUseWeb3(),
}));

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: mockShowNotification }),
}));

describe("SplitPay", () => {
  const onBack = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseWeb3.mockReturnValue({
      isConnected: true,
      userAddress: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    });
  });

  it("renders total amount, asset selector, and initial 2 recipients summing to 100.00%", () => {
    render(<SplitPay onBack={onBack} />);
    expect(screen.getByText("Team & Hackathon Split Pay")).toBeTruthy();
    expect(screen.getByTestId("split-bps-counter").textContent).toContain("100.00% (10,000 bps)");
    expect(screen.getByLabelText("Total Amount")).toBeTruthy();
    expect(screen.getByLabelText("Asset")).toBeTruthy();
  });

  it("allows adding and removing teammates and updates payout calculations", () => {
    render(<SplitPay onBack={onBack} />);
    const addBtn = screen.getByRole("button", { name: /Add Teammate/i });
    fireEvent.click(addBtn);
    expect(screen.getByLabelText("Teammate #3 Stellar Address (G...)")).toBeTruthy();

    const removeBtn = screen.getByRole("button", { name: "Remove teammate 3" });
    fireEvent.click(removeBtn);
    expect(screen.queryByLabelText("Teammate #3 Stellar Address (G...)")).toBeNull();
  });

  it("shows inline error for invalid Stellar address and disables submit", () => {
    render(<SplitPay onBack={onBack} />);
    const addr1 = screen.getByLabelText("Teammate #1 Stellar Address (G...)");
    fireEvent.change(addr1, { target: { value: "INVALID_KEY" } });
    expect(screen.getByText("Invalid Stellar G... public key")).toBeTruthy();

    const submitBtn = screen.getByRole("button", { name: /Execute XLM Split Pay/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("enables submit when all addresses are valid Stellar G... keys and shares sum to 100%", () => {
    render(<SplitPay onBack={onBack} />);
    const validKey = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    fireEvent.change(screen.getByLabelText("Teammate #1 Stellar Address (G...)"), {
      target: { value: validKey },
    });
    fireEvent.change(screen.getByLabelText("Teammate #2 Stellar Address (G...)"), {
      target: { value: validKey },
    });

    const submitBtn = screen.getByRole("button", { name: /Execute XLM Split Pay/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });
});
