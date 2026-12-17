import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  BASE_FEE,
} from "@stellar/stellar-sdk";
import {
  registerPasskey,
  authenticateWithPasskey,
  signXdrWithPasskey,
  loadEncryptedPasskeyVault,
  saveEncryptedPasskeyVault,
  PasskeyUnsupportedError,
  LEGACY_VAULT_STORAGE_KEY,
  VAULT_STORAGE_KEY,
  bufferToBase64Url,
} from "../lib/passkeySigner";
import { signWalletTransaction, type AuthMode } from "../lib/stellar";

describe("passkeySigner & unified cryptographic signer (#768, #772, #773)", () => {
  const originalPublicKeyCredential = (window as unknown as { PublicKeyCredential?: unknown })
    .PublicKeyCredential;
  const originalCredentials = navigator.credentials;

  beforeEach(() => {
    localStorage.clear();
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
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
    vi.restoreAllMocks();
  });

  it("throws PasskeyUnsupportedError when WebAuthn is unavailable instead of mocking keys", async () => {
    delete (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;

    await expect(registerPasskey("Test User")).rejects.toBeInstanceOf(PasskeyUnsupportedError);
    await expect(authenticateWithPasskey()).rejects.toBeInstanceOf(PasskeyUnsupportedError);
  });

  it("enforces userVerification: 'required' and 32-byte random challenge on create/get, binding tx.hash()", async () => {
    const createMock = vi.fn(async (options: CredentialCreationOptions) => {
      expect(options.publicKey?.authenticatorSelection?.userVerification).toBe("required");
      expect(new Uint8Array(options.publicKey!.challenge as ArrayBuffer).byteLength).toBe(32);

      const rawId = new Uint8Array([1, 2, 3, 4]).buffer;
      return {
        rawId,
        response: {
          attestationObject: new Uint8Array([5, 6, 7, 8]).buffer,
          getPublicKey: () => new Uint8Array([9, 10, 11, 12]).buffer,
        },
      };
    });

    let capturedChallenge: Uint8Array | null = null;
    const getMock = vi.fn(async (options: CredentialRequestOptions) => {
      expect(options.publicKey?.userVerification).toBe("required");
      capturedChallenge = new Uint8Array(options.publicKey!.challenge as ArrayBuffer);
      return {
        rawId: new Uint8Array([1, 2, 3, 4]).buffer,
        response: {
          clientDataJSON: new Uint8Array([1, 2]).buffer,
          authenticatorData: new Uint8Array([3, 4]).buffer,
          signature: new Uint8Array([5, 6]).buffer,
        },
      };
    });

    Object.defineProperty(window, "PublicKeyCredential", {
      value: function MockPublicKeyCredential() {},
      configurable: true,
    });
    Object.defineProperty(navigator, "credentials", {
      value: { create: createMock, get: getMock },
      configurable: true,
    });

    const record = await registerPasskey("Alice");
    expect(record.stellarAddress).toMatch(/^G[A-Z2-7]{55}$/);
    expect(record.recoveryPassphrase?.split(" ").length).toBe(12);

    const sourceAccount = new Account(record.stellarAddress, "0");
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Asset.native(),
          amount: "5",
        }),
      )
      .setTimeout(30)
      .build();

    const expectedHash = new Uint8Array(tx.hash());
    const signedXdr = await signWalletTransaction(tx.toXDR(), "passkey" satisfies AuthMode);

    expect(createMock).toHaveBeenCalledOnce();
    expect(getMock).toHaveBeenCalledOnce();
    expect(capturedChallenge).not.toBeNull();
    expect(bufferToBase64Url(capturedChallenge!.buffer as ArrayBuffer)).toBe(
      bufferToBase64Url(expectedHash.buffer as ArrayBuffer),
    );

    const signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
    expect(signedTx.signatures.length).toBe(1);
  });

  it("migrates legacy stormsale_passkey_vault_v1 records to v2 with unique salt and IV", async () => {
    // Encrypt a legacy v1 payload with the legacy static key/salt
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
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const legacyRecords = [
      {
        credentialId: "legacy-cred-1",
        publicKeySpki: btoa("legacy-pk"),
        stellarAddress: Keypair.random().publicKey(),
        userName: "Legacy Tester",
        createdAt: 1700000000000,
      },
    ];
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      legacyKey,
      enc.encode(JSON.stringify(legacyRecords)),
    );
    localStorage.setItem(
      LEGACY_VAULT_STORAGE_KEY,
      JSON.stringify({ iv: Array.from(iv), data: Array.from(new Uint8Array(ciphertext)) }),
    );

    const loaded = await loadEncryptedPasskeyVault();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].credentialId).toBe("legacy-cred-1");
    expect(localStorage.getItem(LEGACY_VAULT_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(VAULT_STORAGE_KEY)).not.toBeNull();

    // Subsequent save produces a different salt and IV
    const firstEnvelope = JSON.parse(localStorage.getItem(VAULT_STORAGE_KEY)!);
    await saveEncryptedPasskeyVault(loaded);
    const secondEnvelope = JSON.parse(localStorage.getItem(VAULT_STORAGE_KEY)!);
    expect(firstEnvelope.salt).not.toBe(secondEnvelope.salt);
    expect(firstEnvelope.iv).not.toBe(secondEnvelope.iv);
  });

  it("rejects invalid XDR cleanly in signXdrWithPasskey", async () => {
    await expect(signXdrWithPasskey("invalid-xdr", Networks.TESTNET)).rejects.toThrow();
  });
});
