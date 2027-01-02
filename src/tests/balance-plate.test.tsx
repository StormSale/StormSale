// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const USER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const RECIPIENT = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

const web3 = vi.hoisted(() => ({
  value: null as null | Record<string, unknown>,
}));
vi.mock("../hooks/useWeb3", () => ({
  useSafeWeb3: () => web3.value,
  useWeb3: () => web3.value,
}));

const sendMock = vi.hoisted(() => ({ sendPayment: vi.fn() }));
vi.mock("../features/funds/send", async (orig) => ({
  ...(await orig<typeof import("../features/funds/send")>()),
  sendPayment: sendMock.sendPayment,
}));

vi.mock("../lib/stellar", () => ({ signWalletTransaction: vi.fn(async (x: string) => x) }));

import { BalancePlate } from "../features/funds/BalancePlate";
import { NAVIGATE_EVENT } from "../lib/appNavigation";
import { FUNDS_TAB_KEY } from "../features/funds/plateTheme";

const refreshBalances = vi.fn(async () => {});

function signIn(overrides: Record<string, unknown> = {}) {
  web3.value = {
    isConnected: true,
    userAddress: USER,
    userRole: "AFFILIATE",
    connectorType: "passkey",
    xlmBalance: "1250.5",
    assetBalances: { XLM: "1250.5", USDC: "42", EURC: "7.25" },
    refreshBalances,
    isRefreshingBalance: false,
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
  refreshBalances.mockClear();
  sendMock.sendPayment.mockReset();
  signIn();
});

describe("BalancePlate", () => {
  it("renders nothing without a signed-in account", () => {
    web3.value = { isConnected: false, userAddress: null };
    const { container } = render(<BalancePlate role="advertiser" />);
    expect(container.innerHTML).toBe("");
  });

  it("shows balances on a role-coloured plate and can hide them", () => {
    render(<BalancePlate role="advertiser" />);
    const plate = screen.getByTestId("balance-plate");
    expect(plate.className).toMatch(/from-indigo-600/);
    expect(plate.textContent).toContain("StormSale · Advertiser");
    expect(plate.textContent).toContain("1,250.50");
    expect(plate.textContent).toContain("42.00");
    expect(plate.textContent).toContain(`${USER.slice(0, 4)}`);

    fireEvent.click(screen.getByRole("button", { name: "Hide balances" }));
    expect(plate.textContent).not.toContain("1,250.50");
    fireEvent.click(screen.getByRole("button", { name: "Show balances" }));
    expect(plate.textContent).toContain("1,250.50");
  });

  it("uses the signed-in role when none is given, and tolerates missing balances", () => {
    signIn({ userRole: "ADMIN", xlmBalance: undefined, assetBalances: undefined });
    render(<BalancePlate />);
    expect(screen.getByTestId("balance-plate").className).toMatch(/from-rose-600/);
  });

  it("opens the Funds page on the chosen tab", () => {
    const seen: string[] = [];
    const onNav = (e: Event) => seen.push((e as CustomEvent<string>).detail);
    window.addEventListener(NAVIGATE_EVENT, onNav);
    render(<BalancePlate role="affiliate" />);

    fireEvent.click(screen.getByTestId("plate-add-money"));
    expect(sessionStorage.getItem(FUNDS_TAB_KEY)).toBe("add");
    fireEvent.click(screen.getByTestId("plate-cashout"));
    expect(sessionStorage.getItem(FUNDS_TAB_KEY)).toBe("cashout");
    fireEvent.click(screen.getByTestId("plate-swap"));
    expect(sessionStorage.getItem(FUNDS_TAB_KEY)).toBe("swap");
    expect(seen).toEqual(["funds", "funds", "funds"]);
    window.removeEventListener(NAVIGATE_EVENT, onNav);
  });

  it("refreshes and copies the address", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(<BalancePlate role="auditor" />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh balances" }));
    expect(refreshBalances).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    });
    expect(writeText).toHaveBeenCalledWith(USER);
    expect(screen.getByRole("button", { name: "Address copied" })).toBeTruthy();
  });

  it("sends money from the Send dialog and refreshes balances", async () => {
    sendMock.sendPayment.mockResolvedValue("deadbeef");
    render(<BalancePlate role="affiliate" />);
    fireEvent.click(screen.getByTestId("plate-send"));
    const dialog = await screen.findByTestId("send-dialog");

    // Validation shows after the first submit attempt.
    fireEvent.click(screen.getByTestId("send-submit"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/recipient/);

    fireEvent.click(screen.getByRole("radio", { name: "USDC" }));
    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: RECIPIENT } });
    fireEvent.click(screen.getByRole("button", { name: /Max 42 USDC/ }));
    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("42");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10,5" } });
    fireEvent.change(screen.getByLabelText(/Memo/), { target: { value: "thanks" } });
    fireEvent.click(screen.getByTestId("send-submit"));

    await screen.findByTestId("send-success");
    expect(sendMock.sendPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        from: USER,
        to: RECIPIENT,
        assetCode: "USDC",
        amount: "10.5",
        memo: "thanks",
      }),
    );
    expect(refreshBalances).toHaveBeenCalled();
    expect(dialog.textContent).toContain("Sent 10.5 USDC");
    expect(screen.getByRole("link", { name: /View transaction/ }).getAttribute("href")).toContain(
      "/tx/deadbeef",
    );

    fireEvent.click(screen.getByRole("button", { name: "Send another" }));
    expect((screen.getByLabelText("Recipient") as HTMLInputElement).value).toBe("");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("send-dialog")).toBeNull());
  });

  it("keeps an XLM reserve and reports send failures", async () => {
    sendMock.sendPayment.mockRejectedValue(new Error("tx_failed"));
    render(<BalancePlate role="admin" compact />);
    fireEvent.click(screen.getByTestId("plate-send"));
    await screen.findByTestId("send-dialog");
    expect(screen.getByRole("button", { name: /Max 1249 XLM/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: RECIPIENT } });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("send-submit"));
    expect((await screen.findByRole("alert")).textContent).toContain("tx_failed");
  });

  it("explains that demo sessions can't send", async () => {
    signIn({ connectorType: "mock" });
    render(<BalancePlate role="advertiser" />);
    fireEvent.click(screen.getByTestId("plate-send"));
    await screen.findByTestId("send-dialog");
    expect(screen.getByText(/can't sign payments/)).toBeTruthy();
    expect((screen.getByTestId("send-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes from the success screen with Done", async () => {
    sendMock.sendPayment.mockResolvedValue("cafe");
    render(<BalancePlate role="advertiser" />);
    fireEvent.click(screen.getByTestId("plate-send"));
    await screen.findByTestId("send-dialog");
    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: RECIPIENT } });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "2" } });
    fireEvent.click(screen.getByTestId("send-submit"));
    await screen.findByTestId("send-success");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByTestId("send-dialog")).toBeNull());
  });
});
