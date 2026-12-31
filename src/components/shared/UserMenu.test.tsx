// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UserMenu } from "./UserMenu";
import {
  getConfiguredLiveNetworkName,
  getConfiguredLiveNetworkShortName,
  getLiveAccountExplorerUrl,
  getLiveNetworkLabel,
  isDemoSandboxConnector,
  isLiveStellarSession,
} from "../../lib/sandboxMode";
import { STELLAR_CONFIG } from "../../config/stellar";

const mockUseWeb3 = vi.fn();

vi.mock("../../hooks/useWeb3", () => ({
  useWeb3: () => mockUseWeb3(),
}));

vi.mock("../../lib/passphraseVault", () => ({
  BACKUP_UPDATED_EVENT: "stormsale:backup-updated",
  isBackupVerified: () => true,
  loadPassphraseFromVault: vi.fn().mockResolvedValue(null),
}));

vi.mock("../auth/PassphraseBackupModal", () => ({
  PassphraseBackupModal: () => null,
}));

vi.mock("../auth/SecuritySettingsModal", () => ({
  SecuritySettingsModal: () => null,
}));

vi.mock("../auth/PasskeyVaultBackupModal", () => ({
  PasskeyVaultBackupModal: () => null,
}));

const DEMO_ADDRESS = "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
const LIVE_ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";

function buildWeb3State(overrides: Record<string, unknown> = {}) {
  return {
    userAddress: LIVE_ADDRESS,
    userRole: "ADVERTISER",
    xlmBalance: "9850.00",
    connectorType: "passkey",
    network: "TESTNET",
    isConnected: true,
    updateUserRole: vi.fn().mockResolvedValue(undefined),
    connectWallet: vi.fn().mockResolvedValue(undefined),
    disconnectWallet: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  mockUseWeb3.mockReset();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("sandboxMode helpers", () => {
  it("identifies mock and demo connectors as sandbox and never live connectors", () => {
    expect(isDemoSandboxConnector("mock")).toBe(true);
    expect(isDemoSandboxConnector("demo")).toBe(true);
    expect(isDemoSandboxConnector("passkey")).toBe(false);
    expect(isDemoSandboxConnector("freighter")).toBe(false);
    expect(isDemoSandboxConnector("passphrase")).toBe(false);
    expect(isDemoSandboxConnector(null)).toBe(false);
  });

  it("classifies live Stellar sessions and builds Stellar Expert account links", () => {
    expect(isLiveStellarSession(true, "passkey", LIVE_ADDRESS)).toBe(true);
    expect(isLiveStellarSession(true, "mock", DEMO_ADDRESS)).toBe(false);
    expect(isLiveStellarSession(false, "passkey", LIVE_ADDRESS)).toBe(false);

    expect(getLiveNetworkLabel("TESTNET")).toBe("Stellar Testnet (Live)");
    expect(getLiveNetworkLabel("PUBLIC")).toBe("Stellar Mainnet (Live)");
    expect(getConfiguredLiveNetworkShortName("TESTNET")).toBe("Testnet");
    expect(getConfiguredLiveNetworkShortName("PUBLIC")).toBe("Mainnet");
    expect(getConfiguredLiveNetworkName("TESTNET")).toBe("Stellar Testnet");
    expect(getConfiguredLiveNetworkName("PUBLIC")).toBe("Stellar Mainnet");
    expect(getLiveAccountExplorerUrl(LIVE_ADDRESS, "TESTNET")).toBe(
      `https://stellar.expert/explorer/testnet/account/${LIVE_ADDRESS}`,
    );
    expect(getLiveAccountExplorerUrl(LIVE_ADDRESS, "PUBLIC")).toBe(
      `https://stellar.expert/explorer/public/account/${LIVE_ADDRESS}`,
    );
  });
});

describe("UserMenu — Demo Sandbox badge & live Testnet link (#651)", () => {
  it("displays an unmistakable Demo Sandbox badge and 1-click Passkey upgrade CTA when connectorType is mock", async () => {
    const connectWallet = vi.fn().mockResolvedValue(undefined);
    mockUseWeb3.mockReturnValue(
      buildWeb3State({
        userAddress: DEMO_ADDRESS,
        connectorType: "mock",
        xlmBalance: "10000.00",
        connectWallet,
      }),
    );

    render(<UserMenu />);

    const badge = screen.getByTestId("user-menu-sandbox-badge");
    expect(badge.textContent).toContain("Demo Sandbox");
    expect(screen.queryByTestId("user-menu-live-network-badge")).toBeNull();

    // Open menu dropdown
    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));

    const upgradeBtn = screen.getByTestId("upgrade-to-live-passkey-btn");
    expect(upgradeBtn.textContent).toContain("Upgrade to Live Testnet Passkey");
    expect(screen.queryByTestId("stellar-expert-account-link")).toBeNull();

    // 1-click upgrade triggers live Passkey connection
    fireEvent.click(upgradeBtn);
    await waitFor(() => {
      expect(connectWallet).toHaveBeenCalledTimes(1);
      expect(connectWallet).toHaveBeenCalledWith("passkey");
    });
  });

  it("also displays Demo Sandbox badge and upgrade CTA when connectorType is demo", () => {
    mockUseWeb3.mockReturnValue(
      buildWeb3State({
        userAddress: DEMO_ADDRESS,
        connectorType: "demo",
      }),
    );

    render(<UserMenu />);

    expect(screen.getByTestId("user-menu-sandbox-badge").textContent).toContain("Demo Sandbox");
    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));
    expect(screen.getByTestId("upgrade-to-live-passkey-btn")).toBeTruthy();
  });

  it("shows an error alert when Passkey upgrade fails without falling back to mock", async () => {
    const connectWallet = vi.fn().mockRejectedValue(new Error("Passkey prompt cancelled"));
    mockUseWeb3.mockReturnValue(
      buildWeb3State({
        userAddress: DEMO_ADDRESS,
        connectorType: "mock",
        connectWallet,
      }),
    );

    render(<UserMenu />);
    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));
    fireEvent.click(screen.getByTestId("upgrade-to-live-passkey-btn"));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Passkey prompt cancelled");
    });
    expect(connectWallet).toHaveBeenCalledTimes(1);
    expect(connectWallet).toHaveBeenCalledWith("passkey");
  });

  it("displays Stellar Testnet (Live) and direct Stellar Expert account link for live Testnet sessions", () => {
    mockUseWeb3.mockReturnValue(
      buildWeb3State({
        userAddress: LIVE_ADDRESS,
        connectorType: "passkey",
        network: "TESTNET",
      }),
    );

    render(<UserMenu />);

    expect(screen.queryByTestId("user-menu-sandbox-badge")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));

    expect(screen.queryByTestId("upgrade-to-live-passkey-btn")).toBeNull();
    const liveBadge = screen.getByTestId("user-menu-live-network-badge");
    expect(liveBadge.textContent).toContain("Stellar Testnet (Live)");

    const explorerLink = screen.getByTestId("stellar-expert-account-link") as HTMLAnchorElement;
    expect(explorerLink.href).toBe(
      `https://stellar.expert/explorer/testnet/account/${LIVE_ADDRESS}`,
    );
    expect(explorerLink.target).toBe("_blank");
    expect(explorerLink.rel).toContain("noopener");
  });

  it("matches the upgrade CTA, explanatory copy, and fallback error to PUBLIC when configured for Mainnet", async () => {
    const originalNetwork = STELLAR_CONFIG.network;
    (STELLAR_CONFIG as { network: string }).network = "PUBLIC";
    try {
      const connectWallet = vi.fn().mockRejectedValue("non-error-rejection");
      mockUseWeb3.mockReturnValue(
        buildWeb3State({
          userAddress: DEMO_ADDRESS,
          connectorType: "demo",
          // Demo session displays TESTNET, but upgrade promise must follow STELLAR_CONFIG.network (PUBLIC)
          network: "TESTNET",
          connectWallet,
        }),
      );

      render(<UserMenu />);
      fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));

      const upgradeBtn = screen.getByTestId("upgrade-to-live-passkey-btn");
      expect(upgradeBtn.textContent).toContain("Upgrade to Live Mainnet Passkey");
      expect(screen.getByText(/transact on Stellar Mainnet/i)).toBeTruthy();

      fireEvent.click(upgradeBtn);
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain(
          "Could not switch to a live Mainnet Passkey",
        );
      });
    } finally {
      (STELLAR_CONFIG as { network: string }).network = originalNetwork;
    }
  });

  it("displays a loading balance label instead of simulated XLM when balance is invalidated during upgrade", () => {
    mockUseWeb3.mockReturnValue(
      buildWeb3State({
        userAddress: LIVE_ADDRESS,
        connectorType: "passkey",
        xlmBalance: "—",
        network: "TESTNET",
      }),
    );

    render(<UserMenu />);
    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));

    expect(screen.getByTestId("user-xlm-balance").textContent).toBe("Loading balance...");
  });

  it("displays Stellar Mainnet (Live) and mainnet Stellar Expert link when connected on PUBLIC", () => {
    mockUseWeb3.mockReturnValue(
      buildWeb3State({
        userAddress: LIVE_ADDRESS,
        connectorType: "freighter",
        network: "PUBLIC",
      }),
    );

    render(<UserMenu />);
    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));

    expect(screen.getByTestId("user-menu-live-network-badge").textContent).toContain(
      "Stellar Mainnet (Live)",
    );
    const explorerLink = screen.getByTestId("stellar-expert-account-link") as HTMLAnchorElement;
    expect(explorerLink.href).toBe(
      `https://stellar.expert/explorer/public/account/${LIVE_ADDRESS}`,
    );
  });
});
