// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

if (typeof TextEncoder !== "undefined") {
  const origEncode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = (function (this: TextEncoder, input?: string) {
    const arr = origEncode.call(this, input);
    return Buffer.from(arr) as unknown as Uint8Array;
  }) as unknown as typeof TextEncoder.prototype.encode;
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Account, BASE_FEE, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";

const freighter = vi.hoisted(() => ({
  isConnected: vi.fn(),
  isAllowed: vi.fn(),
  setAllowed: vi.fn(),
  requestAccess: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => ({
  isConnected: freighter.isConnected,
  isAllowed: freighter.isAllowed,
  setAllowed: freighter.setAllowed,
  requestAccess: freighter.requestAccess,
  getAddress: freighter.getAddress,
  getNetwork: freighter.getNetwork,
  signTransaction: freighter.signTransaction,
}));

const ledger = vi.hoisted(() => ({
  signLedgerTransaction: vi.fn(),
}));

vi.mock("../lib/ledgerBridge", () => ({
  signLedgerTransaction: ledger.signLedgerTransaction,
}));

import { STELLAR_CONFIG } from "../config/stellar";
import {
  checkFreighterInstalled,
  connectFreighterWallet,
  connectAlbedoWallet,
  signAlbedoTransaction,
  connectXbullWallet,
  signWalletTransaction,
  getCurrentNetwork,
  auditSaleContractCall,
  executeSplitContractCall,
} from "../lib/stellar";
import { authenticateWithSep10 } from "../lib/sep10Auth";
import {
  PASSPHRASE_VAULT_STORAGE_KEY,
  PASSPHRASE_WORDLIST,
  clearActivePassphraseSession,
  deriveEd25519SeedFromPassphrase,
  deriveStellarAddressFromPassphrase,
  deriveStellarKeypairFromPassphrase,
  encryptVaultData,
  decryptVaultData,
  entropyToPassphrase,
  generateRecoveryPassphrase,
  loadPassphraseVaultRecord,
  saveEncryptedPassphraseVault,
  signXdrWithPassphrase,
  unlockPassphraseSession,
  validateRecoveryPassphrase,
} from "../lib/passphraseVault";
import {
  base64UrlToBuffer,
  bindPasskeyToAddress,
  loadEncryptedPasskeyVault,
  verifyPasskeyBiometric,
} from "../lib/passkeySigner";

let intervalCallback: (() => void) | null = null;

function stubPopup(popup: { closed: boolean } | null) {
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.spyOn(window, "setInterval").mockImplementation(((fn: () => void) => {
    intervalCallback = fn;
    return 999 as unknown as ReturnType<typeof setInterval>;
  }) as unknown as typeof setInterval);
  vi.spyOn(window, "clearInterval").mockImplementation(() => undefined);
}

describe("coverage repair gaps — shared services", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    intervalCallback = null;
    freighter.isConnected.mockResolvedValue({ isConnected: true });
    freighter.isAllowed.mockResolvedValue({ isAllowed: true });
    freighter.setAllowed.mockResolvedValue(undefined);
    freighter.requestAccess.mockResolvedValue({ address: "GFREIGHTER" });
    freighter.getAddress.mockResolvedValue({ address: "GFREIGHTER" });
    freighter.getNetwork.mockResolvedValue({ network: "TESTNET" });
    ledger.signLedgerTransaction.mockResolvedValue("ledger-signed-xdr");
  });

  afterEach(() => {
    clearActivePassphraseSession();
    delete (window as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
    delete (window as any).xBullSDK;
    delete (window as any).xbull;
    vi.restoreAllMocks();
  });

  describe("Freighter / Albedo / xBull wallet connectors", () => {
    it("covers checkFreighterInstalled success, error, and thrown paths", async () => {
      expect(await checkFreighterInstalled()).toBe(true);
      freighter.isConnected.mockResolvedValueOnce({ error: "not installed" });
      expect(await checkFreighterInstalled()).toBe(false);
      freighter.isConnected.mockRejectedValueOnce(new Error("boom"));
      expect(await checkFreighterInstalled()).toBe(false);
    });

    it("covers connectFreighterWallet error and success branches", async () => {
      freighter.isConnected.mockResolvedValueOnce({ error: "missing" });
      await expect(connectFreighterWallet()).rejects.toThrow(/not detected/i);

      freighter.isAllowed.mockResolvedValueOnce({ isAllowed: false });
      freighter.requestAccess.mockResolvedValueOnce({ error: "denied" });
      await expect(connectFreighterWallet()).rejects.toThrow("denied");

      freighter.isAllowed.mockResolvedValueOnce({ isAllowed: true });
      freighter.requestAccess.mockResolvedValueOnce({ address: "GFREIGHTER" });
      freighter.getAddress.mockResolvedValueOnce({ error: "no address" });
      await expect(connectFreighterWallet()).rejects.toThrow("no address");

      freighter.isAllowed.mockResolvedValueOnce({ isAllowed: true });
      freighter.requestAccess.mockResolvedValueOnce({ address: "GFREIGHTER" });
      freighter.getAddress.mockResolvedValueOnce({ address: "GFREIGHTER" });
      expect(await connectFreighterWallet()).toBe("GFREIGHTER");
    });

    it("covers connectAlbedoWallet blocked, message success, error, and popup close", async () => {
      stubPopup(null);
      await expect(connectAlbedoWallet()).rejects.toThrow(/blocked/i);

      const popup = { closed: false };
      stubPopup(popup);
      const promise = connectAlbedoWallet();
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://albedo.link",
          data: { intent: "public_key", pubkey: "GALBEDO" },
        }),
      );
      await expect(promise).resolves.toBe("GALBEDO");
      popup.closed = true;
      intervalCallback?.();

      const errorPopup = { closed: false };
      stubPopup(errorPopup);
      const errorPromise = connectAlbedoWallet();
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://albedo.link",
          data: { intent: "public_key", error: { message: "Albedo denied" } },
        }),
      );
      await expect(errorPromise).rejects.toThrow("Albedo denied");
      errorPopup.closed = true;
      intervalCallback?.();
    });

    it("covers signAlbedoTransaction blocked, success, error, and popup close", async () => {
      stubPopup(null);
      await expect(signAlbedoTransaction("xdr", "testnet")).rejects.toThrow(/blocked/i);

      const popup = { closed: false };
      stubPopup(popup);
      const promise = signAlbedoTransaction("xdr", "testnet");
      window.dispatchEvent(
        new MessageEvent("message", { origin: "https://wrong", data: { intent: "tx" } }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://albedo.link",
          data: { intent: "tx", signed_envelope_xdr: "SIGNED_XDR" },
        }),
      );
      await expect(promise).resolves.toBe("SIGNED_XDR");
      popup.closed = true;
      intervalCallback?.();

      const errorPopup = { closed: false };
      stubPopup(errorPopup);
      const errorPromise = signAlbedoTransaction("xdr", "public");
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://albedo.link",
          data: { intent: "tx", error: {} },
        }),
      );
      await expect(errorPromise).rejects.toThrow(/declined/i);
      errorPopup.closed = true;
      intervalCallback?.();
    });

    it("covers connectXbullWallet missing, success, and rejection", async () => {
      await expect(connectXbullWallet()).rejects.toThrow(/not installed/i);

      (window as any).xbull = { getPublicKey: vi.fn().mockResolvedValue("GXBULL") };
      await expect(connectXbullWallet()).resolves.toBe("GXBULL");

      (window as any).xBullSDK = {
        getPublicKey: vi.fn().mockRejectedValue(new Error("xBull failed")),
      };
      await expect(connectXbullWallet()).rejects.toThrow("xBull failed");
    });

    it("covers signWalletTransaction across wallet types", async () => {
      freighter.signTransaction.mockResolvedValueOnce(null);
      await expect(signWalletTransaction("xdr", "freighter")).rejects.toThrow(/declined/i);

      freighter.signTransaction.mockResolvedValueOnce({ error: "nope" });
      await expect(signWalletTransaction("xdr", "freighter")).rejects.toThrow("nope");

      freighter.signTransaction.mockResolvedValueOnce("signed-string");
      await expect(signWalletTransaction("xdr", "freighter")).resolves.toBe("signed-string");

      freighter.signTransaction.mockResolvedValueOnce({ signedTxXdr: "signed-tx" });
      await expect(signWalletTransaction("xdr", "freighter")).resolves.toBe("signed-tx");

      freighter.signTransaction.mockResolvedValueOnce({ signedXdr: "signed-xdr" });
      await expect(signWalletTransaction("xdr", "freighter")).resolves.toBe("signed-xdr");

      freighter.signTransaction.mockResolvedValueOnce({ signedTxXdr: "" });
      await expect(signWalletTransaction("xdr", "freighter")).rejects.toThrow(/No signed/i);

      const popup = { closed: false };
      stubPopup(popup);
      const albedoPromise = signWalletTransaction("xdr", "albedo");
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://albedo.link",
          data: { intent: "tx", signed_envelope_xdr: "ALBEDO_SIGNED" },
        }),
      );
      await expect(albedoPromise).resolves.toBe("ALBEDO_SIGNED");
      popup.closed = true;
      intervalCallback?.();

      delete (window as any).xBullSDK;
      delete (window as any).xbull;
      await expect(signWalletTransaction("xdr", "xbull")).rejects.toThrow(/not available/i);
      (window as any).xBullSDK = { signXDR: vi.fn().mockResolvedValue("XBULL_SIGNED") };
      await expect(signWalletTransaction("xdr", "xbull")).resolves.toBe("XBULL_SIGNED");

      await expect(signWalletTransaction("xdr", "ledger")).resolves.toBe("ledger-signed-xdr");

      const passphrase = await generateRecoveryPassphrase();
      await unlockPassphraseSession(passphrase, true);
      const { publicKey } = await deriveStellarKeypairFromPassphrase(passphrase);
      const tx = new TransactionBuilder(new Account(publicKey, "1"), {
        fee: BASE_FEE,
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      })
        .setTimeout(30)
        .build();
      const signed = await signWalletTransaction(tx.toXDR(), "passphrase");
      expect(typeof signed).toBe("string");

      await expect(signWalletTransaction("raw-demo-xdr", "demo")).resolves.toBe("raw-demo-xdr");
    });

    it("covers getCurrentNetwork error, value, and throw paths", async () => {
      freighter.getNetwork.mockResolvedValueOnce({ error: "offline" });
      expect(await getCurrentNetwork()).toBe(STELLAR_CONFIG.network);

      freighter.getNetwork.mockResolvedValueOnce({ network: "PUBLIC" });
      expect(await getCurrentNetwork()).toBe("PUBLIC");

      freighter.getNetwork.mockRejectedValueOnce(new Error("boom"));
      expect(await getCurrentNetwork()).toBe(STELLAR_CONFIG.network);
    });
  });

  describe("SPL contracts and SEP-10 branches", () => {
    it("covers demo/mock overload branches for audit and executeSplit", async () => {
      const auditor = Keypair.random().publicKey();
      const audit = await auditSaleContractCall(auditor, 7, "sale-1", true, "demo");
      expect(audit.success).toBe(true);
      expect(audit.txHash.startsWith("0x")).toBe(true);

      const split = await executeSplitContractCall(auditor, 9, 12.5, "demo");
      expect(split.success).toBe(true);
      expect(split.txHash.startsWith("0x")).toBe(true);
    });

    it("covers SEP-10 Freighter error object rejection branch", async () => {
      freighter.signTransaction.mockResolvedValueOnce({ error: "User rejected SEP-10" });
      const address = Keypair.random().publicKey();
      const result = await authenticateWithSep10(address, "affiliate", false);
      expect(result.success).toBe(false);
      expect(result.error).toContain("User rejected SEP-10");
    });
  });

  describe("passphraseVault v2 recovery vault", () => {
    it("covers entropy/validation failure branches", async () => {
      await expect(entropyToPassphrase(new Uint8Array(4))).rejects.toThrow(/Expected 16 bytes/i);

      expect((await validateRecoveryPassphrase("   ")).valid).toBe(false);
      expect((await validateRecoveryPassphrase("one two")).valid).toBe(false);

      const invalidWord = [
        "notaword",
        ...(await generateRecoveryPassphrase()).split(" ").slice(1),
      ];
      const invalidWordResult = await validateRecoveryPassphrase(invalidWord);
      expect(invalidWordResult.valid).toBe(false);
      expect(invalidWordResult.error).toMatch(/not in the recovery wordlist/i);

      const passphrase = await generateRecoveryPassphrase();
      let checksumBadPhrase = "";
      for (const candidate of PASSPHRASE_WORDLIST.slice(0, 24)) {
        const words = passphrase.split(" ");
        if (words[11] === candidate) continue;
        words[11] = candidate;
        const result = await validateRecoveryPassphrase(words);
        if (!result.valid && result.error?.includes("checksum")) {
          checksumBadPhrase = words.join(" ");
          break;
        }
      }
      expect(checksumBadPhrase).not.toBe("");
      await expect(deriveEd25519SeedFromPassphrase(checksumBadPhrase)).rejects.toThrow(/checksum/i);
    });

    it("covers derivation, vault save/load, unlock session, and XDR signing", async () => {
      const passphrase = await generateRecoveryPassphrase();
      const { publicKey } = await deriveStellarKeypairFromPassphrase(passphrase);
      expect(publicKey.startsWith("G")).toBe(true);
      expect(await deriveStellarAddressFromPassphrase(passphrase)).toBe(publicKey);

      const envelope = await encryptVaultData(new Uint8Array([1, 2, 3]), "secret", {
        iterations: 1000,
      });
      const decrypted = await decryptVaultData(envelope, "secret");
      expect(Array.from(decrypted)).toEqual([1, 2, 3]);

      const record = await saveEncryptedPassphraseVault(passphrase, "wrapper-secret", false);
      expect(record.stellarAddress).toBe(publicKey);
      expect(loadPassphraseVaultRecord()?.stellarAddress).toBe(publicKey);

      window.localStorage.removeItem(PASSPHRASE_VAULT_STORAGE_KEY);
      expect(loadPassphraseVaultRecord()).toBeNull();

      window.localStorage.setItem(PASSPHRASE_VAULT_STORAGE_KEY, "{not-json");
      expect(loadPassphraseVaultRecord()).toBeNull();

      window.localStorage.setItem(
        PASSPHRASE_VAULT_STORAGE_KEY,
        JSON.stringify({ stellarAddress: "G...", encryptedSeed: { version: 1 } }),
      );
      expect(loadPassphraseVaultRecord()).toBeNull();

      const first = await unlockPassphraseSession(passphrase, true);
      expect(first.stellarAddress).toBe(publicKey);
      const second = await unlockPassphraseSession(passphrase, true);
      expect(second.record.stellarAddress).toBe(publicKey);

      const tx = new TransactionBuilder(new Account(publicKey, "1"), {
        fee: BASE_FEE,
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      })
        .setTimeout(30)
        .build();
      const xdr = tx.toXDR();

      const signedFromSession = await signXdrWithPassphrase(
        xdr,
        STELLAR_CONFIG.networkPassphrase,
      );
      expect(signedFromSession).not.toBe(xdr);

      const signedWithOverride = await signXdrWithPassphrase(
        xdr,
        STELLAR_CONFIG.networkPassphrase,
        passphrase,
      );
      expect(signedWithOverride).not.toBe(xdr);

      clearActivePassphraseSession();
      await expect(signXdrWithPassphrase(xdr, STELLAR_CONFIG.networkPassphrase)).rejects.toThrow(
        /locked/i,
      );
    }, 30000);
  });

  describe("passkey biometric verification branches", () => {
    const originalPublicKeyCredential = (window as unknown as { PublicKeyCredential?: unknown })
      .PublicKeyCredential;
    const originalCredentials = navigator.credentials;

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
    });

    it("verifies success, mismatched address, linked address, and unsupported error", async () => {
      const addressA = Keypair.random().publicKey();
      const addressB = Keypair.random().publicKey();
      await bindPasskeyToAddress(addressA, "Alice", "Laptop");
      const vault = await loadEncryptedPasskeyVault();
      const recordA = vault.find((item) => item.stellarAddress === addressA);
      expect(recordA).toBeTruthy();
      const rawId = base64UrlToBuffer(recordA!.credentialId).slice().buffer;

      const getCredential = vi.fn().mockResolvedValue({
        rawId,
        response: {
          clientDataJSON: new ArrayBuffer(1),
          authenticatorData: new ArrayBuffer(1),
          signature: new ArrayBuffer(1),
        },
      });
      Object.defineProperty(window, "PublicKeyCredential", {
        configurable: true,
        value: function PublicKeyCredential() {},
      });
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: { create: vi.fn(), get: getCredential },
      });

      (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = true;
      expect(await verifyPasskeyBiometric(addressA)).toBe(true);
      expect(await verifyPasskeyBiometric(addressB)).toBe(false);

      await bindPasskeyToAddress(addressB, "Bob", "Phone");
      expect(await verifyPasskeyBiometric(addressB)).toBe(true);

      delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
      let reads = 0;
      Object.defineProperty(window, "PublicKeyCredential", {
        configurable: true,
        get() {
          reads += 1;
          return reads === 1 ? function PublicKeyCredential() {} : undefined;
        },
      });
      expect(await verifyPasskeyBiometric(addressA)).toBe(true);
    });
  });
});
