// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HorizonAccountState, WalletType } from "../lib/stellar";

const web3Mock = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => web3Mock.current,
}));

import { UserMenu } from "../components/shared/UserMenu";

const ADDRESS = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

interface Web3Overrides {
  connectorType?: WalletType | null;
  network?: string;
  xlmBalance?: string;
  horizonAccountState?: HorizonAccountState | null;
  isFundingTestnet?: boolean;
  isRefreshingBalance?: boolean;
  fundingError?: string | null;
  requestFriendbotFunding?: () => Promise<boolean>;
  refreshBalances?: () => Promise<void>;
}

function makeWeb3(overrides: Web3Overrides = {}): Record<string, unknown> {
  return {
    userAddress: ADDRESS,
    userRole: "AFFILIATE",
    xlmBalance: "100.0000",
    horizonAccountState: "active",
    isRefreshingBalance: false,
    connectorType: "passkey",
    network: "TESTNET",
    updateUserRole: vi.fn().mockResolvedValue(undefined),
    disconnectWallet: vi.fn(),
    isFundingTestnet: false,
    fundingError: null,
    requestFriendbotFunding: vi.fn().mockResolvedValue(true),
    refreshBalances: vi.fn().mockResolvedValue(undefined),
    connectWallet: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function openAccountMenu(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));
  return screen.getByRole("button", { name: /Account menu for/i });
}

describe("UserMenu unfunded account and Horizon state handling (#656)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    web3Mock.current = makeWeb3();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders the unfunded callout and 0.0000 XLM for an unfunded live wallet on Testnet", () => {
    web3Mock.current = makeWeb3({
      connectorType: "passkey",
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
    });
    render(<UserMenu />);
    openAccountMenu();

    const callout = screen.getByTestId("usermenu-unfunded-callout");
    expect(callout).toBeTruthy();
    expect(callout.textContent).toContain("Account Not Activated");
    expect(callout.textContent).toContain("Unfunded (0 XLM) on Horizon");
    expect(screen.getByTestId("user-xlm-balance").textContent).toBe("0.0000 XLM");
    expect(screen.getByTestId("usermenu-activate-friendbot").textContent).toContain(
      "Activate with Friendbot",
    );
    expect(screen.queryByTestId("usermenu-horizon-offline")).toBeNull();
    expect(screen.queryByTestId("usermenu-friendbot-status")).toBeNull();
  });

  it("falls back to the Unfunded balance marker when horizonAccountState is absent", () => {
    web3Mock.current = makeWeb3({
      horizonAccountState: undefined,
      xlmBalance: "0.0000000 (Unfunded)",
    });
    render(<UserMenu />);
    openAccountMenu();

    expect(screen.getByTestId("usermenu-unfunded-callout")).toBeTruthy();
    expect(screen.getByTestId("user-xlm-balance").textContent).toBe("0.0000 XLM");
  });

  it("does not show the callout for active or non-unfunded balances", () => {
    web3Mock.current = makeWeb3({
      horizonAccountState: "active",
      xlmBalance: "0.0000000 (Unfunded)",
    });
    render(<UserMenu />);
    openAccountMenu();

    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();

    cleanup();
    web3Mock.current = makeWeb3({ horizonAccountState: null, xlmBalance: "0.00" });
    render(<UserMenu />);
    openAccountMenu();
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    expect(screen.queryByTestId("usermenu-horizon-offline")).toBeNull();
  });

  it("renders the Friendbot button only when the network is TESTNET", () => {
    web3Mock.current = makeWeb3({
      network: "PUBLIC",
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
    });
    render(<UserMenu />);
    openAccountMenu();

    expect(screen.getByTestId("usermenu-unfunded-callout")).toBeTruthy();
    expect(screen.queryByTestId("usermenu-activate-friendbot")).toBeNull();
    expect(screen.queryByTestId("usermenu-retry-friendbot")).toBeNull();

    cleanup();
    web3Mock.current = makeWeb3({
      network: "testnet",
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
    });
    render(<UserMenu />);
    openAccountMenu();
    expect(screen.getByTestId("usermenu-activate-friendbot")).toBeTruthy();
  });

  it.each(["demo", "mock"] as const)(
    "never shows the unfunded callout or Friendbot actions for the %s connector",
    (connectorType) => {
      web3Mock.current = makeWeb3({
        connectorType,
        horizonAccountState: "unfunded",
        xlmBalance: "0.0000000 (Unfunded)",
      });
      const { rerender } = render(<UserMenu />);
      openAccountMenu();

      expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
      expect(screen.queryByTestId("usermenu-activate-friendbot")).toBeNull();

      web3Mock.current = makeWeb3({
        connectorType,
        horizonAccountState: "offline",
        xlmBalance: "0.00",
        fundingError: "Friendbot funding failed or was rate-limited.",
      });
      rerender(<UserMenu />);

      expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
      expect(screen.queryByTestId("usermenu-friendbot-status")).toBeNull();
      expect(screen.queryByTestId("usermenu-retry-friendbot")).toBeNull();
      expect(screen.queryByTestId("usermenu-horizon-offline")).toBeNull();
    },
  );

  it("replaces the unfunded callout with the unavailable alert when fundingError is set", () => {
    web3Mock.current = makeWeb3({
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
      fundingError: "Friendbot funding failed or was rate-limited. Click Retry to try again.",
    });
    render(<UserMenu />);
    openAccountMenu();

    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    const status = screen.getByTestId("usermenu-friendbot-status");
    expect(status.getAttribute("role")).toBe("alert");
    expect(status.textContent).toContain("Horizon / Friendbot unavailable");
    expect(status.textContent).toContain("rate-limited");
    expect(screen.getByTestId("usermenu-retry-friendbot")).toBeTruthy();
  });

  it("hides the callout during funding and clears it after a successful activation", () => {
    const requestFriendbotFunding = vi.fn().mockResolvedValue(true);
    web3Mock.current = makeWeb3({
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
      requestFriendbotFunding,
    });
    const { rerender } = render(<UserMenu />);
    openAccountMenu();

    fireEvent.click(screen.getByTestId("usermenu-activate-friendbot"));
    expect(requestFriendbotFunding).toHaveBeenCalledTimes(1);

    web3Mock.current = makeWeb3({
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
      isFundingTestnet: true,
      requestFriendbotFunding,
    });
    rerender(<UserMenu />);
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    const fundingStatus = screen.getByTestId("usermenu-friendbot-status");
    expect(fundingStatus.getAttribute("role")).toBe("status");
    expect(fundingStatus.textContent).toContain("Funding Testnet XLM via Friendbot...");

    web3Mock.current = makeWeb3({
      horizonAccountState: "active",
      xlmBalance: "10000.0000",
      isFundingTestnet: false,
      requestFriendbotFunding,
    });
    rerender(<UserMenu />);
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    expect(screen.queryByTestId("usermenu-friendbot-status")).toBeNull();
    expect(screen.getByTestId("user-xlm-balance").textContent).toBe("10000.0000 XLM");
  });

  it("moves focus to the menu trigger before starting Friendbot from the activate button", () => {
    let activeElementAtRequest: Element | null = null;
    const requestFriendbotFunding = vi.fn().mockImplementation(async () => {
      activeElementAtRequest = document.activeElement;
      return true;
    });
    web3Mock.current = makeWeb3({
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
      requestFriendbotFunding,
    });
    render(<UserMenu />);
    const trigger = openAccountMenu();

    const activateBtn = screen.getByTestId("usermenu-activate-friendbot");
    activateBtn.focus();
    expect(document.activeElement).toBe(activateBtn);

    fireEvent.click(activateBtn);
    expect(requestFriendbotFunding).toHaveBeenCalledTimes(1);
    expect(activeElementAtRequest).toBe(trigger);
    expect(document.activeElement).toBe(trigger);
  });

  it("moves focus to the menu trigger before retrying Friendbot from the error button", () => {
    let activeElementAtRequest: Element | null = null;
    const requestFriendbotFunding = vi.fn().mockImplementation(async () => {
      activeElementAtRequest = document.activeElement;
      return true;
    });
    web3Mock.current = makeWeb3({
      horizonAccountState: "unfunded",
      xlmBalance: "0.0000000 (Unfunded)",
      fundingError: "Friendbot funding failed or was rate-limited. Click Retry to try again.",
      requestFriendbotFunding,
    });
    render(<UserMenu />);
    const trigger = openAccountMenu();

    const retryBtn = screen.getByTestId("usermenu-retry-friendbot");
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);

    fireEvent.click(retryBtn);
    expect(requestFriendbotFunding).toHaveBeenCalledTimes(1);
    expect(activeElementAtRequest).toBe(trigger);
    expect(document.activeElement).toBe(trigger);
  });

  it("renders an offline Horizon alert with balance-refresh retry and never offers Friendbot on outage", () => {
    const refreshBalances = vi.fn().mockResolvedValue(undefined);
    web3Mock.current = makeWeb3({
      horizonAccountState: "offline",
      xlmBalance: "0.00",
      refreshBalances,
    });
    render(<UserMenu />);
    openAccountMenu();

    const alert = screen.getByTestId("usermenu-horizon-offline");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("Horizon balance unavailable");
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    expect(screen.queryByTestId("usermenu-activate-friendbot")).toBeNull();

    const retryBtn = screen.getByTestId("usermenu-retry-balance-refresh");
    expect(retryBtn.textContent).toContain("Retry balance refresh");
    fireEvent.click(retryBtn);
    expect(refreshBalances).toHaveBeenCalledTimes(1);
  });

  it("keeps the offline Horizon alert even when horizonAccountState is offline with a stale Unfunded string or fundingError", () => {
    web3Mock.current = makeWeb3({
      horizonAccountState: "offline",
      xlmBalance: "0.0000000 (Unfunded)",
      fundingError: "Friendbot funding failed or was rate-limited. Click Retry to try again.",
    });
    render(<UserMenu />);
    openAccountMenu();

    expect(screen.getByTestId("usermenu-horizon-offline")).toBeTruthy();
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    expect(screen.getByTestId("usermenu-friendbot-status")).toBeTruthy();
  });

  it("moves focus to the menu trigger before starting a manual balance refresh", () => {
    let trigger: HTMLElement | null = null;
    let focusedBeforeRefresh = false;
    const refreshBalances = vi.fn(() => {
      focusedBeforeRefresh = document.activeElement === trigger;
      return Promise.resolve();
    });
    web3Mock.current = makeWeb3({
      horizonAccountState: "offline",
      refreshBalances,
    });
    render(<UserMenu />);
    trigger = openAccountMenu();

    const retryBtn = screen.getByTestId("usermenu-retry-balance-refresh") as HTMLButtonElement;
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);

    fireEvent.click(retryBtn);

    expect(focusedBeforeRefresh).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(refreshBalances).toHaveBeenCalledTimes(1);
    expect((trigger as HTMLButtonElement).getAttribute("aria-expanded")).toBe("true");
  });

  it("disables the balance retry button and shows a pending label while refreshing", () => {
    web3Mock.current = makeWeb3({
      horizonAccountState: "offline",
      isRefreshingBalance: true,
    });
    render(<UserMenu />);
    openAccountMenu();

    const retryBtn = screen.getByTestId("usermenu-retry-balance-refresh") as HTMLButtonElement;
    expect(retryBtn.disabled).toBe(true);
    expect(retryBtn.textContent).toContain("Refreshing...");
  });
});
