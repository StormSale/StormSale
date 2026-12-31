import { StrKey } from "@stellar/stellar-sdk";
import type { WalletType } from "../../../lib/stellar";

export const ACTIVE_SESSION_STORAGE_KEY = "stormsale_active_wallet_session_v1";

const VALID_CONNECTORS: ReadonlySet<WalletType> = new Set<WalletType>([
  "passkey",
  "passphrase",
  "demo",
  "freighter",
  "albedo",
  "xbull",
  "ledger",
  "mock",
  "readonly",
  "walletconnect",
]);

export interface PersistedWalletSession {
  connectorType: WalletType;
  userAddress: string;
  network: string;
  userRole?: string | null;
  ledgerBipPath?: string;
  persistedAt: number;
}

function isValidPersistedAddress(address: string, connectorType: WalletType): boolean {
  if (typeof address !== "string" || address.trim().length === 0) return false;
  if (connectorType === "demo" || connectorType === "mock") {
    return address.startsWith("G") && address.length >= 10;
  }
  return StrKey.isValidEd25519PublicKey(address);
}

function parseSession(raw: string | null): PersistedWalletSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedWalletSession>;
    if (
      !parsed ||
      typeof parsed.connectorType !== "string" ||
      !VALID_CONNECTORS.has(parsed.connectorType as WalletType) ||
      typeof parsed.userAddress !== "string" ||
      typeof parsed.network !== "string" ||
      !parsed.network.trim()
    ) {
      return null;
    }
    const connectorType = parsed.connectorType as WalletType;
    if (!isValidPersistedAddress(parsed.userAddress, connectorType)) {
      return null;
    }
    const session: PersistedWalletSession = {
      connectorType,
      userAddress: parsed.userAddress,
      network: parsed.network,
      userRole: typeof parsed.userRole === "string" ? parsed.userRole : null,
      persistedAt: typeof parsed.persistedAt === "number" ? parsed.persistedAt : Date.now(),
    };
    if (typeof parsed.ledgerBipPath === "string" && parsed.ledgerBipPath.trim().length > 0) {
      session.ledgerBipPath = parsed.ledgerBipPath.trim();
    }
    return session;
  } catch {
    return null;
  }
}

export function savePersistedWalletSession(session: PersistedWalletSession): void {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(session);
  try {
    window.localStorage?.setItem(ACTIVE_SESSION_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota or private-mode errors
  }
  try {
    window.sessionStorage?.setItem(ACTIVE_SESSION_STORAGE_KEY, serialized);
  } catch {
    // Ignore sessionStorage errors
  }
}

export function loadPersistedWalletSession(): PersistedWalletSession | null {
  if (typeof window === "undefined") return null;
  try {
    const fromSession = parseSession(
      window.sessionStorage?.getItem(ACTIVE_SESSION_STORAGE_KEY) ?? null,
    );
    if (fromSession) return fromSession;
  } catch {
    // Ignore sessionStorage read errors
  }
  try {
    return parseSession(window.localStorage?.getItem(ACTIVE_SESSION_STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
}

export function clearPersistedWalletSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  try {
    window.sessionStorage?.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
