import { describe, it, expect } from "vitest";
import {
  decryptWithEcdhAesGcm,
  encryptWithEcdhAesGcm,
  generateEcdhKeyPair,
} from "./cryptoPlayground";

describe("cryptoPlayground", () => {
  it("encrypts and decrypts payloads client-side with ECDH P-256 and AES-256-GCM", async () => {
    const recipient = await generateEcdhKeyPair();
    const secret = "StormSale auditor payout proof #42";
    const encrypted = await encryptWithEcdhAesGcm(secret, recipient.publicKey);

    expect(encrypted.ivHex).toHaveLength(24);
    expect(encrypted.authTagHex).toHaveLength(32);
    expect(encrypted.ciphertextHex.length).toBeGreaterThan(0);

    const decrypted = await decryptWithEcdhAesGcm(encrypted, recipient.privateKey);
    expect(decrypted).toBe(secret);
  });

  it("rejects tampered NIST SP 800-38D GCM authentication tags", async () => {
    const recipient = await generateEcdhKeyPair();
    const encrypted = await encryptWithEcdhAesGcm("integrity-check", recipient.publicKey);
    const badTag =
      (encrypted.authTagHex.startsWith("00") ? "ff" : "00") + encrypted.authTagHex.slice(2);

    await expect(
      decryptWithEcdhAesGcm({ ...encrypted, authTagHex: badTag }, recipient.privateKey),
    ).rejects.toThrow();
  });
});
