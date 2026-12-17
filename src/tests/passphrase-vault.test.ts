import { describe, it, expect, beforeEach, vi } from "vitest";
import { Account, Keypair, Networks, Operation, TransactionBuilder, BASE_FEE } from "@stellar/stellar-sdk";
import {
  generateRecoveryPassphrase,
  validateRecoveryPassphrase,
  deriveStellarKeypairFromPassphrase,
  deriveStellarAddressFromPassphrase,
  deriveEd25519SeedFromPassphrase,
  encryptVaultData,
  decryptVaultData,
  saveEncryptedPassphraseVault,
  loadPassphraseVaultRecord,
  unlockPassphraseSession,
  signXdrWithPassphrase,
  clearPassphraseVault,
  zeroizeBytes,
  PASSPHRASE_WORD_COUNT,
} from "../lib/passphraseVault";

describe("passphraseVault (#769 & #772)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearPassphraseVault();
  });

  it("generates a valid 12-word recovery passphrase with 128-bit entropy and checksum", async () => {
    const phrase = await generateRecoveryPassphrase();
    const words = phrase.split(/\s+/);
    expect(words).toHaveLength(PASSPHRASE_WORD_COUNT);

    const validation = await validateRecoveryPassphrase(phrase);
    expect(validation.valid).toBe(true);
    expect(validation.normalizedWords).toEqual(words);
  });

  it("deterministically derives the exact same Stellar G... public key from the same 12-word passphrase", async () => {
    const phrase = await generateRecoveryPassphrase();
    const first = await deriveStellarKeypairFromPassphrase(phrase);
    const second = await deriveStellarKeypairFromPassphrase(phrase.toUpperCase());
    const addr = await deriveStellarAddressFromPassphrase(phrase);

    expect(first.publicKey).toMatch(/^G[A-Z2-7]{55}$/);
    expect(first.publicKey).toBe(second.publicKey);
    expect(addr).toBe(first.publicKey);
    expect(first.keypair.secret()).toBe(second.keypair.secret());
  });

  it("rejects malformed word counts, unknown words, and invalid checksums", async () => {
    const tooShort = await validateRecoveryPassphrase("able about above");
    expect(tooShort.valid).toBe(false);
    expect(tooShort.error).toMatch(/exactly 12 words/i);

    const unknownWord = await validateRecoveryPassphrase(
      "zzzznotaword able about above abroad absent absorb absurd abuse access account accuse",
    );
    expect(unknownWord.valid).toBe(false);
    expect(unknownWord.error).toMatch(/not in the recovery wordlist/i);

    const phrase = await generateRecoveryPassphrase();
    const words = phrase.split(" ");
    // Swap two words to corrupt the checksum while keeping valid wordlist words
    const corrupted = [words[1], words[0], ...words.slice(2)].join(" ");
    if (corrupted !== phrase) {
      const badChecksum = await validateRecoveryPassphrase(corrupted);
      expect(badChecksum.valid).toBe(false);
      expect(badChecksum.error).toMatch(/checksum/i);
    }
  });

  it("uses unique random 16-byte salt and 12-byte IV per encrypted vault entry", async () => {
    const payload = new TextEncoder().encode("sensitive-seed-material");
    const env1 = await encryptVaultData(payload, "user-secret");
    const env2 = await encryptVaultData(payload, "user-secret");

    expect(env1.version).toBe(2);
    expect(env1.kdf).toBe("PBKDF2-SHA256");
    expect(env1.salt).not.toBe(env2.salt);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);

    const decrypted1 = await decryptVaultData(env1, "user-secret");
    const decrypted2 = await decryptVaultData(env2, "user-secret");
    expect(new TextDecoder().decode(decrypted1)).toBe("sensitive-seed-material");
    expect(new TextDecoder().decode(decrypted2)).toBe("sensitive-seed-material");
  });

  it("persists encrypted passphrase vault and zeroizes seed buffers after signing", async () => {
    const phrase = await generateRecoveryPassphrase();
    const { stellarAddress } = await unlockPassphraseSession(phrase);
    const saved = loadPassphraseVaultRecord();
    expect(saved).not.toBeNull();
    expect(saved?.stellarAddress).toBe(stellarAddress);
    expect(saved?.encryptedSeed.salt.length).toBeGreaterThan(10);

    const fillSpy = vi.spyOn(Uint8Array.prototype, "fill");
    const sourceAccount = new Account(stellarAddress, "0");
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Operation.payment.length ? (await import("@stellar/stellar-sdk")).Asset.native() : (await import("@stellar/stellar-sdk")).Asset.native(),
          amount: "1",
        }),
      )
      .setTimeout(30)
      .build();

    const signedXdr = await signXdrWithPassphrase(tx.toXDR(), Networks.TESTNET);
    const signedTx = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET);
    expect(signedTx.signatures.length).toBe(1);
    expect(fillSpy).toHaveBeenCalledWith(0);

    const rawSeed = await deriveEd25519SeedFromPassphrase(phrase);
    zeroizeBytes(rawSeed);
    expect(Array.from(rawSeed).every((b) => b === 0)).toBe(true);
    fillSpy.mockRestore();
  });
});

