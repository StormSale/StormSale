// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, renderHook, act } from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";
import { Web3Provider, useWeb3 } from "../context/Web3Context";
import { Dashboard } from "../pages/Dashboard";
import { UserMenu } from "../components/shared/UserMenu";
import { CryptoAuthModal } from "../components/shared/CryptoAuthModal";
import { PasskeyVaultBackupModal } from "../components/auth/PasskeyVaultBackupModal";
import {
  exportEncryptedPasskeyVault,
  importEncryptedPasskeyVault,
  downloadPasskeyBackupFile,
  loadEncryptedPasskeyVault,
  saveEncryptedPasskeyVault,
  registerPasskey,
  PASSKEY_BACKUP_FORMAT,
  type PasskeyCredentialRecord,
} from "../lib/passkeySigner";
import {
  savePersistedWalletSession,
  loadPersistedWalletSession,
  clearPersistedWalletSession,
  ACTIVE_SESSION_STORAGE_KEY,
} from "../features/auth/web3/sessionPersistence";
import {
  saveSep10Session,
  clearSep10Session,
  fetchLiveSep10Challenge,
  submitSep10SignedChallenge,
  signSep10ChallengeWithConnector,
  STORAGE_KEY_SEP10_SESSION,
  SEP10_EXPIRED_EVENT,
  SEP10_DEFAULT_HOME_DOMAIN,
} from "../lib/sep10Auth";
import { postCampaignMetadata, registerWebhook } from "../lib/api";

const mockFetchXlmBalance = vi.fn();
const mockFetchAssetBalances = vi.fn();
const mockFundTestnetAccount = vi.fn();

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    fetchXlmBalance: (...args: unknown[]) => mockFetchXlmBalance(...args),
    fetchAssetBalances: (...args: unknown[]) => mockFetchAssetBalances(...args),
    fetchXlmBalanceWithState: (...args: unknown[]) =>
      Promise.resolve(mockFetchXlmBalance(...args)).then((balance: string) => ({
        state: balance.includes("Unfunded")
          ? "unfunded"
          : balance === "0.00"
            ? "offline"
            : "active",
        balance,
      })),
    fetchAssetBalancesWithState: (...args: unknown[]) =>
      Promise.resolve(mockFetchAssetBalances(...args)).then((balances: Record<string, string>) => ({
        state: "active",
        balances,
      })),
    fundTestnetAccount: (...args: unknown[]) => mockFundTestnetAccount(...args),
    getTokenAllowanceQuery: vi.fn().mockResolvedValue(0),
    isPausedContractQuery: vi.fn().mockResolvedValue(false),
  };
});

vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: vi.fn().mockResolvedValue(null),
}));

vi.mock("../utils/api", () => ({
  registerUser: vi
    .fn()
    .mockImplementation((addr: string, role?: string) =>
      Promise.resolve({ success: true, address: addr, role: role || "AFFILIATE" }),
    ),
}));

describe("Passkey Auth Live Flows (#647, #648, #649, #650)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = true;
    mockFetchXlmBalance.mockReset();
    mockFetchAssetBalances.mockReset();
    mockFundTestnetAccount.mockReset();
    mockFetchXlmBalance.mockResolvedValue("10000.0000");
    mockFetchAssetBalances.mockResolvedValue({
      XLM: "10000.0000",
      USDC: "125.00",
      EURC: "50.00",
    });
    mockFundTestnetAccount.mockResolvedValue(true);
  });

  afterEach(() => {
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
    vi.clearAllMocks();
  });

  /* =========================================================================
     ISSUE #647: Live Friendbot Auto-Funding Progress & Retry Action
     ========================================================================= */

  describe("Issue #647 — Friendbot auto-funding progress and retry", () => {
    it("exposes isFundingTestnet and fundingError on Web3Context and supports manual retry without re-logging in", async () => {
      const testAddr = Keypair.random().publicKey();
      // Initial balance is unfunded, Friendbot fails on first try (rate-limited)
      mockFetchXlmBalance.mockResolvedValueOnce("0.0000000 (Unfunded)");
      mockFundTestnetAccount.mockResolvedValueOnce(false);

      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      );
      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.connectWallet("passkey", testAddr);
      });

      await waitFor(() => {
        expect(result.current.isFundingTestnet).toBe(false);
        expect(result.current.fundingError).toMatch(/rate-limited|failed/i);
      });

      // Now Friendbot succeeds and Horizon confirms balance > 0 on manual retry
      mockFundTestnetAccount.mockResolvedValueOnce(true);
      mockFetchXlmBalance.mockResolvedValueOnce("10000.0000");

      let retryOk = false;
      await act(async () => {
        retryOk = await result.current.requestFriendbotFunding();
      });

      expect(retryOk).toBe(true);
      expect(result.current.fundingError).toBeNull();
      expect(result.current.isFundingTestnet).toBe(false);
      expect(result.current.xlmBalance).toBe("10000.0000");
    });

    it("renders inline Friendbot funding banner on Dashboard and UserMenu with working Retry button", async () => {
      const testAddr = Keypair.random().publicKey();
      mockFetchXlmBalance.mockResolvedValueOnce("0.0000000 (Unfunded)");
      mockFundTestnetAccount.mockResolvedValueOnce(false);

      savePersistedWalletSession({
        connectorType: "passkey",
        userAddress: testAddr,
        network: "TESTNET",
        userRole: "AFFILIATE",
        persistedAt: Date.now(),
      });

      function TestHarness() {
        const { requestFriendbotFunding } = useWeb3();
        return (
          <>
            <button type="button" onClick={() => void requestFriendbotFunding()}>
              Trigger Fund
            </button>
            <Dashboard onNavigate={vi.fn()} />
          </>
        );
      }

      render(
        <Web3Provider>
          <TestHarness />
        </Web3Provider>,
      );

      fireEvent.click(screen.getByText("Trigger Fund"));

      await waitFor(() => {
        expect(screen.getByTestId("friendbot-funding-banner")).toBeTruthy();
        expect(screen.getByTestId("dashboard-retry-friendbot")).toBeTruthy();
      });

      // Open UserMenu and check inline error + Retry button there too
      const menuTrigger = screen.getByRole("button", { name: /Account menu for/i });
      fireEvent.click(menuTrigger);
      expect(screen.getByTestId("usermenu-friendbot-status")).toBeTruthy();
      expect(screen.getByTestId("usermenu-retry-friendbot")).toBeTruthy();

      // Click Retry Friendbot from UserMenu first (still rate-limited), then from Dashboard (succeeds)
      mockFundTestnetAccount.mockResolvedValueOnce(false);
      fireEvent.click(screen.getByTestId("usermenu-retry-friendbot"));
      await waitFor(() => {
        expect(screen.getByTestId("friendbot-funding-banner")).toBeTruthy();
      });

      // Click Retry Friendbot and verify banner clears once funded
      mockFundTestnetAccount.mockResolvedValueOnce(true);
      mockFetchXlmBalance.mockResolvedValue("10000.0000");
      fireEvent.click(screen.getByTestId("dashboard-retry-friendbot"));

      await waitFor(() => {
        expect(screen.queryByTestId("friendbot-funding-banner")).toBeNull();
      });
    });
  });

  /* =========================================================================
     ISSUE #648: Encrypted Passkey Vault Backup Export & Restore (.stormkey.json)
     ========================================================================= */

  describe("Issue #648 — Encrypted Passkey vault backup export & restore", () => {
    it("exports an encrypted .stormkey.json backup and restores the exact same G... address in a fresh browser", async () => {
      const reg = await registerPasskey("Alice CrossBrowser");
      const originalAddress = reg.stellarAddress;

      const backup = await exportEncryptedPasskeyVault("StrongBackupPass!2026");
      expect(backup.format).toBe(PASSKEY_BACKUP_FORMAT);
      expect(backup.recordCount).toBe(1);
      expect(backup.addresses).toContain(originalAddress);
      expect(backup.checksum).toMatch(/^[a-f0-9]{64}$/);
      // Ciphertext must not contain plaintext Stellar address
      expect(backup.envelope.ciphertext).not.toContain(originalAddress);

      // Simulate switching to a brand-new browser (clear all storage)
      window.localStorage.clear();
      expect(await loadEncryptedPasskeyVault()).toHaveLength(0);

      const restored = await importEncryptedPasskeyVault(
        JSON.stringify(backup),
        "StrongBackupPass!2026",
      );
      expect(restored.primaryAddress).toBe(originalAddress);
      expect(restored.restoredRecords).toHaveLength(1);

      const newVault = await loadEncryptedPasskeyVault();
      expect(newVault).toHaveLength(1);
      expect(newVault[0].stellarAddress).toBe(originalAddress);
    });

    it("rejects wrong passphrase and tampered checksum without corrupting existing vault data", async () => {
      const existingRec: PasskeyCredentialRecord = {
        credentialId: "existing_cred_1",
        publicKeySpki: "existing_spki",
        stellarAddress: Keypair.random().publicKey(),
        userName: "Existing User",
        createdAt: Date.now(),
      };
      await saveEncryptedPasskeyVault([existingRec]);

      const backup = await exportEncryptedPasskeyVault("CorrectPassphrase99");

      // Wrong passphrase
      await expect(
        importEncryptedPasskeyVault(backup, "WrongPassphrase00"),
      ).rejects.toThrow(/Incorrect backup passphrase/i);

      // Tampered checksum
      const tampered = { ...backup, checksum: "0".repeat(64) };
      await expect(
        importEncryptedPasskeyVault(tampered, "CorrectPassphrase99"),
      ).rejects.toThrow(/checksum verification failed/i);

      // Existing vault data remains intact
      const vaultAfter = await loadEncryptedPasskeyVault();
      expect(vaultAfter).toHaveLength(1);
      expect(vaultAfter[0].credentialId).toBe("existing_cred_1");
      expect(vaultAfter[0].stellarAddress).toBe(existingRec.stellarAddress);

      // Validation edge cases & download helper
      await expect(exportEncryptedPasskeyVault("short")).rejects.toThrow(/at least 6 characters/i);
      await expect(
        exportEncryptedPasskeyVault("ValidPass123", { records: [] }),
      ).rejects.toThrow(/No Passkey vault entries/i);
      await expect(importEncryptedPasskeyVault(backup, "")).rejects.toThrow(
        /enter the backup passphrase/i,
      );
      await expect(importEncryptedPasskeyVault("{bad json", "ValidPass123")).rejects.toThrow(
        /malformed JSON/i,
      );
      await expect(importEncryptedPasskeyVault("{}", "ValidPass123")).rejects.toThrow(
        /Invalid \.stormkey\.json backup file format/i,
      );
      const fileName = downloadPasskeyBackupFile(backup);
      expect(fileName).toMatch(/\.stormkey\.json$/);
    });

    it("supports export and restore UI flows in PasskeyVaultBackupModal, CryptoAuthModal, and UserMenu", async () => {
      const reg = await registerPasskey("Modal User");
      const backup = await exportEncryptedPasskeyVault("ModalPass123!");

      const onRestored = vi.fn();
      render(
        <PasskeyVaultBackupModal
          isOpen={true}
          initialMode="restore"
          allowExport={true}
          onClose={vi.fn()}
          onRestored={onRestored}
        />,
      );

      const fileInput = screen.getByLabelText(/Select \.stormkey\.json File/i);
      const mockFile = new File([JSON.stringify(backup)], "backup.stormkey.json", {
        type: "application/json",
      });
      // jsdom File.text() polyfill safety
      if (typeof mockFile.text !== "function") {
        Object.defineProperty(mockFile, "text", {
          value: async () => JSON.stringify(backup),
        });
      }
      fireEvent.change(fileInput, { target: { files: [mockFile] } });

      await waitFor(() => {
        expect(screen.getByText(/Loaded: backup\.stormkey\.json/i)).toBeTruthy();
      });

      // Attempt wrong passphrase first
      fireEvent.change(screen.getByLabelText(/Backup Decryption Passphrase/i), {
        target: { value: "WrongPass!" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Verify & Restore Vault/i }));

      await waitFor(
        () => {
          expect(screen.getByRole("alert").textContent).toMatch(/Incorrect backup passphrase/i);
        },
        { timeout: 10000 },
      );
      expect(onRestored).not.toHaveBeenCalled();

      // Now enter correct passphrase
      fireEvent.change(screen.getByLabelText(/Backup Decryption Passphrase/i), {
        target: { value: "ModalPass123!" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Verify & Restore Vault/i }));

      await waitFor(
        () => {
          expect(onRestored).toHaveBeenCalledWith(
            expect.objectContaining({ primaryAddress: reg.stellarAddress }),
          );
        },
        { timeout: 10000 },
      );

      // Switch to Export tab and test validation + export flow
      fireEvent.click(screen.getByRole("tab", { name: /Export Backup/i }));
      fireEvent.change(screen.getByLabelText(/Backup Encryption Passphrase/i), {
        target: { value: "123" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Download \.stormkey\.json/i }));
      expect(screen.getByRole("alert").textContent).toMatch(/at least 6 characters/i);

      fireEvent.change(screen.getByLabelText(/Backup Encryption Passphrase/i), {
        target: { value: "ExportPass123!" },
      });
      fireEvent.change(screen.getByLabelText(/Confirm Passphrase/i), {
        target: { value: "MismatchPass!" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Download \.stormkey\.json/i }));
      expect(screen.getByRole("alert").textContent).toMatch(/Passphrases do not match/i);

      fireEvent.change(screen.getByLabelText(/Confirm Passphrase/i), {
        target: { value: "ExportPass123!" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Download \.stormkey\.json/i }));
      await waitFor(
        () => {
          expect(screen.getByRole("status").textContent).toMatch(/Encrypted backup saved/i);
        },
        { timeout: 10000 },
      );
    });

    it("opens vault restore modal from CryptoAuthModal Recover tab and vault backup from UserMenu and completes restore", async () => {
      const reg = await registerPasskey("Modal Restore User");
      const backup = await exportEncryptedPasskeyVault("RestorePass123!");
      const onCloseModal = vi.fn();

      render(
        <Web3Provider overrideAddress={reg.stellarAddress}>
          <CryptoAuthModal isOpen={true} onClose={onCloseModal} />
          <UserMenu />
        </Web3Provider>,
      );

      // CryptoAuthModal restore flow
      fireEvent.click(screen.getByRole("tab", { name: /Recover with Passphrase/i }));
      fireEvent.click(screen.getByTestId("open-vault-restore-btn"));
      expect(screen.getByText(/Restore Encrypted Vault/i)).toBeTruthy();

      const mockFile1 = new File([JSON.stringify(backup)], "crypto.stormkey.json", {
        type: "application/json",
      });
      if (typeof mockFile1.text !== "function") {
        Object.defineProperty(mockFile1, "text", { value: async () => JSON.stringify(backup) });
      }
      fireEvent.change(screen.getByLabelText(/Select \.stormkey\.json File/i), {
        target: { files: [mockFile1] },
      });
      await waitFor(() => {
        expect(screen.getByText(/Loaded: crypto\.stormkey\.json/i)).toBeTruthy();
      });
      fireEvent.change(screen.getByLabelText(/Backup Decryption Passphrase/i), {
        target: { value: "RestorePass123!" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Verify & Restore Vault/i }));
      await waitFor(
        () => {
          expect(onCloseModal).toHaveBeenCalled();
        },
        { timeout: 10000 },
      );

      // UserMenu export/restore modal flow
      fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));
      fireEvent.click(screen.getByTestId("usermenu-vault-backup"));
      expect(screen.getByText(/Export Encrypted Vault/i)).toBeTruthy();
      fireEvent.click(screen.getByRole("tab", { name: /Restore Backup/i }));

      const mockFile2 = new File([JSON.stringify(backup)], "menu.stormkey.json", {
        type: "application/json",
      });
      if (typeof mockFile2.text !== "function") {
        Object.defineProperty(mockFile2, "text", { value: async () => JSON.stringify(backup) });
      }
      fireEvent.change(screen.getByLabelText(/Select \.stormkey\.json File/i), {
        target: { files: [mockFile2] },
      });
      await waitFor(() => {
        expect(screen.getByText(/Loaded: menu\.stormkey\.json/i)).toBeTruthy();
      });
      fireEvent.change(screen.getByLabelText(/Backup Decryption Passphrase/i), {
        target: { value: "RestorePass123!" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Verify & Restore Vault/i }));
      await waitFor(
        () => {
          expect(screen.queryByText(/Restore Encrypted Vault/i)).toBeNull();
        },
        { timeout: 10000 },
      );
    });
  });

  /* =========================================================================
     ISSUE #649: Bearer JWT Attachment on Backend APIs & Expiry Handling
     ========================================================================= */

  describe("Issue #649 — Automatic Bearer JWT headers & expiry handling", () => {
    it("automatically attaches Authorization Bearer JWT to backend API calls and clears on logout", async () => {
      const addr = Keypair.random().publicKey();
      saveSep10Session({
        token: "header.payload.signature",
        address: addr,
        role: "ADVERTISER",
        issuedAt: Date.now(),
        expiresAt: Date.now() + 3600_000,
        homeDomain: SEP10_DEFAULT_HOME_DOMAIN,
      });

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ campaignId: 42, name: "Live Campaign" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await postCampaignMetadata(
        { campaignId: 42, txHash: "tx_abc", name: "Live Campaign" },
        mockFetch as unknown as typeof fetch,
        "https://api.stormsale.test",
      );

      const postHeaders = (mockFetch.mock.calls[0][1] as RequestInit).headers as Record<
        string,
        string
      >;
      expect(postHeaders.Authorization).toBe("Bearer header.payload.signature");

      clearSep10Session();
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "wh_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await registerWebhook(
        {
          name: "Hook",
          url: "https://example.com/hook",
          secret: "supersecret",
          events: ["sale.logged"],
        },
        mockFetch as unknown as typeof fetch,
        "https://api.stormsale.test",
      );

      const whHeaders = (mockFetch.mock.calls[1][1] as RequestInit).headers as Record<
        string,
        string
      >;
      expect(whHeaders.Authorization).toBeUndefined();

      // Expired or malformed SEP-10 session in localStorage is cleared and not attached
      window.localStorage.setItem(
        STORAGE_KEY_SEP10_SESSION,
        JSON.stringify({ token: "expired.jwt.tok", expiresAt: Date.now() - 5000 }),
      );
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ campaignId: 43, name: "C43" }), { status: 200 }),
      );
      await postCampaignMetadata(
        { campaignId: 43, txHash: "tx_43", name: "C43" },
        mockFetch as unknown as typeof fetch,
        "https://api.stormsale.test",
      );
      const expiredCallHeaders = (mockFetch.mock.calls[2][1] as RequestInit).headers as Record<
        string,
        string
      >;
      expect(expiredCallHeaders.Authorization).toBeUndefined();
      expect(window.localStorage.getItem(STORAGE_KEY_SEP10_SESSION)).toBeNull();

      window.localStorage.setItem(STORAGE_KEY_SEP10_SESSION, "{corrupt");
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ campaignId: 44, name: "C44" }), { status: 200 }),
      );
      await postCampaignMetadata(
        { campaignId: 44, txHash: "tx_44", name: "C44" },
        mockFetch as unknown as typeof fetch,
        "https://api.stormsale.test",
      );
      expect(
        ((mockFetch.mock.calls[3][1] as RequestInit).headers as Record<string, string>)
          .Authorization,
      ).toBeUndefined();

      // Live SEP-10 validation errors (missing address, missing XDR, missing token, unavailable connectors)
      await expect(fetchLiveSep10Challenge("")).rejects.toThrow(/Client Stellar address/i);
      const emptyFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
      await expect(
        fetchLiveSep10Challenge(addr, {
          fetchFn: emptyFetch as unknown as typeof fetch,
          apiBaseUrl: "https://api.stormsale.test",
        }),
      ).rejects.toThrow(/did not include a transaction XDR/i);
      await expect(
        submitSep10SignedChallenge("AAAA", {
          fetchFn: emptyFetch as unknown as typeof fetch,
          apiBaseUrl: "https://api.stormsale.test",
        }),
      ).rejects.toThrow(/did not include a JWT/i);
      await expect(signSep10ChallengeWithConnector("AAAA", "albedo")).rejects.toThrow(
        /Albedo wallet is unavailable/i,
      );
      await expect(signSep10ChallengeWithConnector("AAAA", "xbull")).rejects.toThrow(
        /xBull wallet is unavailable/i,
      );
      await expect(signSep10ChallengeWithConnector("AAAA", "ledger")).rejects.toThrow(
        /Ledger|unavailable/i,
      );
    });

    it("flags sep10AuthRequired when an active passkey session receives a 401 expiry event", async () => {
      const addr = Keypair.random().publicKey();
      savePersistedWalletSession({
        connectorType: "passkey",
        userAddress: addr,
        network: "TESTNET",
        persistedAt: Date.now(),
      });

      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      );
      const { result } = renderHook(() => useWeb3(), { wrapper });

      expect(result.current.sep10AuthRequired).toBe(false);

      act(() => {
        window.dispatchEvent(new CustomEvent(SEP10_EXPIRED_EVENT));
      });

      await waitFor(() => {
        expect(result.current.sep10AuthRequired).toBe(true);
      });
    });
  });

  /* =========================================================================
     ISSUE #650: Persist Active Passkey & Wallet Session Across Page Reloads
     ========================================================================= */

  describe("Issue #650 — Persist session across reloads & clear cleanly on Sign Out", () => {
    it("persists session metadata and hydrates live Horizon XLM/USDC/EURC balances on reload", async () => {
      const addr = Keypair.random().publicKey();
      mockFetchXlmBalance.mockResolvedValue("4321.5000");
      mockFetchAssetBalances.mockResolvedValue({
        XLM: "4321.5000",
        USDC: "250.75",
        EURC: "88.25",
      });

      // 1. Connect in first mount
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      );
      const firstMount = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await firstMount.result.current.connectWallet("passkey", addr);
      });

      expect(loadPersistedWalletSession()).toEqual(
        expect.objectContaining({
          connectorType: "passkey",
          userAddress: addr,
          network: "TESTNET",
        }),
      );

      // 2. Unmount and remount to simulate full browser page reload
      firstMount.unmount();

      const reloaded = renderHook(() => useWeb3(), { wrapper });

      // Synchronously stays connected without dropping to Landing
      expect(reloaded.result.current.isConnected).toBe(true);
      expect(reloaded.result.current.userAddress).toBe(addr);
      expect(reloaded.result.current.connectorType).toBe("passkey");

      // Live Horizon balances hydrate on mount
      await waitFor(() => {
        expect(reloaded.result.current.xlmBalance).toBe("4321.5000");
        expect(reloaded.result.current.assetBalances).toEqual({
          XLM: "4321.5000",
          USDC: "250.75",
          EURC: "88.25",
        });
      });

      // 3. Sign Out clears persisted session from localStorage & sessionStorage
      act(() => {
        reloaded.result.current.disconnectWallet();
      });

      expect(reloaded.result.current.isConnected).toBe(false);
      expect(reloaded.result.current.userAddress).toBeNull();
      expect(loadPersistedWalletSession()).toBeNull();
      expect(window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBeNull();
      expect(window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBeNull();
    });

    it("ignores corrupted persisted session data safely", () => {
      window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, "{bad json");
      expect(loadPersistedWalletSession()).toBeNull();

      window.localStorage.setItem(
        ACTIVE_SESSION_STORAGE_KEY,
        JSON.stringify({ connectorType: "passkey", userAddress: "NOT_VALID", network: "TESTNET" }),
      );
      expect(loadPersistedWalletSession()).toBeNull();

      clearPersistedWalletSession();
      expect(window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toBeNull();
    });
  });
});
