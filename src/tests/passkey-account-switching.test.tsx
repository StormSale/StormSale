// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, renderHook, act } from "@testing-library/react";
import {
  Keypair,
  StrKey,
  TransactionBuilder,
  Account,
  Operation,
  Networks,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { Web3Provider, useWeb3 } from "../context/Web3Context";
import { CryptoAuthModal } from "../components/shared/CryptoAuthModal";
import {
  LEGACY_VAULT_STORAGE_KEY,
  MAX_PASSKEY_LABEL_LENGTH,
  PasskeyVerificationError,
  VAULT_STORAGE_KEY,
  base64UrlToBuffer,
  bufferToBase64Url,
  isValidStellarIdentifier,
  loadEncryptedPasskeyVault,
  registerPasskey,
  saveEncryptedPasskeyVault,
  signXdrWithPasskey,
  validatePasskeyLabel,
  verifyTransactionSignature,
  type PasskeyCredentialRecord,
} from "../lib/passkeySigner";
import {
  ACTIVE_SESSION_STORAGE_KEY,
  loadPersistedWalletSession,
  savePersistedWalletSession,
} from "../features/auth/web3/sessionPersistence";
import { formatStellarAddress, signWalletTransaction } from "../lib/stellar";
import { STELLAR_CONFIG } from "../config/stellar";
import { encryptVaultData, loadPassphraseFromVault } from "../lib/passphraseVault";
import {
  STORAGE_KEY_SEP10_SESSION,
  getActiveSep10Session,
  authenticateWithSep10,
} from "../lib/sep10Auth";
import { rpcFallbackManager } from "../lib/rpcFallback";
import { txQueueManager } from "../lib/txQueue";

const mockFetchXlmBalance = vi.fn();
const mockFetchAssetBalances = vi.fn();
const mockGetRoleContractQuery = vi.fn();
const mockFundTestnetAccount = vi.fn();
const mockGetTokenAllowanceQuery = vi.fn();
const mockInspectMultiSigAccount = vi.fn();
const mockRegisterUser = vi.fn();
const mockCreateCampaignContractCall = vi.fn();
const mockClaimPayoutContractCall = vi.fn();
const mockRefundCampaignEscrowContractCall = vi.fn();
const mockTopUpCampaignEscrowContractCall = vi.fn();
const mockExecuteBatchCommissionClaim = vi.fn();

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    fetchXlmBalance: (...args: unknown[]) => mockFetchXlmBalance(...args),
    fetchAssetBalances: (...args: unknown[]) => mockFetchAssetBalances(...args),
    fetchXlmBalanceWithState: (...args: unknown[]) =>
      Promise.resolve(mockFetchXlmBalance(...args)).then((balance: string) => ({
        state: balance.includes("Unfunded") ? "unfunded" : "active",
        balance,
      })),
    fetchAssetBalancesWithState: (...args: unknown[]) =>
      Promise.resolve(mockFetchAssetBalances(...args)).then((balances: Record<string, string>) => ({
        state: "active",
        balances,
      })),
    getRoleContractQuery: (...args: unknown[]) => mockGetRoleContractQuery(...args),
    fundTestnetAccount: (...args: unknown[]) => mockFundTestnetAccount(...args),
    getTokenAllowanceQuery: (...args: unknown[]) => mockGetTokenAllowanceQuery(...args),
    createCampaignContractCall: (...args: unknown[]) => mockCreateCampaignContractCall(...args),
    claimPayoutContractCall: (...args: unknown[]) => mockClaimPayoutContractCall(...args),
    refundCampaignEscrowContractCall: (...args: unknown[]) =>
      mockRefundCampaignEscrowContractCall(...args),
    isPausedContractQuery: vi.fn().mockResolvedValue(false),
  };
});

vi.mock("../lib/escrowTopUp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/escrowTopUp")>();
  return {
    ...actual,
    topUpCampaignEscrowContractCall: (...args: unknown[]) =>
      mockTopUpCampaignEscrowContractCall(...args),
  };
});

vi.mock("../lib/batchClaim", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/batchClaim")>();
  return {
    ...actual,
    executeBatchCommissionClaim: (...args: unknown[]) => mockExecuteBatchCommissionClaim(...args),
  };
});

vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: (...args: unknown[]) => mockInspectMultiSigAccount(...args),
}));

vi.mock("../utils/api", () => ({
  registerUser: (...args: unknown[]) => mockRegisterUser(...args),
}));

function installMockWebAuthn() {
  let counter = 0;
  const createMock = vi.fn(async () => {
    counter += 1;
    const rawId = new Uint8Array([10, 20, 30, counter]).buffer;
    return {
      rawId,
      response: {
        attestationObject: new Uint8Array([40, 50, 60, counter]).buffer,
        getPublicKey: () => new Uint8Array([70, 80, 90, counter]).buffer,
      },
    };
  });

  const getMock = vi.fn(async () => ({
    rawId: new Uint8Array([10, 20, 30, 1]).buffer,
    response: {
      clientDataJSON: new Uint8Array([1, 2]).buffer,
      authenticatorData: new Uint8Array([3, 4]).buffer,
      signature: new Uint8Array([5, 6]).buffer,
    },
  }));

  Object.defineProperty(window, "PublicKeyCredential", {
    value: function MockPublicKeyCredential() {},
    configurable: true,
  });
  Object.defineProperty(navigator, "credentials", {
    value: { create: createMock, get: getMock },
    configurable: true,
  });

  return { createMock, getMock };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Multi-account Passkey switching (#653)", () => {
  const originalPublicKeyCredential = (window as unknown as { PublicKeyCredential?: unknown })
    .PublicKeyCredential;
  const originalCredentials = navigator.credentials;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
    mockFetchXlmBalance.mockReset();
    mockFetchAssetBalances.mockReset();
    mockGetRoleContractQuery.mockReset();
    mockFundTestnetAccount.mockReset();
    mockGetTokenAllowanceQuery.mockReset();
    mockInspectMultiSigAccount.mockReset();
    mockRegisterUser.mockReset();
    mockCreateCampaignContractCall.mockReset();
    mockClaimPayoutContractCall.mockReset();
    mockRefundCampaignEscrowContractCall.mockReset();
    mockTopUpCampaignEscrowContractCall.mockReset();
    mockExecuteBatchCommissionClaim.mockReset();
    mockFetchXlmBalance.mockResolvedValue("120.5000");
    mockFetchAssetBalances.mockResolvedValue({
      XLM: "120.5000",
      USDC: "45.00",
      EURC: "0.00",
    });
    mockGetRoleContractQuery.mockResolvedValue("ADVERTISER");
    mockFundTestnetAccount.mockResolvedValue(true);
    mockGetTokenAllowanceQuery.mockResolvedValue(0);
    mockInspectMultiSigAccount.mockResolvedValue(null);
    mockRegisterUser.mockImplementation((addr: string, role?: string) =>
      Promise.resolve({ success: true, address: addr, role: role || "AFFILIATE" }),
    );
    mockCreateCampaignContractCall.mockResolvedValue({
      success: true,
      campaignId: 1,
      txHash: "tx_mock_1",
    });
    mockClaimPayoutContractCall.mockResolvedValue({
      success: true,
      txHash: "tx_claim_1",
      asset: "XLM",
    });
    mockRefundCampaignEscrowContractCall.mockResolvedValue({
      success: true,
      txHash: "tx_refund_1",
    });
    mockTopUpCampaignEscrowContractCall.mockResolvedValue({
      success: true,
      txHash: "tx_topup_1",
      toppedUpAmount: 10,
    });
    mockExecuteBatchCommissionClaim.mockResolvedValue({
      success: true,
      txHash: "tx_batch_1",
      totalClaimedXlm: 50,
      timestamp: Date.now(),
      campaigns: [],
    });
  });

  afterEach(() => {
    if (originalPublicKeyCredential === undefined) {
      delete (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    } else {
      Object.defineProperty(window, "PublicKeyCredential", {
        value: originalPublicKeyCredential,
        configurable: true,
      });
    }
    Object.defineProperty(navigator, "credentials", {
      value: originalCredentials,
      configurable: true,
    });
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
    vi.restoreAllMocks();
  });

  describe("Vault storage, label validation, and single-account migration", () => {
    it("migrates legacy single-account v1 vault object to v2 array without losing data", async () => {
      const enc = new TextEncoder();
      const keyMaterial = await window.crypto.subtle.importKey(
        "raw",
        enc.encode("stormsale_passkey_encryption_salt_2026"),
        "PBKDF2",
        false,
        ["deriveKey"],
      );
      const legacyKey = await window.crypto.subtle.deriveKey(
        {
          name: "PBKDF2",
          salt: enc.encode("stormsale_vault_kdf_salt"),
          iterations: 100000,
          hash: "SHA-256",
        },
        keyMaterial,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt"],
      );

      const singleAddress = Keypair.random().publicKey();
      const singleRecord: PasskeyCredentialRecord = {
        credentialId: "legacy-single-cred",
        publicKeySpki: btoa("legacy-single-pk"),
        stellarAddress: singleAddress,
        userName: "Legacy Single Account",
        createdAt: 1700000000000,
      };
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await window.crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        legacyKey,
        enc.encode(JSON.stringify(singleRecord)),
      );
      window.localStorage.setItem(
        LEGACY_VAULT_STORAGE_KEY,
        JSON.stringify({ iv: Array.from(iv), data: Array.from(new Uint8Array(ciphertext)) }),
      );

      const loaded = await loadEncryptedPasskeyVault();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].stellarAddress).toBe(singleAddress);
      expect(loaded[0].userName).toBe("Legacy Single Account");
      expect(window.localStorage.getItem(LEGACY_VAULT_STORAGE_KEY)).toBeNull();
      expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toBeNull();

      // Reloading from v2 returns the migrated array cleanly
      const reloaded = await loadEncryptedPasskeyVault();
      expect(reloaded).toHaveLength(1);
      expect(reloaded[0].stellarAddress).toBe(singleAddress);
    });

    it("migrates a single-object v2 vault payload into an array in place", async () => {
      const singleAddress = Keypair.random().publicKey();
      const singleRecord: PasskeyCredentialRecord = {
        credentialId: "v2-single-cred",
        publicKeySpki: btoa("v2-single-pk"),
        stellarAddress: singleAddress,
        userName: "Single V2 User",
        createdAt: 1700000000000,
      };
      // Initialize wrapping key via a normal save first
      await saveEncryptedPasskeyVault([]);
      const rawKey = window.localStorage.getItem("stormsale_device_wrap_key_v2")!;
      // Re-encrypt a single object directly into VAULT_STORAGE_KEY
      let b64 = rawKey.replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      const bin = atob(b64);
      const keyBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) keyBytes[i] = bin.charCodeAt(i);
      const envelope = await encryptVaultData(
        new TextEncoder().encode(JSON.stringify(singleRecord)),
        keyBytes,
      );
      window.localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(envelope));

      const loaded = await loadEncryptedPasskeyVault();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].stellarAddress).toBe(singleAddress);
      expect(loaded[0].userName).toBe("Single V2 User");
    });

    it("validates labels: trims, rejects empty, rejects over-length, rejects case-insensitive duplicates", () => {
      const existing = [{ userName: "Test Advertiser" }];

      expect(validatePasskeyLabel("   ", existing)).toEqual({
        valid: false,
        error: "Please enter an account label.",
      });
      expect(validatePasskeyLabel("a".repeat(MAX_PASSKEY_LABEL_LENGTH + 1), existing)).toEqual({
        valid: false,
        error: `Account label must be ${MAX_PASSKEY_LABEL_LENGTH} characters or fewer.`,
      });
      expect(validatePasskeyLabel("  test advertiser  ", existing)).toEqual({
        valid: false,
        error: "An account with this label already exists.",
      });
      expect(validatePasskeyLabel("  Test Affiliate  ", existing)).toEqual({
        valid: true,
        label: "Test Affiliate",
      });
    });

    it("creates multiple distinct accounts via registerPasskey without overwriting existing ones", async () => {
      installMockWebAuthn();

      const first = await registerPasskey("Test Advertiser", { requireUniqueLabel: true });
      const second = await registerPasskey("Test Affiliate", { requireUniqueLabel: true });

      expect(first.stellarAddress).not.toBe(second.stellarAddress);
      expect(first.credentialId).not.toBe(second.credentialId);

      await expect(
        registerPasskey("test advertiser", { requireUniqueLabel: true }),
      ).rejects.toThrow(/already exists/i);

      const vault = await loadEncryptedPasskeyVault();
      expect(vault).toHaveLength(2);
      expect(vault.map((v) => v.userName)).toEqual(["Test Advertiser", "Test Affiliate"]);
    });
  });

  describe("CryptoAuthModal saved account list, creation, and security", () => {
    it("renders empty state when vault is missing or empty", async () => {
      render(
        <Web3Provider>
          <CryptoAuthModal isOpen={true} onClose={vi.fn()} />
        </Web3Provider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("empty-vault-message")).toBeTruthy();
      });
    });

    it("handles corrupt vault data without crashing and without exposing raw contents", async () => {
      const secretMarker = "CORRUPT_RAW_SECRET_PAYLOAD_DO_NOT_LEAK_999";
      window.localStorage.setItem(VAULT_STORAGE_KEY, `{broken-json:${secretMarker}`);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const { container } = render(
        <Web3Provider>
          <CryptoAuthModal isOpen={true} onClose={vi.fn()} />
        </Web3Provider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("corrupt-vault-warning")).toBeTruthy();
      });

      expect(container.textContent).not.toContain(secretMarker);
      for (const call of warnSpy.mock.calls) {
        expect(call.join(" ")).not.toContain(secretMarker);
      }
    });

    it("creates two distinct named accounts, rejects empty/duplicate labels, and never leaks secrets", async () => {
      installMockWebAuthn();
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const { container } = render(
        <Web3Provider>
          <CryptoAuthModal isOpen={true} onClose={vi.fn()} />
        </Web3Provider>,
      );

      const labelInput = screen.getByLabelText(/Create New Named Passkey Account/i);
      const createBtn = screen.getByTestId("create-named-passkey-btn");

      // Empty label rejected inline
      fireEvent.change(labelInput, { target: { value: "   " } });
      fireEvent.click(createBtn);
      expect(screen.getByTestId("new-label-error").textContent).toMatch(/enter an account label/i);

      // Over-length label rejected inline
      fireEvent.change(labelInput, {
        target: { value: "X".repeat(MAX_PASSKEY_LABEL_LENGTH + 5) },
      });
      fireEvent.click(createBtn);
      expect(screen.getByTestId("new-label-error").textContent).toMatch(/48 characters or fewer/i);

      // Create first account: Test Advertiser
      fireEvent.change(labelInput, { target: { value: "  Test Advertiser  " } });
      fireEvent.click(createBtn);

      // Recovery passphrase backup onboarding opens for the newly created named account
      await waitFor(
        () => {
          expect(screen.getByText(/Save Your 12-Word Passphrase/i)).toBeTruthy();
        },
        { timeout: 5000 },
      );

      const vaultAfterFirst = await loadEncryptedPasskeyVault();
      expect(vaultAfterFirst).toHaveLength(1);
      const savedPhraseFirst = await loadPassphraseFromVault(vaultAfterFirst[0].stellarAddress);
      expect(savedPhraseFirst?.passphrase.split(" ")).toHaveLength(12);

      // Dismiss backup prompt to continue creating a second account in the modal
      fireEvent.click(screen.getByRole("button", { name: /Close passphrase backup dialog/i }));

      await waitFor(() => {
        expect(screen.getByText("Test Advertiser")).toBeTruthy();
      });

      // Duplicate label rejected inline; existing account untouched
      const labelInputAfterFirst = screen.getByLabelText(/Create New Named Passkey Account/i);
      const createBtnAfterFirst = screen.getByTestId("create-named-passkey-btn");
      fireEvent.change(labelInputAfterFirst, { target: { value: "test advertiser" } });
      fireEvent.click(createBtnAfterFirst);
      expect(screen.getByTestId("new-label-error").textContent).toMatch(/already exists/i);

      // Create second account: Test Affiliate
      fireEvent.change(labelInputAfterFirst, { target: { value: "Test Affiliate" } });
      fireEvent.click(createBtnAfterFirst);

      await waitFor(
        () => {
          expect(screen.getByText(/Save Your 12-Word Passphrase/i)).toBeTruthy();
        },
        { timeout: 5000 },
      );
      fireEvent.click(screen.getByRole("button", { name: /Close passphrase backup dialog/i }));

      await waitFor(
        () => {
          expect(screen.getByText("Test Affiliate")).toBeTruthy();
        },
        { timeout: 5000 },
      );

      const vault = await loadEncryptedPasskeyVault();
      expect(vault).toHaveLength(2);
      expect(vault[0].userName).toBe("Test Advertiser");
      expect(vault[1].userName).toBe("Test Affiliate");
      expect(vault[0].stellarAddress).not.toBe(vault[1].stellarAddress);

      // Verify rendered output shows only labels and truncated G... addresses
      expect(container.textContent).toContain(formatStellarAddress(vault[0].stellarAddress));
      expect(container.textContent).toContain(formatStellarAddress(vault[1].stellarAddress));

      // Verify NO secret material (encryptedSeed ciphertext, publicKeySpki, credentialId, full address) appears in DOM or logs
      const allLogs = [
        ...logSpy.mock.calls.flat(),
        ...warnSpy.mock.calls.flat(),
        ...errorSpy.mock.calls.flat(),
      ]
        .map(String)
        .join(" ");

      for (const record of vault) {
        expect(container.textContent).not.toContain(record.stellarAddress);
        expect(container.textContent).not.toContain(record.publicKeySpki);
        expect(container.textContent).not.toContain(record.credentialId);
        if (record.encryptedSeed) {
          expect(container.textContent).not.toContain(record.encryptedSeed.ciphertext);
          expect(allLogs).not.toContain(record.encryptedSeed.ciphertext);
        }
        expect(allLogs).not.toContain(record.publicKeySpki);
      }
    });

    it("switches accounts when clicking a saved entry and updates active address, persisted session, balances, and role", async () => {
      const addrA = Keypair.random().publicKey();
      const addrB = Keypair.random().publicKey();
      await saveEncryptedPasskeyVault([
        {
          credentialId: "cred-a",
          publicKeySpki: btoa("pk-a"),
          stellarAddress: addrA,
          userName: "Advertiser One",
          createdAt: 1700000001000,
        },
        {
          credentialId: "cred-b",
          publicKeySpki: btoa("pk-b"),
          stellarAddress: addrB,
          userName: "Affiliate Two",
          createdAt: 1700000002000,
        },
      ]);

      mockFetchXlmBalance.mockImplementation(async (addr: string) =>
        addr === addrB ? "750.2500" : "100.0000",
      );
      mockFetchAssetBalances.mockImplementation(async (addr: string) =>
        addr === addrB
          ? { XLM: "750.2500", USDC: "320.50", EURC: "0.00" }
          : { XLM: "100.0000", USDC: "10.00", EURC: "0.00" },
      );
      mockGetRoleContractQuery.mockImplementation(async (addr: string) =>
        addr === addrB ? "AFFILIATE" : "ADVERTISER",
      );

      const onClose = vi.fn();

      function Harness() {
        const { userAddress, xlmBalance, assetBalances, userRole } = useWeb3();
        return (
          <div>
            <span data-testid="active-addr">{userAddress ?? "none"}</span>
            <span data-testid="active-xlm">{xlmBalance}</span>
            <span data-testid="active-usdc">{assetBalances.USDC}</span>
            <span data-testid="active-role">{userRole ?? "none"}</span>
            <CryptoAuthModal isOpen={true} onClose={onClose} />
          </div>
        );
      }

      render(
        <Web3Provider>
          <Harness />
        </Web3Provider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId(`saved-account-${addrB}`)).toBeTruthy();
      });

      fireEvent.click(screen.getByTestId(`saved-account-${addrB}`));

      await waitFor(() => {
        expect(screen.getByTestId("active-addr").textContent).toBe(addrB);
        expect(screen.getByTestId("active-xlm").textContent).toBe("750.2500");
        expect(screen.getByTestId("active-usdc").textContent).toBe("320.50");
        expect(screen.getByTestId("active-role").textContent).toBe("AFFILIATE");
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      const persisted = loadPersistedWalletSession();
      expect(persisted?.userAddress).toBe(addrB);
      expect(persisted?.connectorType).toBe("passkey");
      expect(persisted?.userRole).toBe("AFFILIATE");
      expect(window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)).toContain(addrB);
    });
  });

  describe("Web3Context race safety and error handling on account switch", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Web3Provider>{children}</Web3Provider>
    );

    it("clears old balances to loading state on switch and discards out-of-order slow responses for account A", async () => {
      const addrA = Keypair.random().publicKey();
      const addrB = Keypair.random().publicKey();

      const xlmA = createDeferred<string>();
      const assetsA = createDeferred<{ XLM: string; USDC: string; EURC: string }>();
      const roleA = createDeferred<string | null>();

      const xlmB = createDeferred<string>();
      const assetsB = createDeferred<{ XLM: string; USDC: string; EURC: string }>();
      const roleB = createDeferred<string | null>();

      mockFetchXlmBalance.mockImplementation((addr: string) =>
        addr === addrA ? xlmA.promise : xlmB.promise,
      );
      mockFetchAssetBalances.mockImplementation((addr: string) =>
        addr === addrA ? assetsA.promise : assetsB.promise,
      );
      mockGetRoleContractQuery.mockImplementation((addr: string) =>
        addr === addrA ? roleA.promise : roleB.promise,
      );

      const { result } = renderHook(() => useWeb3(), { wrapper });

      // Start switching to Account A (in-flight)
      let switchAPromise!: Promise<{
        refreshed: boolean;
        superseded?: boolean;
        error: string | null;
      }>;
      act(() => {
        switchAPromise = result.current.switchPasskeyAccount(addrA);
      });

      await waitFor(() => {
        expect(result.current.userAddress).toBe(addrA);
        expect(result.current.isAccountDataLoading).toBe(true);
        expect(result.current.xlmBalance).toBe("—");
        expect(result.current.assetBalances.USDC).toBe("—");
      });

      // Quickly switch to Account B before Account A resolves
      let switchBPromise!: Promise<{
        refreshed: boolean;
        superseded?: boolean;
        error: string | null;
      }>;
      act(() => {
        switchBPromise = result.current.switchPasskeyAccount(addrB);
      });

      await waitFor(() => {
        expect(result.current.userAddress).toBe(addrB);
        expect(result.current.isAccountDataLoading).toBe(true);
        expect(result.current.xlmBalance).toBe("—");
        expect(result.current.userRole).toBeNull();
      });

      // Resolve Account B first
      await act(async () => {
        xlmB.resolve("500.0000");
        assetsB.resolve({ XLM: "500.0000", USDC: "75.00", EURC: "0.00" });
        roleB.resolve("AFFILIATE");
        await switchBPromise;
      });

      expect(result.current.userAddress).toBe(addrB);
      expect(result.current.xlmBalance).toBe("500.0000");
      expect(result.current.assetBalances.USDC).toBe("75.00");
      expect(result.current.userRole).toBe("AFFILIATE");
      expect(result.current.isAccountDataLoading).toBe(false);

      // Now Account A's slow response arrives — it MUST be discarded
      await act(async () => {
        xlmA.resolve("9999.0000");
        assetsA.resolve({ XLM: "9999.0000", USDC: "8888.00", EURC: "0.00" });
        roleA.resolve("ADMIN");
        await switchAPromise;
      });

      expect(result.current.userAddress).toBe(addrB);
      expect(result.current.xlmBalance).toBe("500.0000");
      expect(result.current.assetBalances.USDC).toBe("75.00");
      expect(result.current.userRole).toBe("AFFILIATE");
      expect(loadPersistedWalletSession()?.userAddress).toBe(addrB);
    });

    it("surfaces a real error state on balance or role fetch failure with no mock or last-known fallback", async () => {
      const addrA = Keypair.random().publicKey();
      const addrB = Keypair.random().publicKey();

      // First switch to Account A successfully
      mockFetchXlmBalance.mockResolvedValueOnce("250.0000");
      mockFetchAssetBalances.mockResolvedValueOnce({
        XLM: "250.0000",
        USDC: "90.00",
        EURC: "0.00",
      });
      mockGetRoleContractQuery.mockResolvedValueOnce("ADVERTISER");

      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.switchPasskeyAccount(addrA);
      });

      expect(result.current.xlmBalance).toBe("250.0000");
      expect(result.current.assetBalances.USDC).toBe("90.00");
      expect(result.current.userRole).toBe("ADVERTISER");
      expect(result.current.accountDataError).toBeNull();

      // Now switch to Account B where Horizon and role RPC both fail
      mockFetchXlmBalance.mockRejectedValueOnce(new Error("Horizon 503 Service Unavailable"));
      mockFetchAssetBalances.mockRejectedValueOnce(new Error("Horizon asset query failed"));
      mockGetRoleContractQuery.mockRejectedValueOnce(new Error("Soroban role RPC unreachable"));

      await act(async () => {
        await result.current.switchPasskeyAccount(addrB);
      });

      expect(result.current.userAddress).toBe(addrB);
      expect(result.current.isAccountDataLoading).toBe(false);
      expect(result.current.accountDataError).toContain("Horizon 503 Service Unavailable");
      expect(result.current.accountDataError).toContain("Horizon asset query failed");
      expect(result.current.accountDataError).toContain("Soroban role RPC unreachable");
      // Must NOT fall back to Account A's values or mock 10000.00
      expect(result.current.xlmBalance).toBe("—");
      expect(result.current.assetBalances.USDC).toBe("—");
      expect(result.current.userRole).toBeNull();
    });

    it("rejects switching to an invalid Stellar address", async () => {
      const { result } = renderHook(() => useWeb3(), { wrapper });

      await expect(result.current.switchPasskeyAccount("not-a-valid-address")).rejects.toThrow(
        /valid Stellar G\.\.\. address/i,
      );
    });

    it("registers a new Passkey account via registerPasskeyAccount and switches to it", async () => {
      installMockWebAuthn();
      const { result } = renderHook(() => useWeb3(), { wrapper });

      let createdAddress = "";
      await act(async () => {
        const record = await result.current.registerPasskeyAccount("QA Operator");
        createdAddress = record.stellarAddress;
      });

      expect(result.current.userAddress).toBe(createdAddress);
      expect(result.current.isConnected).toBe(true);
      expect(result.current.connectorType).toBe("passkey");

      let switched = false;
      await act(async () => {
        switched = await result.current.switchToStellarNetwork();
      });
      expect(switched).toBe(true);
    });

    it("surfaces accountDataError when refreshBalances fails without falling back to mock values", async () => {
      const addr = Keypair.random().publicKey();
      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.switchPasskeyAccount(addr);
      });

      mockFetchXlmBalance.mockRejectedValueOnce(new Error("Horizon timeout"));
      await act(async () => {
        await result.current.refreshBalances();
      });

      expect(result.current.accountDataError).toContain("Horizon timeout");
    });

    it("keeps single-account CryptoAuthModal flows working: Passkey sign-in, PasskeyUnsupportedError fallback, Demo, and Restore modal", async () => {
      const onClose = vi.fn();
      // 1. Demo account button works
      const firstRender = render(
        <Web3Provider>
          <CryptoAuthModal isOpen={true} onClose={onClose} />
        </Web3Provider>,
      );

      fireEvent.click(screen.getByRole("button", { name: /Try Instant Demo Account/i }));
      await waitFor(() => {
        expect(onClose).toHaveBeenCalledTimes(1);
      });
      firstRender.unmount();

      // 2. Passkey sign-in with unsupported WebAuthn routes to Recover tab with error
      delete (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;
      const onCloseSecond = vi.fn();
      render(
        <Web3Provider>
          <CryptoAuthModal isOpen={true} onClose={onCloseSecond} />
        </Web3Provider>,
      );

      fireEvent.change(screen.getByLabelText(/Create New Named Passkey Account/i), {
        target: { value: "NoWebAuthn User" },
      });
      fireEvent.click(screen.getByTestId("create-named-passkey-btn"));

      await waitFor(
        () => {
          expect(
            screen
              .getByRole("tab", { name: /Recover with Passphrase/i })
              .getAttribute("aria-selected"),
          ).toBe("true");
        },
        { timeout: 5000 },
      );

      // Invalid passphrase shows inline error
      fireEvent.change(screen.getByLabelText("Word 1"), { target: { value: "invalid" } });
      fireEvent.click(screen.getByRole("button", { name: /Restore Identity & Bind Passkey/i }));
      expect(screen.getByTestId("crypto-auth-error").textContent).toMatch(/12 words/i);

      // Switch back to Passkey tab and submit Continue with Passkey
      fireEvent.click(screen.getByRole("tab", { name: /Passkey Sign In/i }));
      installMockWebAuthn();
      fireEvent.change(screen.getByLabelText(/Your Name or Email/i), {
        target: { value: "Single Flow User" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Continue with Passkey/i }));

      // First-time single-account Passkey sign-in opens the Passphrase Backup onboarding modal
      await waitFor(
        () => {
          expect(screen.getByText(/Save Your 12-Word Passphrase/i)).toBeTruthy();
        },
        { timeout: 5000 },
      );
      fireEvent.click(screen.getByRole("button", { name: /Close passphrase backup dialog/i }));
      expect(onCloseSecond).toHaveBeenCalled();
    });
  });

  describe("CodeRabbit review regressions: vault integrity, signing binding, race guards & strict reads", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Web3Provider>{children}</Web3Provider>
    );

    it("rejects malformed Stellar identifiers and accepts valid G... public keys and C... contract IDs", async () => {
      const validPub = Keypair.random().publicKey();
      const validContract = StrKey.encodeContract(Buffer.alloc(32, 7));

      expect(isValidStellarIdentifier(validPub)).toBe(true);
      expect(isValidStellarIdentifier(validContract)).toBe(true);
      expect(isValidStellarIdentifier("GFAKE_SHORT_NOT_VALID")).toBe(false);
      expect(isValidStellarIdentifier("G" + "A".repeat(55))).toBe(false); // bad checksum

      await saveEncryptedPasskeyVault([
        {
          credentialId: "bad-cred",
          publicKeySpki: btoa("bad"),
          stellarAddress: "GSHORTINVALID12345",
          userName: "Corrupt",
          createdAt: 1,
        },
        {
          credentialId: "good-pub",
          publicKeySpki: btoa("good-pub"),
          stellarAddress: validPub,
          userName: "Valid Account",
          createdAt: 2,
        },
        {
          credentialId: "good-contract",
          publicKeySpki: btoa("good-contract"),
          stellarAddress: validContract,
          userName: "Contract Account",
          createdAt: 3,
        },
      ]);

      const loaded = await loadEncryptedPasskeyVault();
      expect(loaded.map((r) => r.credentialId)).toEqual(["good-pub", "good-contract"]);
    });

    it("preserves legacy v1 vault when v2 save fails and rejects registerPasskey when persistence fails", async () => {
      const enc = new TextEncoder();
      const keyMaterial = await window.crypto.subtle.importKey(
        "raw",
        enc.encode("stormsale_passkey_encryption_salt_2026"),
        "PBKDF2",
        false,
        ["deriveKey"],
      );
      const legacyKey = await window.crypto.subtle.deriveKey(
        {
          name: "PBKDF2",
          salt: enc.encode("stormsale_vault_kdf_salt"),
          iterations: 100000,
          hash: "SHA-256",
        },
        keyMaterial,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt"],
      );

      const singleAddress = Keypair.random().publicKey();
      const singleRecord: PasskeyCredentialRecord = {
        credentialId: "legacy-preserve-cred",
        publicKeySpki: btoa("legacy-preserve-pk"),
        stellarAddress: singleAddress,
        userName: "Preserved Legacy",
        createdAt: 1700000000000,
      };
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await window.crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        legacyKey,
        enc.encode(JSON.stringify(singleRecord)),
      );
      window.localStorage.setItem(
        LEGACY_VAULT_STORAGE_KEY,
        JSON.stringify({ iv: Array.from(iv), data: Array.from(new Uint8Array(ciphertext)) }),
      );

      const origSetItem = Storage.prototype.setItem;
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
        this: Storage,
        key: string,
        value: string,
      ) {
        if (key === VAULT_STORAGE_KEY) {
          throw new Error("QuotaExceededError");
        }
        return origSetItem.call(this, key, value);
      });
      vi.spyOn(console, "warn").mockImplementation(() => {});

      const loaded = await loadEncryptedPasskeyVault();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].stellarAddress).toBe(singleAddress);
      // Legacy entry MUST remain intact because v2 write failed
      expect(window.localStorage.getItem(LEGACY_VAULT_STORAGE_KEY)).not.toBeNull();
      expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).toBeNull();

      // Named registration must reject when vault persistence fails
      installMockWebAuthn();
      await expect(
        registerPasskey("Fail Persist Account", { requireUniqueLabel: true }),
      ).rejects.toThrow(/QuotaExceededError/i);

      setItemSpy.mockRestore();
    });

    it("revalidates label uniqueness against the reloaded vault during concurrent registrations (WebAuthn & mock)", async () => {
      const firstCreate = createDeferred<PublicKeyCredential>();
      const secondCreate = createDeferred<PublicKeyCredential>();
      let createCount = 0;

      Object.defineProperty(window, "PublicKeyCredential", {
        value: function MockPublicKeyCredential() {},
        configurable: true,
      });
      Object.defineProperty(navigator, "credentials", {
        value: {
          create: vi.fn(() => {
            createCount += 1;
            return createCount === 1 ? firstCreate.promise : secondCreate.promise;
          }),
          get: vi.fn(),
        },
        configurable: true,
      });

      const p1 = registerPasskey("QA", { requireUniqueLabel: true });
      const p2 = registerPasskey("qa", { requireUniqueLabel: true });

      firstCreate.resolve({
        rawId: new Uint8Array([1, 2, 3, 4]).buffer,
        response: {
          attestationObject: new Uint8Array([5, 6]).buffer,
          getPublicKey: () => new Uint8Array([7, 8]).buffer,
        },
      } as unknown as PublicKeyCredential);
      secondCreate.resolve({
        rawId: new Uint8Array([9, 10, 11, 12]).buffer,
        response: {
          attestationObject: new Uint8Array([13, 14]).buffer,
          getPublicKey: () => new Uint8Array([15, 16]).buffer,
        },
      } as unknown as PublicKeyCredential);

      const settled = await Promise.allSettled([p1, p2]);
      expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
      expect(settled.filter((s) => s.status === "rejected")).toHaveLength(1);

      const vault = await loadEncryptedPasskeyVault();
      expect(vault).toHaveLength(1);

      // Mock append path also revalidates uniqueness
      delete (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;
      (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = true;
      await expect(registerPasskey("QA", { requireUniqueLabel: true })).rejects.toThrow(
        /already exists/i,
      );
      const mockSecond = await registerPasskey("QA Mock Two", { requireUniqueLabel: true });
      expect(mockSecond.userName).toBe("QA Mock Two");
    });

    it("keeps CryptoAuthModal open and displays refresh failure when switchPasskeyAccount fails to refresh", async () => {
      const addrB = Keypair.random().publicKey();
      await saveEncryptedPasskeyVault([
        {
          credentialId: "cred-fail-refresh",
          publicKeySpki: btoa("pk-fail"),
          stellarAddress: addrB,
          userName: "Flaky Account",
          createdAt: 1700000001000,
        },
      ]);

      mockFetchXlmBalance.mockRejectedValueOnce(new Error("Horizon 502 Bad Gateway"));
      const onClose = vi.fn();

      render(
        <Web3Provider>
          <CryptoAuthModal isOpen={true} onClose={onClose} />
        </Web3Provider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId(`saved-account-${addrB}`)).toBeTruthy();
      });

      fireEvent.click(screen.getByTestId(`saved-account-${addrB}`));

      await waitFor(() => {
        expect(screen.getByTestId("crypto-auth-error").textContent).toContain(
          "Horizon 502 Bad Gateway",
        );
      });
      expect(onClose).not.toHaveBeenCalled();
    });

    it("binds Passkey signing to the selected account and rejects signing with another saved account's key", async () => {
      const { createMock } = installMockWebAuthn();
      const first = await registerPasskey("Signer A", { requireUniqueLabel: true });
      const second = await registerPasskey("Signer B", { requireUniqueLabel: true });
      expect(createMock).toHaveBeenCalledTimes(2);

      const tx = new TransactionBuilder(new Account(second.stellarAddress, "100"), {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(Operation.bumpSequence({ bumpTo: "101" }))
        .setTimeout(30)
        .build();
      const preparedXdr = tx.toXDR();

      // Capture allowCredentials and return B's credential
      let seenAllowIds: string[] = [];
      const getSpy = vi.fn(async (opts?: CredentialRequestOptions) => {
        const allow = opts?.publicKey?.allowCredentials ?? [];
        seenAllowIds = allow.map((c) => bufferToBase64Url(c.id as ArrayBuffer));
        const rawChallenge = opts?.publicKey?.challenge as ArrayBuffer;
        const clientData = JSON.stringify({
          type: "webauthn.get",
          challenge: bufferToBase64Url(rawChallenge),
        });
        return {
          rawId: base64UrlToBuffer(second.credentialId).slice().buffer,
          response: {
            clientDataJSON: new TextEncoder().encode(clientData).buffer,
            authenticatorData: new Uint8Array([3, 4]).buffer,
            signature: new Uint8Array([5, 6]).buffer,
          },
        };
      });
      Object.defineProperty(navigator, "credentials", {
        value: { create: createMock, get: getSpy },
        configurable: true,
      });

      const signedXdr = await signWalletTransaction(preparedXdr, "passkey", second.stellarAddress);
      expect(seenAllowIds).toEqual([second.credentialId]);
      expect(() =>
        verifyTransactionSignature(signedXdr, Networks.TESTNET, second.stellarAddress),
      ).not.toThrow();

      // Now simulate an authenticator returning A's credential when B is selected — MUST fail closed!
      const rogueGetSpy = vi.fn(async (opts?: CredentialRequestOptions) => {
        const rawChallenge = opts?.publicKey?.challenge as ArrayBuffer;
        const clientData = JSON.stringify({
          type: "webauthn.get",
          challenge: bufferToBase64Url(rawChallenge),
        });
        return {
          rawId: base64UrlToBuffer(first.credentialId).slice().buffer,
          response: {
            clientDataJSON: new TextEncoder().encode(clientData).buffer,
            authenticatorData: new Uint8Array([3, 4]).buffer,
            signature: new Uint8Array([5, 6]).buffer,
          },
        };
      });
      Object.defineProperty(navigator, "credentials", {
        value: { create: createMock, get: rogueGetSpy },
        configurable: true,
      });

      await expect(
        signXdrWithPasskey(preparedXdr, Networks.TESTNET, second.stellarAddress),
      ).rejects.toBeInstanceOf(PasskeyVerificationError);
    });

    it("exposes live HTTP and Soroban simulation failures through the real stellar query helpers while preserving valid 404/absent results", async () => {
      const actualStellar =
        await vi.importActual<typeof import("../lib/stellar")>("../lib/stellar");
      const addr = Keypair.random().publicKey();

      // 1. Real fetchXlmBalance: HTTP 500 throws when throwOnError is true, 404 returns Unfunded
      const horizonSpy = vi
        .spyOn(rpcFallbackManager, "executeHorizonFetchWithFallback")
        .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }))
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));

      await expect(actualStellar.fetchXlmBalance(addr, { throwOnError: true })).rejects.toThrow(
        /HTTP 503/,
      );
      await expect(actualStellar.fetchXlmBalance(addr, { throwOnError: true })).resolves.toBe(
        "0.0000000 (Unfunded)",
      );
      horizonSpy.mockRestore();

      // 2. Real fetchAssetBalances (same Horizon failover path): HTTP 500 throws
      // when throwOnError is true, 404 returns zeroes
      const fetchSpy = vi
        .spyOn(rpcFallbackManager, "executeHorizonFetchWithFallback")
        .mockResolvedValueOnce(new Response("Internal Error", { status: 500 }))
        .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));

      await expect(actualStellar.fetchAssetBalances(addr, { throwOnError: true })).rejects.toThrow(
        /HTTP 500/,
      );
      await expect(actualStellar.fetchAssetBalances(addr, { throwOnError: true })).resolves.toEqual(
        { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
      );
      fetchSpy.mockRestore();

      // 3. Real getRoleContractQuery: failed simulation throws when throwOnError is true, absent role returns null
      const originalContractId = STELLAR_CONFIG.contractId;
      (STELLAR_CONFIG as { contractId: string }).contractId = StrKey.encodeContract(
        Buffer.alloc(32, 9),
      );
      const simErrorSpy = vi
        .spyOn(rpcFallbackManager, "executeWithFallback")
        .mockImplementationOnce(async (fn) =>
          fn(
            {
              simulateTransaction: vi.fn().mockResolvedValue({
                id: "1",
                latestLedger: 1,
                error: "HostError: contract trapped",
              }),
            } as unknown as rpc.Server,
            {} as never,
          ),
        )
        .mockImplementationOnce(async (fn) =>
          fn(
            {
              simulateTransaction: vi.fn().mockResolvedValue({
                id: "2",
                latestLedger: 1,
                transactionData: {},
                result: { retval: xdr.ScVal.scvVoid() },
                events: [],
                minResourceFee: "100",
              }),
            } as unknown as rpc.Server,
            {} as never,
          ),
        );

      try {
        await expect(
          actualStellar.getRoleContractQuery(addr, { throwOnError: true }),
        ).rejects.toThrow(/HostError: contract trapped/);
        await expect(
          actualStellar.getRoleContractQuery(addr, { throwOnError: true }),
        ).resolves.toBeNull();
      } finally {
        (STELLAR_CONFIG as { contractId: string }).contractId = originalContractId;
        simErrorSpy.mockRestore();
      }
    });

    it("preserves role query errors when a subsequent balance refresh succeeds", async () => {
      const addr = Keypair.random().publicKey();
      mockFetchXlmBalance.mockResolvedValueOnce("100.0000");
      mockFetchAssetBalances.mockResolvedValueOnce({ XLM: "100.0000", USDC: "0.00", EURC: "0.00" });
      mockGetRoleContractQuery.mockRejectedValueOnce(new Error("Role RPC unavailable"));

      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.switchPasskeyAccount(addr);
      });
      expect(result.current.accountDataError).toContain("Role RPC unavailable");

      mockFetchXlmBalance.mockResolvedValueOnce("150.0000");
      mockFetchAssetBalances.mockResolvedValueOnce({ XLM: "150.0000", USDC: "5.00", EURC: "0.00" });

      await act(async () => {
        await result.current.refreshBalances();
      });

      expect(result.current.xlmBalance).toBe("150.0000");
      expect(result.current.accountDataError).toContain("Role RPC unavailable");
    });

    it("guards hydration, auxiliary multisig/allowance helpers, updateUserRole, and authenticateSep10 against account switches", async () => {
      const addrA = Keypair.random().publicKey();
      const addrB = Keypair.random().publicKey();

      savePersistedWalletSession({
        connectorType: "passkey",
        userAddress: addrA,
        network: "TESTNET",
        userRole: "ADVERTISER",
        persistedAt: Date.now(),
      });

      const multiSigA = createDeferred<{
        accountId: string;
        isMultiSig: boolean;
        thresholds: { low: number; med: number; high: number };
        signers: never[];
      } | null>();
      const allowanceA = createDeferred<number>();
      const roleUpdateA = createDeferred<{ success: boolean; address: string; role: string }>();

      mockInspectMultiSigAccount.mockImplementation((addr: string) =>
        addr === addrA
          ? multiSigA.promise
          : Promise.resolve({
              accountId: addrB,
              isMultiSig: false,
              thresholds: { low: 1, med: 1, high: 1 },
              signers: [],
            }),
      );
      mockGetTokenAllowanceQuery.mockImplementation((owner: string) =>
        owner === addrA ? allowanceA.promise : Promise.resolve(42),
      );

      const { result } = renderHook(() => useWeb3(), { wrapper });

      // Start an in-flight role update and SEP-10 auth for A before switching to B
      mockRegisterUser.mockImplementationOnce(() => roleUpdateA.promise);
      let pendingRoleUpdate!: Promise<void>;
      act(() => {
        pendingRoleUpdate = result.current.updateUserRole("ADMIN");
      });

      const sep10Deferred = createDeferred<Response>();
      const staleSep10Promise = authenticateWithSep10(addrA, "ADVERTISER", false, undefined, {
        fetchFn: () => sep10Deferred.promise,
        shouldCommit: () => false,
      });

      // Switch to B while A's hydration and role update are still pending
      mockFetchXlmBalance.mockResolvedValueOnce("300.0000");
      mockFetchAssetBalances.mockResolvedValueOnce({
        XLM: "300.0000",
        USDC: "20.00",
        EURC: "0.00",
      });
      mockGetRoleContractQuery.mockResolvedValueOnce("AFFILIATE");

      await act(async () => {
        await result.current.switchPasskeyAccount(addrB);
      });

      expect(result.current.userAddress).toBe(addrB);
      expect(result.current.userRole).toBe("AFFILIATE");
      expect(result.current.tokenAllowance).toBe(42);
      expect(result.current.isMultiSigAccount).toBe(false);

      // Now settle A's delayed hydration, multisig, allowance, role update, and SEP-10 auth
      await act(async () => {
        multiSigA.resolve({
          accountId: addrA,
          isMultiSig: true,
          thresholds: { low: 2, med: 2, high: 2 },
          signers: [],
        });
        allowanceA.resolve(9999);
        roleUpdateA.resolve({ success: true, address: addrA, role: "ADMIN" });
        sep10Deferred.resolve(
          new Response(JSON.stringify({ transaction: "AAAA" }), { status: 200 }),
        );
        await pendingRoleUpdate;
        await staleSep10Promise;
      });

      // B's state and persisted session MUST remain untouched
      expect(result.current.userAddress).toBe(addrB);
      expect(result.current.userRole).toBe("AFFILIATE");
      expect(result.current.tokenAllowance).toBe(42);
      expect(result.current.isMultiSigAccount).toBe(false);
      expect(loadPersistedWalletSession()?.userAddress).toBe(addrB);
      expect(getActiveSep10Session()).toBeNull();
      expect(window.localStorage.getItem(STORAGE_KEY_SEP10_SESSION)).toBeNull();
    });

    it("releases loading state when switching to Demo mid-switch and skips stale optimistic rollbacks", async () => {
      const addrA = Keypair.random().publicKey();
      const addrB = Keypair.random().publicKey();
      const { result } = renderHook(() => useWeb3(), { wrapper });

      // 1. Start a slow switch to A, then switch to Demo -> isAccountDataLoading must clear
      const slowXlm = createDeferred<string>();
      mockFetchXlmBalance.mockReturnValueOnce(slowXlm.promise);
      mockFetchAssetBalances.mockReturnValueOnce(createDeferred().promise);
      mockGetRoleContractQuery.mockReturnValueOnce(createDeferred().promise);

      act(() => {
        void result.current.switchPasskeyAccount(addrA);
      });
      await waitFor(() => {
        expect(result.current.isAccountDataLoading).toBe(true);
      });

      await act(async () => {
        await result.current.connectWallet("demo");
      });
      expect(result.current.isAccountDataLoading).toBe(false);
      expect(result.current.connectorType).toBe("demo");

      // 2. Stale optimistic rollback on account A must not overwrite account B's balances
      mockFetchXlmBalance.mockResolvedValueOnce("100.0000");
      mockFetchAssetBalances.mockResolvedValueOnce({
        XLM: "100.0000",
        USDC: "10.00",
        EURC: "0.00",
      });
      mockGetRoleContractQuery.mockResolvedValueOnce("ADVERTISER");

      await act(async () => {
        await result.current.switchPasskeyAccount(addrA);
      });

      const txDeferred = createDeferred<{ success: boolean; campaignId: number; txHash: string }>();
      txQueueManager.sequenceFetcher = vi.fn().mockResolvedValue("100");
      mockCreateCampaignContractCall.mockReturnValueOnce(txDeferred.promise);

      let pendingCampaign!: Promise<unknown>;
      act(() => {
        pendingCampaign = result.current.createCampaignOnChain(
          "Race Campaign",
          25,
          10,
          3600,
          "XLM",
        );
      });

      await waitFor(() => {
        expect(mockCreateCampaignContractCall).toHaveBeenCalledTimes(1);
      });

      // Switch to B while A's campaign tx is still in flight
      mockFetchXlmBalance.mockResolvedValueOnce("500.0000");
      mockFetchAssetBalances.mockResolvedValueOnce({
        XLM: "500.0000",
        USDC: "80.00",
        EURC: "0.00",
      });
      mockGetRoleContractQuery.mockResolvedValueOnce("AFFILIATE");

      await act(async () => {
        await result.current.switchPasskeyAccount(addrB);
      });

      expect(result.current.xlmBalance).toBe("500.0000");

      // Fail A's in-flight tx -> error must still reject, but B's 500.0000 XLM MUST NOT be rolled back to A's 100.0000
      const rejectionAssertion = expect(pendingCampaign).rejects.toThrow(/Tx A failed/);
      txDeferred.reject(new Error("Tx A failed"));
      await rejectionAssertion;
      expect(result.current.userAddress).toBe(addrB);
      expect(result.current.xlmBalance).toBe("500.0000");
      expect(result.current.assetBalances.USDC).toBe("80.00");
    });

    it("triggers automatic Testnet Friendbot funding when registering a new unfunded named account", async () => {
      installMockWebAuthn();
      mockFetchXlmBalance
        .mockResolvedValueOnce("0.0000000 (Unfunded)")
        .mockResolvedValue("10000.0000");
      mockFetchAssetBalances.mockResolvedValue({ XLM: "0.00", USDC: "0.00", EURC: "0.00" });
      mockGetRoleContractQuery.mockResolvedValue(null);

      const { result } = renderHook(() => useWeb3(), { wrapper });

      let createdAddr = "";
      await act(async () => {
        const rec = await result.current.registerPasskeyAccount("Fresh Funded QA");
        createdAddr = rec.stellarAddress;
      });

      await waitFor(() => {
        expect(mockFundTestnetAccount).toHaveBeenCalledWith(
          createdAddr,
          expect.objectContaining({ onTimeout: expect.any(Function) }),
        );
      });
    });

    it("covers same-generation rollback, disconnected multisig clear, SEP-10 stale commit guards, and guarded Soroban delayed refreshes", async () => {
      const { createMock } = installMockWebAuthn();
      const first = await registerPasskey("Ops Account A", { requireUniqueLabel: true });
      const second = await registerPasskey("Ops Account B", { requireUniqueLabel: true });

      const { result } = renderHook(() => useWeb3(), { wrapper });

      // Disconnected multisig refresh clears cleanly
      await act(async () => {
        const res = await result.current.refreshMultiSigInfo();
        expect(res).toBeNull();
      });

      // Mock & live SEP-10 shouldCommit: false skips session persistence
      const staleMockSep10 = await authenticateWithSep10(
        first.stellarAddress,
        "ADVERTISER",
        true,
        undefined,
        { shouldCommit: () => false },
      );
      expect(staleMockSep10.success).toBe(false);
      expect(getActiveSep10Session()).toBeNull();

      // Live SEP-10 with shouldCommit: false after token exchange must not persist
      const challengeTx = new TransactionBuilder(new Account(first.stellarAddress, "0"), {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(Operation.bumpSequence({ bumpTo: "1" }))
        .setTimeout(30)
        .build();
      Object.defineProperty(navigator, "credentials", {
        value: {
          create: createMock,
          get: vi.fn(async (opts?: CredentialRequestOptions) => {
            const rawChallenge = opts?.publicKey?.challenge as ArrayBuffer;
            const clientData = JSON.stringify({
              type: "webauthn.get",
              challenge: bufferToBase64Url(rawChallenge),
            });
            return {
              rawId: base64UrlToBuffer(first.credentialId).slice().buffer,
              response: {
                clientDataJSON: new TextEncoder().encode(clientData).buffer,
                authenticatorData: new Uint8Array([3, 4]).buffer,
                signature: new Uint8Array([5, 6]).buffer,
              },
            };
          }),
        },
        configurable: true,
      });

      const liveFetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              transaction: challengeTx.toXDR(),
              network_passphrase: Networks.TESTNET,
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ token: "stale.jwt.token", role: "ADVERTISER" }), {
            status: 200,
          }),
        );
      const staleLiveSep10 = await authenticateWithSep10(
        first.stellarAddress,
        "ADVERTISER",
        false,
        undefined,
        {
          connectorType: "passkey",
          fetchFn: liveFetchMock as unknown as typeof fetch,
          apiBaseUrl: "https://api.example.com",
          shouldCommit: () => false,
        },
      );
      expect(staleLiveSep10.success).toBe(false);
      expect(getActiveSep10Session()).toBeNull();

      // Switch to B and verify signWalletTransaction binds automatically via activePasskeyAccount
      await act(async () => {
        await result.current.switchPasskeyAccount(second.stellarAddress);
      });
      const txForB = new TransactionBuilder(new Account(second.stellarAddress, "10"), {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(Operation.bumpSequence({ bumpTo: "11" }))
        .setTimeout(30)
        .build();
      Object.defineProperty(navigator, "credentials", {
        value: {
          create: createMock,
          get: vi.fn(async (opts?: CredentialRequestOptions) => {
            const rawChallenge = opts?.publicKey?.challenge as ArrayBuffer;
            const clientData = JSON.stringify({
              type: "webauthn.get",
              challenge: bufferToBase64Url(rawChallenge),
            });
            return {
              rawId: base64UrlToBuffer(second.credentialId).slice().buffer,
              response: {
                clientDataJSON: new TextEncoder().encode(clientData).buffer,
                authenticatorData: new Uint8Array([3, 4]).buffer,
                signature: new Uint8Array([5, 6]).buffer,
              },
            };
          }),
        },
        configurable: true,
      });
      const autoBoundSigned = await signWalletTransaction(txForB.toXDR(), "passkey");
      expect(() =>
        verifyTransactionSignature(autoBoundSigned, Networks.TESTNET, second.stellarAddress),
      ).not.toThrow();

      // Same-generation optimistic failure DOES roll back B's balance
      txQueueManager.sequenceFetcher = vi.fn().mockResolvedValue("100");
      mockCreateCampaignContractCall.mockRejectedValueOnce(new Error("Same-gen fail"));
      await expect(
        act(async () => {
          await result.current.createCampaignOnChain("Rollback Campaign", 20, 10, 3600, "XLM");
        }),
      ).rejects.toThrow(/Same-gen fail/);
      expect(result.current.xlmBalance).toBe("120.5000");

      // Guarded delayed refreshes in Soroban ops execute on same generation and skip after switch
      vi.useFakeTimers();
      try {
        await act(async () => {
          await result.current.createCampaignOnChain("Camp 1", 10, 10, 3600, "XLM");
          await result.current.claimPayoutOnChain(1, "XLM", 5);
          await result.current.refundCampaignEscrow(1);
          await result.current.topUpCampaignEscrow(1, 10, "XLM");
          await result.current.batchClaimPayoutsOnChain([]);
        });

        const callsBeforeTimer = mockFetchXlmBalance.mock.calls.length;
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1600);
        });
        expect(mockFetchXlmBalance.mock.calls.length).toBeGreaterThan(callsBeforeTimer);

        // Now schedule a delayed refresh on B, switch to A before timer fires, and ensure B's delayed refresh is skipped
        await act(async () => {
          await result.current.claimPayoutOnChain(2, "XLM", 5);
        });
        const callsBeforeSwitch = mockFetchXlmBalance.mock.calls.length;
        await act(async () => {
          await result.current.switchPasskeyAccount(first.stellarAddress);
        });
        const callsAfterSwitch = mockFetchXlmBalance.mock.calls.length;
        expect(callsAfterSwitch).toBeGreaterThan(callsBeforeSwitch);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1600);
        });
        // No extra refresh call for old account B after switching to A
        const callsForB = mockFetchXlmBalance.mock.calls
          .slice(callsAfterSwitch)
          .filter((c) => c[0] === second.stellarAddress);
        expect(callsForB).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("preserves multi-account passphrases, enforces stale ownership guards, and surfaces auxiliary switch errors", async () => {
      const {
        generatePassphrase,
        deriveKeypairFromPassphrase,
        savePassphraseToVault,
        loadPassphraseFromVault,
        unlockPassphraseSession,
      } = await import("../lib/passphraseVault");

      // 1. Multi-account passphrase preservation: saving B preserves A
      const phraseA = generatePassphrase();
      const addrA = (await deriveKeypairFromPassphrase(phraseA)).publicKey();
      const phraseB = generatePassphrase();
      const addrB = (await deriveKeypairFromPassphrase(phraseB)).publicKey();

      await savePassphraseToVault(phraseA, addrA, false);
      await savePassphraseToVault(phraseB, addrB, false);
      expect((await loadPassphraseFromVault(addrA))?.passphrase).toBe(phraseA);
      expect((await loadPassphraseFromVault(addrB))?.passphrase).toBe(phraseB);
      expect((await loadPassphraseFromVault())?.stellarAddress).toBe(addrB);

      // Default unlockPassphraseSession persists and unlocks cleanly
      const unlockedA = await unlockPassphraseSession(phraseA, true);
      expect(unlockedA.stellarAddress).toBe(addrA);
      expect((await loadPassphraseFromVault(addrA))?.backupVerified).toBe(true);

      // Stale ownership predicate prevents overwriting localStorage or active session
      const phraseStale = generatePassphrase();
      const addrStale = (await deriveKeypairFromPassphrase(phraseStale)).publicKey();
      await savePassphraseToVault(phraseStale, addrStale, false, { isCurrent: () => false });
      expect(await loadPassphraseFromVault(addrStale)).toBeNull();
      await unlockPassphraseSession(phraseStale, false, { isCurrent: () => false });
      expect(await loadPassphraseFromVault(addrStale)).toBeNull();

      // 2. switchPasskeyAccount surfaces auxiliary multisig/allowance query failures
      mockFetchXlmBalance.mockResolvedValue("50.0000");
      mockFetchAssetBalances.mockResolvedValue({ XLM: "50.0000", USDC: "0.00", EURC: "0.00" });
      mockGetRoleContractQuery.mockResolvedValue("AFFILIATE");
      mockInspectMultiSigAccount.mockRejectedValueOnce(new Error("Multisig Horizon offline"));
      mockGetTokenAllowanceQuery.mockRejectedValueOnce(new Error("Allowance RPC down"));

      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      );
      const { result } = renderHook(() => useWeb3(), { wrapper });
      let outcome!: { refreshed: boolean; error: string | null };
      await act(async () => {
        outcome = await result.current.switchPasskeyAccount(addrA);
      });
      expect(outcome.refreshed).toBe(false);
      expect(outcome.error).toContain("Multisig Horizon offline");
      expect(outcome.error).toContain("Allowance RPC down");
    });
  });
});
