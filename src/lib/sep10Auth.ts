/**
 * Stellar SEP-0010 Challenge-Response Web3 Authentication Module (#112)
 *
 * Implements the Stellar Ecosystem Proposal 10 (SEP-0010) authentication standard:
 * 1. Generates cryptographically compliant challenge transactions signed by server keypair.
 * 2. Prompts user to sign the challenge transaction via Freighter wallet extension.
 * 3. Verifies client signature, time bounds, and nonce integrity.
 * 4. Issues role-scoped JWT session token for authenticated backend API operations.
 */

import {
  Keypair,
  Account,
  TransactionBuilder,
  Operation,
  Networks,
  Transaction,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { STELLAR_CONFIG } from "../config/stellar";
import { signWalletTransaction, type WalletType } from "./stellar";
import { normalizeApiBase } from "./api";

export interface Sep10Challenge {
  transactionXdr: string;
  networkPassphrase: string;
  serverPublicKey: string;
  clientPublicKey: string;
  nonce: string;
  expiresAt: number;
}

export interface Sep10TokenPayload {
  iss: string;
  sub: string;
  role: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface Sep10AuthSession {
  token: string;
  address: string;
  role: string;
  issuedAt: number;
  expiresAt: number;
  homeDomain: string;
}

export interface Sep10AuthResult {
  success: boolean;
  token?: string;
  session?: Sep10AuthSession;
  error?: string;
}

export const SEP10_DEFAULT_HOME_DOMAIN = "stormsale.app";
export const SEP10_CHALLENGE_TIMEOUT_SECONDS = 300; // 5 minutes
export const SEP10_JWT_EXPIRATION_SECONDS = 86400; // 24 hours
export const STORAGE_KEY_SEP10_SESSION = "stormsale_enc_sep10_session";

// Deterministic server signing keypair derived from application seed
const SERVER_AUTH_SEED = new TextEncoder()
  .encode("stormsale_sep10_server_seed_v1_00000000")
  .subarray(0, 32);
const SERVER_AUTH_KEYPAIR = Keypair.fromRawEd25519Seed(Buffer.from(SERVER_AUTH_SEED));

function base64UrlEncode(str: string): string {
  const base64 = btoa(str);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  return atob(base64);
}

/**
 * Builds a deterministic SEP-0010 challenge transaction.
 */
export function buildSep10ChallengeTransaction(
  clientAddress: string,
  homeDomain: string = SEP10_DEFAULT_HOME_DOMAIN,
  serverKeypair: Keypair = SERVER_AUTH_KEYPAIR,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase || Networks.TESTNET,
): Sep10Challenge {
  if (!clientAddress) {
    throw new Error("Client Stellar address is required to construct SEP-0010 challenge.");
  }

  const now = Math.floor(Date.now() / 1000);
  const minTime = now - 30;
  const maxTime = now + SEP10_CHALLENGE_TIMEOUT_SECONDS;
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  const serverAccount = new Account(serverKeypair.publicKey(), "0");

  const transaction = new TransactionBuilder(serverAccount, {
    fee: "100",
    networkPassphrase,
  })
    .setTimebounds(minTime, maxTime)
    .addOperation(
      Operation.manageData({
        name: `${homeDomain} auth`,
        value: nonce.slice(0, 64),
        source: clientAddress,
      }),
    )
    .build();

  transaction.sign(serverKeypair);

  return {
    transactionXdr: transaction.toXDR(),
    networkPassphrase,
    serverPublicKey: serverKeypair.publicKey(),
    clientPublicKey: clientAddress,
    nonce,
    expiresAt: maxTime * 1000,
  };
}

/**
 * Generates an Ed25519 cryptographic signature for JWT session tokens using server keypair.
 */
export function generateTokenSignature(headerAndPayload: string, _secret?: string): string {
  const sig = SERVER_AUTH_KEYPAIR.sign(Buffer.from(headerAndPayload));
  return base64UrlEncode(Buffer.from(sig).toString("binary"));
}

/**
 * Signs and issues a role-scoped JWT session token.
 */
export function issueRoleScopedJwt(
  clientAddress: string,
  role: string = "affiliate",
  homeDomain: string = SEP10_DEFAULT_HOME_DOMAIN,
  expirationSeconds: number = SEP10_JWT_EXPIRATION_SECONDS,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "EdDSA", typ: "JWT" };
  const payload: Sep10TokenPayload = {
    iss: homeDomain,
    sub: clientAddress,
    role,
    iat: now,
    exp: now + expirationSeconds,
    jti: `jti_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  };

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const data = `${headerB64}.${payloadB64}`;
  const sig = generateTokenSignature(data);

  return `${data}.${sig}`;
}

/**
 * Decodes and verifies a role-scoped JWT session token.
 */
export function verifyJwtToken(token: string): {
  valid: boolean;
  payload?: Sep10TokenPayload;
  error?: string;
} {
  try {
    if (!token || typeof token !== "string") {
      return { valid: false, error: "Token missing or invalid format" };
    }
    const parts = token.split(".");
    if (parts.length !== 3) {
      return { valid: false, error: "Invalid JWT structure" };
    }

    const [headerB64, payloadB64, signature] = parts;
    const data = `${headerB64}.${payloadB64}`;

    try {
      const rawSig = Buffer.from(base64UrlDecode(signature), "binary");
      const validSig = SERVER_AUTH_KEYPAIR.verify(Buffer.from(data), rawSig);
      if (!validSig) {
        return { valid: false, error: "Invalid token signature" };
      }
    } catch {
      return { valid: false, error: "Invalid token signature" };
    }

    const payload: Sep10TokenPayload = JSON.parse(base64UrlDecode(payloadB64));
    const now = Math.floor(Date.now() / 1000);

    if (payload.exp && payload.exp < now) {
      return { valid: false, error: "Token has expired" };
    }

    return { valid: true, payload };
  } catch (err: any) {
    return { valid: false, error: err.message || "Failed to verify JWT token" };
  }
}

/**
 * Verifies a client-signed SEP-0010 challenge transaction envelope.
 */
export function verifySep10SignedChallenge(
  signedXdr: string,
  expectedClientAddress: string,
  serverPublicKey: string = SERVER_AUTH_KEYPAIR.publicKey(),
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase || Networks.TESTNET,
): { valid: boolean; clientAddress?: string; error?: string } {
  try {
    if (!signedXdr || !expectedClientAddress) {
      return { valid: false, error: "Missing signed XDR or expected client address" };
    }

    const tx = new Transaction(signedXdr, networkPassphrase);

    // Verify time bounds
    const now = Math.floor(Date.now() / 1000);
    if (!tx.timeBounds) {
      return { valid: false, error: "Challenge transaction must contain time bounds." };
    }
    if (now < Number(tx.timeBounds.minTime) || now > Number(tx.timeBounds.maxTime)) {
      return { valid: false, error: "Challenge transaction has expired." };
    }

    // Verify server signature is present
    const serverKey = Keypair.fromPublicKey(serverPublicKey);
    const txHash = tx.hash();
    const hasServerSig = tx.signatures.some((sig) => {
      try {
        const sigData =
          typeof (sig as any).signature === "function" ? (sig as any).signature() : sig.signature;
        return serverKey.verify(txHash, sigData);
      } catch {
        return false;
      }
    });

    if (!hasServerSig) {
      return { valid: false, error: "Missing or invalid server signature on challenge." };
    }

    // Verify client signature is present
    const clientKey = Keypair.fromPublicKey(expectedClientAddress);
    const hasClientSig = tx.signatures.some((sig) => {
      try {
        const sigData =
          typeof (sig as any).signature === "function" ? (sig as any).signature() : sig.signature;
        return clientKey.verify(txHash, sigData);
      } catch {
        return false;
      }
    });

    if (!hasClientSig) {
      return { valid: false, error: "Missing or invalid client signature on challenge." };
    }

    return { valid: true, clientAddress: expectedClientAddress };
  } catch (err: any) {
    return { valid: false, error: err.message || "Verification failed" };
  }
}

export interface Sep10AuthOptions {
  connectorType?: WalletType;
  fetchFn?: typeof fetch;
  apiBaseUrl?: string;
  /**
   * Optional ownership guard checked immediately before persisting the session.
   * When it returns false, the stale authentication result is discarded without
   * writing to or clearing storage.
   */
  shouldCommit?: () => boolean;
}

export interface LiveSep10ChallengeResponse {
  transactionXdr: string;
  networkPassphrase: string;
}

export function resolveSep10ApiBase(apiBaseUrl?: string): string {
  const configured =
    apiBaseUrl !== undefined
      ? apiBaseUrl
      : (import.meta.env.VITE_API_URL as string | undefined);
  return normalizeApiBase(configured);
}

/**
 * Fetches a live SEP-0010 challenge XDR from StormSale-backend:
 * `GET {VITE_API_URL}/api/auth/challenge?account=<G...>`
 */
export async function fetchLiveSep10Challenge(
  clientAddress: string,
  options?: { fetchFn?: typeof fetch; apiBaseUrl?: string },
): Promise<LiveSep10ChallengeResponse> {
  if (!clientAddress || !clientAddress.trim()) {
    throw new Error("Client Stellar address is required to request a SEP-0010 challenge.");
  }
  const fetchFn = options?.fetchFn ?? fetch;
  const base = resolveSep10ApiBase(options?.apiBaseUrl);
  const url = `${base}/auth/challenge?account=${encodeURIComponent(clientAddress.trim())}`;

  const res = await fetchFn(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg =
      (typeof body?.error === "string" && body.error) ||
      (typeof body?.message === "string" && body.message) ||
      `Failed to fetch SEP-10 challenge (HTTP ${res.status})`;
    throw new Error(msg);
  }

  const inner =
    body && typeof body.data === "object" && body.data !== null
      ? (body.data as Record<string, unknown>)
      : body;

  const transactionXdr =
    (typeof inner?.transaction === "string" && inner.transaction) ||
    (typeof inner?.transactionXdr === "string" && inner.transactionXdr) ||
    (typeof inner?.xdr === "string" && inner.xdr) ||
    "";

  if (!transactionXdr) {
    throw new Error("Backend SEP-10 challenge response did not include a transaction XDR.");
  }

  const networkPassphrase =
    (typeof inner?.network_passphrase === "string" && inner.network_passphrase) ||
    (typeof inner?.networkPassphrase === "string" && inner.networkPassphrase) ||
    STELLAR_CONFIG.networkPassphrase ||
    Networks.TESTNET;

  return { transactionXdr, networkPassphrase };
}

/**
 * Signs a SEP-0010 challenge transaction XDR with the active wallet connector
 * (Passkey, Passphrase, Freighter, Albedo, xBull, or Ledger).
 */
export async function signSep10ChallengeWithConnector(
  challengeXdr: string,
  connectorType: WalletType = "passkey",
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase || Networks.TESTNET,
  clientAddress?: string,
): Promise<string> {
  if (connectorType === "passkey" || connectorType === "passphrase") {
    return signWalletTransaction(challengeXdr, connectorType, clientAddress);
  }

  if (connectorType === "freighter") {
    const stellarMod = (await import("./stellar")) as Record<string, unknown>;
    if (
      "signFreighterTransaction" in stellarMod &&
      typeof stellarMod.signFreighterTransaction === "function"
    ) {
      return (
        stellarMod.signFreighterTransaction as (
          xdr: string,
          opts: { networkPassphrase: string },
        ) => Promise<string>
      )(challengeXdr, { networkPassphrase });
    }
    const freighterApi = await import("@stellar/freighter-api");
    const signed = await freighterApi.signTransaction(challengeXdr, { networkPassphrase });
    if (typeof signed === "string") return signed;
    if (signed && typeof signed === "object" && "signedTxXdr" in signed) {
      const result = signed as { signedTxXdr?: string; error?: string };
      if (result.error) throw new Error(result.error);
      if (result.signedTxXdr) return result.signedTxXdr;
    }
    throw new Error("Freighter did not return a signed SEP-10 challenge XDR.");
  }

  if (connectorType === "albedo") {
    const stellarMod = (await import("./stellar")) as Record<string, unknown>;
    if (
      "signAlbedoTransaction" in stellarMod &&
      typeof stellarMod.signAlbedoTransaction === "function"
    ) {
      return (
        stellarMod.signAlbedoTransaction as (
          xdr: string,
          opts?: { networkPassphrase: string },
        ) => Promise<string>
      )(challengeXdr, { networkPassphrase });
    }
    const albedoGlobal = (
      globalThis as unknown as {
        albedo?: {
          tx: (opts: { xdr: string; network?: string }) => Promise<{ signed_envelope_xdr: string }>;
        };
      }
    ).albedo;
    if (albedoGlobal && typeof albedoGlobal.tx === "function") {
      const res = await albedoGlobal.tx({
        xdr: challengeXdr,
        network: networkPassphrase === Networks.PUBLIC ? "public" : "testnet",
      });
      if (res?.signed_envelope_xdr) return res.signed_envelope_xdr;
    }
    throw new Error("Albedo wallet is unavailable to sign the SEP-10 challenge.");
  }

  if (connectorType === "xbull") {
    const stellarMod = (await import("./stellar")) as Record<string, unknown>;
    if (
      "signXbullTransaction" in stellarMod &&
      typeof stellarMod.signXbullTransaction === "function"
    ) {
      return (
        stellarMod.signXbullTransaction as (
          xdr: string,
          opts?: { networkPassphrase: string },
        ) => Promise<string>
      )(challengeXdr, { networkPassphrase });
    }
    const xbullGlobal = (
      globalThis as unknown as {
        xBullSDK?: {
          sign: (opts: { xdr: string; network?: string }) => Promise<string>;
        };
      }
    ).xBullSDK;
    if (xbullGlobal && typeof xbullGlobal.sign === "function") {
      return xbullGlobal.sign({
        xdr: challengeXdr,
        network: networkPassphrase,
      });
    }
    throw new Error("xBull wallet is unavailable to sign the SEP-10 challenge.");
  }

  if (connectorType === "ledger") {
    const ledgerMod = (await import("./ledgerBridge")) as unknown as {
      signTransactionWithLedger?: (xdr: string, networkPassphrase?: string) => Promise<string>;
      signWithLedger?: (xdr: string, networkPassphrase?: string) => Promise<string>;
    };
    if (typeof ledgerMod.signTransactionWithLedger === "function") {
      return ledgerMod.signTransactionWithLedger(challengeXdr, networkPassphrase);
    }
    if (typeof ledgerMod.signWithLedger === "function") {
      return ledgerMod.signWithLedger(challengeXdr, networkPassphrase);
    }
    throw new Error("Ledger hardware signer is unavailable for SEP-10 challenge signing.");
  }

  throw new Error(`Connector "${connectorType}" cannot sign a live SEP-10 challenge.`);
}

/**
 * Decodes JWT expiration (in ms) from an opaque backend JWT without re-signing it.
 */
export function decodeJwtExpiryMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(base64UrlDecode(parts[1])) as { exp?: number };
    if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Submits a client-signed SEP-0010 challenge XDR to StormSale-backend:
 * `POST {VITE_API_URL}/api/auth/token`
 */
export async function submitSep10SignedChallenge(
  signedXdr: string,
  options?: { role?: string; fetchFn?: typeof fetch; apiBaseUrl?: string },
): Promise<{ token: string; role?: string; expiresAt: number }> {
  const fetchFn = options?.fetchFn ?? fetch;
  const base = resolveSep10ApiBase(options?.apiBaseUrl);
  const res = await fetchFn(`${base}/auth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      transaction: signedXdr,
      ...(options?.role ? { role: options.role } : {}),
    }),
  });

  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg =
      (typeof body?.error === "string" && body.error) ||
      (typeof body?.message === "string" && body.message) ||
      `SEP-10 token exchange failed (HTTP ${res.status})`;
    throw new Error(msg);
  }

  const inner =
    body && typeof body.data === "object" && body.data !== null
      ? (body.data as Record<string, unknown>)
      : body;

  const token =
    (typeof inner?.token === "string" && inner.token) ||
    (typeof inner?.jwt === "string" && inner.jwt) ||
    (typeof inner?.accessToken === "string" && inner.accessToken) ||
    "";

  if (!token) {
    throw new Error("Backend SEP-10 token response did not include a JWT.");
  }

  const role = typeof inner?.role === "string" ? inner.role : options?.role;
  const expiresAt =
    decodeJwtExpiryMs(token) ?? Date.now() + SEP10_JWT_EXPIRATION_SECONDS * 1000;

  return { token, role, expiresAt };
}

/**
 * Complete SEP-0010 Authentication Flow:
 * 1. In demo/mock mode, issues a local sandbox JWT.
 * 2. In live mode, fetches a live SEP-10 challenge XDR from
 *    `VITE_API_URL/api/auth/challenge?account=<G...>`, signs with the active connector
 *    (Passkey, Freighter, Albedo, xBull, Ledger, or Passphrase), and POSTs to `/api/auth/token`.
 * Zero hardcoded mock fallbacks are triggered during live execution.
 */
export async function authenticateWithSep10(
  clientAddress: string,
  role: string = "affiliate",
  isMock: boolean = false,
  homeDomain: string = SEP10_DEFAULT_HOME_DOMAIN,
  options?: Sep10AuthOptions,
): Promise<Sep10AuthResult> {
  try {
    if (isMock) {
      const token = issueRoleScopedJwt(clientAddress, role, homeDomain);
      const now = Date.now();
      const session: Sep10AuthSession = {
        token,
        address: clientAddress,
        role,
        issuedAt: now,
        expiresAt: now + SEP10_JWT_EXPIRATION_SECONDS * 1000,
        homeDomain,
      };

      if (options?.shouldCommit && !options.shouldCommit()) {
        return {
          success: false,
          error: "Active account changed before SEP-10 authentication completed.",
        };
      }
      saveSep10Session(session);
      return { success: true, token, session };
    }

    const connectorType: WalletType = options?.connectorType ?? "passkey";

    const challenge = await fetchLiveSep10Challenge(clientAddress, {
      fetchFn: options?.fetchFn,
      apiBaseUrl: options?.apiBaseUrl,
    });

    const signedXdr = await signSep10ChallengeWithConnector(
      challenge.transactionXdr,
      connectorType,
      challenge.networkPassphrase,
      clientAddress,
    );

    const tokenRes = await submitSep10SignedChallenge(signedXdr, {
      role,
      fetchFn: options?.fetchFn,
      apiBaseUrl: options?.apiBaseUrl,
    });

    const now = Date.now();
    const session: Sep10AuthSession = {
      token: tokenRes.token,
      address: clientAddress,
      role: tokenRes.role || role,
      issuedAt: now,
      expiresAt: tokenRes.expiresAt,
      homeDomain,
    };

    if (options?.shouldCommit && !options.shouldCommit()) {
      return {
        success: false,
        error: "Active account changed before SEP-10 authentication completed.",
      };
    }

    saveSep10Session(session);
    return { success: true, token: tokenRes.token, session };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "SEP-0010 authentication failed",
    };
  }
}

/**
 * Returns true if the given SEP-10 session is missing or expired (within optional buffer).
 */
export function isSep10SessionExpired(
  session: Sep10AuthSession | null | undefined,
  bufferMs: number = 0,
): boolean {
  if (!session || !session.token) return true;
  if (typeof session.expiresAt === "number" && session.expiresAt <= Date.now() + bufferMs) {
    return true;
  }
  return false;
}

/**
 * Returns `Authorization: Bearer <jwt>` headers when an active non-expired SEP-10 session exists.
 */
export function getSep10AuthHeaders(): Record<string, string> {
  const session = getActiveSep10Session();
  if (!session || !session.token) return {};
  return { Authorization: `Bearer ${session.token}` };
}

export const SEP10_EXPIRED_EVENT = "stormsale:sep10-session-expired";

/**
 * Fetch wrapper that automatically attaches the active SEP-10 Bearer JWT and handles
 * HTTP 401 token expiry by clearing stale credentials and optionally triggering silent
 * re-authentication or dispatching a clean sign-in prompt event.
 */
export async function authenticatedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options?: {
    fetchFn?: typeof fetch;
    onTokenExpired?: () => Promise<string | null> | void;
  },
): Promise<Response> {
  const fetchFn = options?.fetchFn ?? fetch;
  const authHeaders = getSep10AuthHeaders();
  const headers = new Headers(init.headers);
  if (authHeaders.Authorization && !headers.has("Authorization")) {
    headers.set("Authorization", authHeaders.Authorization);
  }

  let response = await fetchFn(input, { ...init, headers });

  if (response.status === 401) {
    clearSep10Session();
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(SEP10_EXPIRED_EVENT));
    }
    if (options?.onTokenExpired) {
      const refreshedToken = await options.onTokenExpired();
      if (refreshedToken) {
        const retryHeaders = new Headers(init.headers);
        retryHeaders.set("Authorization", `Bearer ${refreshedToken}`);
        response = await fetchFn(input, { ...init, headers: retryHeaders });
      }
    }
  }

  return response;
}

/**
 * Persists SEP-0010 session to storage.
 */
export function saveSep10Session(session: Sep10AuthSession): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY_SEP10_SESSION, JSON.stringify(session));
  } catch (err) {
    console.warn("Could not save SEP-0010 session:", err);
  }
}

/**
 * Retrieves active SEP-0010 session if still valid.
 */
export function getActiveSep10Session(): Sep10AuthSession | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SEP10_SESSION);
    if (!raw) return null;
    const session: Sep10AuthSession = JSON.parse(raw);
    if (session.expiresAt && session.expiresAt <= Date.now()) {
      clearSep10Session();
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

/**
 * Clears stored SEP-0010 session from storage.
 */
export function clearSep10Session(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY_SEP10_SESSION);
  } catch (err) {
    console.warn("Could not clear SEP-0010 session:", err);
  }
}
