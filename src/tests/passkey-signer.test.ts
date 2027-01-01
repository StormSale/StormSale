// @vitest-environment jsdom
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
  base64UrlToBuffer,
  deriveStellarAddressFromPasskey,
  deriveStellarKeypairFromPasskey,
  buildSponsoredFeeBumpTransaction,
  verifyWebAuthnP256Signature,
  bindPasskeyToAddress,
  getPasskeysForAddress,
  verifyPasskeyBiometric,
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
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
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

describe("Passkey & WebAuthn Smart Signer (#128, #771, #774, #775)", () => {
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
    delete (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__;
    vi.restoreAllMocks();
  });

  describe("Base64URL Buffer Conversions", () => {
    it("should round-trip encode and decode ArrayBuffers to Base64URL", () => {
      const data = new Uint8Array([1, 2, 3, 4, 15, 255, 128, 64]);
      const base64url = bufferToBase64Url(data.buffer);
      const decoded = base64UrlToBuffer(base64url);

      expect(Array.from(decoded)).toEqual(Array.from(data));
    });
  });

  describe("Deterministic Stellar Address Derivation", () => {
    it("should derive a valid Stellar G... public key from a passkey public key", () => {
      const mockKeyData = bufferToBase64Url(new Uint8Array(32).fill(7).buffer);
      const address = deriveStellarAddressFromPasskey(mockKeyData);

      expect(address).toBeDefined();
      expect(address.startsWith("G")).toBe(true);
      expect(address.length).toBe(56);
    });

    it("should generate the same address for the same passkey public key", () => {
      const mockDeterministicData = bufferToBase64Url(new Uint8Array(32).fill(42).buffer);
      const addr1 = deriveStellarAddressFromPasskey(mockDeterministicData);
      const addr2 = deriveStellarAddressFromPasskey(mockDeterministicData);

      expect(addr1).toBe(addr2);
    });
  });

  describe("Platform Fee-Bump Gas Sponsorship", () => {
    it("should wrap an inner transaction into a fee-bump transaction with sponsor", () => {
      const innerKey = Keypair.random();
      const sponsorKey = Keypair.random();

      const innerAccount = new Account(innerKey.publicKey(), "1");
      const innerTx = new TransactionBuilder(innerAccount, {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      })
        .setTimeout(30)
        .build();

      const feeBumpTx = buildSponsoredFeeBumpTransaction(
        innerTx,
        sponsorKey.publicKey(),
        "500",
        Networks.TESTNET,
      );

      expect(feeBumpTx).toBeDefined();
      expect(feeBumpTx.feeSource).toBe(sponsorKey.publicKey());
      expect(feeBumpTx.fee).toBe("500");
      expect(feeBumpTx.innerTransaction.toXDR()).toBe(innerTx.toXDR());
    });
  });

  describe("WebAuthn Signature Verification Helper", () => {
    it("should verify presence of WebAuthn signature parameters", async () => {
      const valid = await verifyWebAuthnP256Signature(
        "eyJ0eXBlIjoid2ViYXV0aG4uZ2V0In0",
        "SZYN5YgOjGh0NBcPZHZgW4/krbrmihVWYZa+vn32Q8M",
        "MEQCIFV123",
        "dummyKey",
      );
      expect(valid).toBe(true);

      const invalid = await verifyWebAuthnP256Signature("", "", "", "");
      expect(invalid).toBe(false);
    });
  });

  describe("Multi-Device Passkey Binding & Biometric Re-Verification (#771, #774)", () => {
    beforeEach(() => {
      // jsdom has no WebAuthn; opt into the explicit mock path (#768 hardening
      // otherwise throws PasskeyUnsupportedError instead of mocking keys).
      (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = true;
    });

    it("binds multiple device passkeys to the same Stellar G... address", async () => {
      const targetAddress = Keypair.random().publicKey();
      const first = await bindPasskeyToAddress(targetAddress, "Alice", "Laptop Touch ID");
      const second = await bindPasskeyToAddress(targetAddress, "Alice", "YubiKey 5C");

      expect(first.stellarAddress).toBe(targetAddress);
      expect(second.stellarAddress).toBe(targetAddress);
      expect(first.credentialId).not.toBe(second.credentialId);

      const list = await getPasskeysForAddress(targetAddress);
      expect(list.length).toBe(2);
      expect(list.map((c) => c.deviceLabel)).toEqual(["Laptop Touch ID", "YubiKey 5C"]);
    });

    it("verifies biometric passkey presence for sensitive security actions", async () => {
      const targetAddress = Keypair.random().publicKey();
      await bindPasskeyToAddress(targetAddress, "Alice", "Primary Device");
      const ok = await verifyPasskeyBiometric(targetAddress);
      expect(ok).toBe(true);
    });
  });

  describe("signXdrWithPasskey Ed25519 signatures (#752)", () => {
    it("signs a prepared transaction with a verifiable Passkey-derived key", async () => {
      const publicKeySpki = bufferToBase64Url(new Uint8Array(32).fill(9).buffer);
      const derived = deriveStellarKeypairFromPasskey(publicKeySpki);
      await saveEncryptedPasskeyVault([
        {
          credentialId: "cred-1",
          publicKeySpki,
          stellarAddress: derived.publicKey(),
          userName: "Passkey User",
          createdAt: Date.now(),
        },
      ]);
      (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = true;

      const source = Keypair.random();
      const tx = new TransactionBuilder(new Account(source.publicKey(), "7"), {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      })
        .setTimeout(30)
        .build();

      const signedXdr = await signXdrWithPasskey(tx.toXDR(), Networks.TESTNET);
      const signed = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
      expect(signed.signatures).toHaveLength(1);
      const decorated = signed.signatures[0] as unknown as {
        signature: Buffer | (() => Buffer);
      };
      const signature =
        typeof decorated.signature === "function" ? decorated.signature() : decorated.signature;
      expect(derived.verify(signed.hash(), signature)).toBe(true);
    });

    it("rejects with an explicit error when authentication is cancelled", async () => {
      (window as unknown as { __MOCK_PASSKEY__?: boolean }).__MOCK_PASSKEY__ = false;
      Object.defineProperty(window, "PublicKeyCredential", {
        configurable: true,
        value: function PublicKeyCredential() {},
      });
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: {
          create: async () => null,
          get: async () => null,
        },
      });

      const source = Keypair.random();
      const tx = new TransactionBuilder(new Account(source.publicKey(), "3"), {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      })
        .setTimeout(30)
        .build();

      await expect(signXdrWithPasskey(tx.toXDR(), Networks.TESTNET)).rejects.toThrow(
        /cancelled/i,
      );
    });
  });
});
