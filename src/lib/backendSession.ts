/**
 * StormSale backend session (passkey sign-in).
 *
 * The backend verifies the same WebAuthn passkey ceremony the user already
 * performs to unlock their account, so signing in to the API adds no prompt:
 *
 *  - Returning user: the backend issues the challenge, the existing passkey
 *    prompt answers it, and the backend returns a session.
 *  - New account / recovery / new device: the passkey is created from
 *    backend-issued options and the passphrase-derived key silently signs an
 *    ownership message, proving the account is the user's.
 *
 * Sessions live in sessionStorage (cleared when the tab closes) and are sent
 * as `Authorization: Bearer <token>`. Everything here is best-effort: when the
 * backend is unconfigured or offline the app keeps working without it.
 */
import { Buffer } from "buffer";
import { Keypair } from "@stellar/stellar-sdk";
import { API_BASE_URL } from "./api";
import type {
  PasskeyAssertionJSON,
  PasskeyRegistrationJSON,
  ServerPasskeyCreationOptions,
} from "./passkeySigner";

export interface BackendSession {
  token: string;
  expiresAt: string;
  address: string;
  credentialId: string;
  isAdmin: boolean;
}

export class BackendRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "BackendRequestError";
    this.status = status;
    this.code = code;
  }
}

export const PASSKEY_NOT_REGISTERED = "PASSKEY_NOT_REGISTERED";
const STORAGE_KEY = "stormsale_backend_session_v1";
export const BACKEND_SESSION_EVENT = "stormsale:backend-session";

export function isBackendConfigured(): boolean {
  const raw = import.meta.env.VITE_API_URL as string | undefined;
  return Boolean(raw && raw.trim());
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function emitChange(session: BackendSession | null) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BACKEND_SESSION_EVENT, { detail: session }));
  }
}

/** The stored session, if unexpired (and for `address`, when given). */
export function getBackendSession(address?: string | null): BackendSession | null {
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as BackendSession;
    if (!session.token || new Date(session.expiresAt).getTime() <= Date.now() + 30_000) {
      clearBackendSession();
      return null;
    }
    if (address && session.address !== address) return null;
    return session;
  } catch {
    clearBackendSession();
    return null;
  }
}

function saveBackendSession(session: BackendSession) {
  storage()?.setItem(STORAGE_KEY, JSON.stringify(session));
  emitChange(session);
}

export function clearBackendSession() {
  storage()?.removeItem(STORAGE_KEY);
  emitChange(null);
}

/** `Authorization` header for the current session (empty object when signed out). */
export function backendAuthHeaders(): Record<string, string> {
  const session = getBackendSession();
  return session ? { Authorization: `Bearer ${session.token}` } : {};
}

/** JSON request to the backend with the session attached. Throws BackendRequestError. */
export async function backendRequest<T>(
  path: string,
  init: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.auth === false ? {} : backendAuthHeaders()),
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal:
        typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
          ? AbortSignal.timeout(15_000)
          : undefined,
    });
  } catch (err) {
    throw new BackendRequestError(
      `StormSale backend is unreachable${err instanceof Error ? `: ${err.message}` : ""}`,
      0,
    );
  }
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    if (res.status === 401 && init.auth !== false && getBackendSession()) {
      clearBackendSession(); // expired or revoked: force a fresh passkey sign-in
    }
    throw new BackendRequestError(
      (json && typeof json.error === "string" && json.error) ||
        `Request failed (HTTP ${res.status})`,
      res.status,
      json && typeof json.code === "string" ? json.code : undefined,
    );
  }
  return json as T;
}

async function sep53Sign(keypair: Keypair, message: string): Promise<string> {
  const bytes = new TextEncoder().encode(`Stellar Signed Message:\n${message}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const signature = keypair.sign(Buffer.from(digest));
  return Buffer.from(signature).toString("base64");
}

/** Step 1 of sign-in: ask the backend for a challenge. */
export async function startBackendPasskeyLogin(address?: string) {
  return backendRequest<{
    options: { challenge: string; allowCredentials?: Array<{ id: string }> };
  }>("/auth/passkey/login/options", { body: address ? { address } : {}, auth: false });
}

/** Step 2 of sign-in: send the browser's assertion; stores the session. */
export async function finishBackendPasskeyLogin(assertion: PasskeyAssertionJSON) {
  const session = await backendRequest<BackendSession>("/auth/passkey/login/verify", {
    body: { response: assertion },
    auth: false,
  });
  saveBackendSession(session);
  return session;
}

/** Step 1 of linking a passkey: creation options + the message to sign. */
export async function startBackendPasskeyLink(address: string, userName?: string) {
  return backendRequest<{ options: ServerPasskeyCreationOptions; ownershipMessage: string }>(
    "/auth/passkey/register/options",
    { body: { address, userName }, auth: false },
  );
}

/** Step 2 of linking: registration + silent ownership proof; stores the session. */
export async function finishBackendPasskeyLink(input: {
  keypair: Keypair;
  ownershipMessage: string;
  registration: PasskeyRegistrationJSON;
  label?: string;
}) {
  const session = await backendRequest<BackendSession>("/auth/passkey/register/verify", {
    body: {
      address: input.keypair.publicKey(),
      response: input.registration,
      ownershipSignature: await sep53Sign(input.keypair, input.ownershipMessage),
      label: input.label,
    },
    auth: false,
  });
  saveBackendSession(session);
  return session;
}

/**
 * Creates a device passkey for `keypair`'s account and links it to the backend
 * in the same biometric prompt. Falls back to a local-only passkey when the
 * backend is unconfigured or unreachable, so sign-up never depends on it.
 */
export async function createAndLinkPasskey(
  keypair: Keypair,
  userName: string,
  deviceLabel: string,
): Promise<{ session: BackendSession | null }> {
  const { bindPasskeyToAddress } = await import("./passkeySigner");
  const address = keypair.publicKey();

  let started: Awaited<ReturnType<typeof startBackendPasskeyLink>> | null = null;
  if (isBackendConfigured()) {
    try {
      started = await startBackendPasskeyLink(address, userName);
    } catch (err) {
      console.warn("[backend] passkey link unavailable, creating a local passkey only:", err);
    }
  }

  const record = await bindPasskeyToAddress(address, userName, deviceLabel, started?.options);
  if (!started || !record.registrationResponse) return { session: null };

  try {
    const session = await finishBackendPasskeyLink({
      keypair,
      ownershipMessage: started.ownershipMessage,
      registration: record.registrationResponse,
      label: deviceLabel,
    });
    return { session };
  } catch (err) {
    console.warn("[backend] passkey created on this device but not linked to the backend:", err);
    return { session: null };
  }
}

export interface AdminMe {
  address: string;
  isAdmin: boolean;
  onChainRole: string | null;
  credentialId: string;
}

export const fetchBackendMe = () => backendRequest<AdminMe>("/auth/me");

/**
 * Returns a backend session for `address`, signing in with a passkey if needed:
 *  - a passkey already linked to the backend: one biometric prompt;
 *  - otherwise (created before backend linking): one prompt to create a new
 *    device passkey, linked with an ownership proof from the passphrase vault.
 */
export async function ensureBackendSession(address: string): Promise<BackendSession> {
  const existing = getBackendSession(address);
  if (existing) return existing;
  if (!isBackendConfigured()) {
    throw new BackendRequestError("The StormSale backend is not configured (VITE_API_URL).", 0);
  }

  const { authenticateWithPasskey, base64UrlToBuffer } = await import("./passkeySigner");
  const { options } = await startBackendPasskeyLogin(address);
  const linkedIds = (options.allowCredentials ?? []).map((c) => c.id);

  if (linkedIds.length > 0) {
    const result = await authenticateWithPasskey(base64UrlToBuffer(options.challenge), {
      allowCredentialIds: linkedIds,
    });
    if (!result.assertion) {
      throw new BackendRequestError("Passkeys are not available in this browser.", 0);
    }
    const session = await finishBackendPasskeyLogin(result.assertion);
    if (session.address !== address) {
      clearBackendSession();
      throw new BackendRequestError("That passkey belongs to a different account.", 401);
    }
    return session;
  }

  // No passkey linked yet: prove ownership with the passphrase-derived key.
  const { loadPassphraseFromVault, deriveKeypairFromPassphrase } =
    await import("./passphraseVault");
  const entry = await loadPassphraseFromVault(address);
  if (!entry) {
    throw new BackendRequestError(
      "This device has no unlocked recovery passphrase for this account. Sign in with your 12-word passphrase, then try again.",
      0,
    );
  }
  const keypair = await deriveKeypairFromPassphrase(entry.passphrase);
  if (keypair.publicKey() !== address) {
    throw new BackendRequestError("The stored passphrase does not match this account.", 0);
  }
  const { session } = await createAndLinkPasskey(
    keypair,
    "StormSale User",
    "Linked Device Passkey",
  );
  if (!session)
    throw new BackendRequestError("Could not link this device to the StormSale backend.", 0);
  return session;
}
