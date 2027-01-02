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

const sendMock = vi.hoisted(() => ({
  preparePayment: vi.fn(),
  submitPayment: vi.fn(),
  resolvePendingPayment: vi.fn(),
  fetchSpendableBalances: vi.fn(),
}));
vi.mock("../features/funds/send", async (orig) => ({
  ...(await orig<typeof import("../features/funds/send")>()),
  ...sendMock,
}));

const clip = vi.hoisted(() => ({ copyToClipboard: vi.fn() }));
vi.mock("../components/ui/copy-button", () => clip);

vi.mock("../lib/stellar", () => ({ signWalletTransaction: vi.fn(async (x: string) => x) }));

import { BalancePlate } from "../features/funds/BalancePlate";
import { NAVIGATE_EVENT } from "../lib/appNavigation";
import {
  FUNDS_TAB_KEY,
  requestFundsTab,
  subscribeFundsTab,
  type FundsTab,
} from "../features/funds/plateTheme";
import { UnclearSubmitError, type PreparedPayment } from "../features/funds/send";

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

function prepared(summary: PreparedPayment["summary"], hash = "deadbeef"): PreparedPayment {
  return { xdr: "AAAA", hash, validUntil: 2_000_000_000, summary };
}

async function openSend(role = "affiliate", compact = false) {
  render(<BalancePlate role={role} compact={compact} />);
  fireEvent.click(screen.getByTestId("plate-send"));
  return screen.findByTestId("send-dialog");
}

function fill(to: string, amount: string) {
  fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: to } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: amount } });
}

beforeEach(() => {
  sessionStorage.clear();
  refreshBalances.mockClear();
  Object.values(sendMock).forEach((m) => m.mockReset());
  sendMock.fetchSpendableBalances.mockResolvedValue({
    XLM: "1248.4998",
    USDC: "42.0051",
    EURC: "0.0049",
  });
  sendMock.preparePayment.mockImplementation(async (i) =>
    prepared({ to: i.to, amount: i.amount, assetCode: i.assetCode }),
  );
  clip.copyToClipboard.mockReset();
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
    expect(plate.textContent).toContain(USER.slice(0, 4));

    fireEvent.click(screen.getByRole("button", { name: "Hide balances" }));
    expect(plate.textContent).not.toContain("1,250.50");
    fireEvent.click(screen.getByRole("button", { name: "Show balances" }));
    expect(plate.textContent).toContain("1,250.50");
  });

  it("keeps the loading marker instead of showing a zero balance", () => {
    signIn({
      userRole: "ADMIN",
      xlmBalance: "—",
      assetBalances: { XLM: "—", USDC: "—", EURC: "" },
    });
    render(<BalancePlate />);
    const plate = screen.getByTestId("balance-plate");
    expect(plate.className).toMatch(/from-rose-600/);
    expect(plate.textContent).not.toContain("0.00");
    expect(plate.textContent).toContain("—");
  });

  it("tolerates a session with no balance data yet", () => {
    signIn({ xlmBalance: undefined, assetBalances: undefined });
    render(<BalancePlate />);
    expect(screen.getByTestId("balance-plate").textContent).not.toContain("0.00");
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

  it("tells an already-open Funds page to switch tab, and consumes the request", () => {
    const tabs: FundsTab[] = [];
    const unsubscribe = subscribeFundsTab((t) => tabs.push(t));
    requestFundsTab("add");
    expect(tabs).toEqual(["add"]);
    expect(sessionStorage.getItem(FUNDS_TAB_KEY)).toBeNull();
    window.dispatchEvent(new CustomEvent("stormsale:funds-tab", { detail: "bogus" }));
    unsubscribe();
    requestFundsTab("swap");
    expect(tabs).toEqual(["add"]);
  });

  it("refreshes and copies the address", async () => {
    clip.copyToClipboard.mockResolvedValue(true);
    render(<BalancePlate role="auditor" />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh balances" }));
    expect(refreshBalances).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    });
    expect(clip.copyToClipboard).toHaveBeenCalledWith(USER);
    expect(screen.getByRole("button", { name: "Address copied" })).toBeTruthy();
  });

  it("shows a selectable address when copying fails", async () => {
    clip.copyToClipboard.mockResolvedValue(false);
    render(<BalancePlate role="auditor" />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    });
    expect(screen.getByTestId("plate-copy-failed").textContent).toMatch(/Couldn't copy/);
    const field = screen.getByLabelText("Your account address") as HTMLInputElement;
    expect(field.value).toBe(USER);
    fireEvent.focus(field);
    expect(screen.queryByRole("button", { name: "Address copied" })).toBeNull();
  });

  it("sends with exact spendable balances and shows the submitted payment", async () => {
    let release!: (hash: string) => void;
    sendMock.submitPayment.mockImplementation(() => new Promise<string>((r) => (release = r)));
    const dialog = await openSend();

    // Validation shows after the first submit attempt.
    fireEvent.click(screen.getByTestId("send-submit"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/recipient/);

    fireEvent.click(screen.getByRole("radio", { name: "USDC" }));
    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: RECIPIENT } });
    // Max is the exact Horizon amount, not the rounded card value.
    fireEvent.click(await screen.findByRole("button", { name: "Max 42.0051 USDC" }));
    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("42.0051");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10,5" } });
    fireEvent.change(screen.getByLabelText(/Memo/), { target: { value: "thanks" } });
    fireEvent.click(screen.getByTestId("send-submit"));

    // Fields are locked while the payment is in flight.
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Recipient") as HTMLInputElement).closest("fieldset")!.disabled,
      ).toBe(true),
    );
    expect(sendMock.preparePayment).toHaveBeenCalledWith(
      expect.objectContaining({
        from: USER,
        to: RECIPIENT,
        assetCode: "USDC",
        amount: "10.5",
        memo: "thanks",
      }),
    );
    await act(async () => release("deadbeef"));

    await screen.findByTestId("send-success");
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

  it("accepts a tiny balance the rounded card value would hide", async () => {
    sendMock.submitPayment.mockResolvedValue("tiny");
    await openSend();
    fireEvent.click(screen.getByRole("radio", { name: "EURC" }));
    await screen.findByRole("button", { name: "Max 0.0049 EURC" });
    fill(RECIPIENT, "0.0049");
    fireEvent.click(screen.getByTestId("send-submit"));
    await screen.findByTestId("send-success");
  });

  it("reports failures and clears the error when the details change", async () => {
    sendMock.preparePayment.mockRejectedValue(new Error("The recipient can't receive USDC yet"));
    await openSend("admin", true);
    fill(RECIPIENT, "5");
    fireEvent.click(screen.getByTestId("send-submit"));
    expect((await screen.findByRole("alert")).textContent).toContain("can't receive USDC");
    fireEvent.click(screen.getByRole("radio", { name: "XLM" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when the spendable balance can't be loaded", async () => {
    sendMock.fetchSpendableBalances.mockRejectedValue(new Error("down"));
    await openSend();
    expect(await screen.findByRole("button", { name: "Balance unavailable" })).toBeTruthy();
  });

  it("after an unclear result, resubmits the same envelope instead of paying twice", async () => {
    const first = prepared({ to: RECIPIENT, amount: "5", assetCode: "XLM" }, "h1");
    sendMock.preparePayment.mockResolvedValueOnce(first);
    sendMock.submitPayment
      .mockRejectedValueOnce(new UnclearSubmitError(first))
      .mockResolvedValueOnce("h1");
    sendMock.resolvePendingPayment.mockResolvedValue("retry");
    await openSend();
    fill(RECIPIENT, "5");
    fireEvent.click(screen.getByTestId("send-submit"));

    await screen.findByTestId("send-pending");
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn't confirm/);
    // Locked, and closing is refused while the envelope is unresolved.
    expect(
      (screen.getByLabelText("Amount") as HTMLInputElement).closest("fieldset")!.disabled,
    ).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.getByTestId("send-dialog")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Check payment status" }));
    await screen.findByTestId("send-success");
    expect(sendMock.preparePayment).toHaveBeenCalledTimes(1);
    expect(sendMock.submitPayment).toHaveBeenNthCalledWith(2, first);
  });

  it("confirms an unclear payment that had already applied", async () => {
    const first = prepared({ to: RECIPIENT, amount: "3", assetCode: "XLM" }, "h2");
    sendMock.preparePayment.mockResolvedValueOnce(first);
    sendMock.submitPayment.mockRejectedValueOnce(new UnclearSubmitError(first));
    sendMock.resolvePendingPayment.mockResolvedValue("applied");
    await openSend();
    fill(RECIPIENT, "3");
    fireEvent.click(screen.getByTestId("send-submit"));
    fireEvent.click(await screen.findByRole("button", { name: "Check payment status" }));
    expect((await screen.findByTestId("send-success")).textContent).toContain("Sent 3 XLM");
    expect(sendMock.submitPayment).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["expired", /expired without going through/],
    ["failed", /failed on the network/],
  ])("releases the form when the unclear payment %s", async (status, message) => {
    const first = prepared({ to: RECIPIENT, amount: "4", assetCode: "XLM" }, "h3");
    sendMock.preparePayment.mockResolvedValueOnce(first);
    sendMock.submitPayment.mockRejectedValueOnce(new UnclearSubmitError(first));
    sendMock.resolvePendingPayment.mockResolvedValue(status);
    await openSend();
    fill(RECIPIENT, "4");
    fireEvent.click(screen.getByTestId("send-submit"));
    fireEvent.click(await screen.findByRole("button", { name: "Check payment status" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(message);
    expect(screen.queryByTestId("send-pending")).toBeNull();
    expect(
      (screen.getByLabelText("Amount") as HTMLInputElement).closest("fieldset")!.disabled,
    ).toBe(false);
  });

  it("explains that demo sessions can't send", async () => {
    signIn({ connectorType: "mock" });
    await openSend("advertiser");
    expect(screen.getByText(/can't sign payments/)).toBeTruthy();
    expect((screen.getByTestId("send-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes from the success screen with Done", async () => {
    sendMock.submitPayment.mockResolvedValue("cafe");
    await openSend("advertiser");
    fill(RECIPIENT, "2");
    fireEvent.click(screen.getByTestId("send-submit"));
    await screen.findByTestId("send-success");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByTestId("send-dialog")).toBeNull());
  });
});
