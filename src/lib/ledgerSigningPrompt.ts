export const DEFAULT_STELLAR_BIP_PATH = "44'/148'/0'";

export interface LedgerVerificationDetails {
  txHash: string;
  contractId: string | null;
  operationType: string;
  functionName?: string | null;
  authEntriesCount?: number;
  hasSorobanAuthEntries?: boolean;
  requiresBlindSigning?: boolean;
  blindSigningWarning?: string | null;
}

export type LedgerSigningStep =
  "connecting" | "awaiting_confirmation" | "verifying_signature" | "completed" | "failed";

export interface LedgerSigningPrompt {
  requestId?: number;
  step: LedgerSigningStep;
  title: string;
  message: string;
  steps: string[];
  details?: LedgerVerificationDetails;
}

let activeLedgerBipPath = DEFAULT_STELLAR_BIP_PATH;
let activeLedgerAddress: string | null = null;
let currentSigningPrompt: LedgerSigningPrompt | null = null;
const signingPromptListeners = new Set<(prompt: LedgerSigningPrompt | null) => void>();

/**
 * Normalizes a BIP-44 derivation path for the Ledger Stellar app.
 * Accepts "m/44'/148'/0'" or "44'/148'/0'" and converts to "44'/148'/0'".
 */
export function formatBipPath(inputPath?: string): string {
  if (!inputPath || !inputPath.trim()) return DEFAULT_STELLAR_BIP_PATH;
  let cleaned = inputPath.trim();
  if (cleaned.startsWith("m/")) {
    cleaned = cleaned.slice(2);
  }
  return cleaned;
}

export function setActiveLedgerBipPath(bipPath: string): void {
  activeLedgerBipPath = formatBipPath(bipPath);
}

export function getActiveLedgerBipPath(): string {
  return activeLedgerBipPath;
}

export function setActiveLedgerSession(address: string | null, bipPath?: string): void {
  activeLedgerAddress = address;
  if (bipPath !== undefined) {
    activeLedgerBipPath = formatBipPath(bipPath);
  }
}

export function getActiveLedgerAddress(): string | null {
  return activeLedgerAddress;
}

export function getCurrentLedgerSigningPrompt(): LedgerSigningPrompt | null {
  return currentSigningPrompt;
}

export function subscribeLedgerSigningPrompt(
  listener: (prompt: LedgerSigningPrompt | null) => void,
): () => void {
  signingPromptListeners.add(listener);
  listener(currentSigningPrompt);
  return () => {
    signingPromptListeners.delete(listener);
  };
}

export function emitLedgerSigningPrompt(
  prompt: LedgerSigningPrompt | null,
  onPromptChange?: (prompt: LedgerSigningPrompt) => void,
): void {
  currentSigningPrompt = prompt && prompt.step === "completed" ? null : prompt;
  if (prompt && onPromptChange) {
    onPromptChange(prompt);
  }
  for (const listener of signingPromptListeners) {
    listener(prompt);
  }
}

export function clearLedgerSigningPrompt(): void {
  currentSigningPrompt = null;
  for (const listener of signingPromptListeners) {
    listener(null);
  }
}
