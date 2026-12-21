// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, renderHook, act } from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";
import { Web3Provider, useWeb3 } from "../context/Web3Context";
import { CryptoAuthModal } from "../components/shared/CryptoAuthModal";
import {
  LEGACY_VAULT_STORAGE_KEY,
  MAX_PASSKEY_LABEL_LENGTH,
  VAULT_STORAGE_KEY,
  loadEncryptedPasskeyVault,
  registerPasskey,
  saveEncryptedPasskeyVault,
  validatePasskeyLabel,
  type PasskeyCredentialRecord,
} from "../lib/passkeySigner";
import {
  ACTIVE_SESSION_STORAGE_KEY,
  loadPersistedWalletSession,
} from "../features/auth/web3/sessionPersistence";
import { formatStellarAddress } from "../lib/stellar";
import { encryptVaultData } from "../lib/passphraseVault";

const mockFetchXlmBalance = vi.fn();
const mockFetchAssetBalances = vi.fn();
const mockGetRoleContractQuery = vi.fn();
const mockFundTestnetAccount = vi.fn();

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    fetchXlmBalance: (...args: unknown[]) => mockFetchXlmBalance(...args),
    fetchAssetBalances: (...args: unknown[]) => mockFetchAssetBalances(...args),
    getRoleContractQuery: (...args: unknown[]) => mockGetRoleContractQuery(...args),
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
    mockFetchXlmBalance.mockResolvedValue("120.5000");
    mockFetchAssetBalances.mockResolvedValue({
      XLM: "120.5000",
      USDC: "45.00",
      EURC: "0.00",
    });
    mockGetRoleContractQuery.mockResolvedValue("ADVERTISER");
    mockFundTestnetAccount.mockResolvedValue(true);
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

      await waitFor(
        () => {
          expect(screen.getByText("Test Advertiser")).toBeTruthy();
        },
        { timeout: 5000 },
      );

      // Duplicate label rejected inline; existing account untouched
      fireEvent.change(labelInput, { target: { value: "test advertiser" } });
      fireEvent.click(createBtn);
      expect(screen.getByTestId("new-label-error").textContent).toMatch(/already exists/i);

      // Create second account: Test Affiliate
      fireEvent.change(labelInput, { target: { value: "Test Affiliate" } });
      fireEvent.click(createBtn);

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
      let switchAPromise!: Promise<void>;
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
      let switchBPromise!: Promise<void>;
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
            screen.getByRole("tab", { name: /Recover with Passphrase/i }).getAttribute("aria-selected"),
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
});
