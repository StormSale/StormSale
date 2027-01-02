/**
 * SEP-53 message signing with the account's own device key.
 *
 * A StormSale account is a Stellar keypair derived from the user's 12-word
 * recovery passphrase and unlocked on this device with a passkey. Proving
 * account ownership to a server (Telegram alerts, issue reports, backend
 * passkey linking) is done by signing
 *   SHA-256("Stellar Signed Message:\n" + message)
 * with that key: no wallet extension and no popup.
 */
import { Buffer } from "buffer";
import type { Keypair } from "@stellar/stellar-sdk";

export type MessageSigner = (message: string, wallet: string) => Promise<string>;

const SEP53_PREFIX = "Stellar Signed Message:\n";

/** Signs `message` per SEP-53 with `keypair`; returns a base64 signature. */
export async function sep53SignWithKeypair(keypair: Keypair, message: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${SEP53_PREFIX}${message}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Buffer.from(keypair.sign(Buffer.from(digest))).toString("base64");
}

/**
 * Default signer: loads this device's passphrase vault entry for `wallet`,
 * derives the key and signs. Throws if the account is not unlocked here.
 */
export const accountMessageSigner: MessageSigner = async (message, wallet) => {
  const { loadPassphraseFromVault, deriveKeypairFromPassphrase } =
    await import("./passphraseVault");
  const entry = await loadPassphraseFromVault(wallet);
  if (!entry) {
    throw new Error(
      "This account is not unlocked on this device. Sign in with your passkey or recovery passphrase and try again.",
    );
  }
  const keypair = await deriveKeypairFromPassphrase(entry.passphrase);
  if (keypair.publicKey() !== wallet) {
    throw new Error("The stored recovery passphrase does not match this account.");
  }
  return sep53SignWithKeypair(keypair, message);
};
