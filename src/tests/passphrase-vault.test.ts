// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  PASSPHRASE_WORD_COUNT,
  PASSPHRASE_WORDLIST,
  clearPassphraseVault,
  deriveKeypairFromPassphrase,
  generatePassphrase,
  isBackupVerified,
  loadPassphraseFromVault,
  markBackupVerified,
  pickVerificationIndices,
  savePassphraseToVault,
  validatePassphrase,
  zeroizeBytes,
} from "../lib/passphraseVault";

describe("Passphrase Vault & Deterministic Key Derivation (#770, #771, #775)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("generates a 12-word passphrase from the dictionary", () => {
    const phrase = generatePassphrase();
    const words = phrase.split(" ");
    expect(words).toHaveLength(PASSPHRASE_WORD_COUNT);
    for (const word of words) {
      expect(PASSPHRASE_WORDLIST).toContain(word);
    }
    expect(validatePassphrase(phrase).valid).toBe(true);
  });

  it("derives deterministic Stellar G... keypairs from a 12-word passphrase", async () => {
    const phrase = generatePassphrase();
    const kp1 = await deriveKeypairFromPassphrase(phrase);
    const kp2 = await deriveKeypairFromPassphrase(`  ${phrase.toUpperCase()}  `);

    expect(kp1.publicKey().startsWith("G")).toBe(true);
    expect(kp1.publicKey()).toHaveLength(56);
    expect(kp1.publicKey()).toBe(kp2.publicKey());
    expect(kp1.secret()).toBe(kp2.secret());
  });

  it("rejects wrong word counts and unrecognized words", async () => {
    const tooShort = validatePassphrase("able acid aged");
    expect(tooShort.valid).toBe(false);
    expect(tooShort.error).toMatch(/exactly 12 words/i);

    const invalidWord = validatePassphrase(
      "able acid aged also anchor angel angle ankle apple april apron notaword123",
    );
    expect(invalidWord.valid).toBe(false);
    expect(invalidWord.error).toMatch(/unrecognized recovery word/i);

    await expect(
      deriveKeypairFromPassphrase(
        "able acid aged also anchor angel angle ankle apple april apron notaword123",
      ),
    ).rejects.toThrow(/unrecognized recovery word/i);
  });

  it("encrypts, loads, verifies, and zeroizes vault storage", async () => {
    const phrase = generatePassphrase();
    const kp = await deriveKeypairFromPassphrase(phrase);
    const address = kp.publicKey();

    await savePassphraseToVault(phrase, address, false);
    expect(isBackupVerified(address)).toBe(false);

    const loaded = await loadPassphraseFromVault(address);
    expect(loaded).not.toBeNull();
    expect(loaded?.passphrase).toBe(phrase);
    expect(loaded?.stellarAddress).toBe(address);
    expect(loaded?.backupVerified).toBe(false);

    await markBackupVerified(address);
    expect(isBackupVerified(address)).toBe(true);

    const afterVerify = await loadPassphraseFromVault(address);
    expect(afterVerify?.backupVerified).toBe(true);

    clearPassphraseVault(address);
    expect(isBackupVerified(address)).toBe(false);
    expect(await loadPassphraseFromVault(address)).toBeNull();
  });

  it("zeroizes sensitive byte buffers in memory", () => {
    const secret = new Uint8Array([10, 20, 30, 40, 255]);
    zeroizeBytes(secret);
    expect(Array.from(secret)).toEqual([0, 0, 0, 0, 0]);
  });

  it("picks 3 distinct sorted verification indices", () => {
    const indices = pickVerificationIndices(12, 3);
    expect(indices).toHaveLength(3);
    expect(new Set(indices).size).toBe(3);
    expect(indices[0]).toBeLessThan(indices[1]);
    expect(indices[1]).toBeLessThan(indices[2]);
    for (const i of indices) {
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(12);
    }
  });
});

