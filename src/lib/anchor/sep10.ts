import { WebAuth } from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../../config/stellar";
import { AnchorError, anchorFetch } from "./http";
import type { AnchorToml } from "./toml";

/** Signs a transaction envelope (base64 XDR) with the user's account key. */
export type XdrSigner = (xdr: string) => Promise<string>;

interface CachedToken {
  token: string;
  expiresAt: number;
}
const tokens = new Map<string, CachedToken>();

function tokenExpiry(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof payload.exp === "number") return payload.exp * 1000;
  } catch {
    /* opaque token: fall through */
  }
  return Date.now() + 10 * 60 * 1000;
}

/**
 * SEP-10 Web Authentication. The challenge is checked with the SDK's
 * `WebAuth.readChallengeTx` (server signature by the toml SIGNING_KEY,
 * sequence 0, time bounds, home domain and web_auth_domain) before the user's
 * device key signs it, so a malicious endpoint cannot get an arbitrary
 * transaction signed.
 */
export async function authenticateWithAnchor(
  toml: AnchorToml,
  account: string,
  sign: XdrSigner,
): Promise<string> {
  const key = `${toml.domain}|${account}`;
  const cached = tokens.get(key);
  if (cached && cached.expiresAt - Date.now() > 60_000) return cached.token;

  if (!toml.webAuthEndpoint || !toml.signingKey) {
    throw new AnchorError(`${toml.domain} does not support SEP-10 authentication`);
  }
  const endpoint = toml.webAuthEndpoint;
  const challenge = await anchorFetch<{ transaction?: string; network_passphrase?: string }>(
    `${endpoint}?account=${encodeURIComponent(account)}&home_domain=${encodeURIComponent(toml.domain)}`,
  );
  if (!challenge.transaction) throw new AnchorError("The anchor returned no challenge transaction");
  if (
    challenge.network_passphrase &&
    challenge.network_passphrase !== STELLAR_CONFIG.networkPassphrase
  ) {
    throw new AnchorError("The anchor's challenge is for a different Stellar network");
  }

  let clientAccountID: string;
  try {
    ({ clientAccountID } = WebAuth.readChallengeTx(
      challenge.transaction,
      toml.signingKey,
      STELLAR_CONFIG.networkPassphrase,
      toml.domain,
      new URL(endpoint).host,
    ));
  } catch (err) {
    throw new AnchorError(
      `The anchor's sign-in challenge failed verification: ${err instanceof Error ? err.message : String(err)}`,
      null,
      { cause: err },
    );
  }
  if (clientAccountID !== account)
    throw new AnchorError("The challenge was issued for a different account");

  const signed = await sign(challenge.transaction);
  const result = await anchorFetch<{ token?: string }>(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transaction: signed }),
  });
  if (!result.token) throw new AnchorError("The anchor did not return a session token");
  tokens.set(key, { token: result.token, expiresAt: tokenExpiry(result.token) });
  return result.token;
}

export function forgetAnchorTokens() {
  tokens.clear();
}
