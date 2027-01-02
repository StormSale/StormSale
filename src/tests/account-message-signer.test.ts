// @vitest-environment node
// Node environment: ed25519 signing rejects jsdom-realm Uint8Arrays.
import { describe, it, expect, vi } from "vitest";
import crypto from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";

const vault = vi.hoisted(() => ({
  entry: null as null | { passphrase: string; stellarAddress: string },
}));
const keypair = Keypair.random();

vi.mock("../lib/passphraseVault", () => ({
  loadPassphraseFromVault: vi.fn(async () => vault.entry),
  deriveKeypairFromPassphrase: vi.fn(async () => keypair),
}));

import { accountMessageSigner, sep53SignWithKeypair } from "../lib/accountMessageSigner";

const sep53Digest = (message: string) =>
  crypto.createHash("sha256").update(`Stellar Signed Message:\n${message}`).digest();

describe("account message signer (SEP-53, device key)", () => {
  it("produces a SEP-53 signature the account's public key verifies", async () => {
    const sig = await sep53SignWithKeypair(keypair, "hello");
    expect(keypair.verify(sep53Digest("hello"), Buffer.from(sig, "base64"))).toBe(true);
    expect(keypair.verify(sep53Digest("hello!"), Buffer.from(sig, "base64"))).toBe(false);
  });

  it("signs with the unlocked account on this device", async () => {
    vault.entry = { passphrase: "x", stellarAddress: keypair.publicKey() };
    const sig = await accountMessageSigner("proof", keypair.publicKey());
    expect(keypair.verify(sep53Digest("proof"), Buffer.from(sig, "base64"))).toBe(true);
  });

  it("refuses when the account is not unlocked here or the key does not match", async () => {
    vault.entry = null;
    await expect(accountMessageSigner("m", keypair.publicKey())).rejects.toThrow(/not unlocked/);
    vault.entry = { passphrase: "x", stellarAddress: "GOTHER" };
    await expect(accountMessageSigner("m", "GOTHER")).rejects.toThrow(/does not match/);
  });
});
