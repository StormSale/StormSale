// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  bufferToBase64Url,
  base64UrlToBuffer,
  deriveStellarAddressFromPasskey,
  deriveStellarKeypairFromPasskey,
  buildSponsoredFeeBumpTransaction,
  verifyWebAuthnP256Signature,
  bindPasskeyToAddress,
  getPasskeysForAddress,
  verifyPasskeyBiometric,
  saveEncryptedPasskeyVault,
  signXdrWithPasskey,
} from "../lib/passkeySigner";
import { Keypair, TransactionBuilder, Account, BASE_FEE, Networks } from "@stellar/stellar-sdk";

describe("Passkey & WebAuthn Smart Signer (#128, #771, #774, #775)", () => {
  beforeEach(() => {
    if (typeof localStorage !== "undefined") {
      localStorage.clear();
    }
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
