import { StrKey } from "@stellar/stellar-sdk";
import type { RecipientResolution } from "./stellar";

/**
 * Split Pay helpers: basis-point math, presets, federation resolution and
 * encrypted Team Roster storage.
 *
 * Restored from the upstream implementations merged in #678 (presets /
 * equal split), #685 (federation) and #688 (team rosters), which were lost
 * when the page was rewritten; the tests in src/tests/split-pay-*.test.ts
 * are the spec. SplitPay.tsx re-exports everything here.
 */

export const TOTAL_BPS = 10_000;

export interface SplitRecipient {
  id: string;
  address: string;
  label: string;
  bps: number;
  resolvedAddress?: string;
  resolutionStatus?: "idle" | "resolving" | "raw" | "federated" | "invalid" | "unresolved";
  resolutionError?: string;
}

/**
 * Resolves a single recipient's address input (raw G... or name*domain).
 * Defaults to `resolveRecipient` from ./stellar (loaded lazily so importing
 * these helpers does not pull the whole stellar module into unit tests).
 */
export async function resolveSplitRecipientInput(
  input: string,
  resolver: (value: string) => Promise<RecipientResolution> = async (value) =>
    (await import("./stellar")).resolveRecipient(value),
): Promise<Pick<SplitRecipient, "resolvedAddress" | "resolutionStatus" | "resolutionError">> {
  const trimmed = input.trim();
  if (!trimmed) {
    return { resolvedAddress: undefined, resolutionStatus: "idle", resolutionError: undefined };
  }
  const result = await resolver(trimmed);
  if (result.status === "raw" || result.status === "federated") {
    return {
      resolvedAddress: result.address,
      resolutionStatus: result.status,
      resolutionError: undefined,
    };
  }
  return {
    resolvedAddress: undefined,
    resolutionStatus: result.status,
    resolutionError: result.error ? result.error : "Could not resolve federation address.",
  };
}

/**
 * Builds the `execute_split` payload using each recipient's resolved G...
 * public key (falling back to the trimmed raw input when unresolved).
 */
export function buildExecuteSplitPayload(
  recipients: SplitRecipient[],
): Array<{ address: string; bps: number }> {
  return recipients.map((r) => ({
    address: r.resolvedAddress ?? r.address.trim(),
    bps: r.bps,
  }));
}

export const ROSTERS_STORAGE_KEY = "stormsale.splitpay.rosters.v1";
const ROSTER_KEY_STORAGE = "stormsale.splitpay.roster_key.v1";

export interface TeamRosterRecipient {
  address: string;
  label: string;
  bps: number;
}

export interface TeamRoster {
  id: string;
  name: string;
  recipients: TeamRosterRecipient[];
  updatedAt: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getOrCreateRosterKey(storage: Storage): Promise<CryptoKey> {
  const existing = storage.getItem(ROSTER_KEY_STORAGE);
  let rawKey: Uint8Array<ArrayBuffer>;
  if (existing) {
    rawKey = fromBase64(existing);
  } else {
    rawKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    storage.setItem(ROSTER_KEY_STORAGE, toBase64(rawKey));
  }
  return globalThis.crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Encrypts and saves team rosters to storage using AES-GCM, so recipient
 * addresses never appear in plaintext under ROSTERS_STORAGE_KEY.
 */
export async function saveTeamRosters(
  rosters: TeamRoster[],
  storage: Storage = globalThis.localStorage,
): Promise<void> {
  const key = await getOrCreateRosterKey(storage);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(rosters));
  const ciphertext = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const payload = JSON.stringify({
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(ciphertext)),
  });
  storage.setItem(ROSTERS_STORAGE_KEY, payload);
}

/**
 * Loads and decrypts team rosters from storage. Returns [] when nothing
 * has been saved yet.
 */
export async function loadTeamRosters(
  storage: Storage = globalThis.localStorage,
): Promise<TeamRoster[]> {
  const raw = storage.getItem(ROSTERS_STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw) as { iv: string; data: string };
  const key = await getOrCreateRosterKey(storage);
  const iv = fromBase64(parsed.iv);
  const data = fromBase64(parsed.data);
  const decrypted = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return JSON.parse(new TextDecoder().decode(decrypted)) as TeamRoster[];
}

/**
 * Validates saved roster recipient addresses on load: raw G... keys and
 * name*domain federation addresses are accepted, anything else is flagged.
 */
export function validateRosterRecipients(recipients: TeamRosterRecipient[]): {
  valid: boolean;
  invalidIndices: number[];
} {
  const invalidIndices: number[] = [];
  recipients.forEach((r, idx) => {
    const addr = r.address.trim();
    const isValidRaw = StrKey.isValidEd25519PublicKey(addr);
    const isFederation = /^[^*\s]+\*[^*\s]+\.[^*\s]+$/.test(addr);
    if (!isValidRaw && !isFederation) {
      invalidIndices.push(idx);
    }
  });
  return { valid: invalidIndices.length === 0, invalidIndices };
}

export interface SplitPreset {
  id: "hackathon-top-3" | "lead-contributors";
  name: string;
  description: string;
  weightsBps: readonly number[];
  defaultLabels: readonly string[];
}

export const SPLIT_PRESETS: Record<SplitPreset["id"], SplitPreset> = {
  "hackathon-top-3": {
    id: "hackathon-top-3",
    name: "Hackathon Top 3 (50/30/20)",
    description: "1st 50%, 2nd 30%, 3rd 20%",
    weightsBps: [5000, 3000, 2000],
    defaultLabels: ["1st Place", "2nd Place", "3rd Place"],
  },
  "lead-contributors": {
    id: "lead-contributors",
    name: "Lead + Contributors (40/30/30)",
    description: "Lead 40%, Contributor A 30%, Contributor B 30%",
    weightsBps: [4000, 3000, 3000],
    defaultLabels: ["Team Lead", "Contributor 1", "Contributor 2"],
  },
};

/**
 * Distributes 10,000 basis points evenly across `count` recipients,
 * assigning any remainder basis points to the last recipient to match
 * contract dust math.
 */
export function computeEqualSplitBps(count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const base = Math.floor(TOTAL_BPS / count);
  const remainder = TOTAL_BPS - base * count;
  return Array.from({ length: count }, (_, index) =>
    index === count - 1 ? base + remainder : base,
  );
}

/**
 * Applies an Equal Split across the current recipients, preserving
 * addresses and labels.
 */
export function applyEqualSplit(recipients: SplitRecipient[]): SplitRecipient[] {
  const bpsList = computeEqualSplitBps(recipients.length);
  return recipients.map((recipient, index) => ({
    ...recipient,
    bps: bpsList[index] ?? 0,
  }));
}

/**
 * Applies a fixed-weight preset (e.g. Hackathon Top 3 or Lead +
 * Contributors) to the recipient list, resizing to match the preset's
 * recipient count while preserving existing addresses where available.
 */
export function applySplitPreset(
  recipients: SplitRecipient[],
  preset: SplitPreset,
): SplitRecipient[] {
  return preset.weightsBps.map((bps, index) => {
    const existing = recipients[index];
    return {
      id: existing?.id ?? `recipient-${index + 1}`,
      address: existing?.address ?? "",
      label: existing?.label || preset.defaultLabels[index] || `Recipient ${index + 1}`,
      bps,
    };
  });
}

/**
 * Calculates each recipient's token payout from `totalAmount` using exact
 * integer (stroop-level) basis-point math, assigning any rounding dust to
 * the last recipient so payouts always sum to the total.
 */
export function calculateTokenPayouts(
  recipients: SplitRecipient[],
  totalAmount: number,
  decimals = 7,
): number[] {
  if (recipients.length === 0 || !Number.isFinite(totalAmount) || totalAmount <= 0) {
    return recipients.map(() => 0);
  }
  const factor = 10 ** decimals;
  const totalUnits = BigInt(Math.round(totalAmount * factor));
  let allocatedUnits = 0n;

  return recipients.map((recipient, index) => {
    if (index === recipients.length - 1) {
      const remainingUnits = totalUnits - allocatedUnits;
      return Number(remainingUnits > 0n ? remainingUnits : 0n) / factor;
    }
    const units = (totalUnits * BigInt(recipient.bps)) / BigInt(TOTAL_BPS);
    allocatedUnits += units;
    return Number(units) / factor;
  });
}
