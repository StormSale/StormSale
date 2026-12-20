import React, { useEffect, useMemo, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import Papa from "papaparse";
import { AlertTriangle, CheckCircle2, Loader2, Split } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  decodeSorobanContractError,
  executeSplitContractCall,
  isPausedContractQuery,
  resolveRecipient,
  type RecipientResolution,
} from "../lib/stellar";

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
 * Resolves a single recipient's address input (raw G... or name*domain) using `resolveRecipient`.
 */
export async function resolveSplitRecipientInput(
  input: string,
  resolver: (value: string) => Promise<RecipientResolution> = resolveRecipient,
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
    resolutionError:
      "error" in result && result.error
        ? result.error
        : "Could not resolve federation address.",
  };
}

/**
 * Builds the `execute_split` payload using each recipient's resolved G... public key.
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

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getOrCreateRosterKey(storage: Storage): Promise<CryptoKey> {
  const existing = storage.getItem(ROSTER_KEY_STORAGE);
  let rawKey: Uint8Array;
  if (existing) {
    rawKey = fromBase64(existing);
  } else {
    rawKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    storage.setItem(ROSTER_KEY_STORAGE, toBase64(rawKey));
  }
  return globalThis.crypto.subtle.importKey(
    "raw",
    rawKey.buffer as ArrayBuffer,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypts and saves team rosters to localStorage using AES-GCM.
 */
export async function saveTeamRosters(
  rosters: TeamRoster[],
  storage: Storage = globalThis.localStorage,
): Promise<void> {
  const key = await getOrCreateRosterKey(storage);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(rosters));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    encoded,
  );
  const payload = JSON.stringify({
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(ciphertext)),
  });
  storage.setItem(ROSTERS_STORAGE_KEY, payload);
}

/**
 * Loads and decrypts team rosters from localStorage.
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
  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
    key,
    data.buffer as ArrayBuffer,
  );
  return JSON.parse(new TextDecoder().decode(decrypted)) as TeamRoster[];
}

/**
 * Validates saved roster recipient addresses on load.
 */
export function validateRosterRecipients(
  recipients: TeamRosterRecipient[],
): { valid: boolean; invalidIndices: number[] } {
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
 * assigning any remainder basis points to the last recipient to match contract dust math.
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
 * Applies an Equal Split across the current recipients, preserving addresses and labels.
 */
export function applyEqualSplit(recipients: SplitRecipient[]): SplitRecipient[] {
  const bpsList = computeEqualSplitBps(recipients.length);
  return recipients.map((recipient, index) => ({
    ...recipient,
    bps: bpsList[index] ?? 0,
  }));
}

/**
 * Applies a fixed-weight preset (e.g. Hackathon Top 3 or Lead + Contributors)
 * to the recipient list, resizing to match the preset's recipient count while
 * preserving existing addresses where available.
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
 * Calculates each recipient's token payout from `totalAmount` using integer-safe
 * basis-point math, assigning any rounding dust to the last recipient.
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
  const totalUnits = Math.round(totalAmount * factor);
  let allocatedUnits = 0;

  return recipients.map((recipient, index) => {
    if (index === recipients.length - 1) {
      const remainingUnits = Math.max(0, totalUnits - allocatedUnits);
      return remainingUnits / factor;
    }
    const units = Math.floor((totalUnits * recipient.bps) / TOTAL_BPS);
    allocatedUnits += units;
    return units / factor;
  });
}


interface SplitPayFormRecipient {
  address: string;
  sharePercent: string;
}

const DEFAULT_TEAMMATES: SplitPayFormRecipient[] = [
  { address: "", sharePercent: "33.34" },
  { address: "", sharePercent: "33.33" },
  { address: "", sharePercent: "33.33" },
];

function equalShares(count: number): string[] {
  if (count <= 0) return [];
  const base = Math.floor(10000 / count);
  const remainder = 10000 - base * count;
  return Array.from({ length: count }, (_, index) =>
    ((index === 0 ? base + remainder : base) / 100).toFixed(2),
  );
}

export function SplitPay() {
  const { userAddress: publicKey, connectorType: walletType, isConnected } = useWeb3();
  const [isPaused, setIsPaused] = useState(false);
  const [checkingPause, setCheckingPause] = useState(true);
  const [totalAmount, setTotalAmount] = useState("100");
  const [recipients, setRecipients] = useState<SplitPayFormRecipient[]>(DEFAULT_TEAMMATES);
  const [csvText, setCsvText] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setCheckingPause(true);
    isPausedContractQuery()
      .then((paused) => {
        if (active) setIsPaused(paused);
      })
      .finally(() => {
        if (active) setCheckingPause(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filledRecipients = useMemo(
    () => recipients.filter((recipient) => recipient.address.trim()),
    [recipients],
  );

  const handleRecipientChange = (index: number, field: keyof SplitPayFormRecipient, value: string) => {
    setRecipients((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    );
  };

  const applyEqualSplit = () => {
    const shares = equalShares(recipients.length);
    setRecipients((prev) => prev.map((item, index) => ({ ...item, sharePercent: shares[index] })));
  };

  const importCsv = () => {
    const parsed = Papa.parse<Record<string, string>>(csvText, {
      header: true,
      skipEmptyLines: true,
    });
    const rows = parsed.data
      .map((row) => ({
        address: (row.address || row.Address || "").trim(),
        sharePercent: (row.share || row.sharePercent || row.Share || "").trim(),
      }))
      .filter((row) => row.address);
    if (rows.length === 0) {
      setErrorMessage("CSV import needs address and share columns.");
      return;
    }
    setRecipients(rows);
    setErrorMessage(null);
  };

  const validateForm = (): string | null => {
    if (isPaused) return "Contract is currently paused for maintenance.";
    if (!isConnected || !publicKey) return "Please connect your Stellar wallet first.";
    const amount = Number(totalAmount);
    if (!Number.isFinite(amount) || amount <= 0) return "Enter a valid positive XLM amount.";
    if (filledRecipients.length === 0) return "Add at least one teammate address.";
    const totalPercent = filledRecipients.reduce(
      (sum, recipient) => sum + Number(recipient.sharePercent),
      0,
    );
    if (Math.abs(totalPercent - 100) > 0.05) return "Recipient shares must total 100%.";
    return null;
  };

  const handleReview = (event: React.FormEvent) => {
    event.preventDefault();
    setTxHash(null);
    const error = validateForm();
    if (error) {
      setErrorMessage(error);
      return;
    }
    setErrorMessage(null);
    setReviewing(true);
  };

  const handleConfirm = async () => {
    const error = validateForm();
    if (error) {
      setErrorMessage(error);
      return;
    }
    const amount = Number(totalAmount);
    const addresses = filledRecipients.map((recipient) => recipient.address.trim());
    const bpsShares = filledRecipients.map((recipient) =>
      Math.round(Number(recipient.sharePercent) * 100),
    );

    setIsSubmitting(true);
    try {
      const res = await executeSplitContractCall(
        publicKey!,
        addresses,
        bpsShares,
        amount,
        walletType ?? "freighter",
      );
      setTxHash(res.txHash);
      setReviewing(false);
    } catch (err) {
      setErrorMessage(decodeSorobanContractError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <div className="flex items-center gap-3">
        <Split className="w-6 h-6 text-indigo-500" />
        <h1 className="text-2xl font-bold">Split Pay</h1>
      </div>

      {isPaused && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-400" />
          <div>
            <p className="font-semibold">Maintenance Mode Active</p>
            <p className="text-sm opacity-90">
              Split Pay is temporarily paused on-chain. Submissions are disabled until the
              protocol resumes.
            </p>
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-red-200 text-sm"
        >
          {errorMessage}
        </div>
      )}

      {txHash && (
        <div
          data-testid="split-pay-receipt"
          className="space-y-2 p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 text-sm"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>Split Pay receipt</span>
          </div>
          <p>Transaction: {txHash}</p>
          <ul>
            {filledRecipients.map((recipient) => (
              <li key={recipient.address}>
                {recipient.address} · {recipient.sharePercent}%
              </li>
            ))}
          </ul>
        </div>
      )}

      {reviewing ? (
        <div data-testid="split-pay-review" className="space-y-4">
          <h2 className="text-lg font-semibold">Review split</h2>
          <p>Total: {totalAmount} XLM</p>
          <ul>
            {filledRecipients.map((recipient) => (
              <li key={recipient.address}>
                {recipient.address} receives {recipient.sharePercent}%
              </li>
            ))}
          </ul>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setReviewing(false)}
              className="px-4 py-2 rounded-lg border border-slate-700"
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50"
            >
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin inline mr-2" />}
              Confirm Split
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleReview} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Total Amount (XLM)</label>
            <input
              type="number"
              min="0"
              step="any"
              value={totalAmount}
              onChange={(e) => setTotalAmount(e.target.value)}
              disabled={isPaused || isSubmitting}
              className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-900"
            />
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={applyEqualSplit}
              className="px-3 py-2 rounded-lg border border-slate-700"
            >
              Equal Split
            </button>
            <button
              type="button"
              onClick={() =>
                setRecipients((prev) => [...prev, { address: "", sharePercent: "0" }])
              }
              className="px-3 py-2 rounded-lg border border-slate-700"
            >
              Add teammate
            </button>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1" htmlFor="split-csv">
              Import CSV
            </label>
            <textarea
              id="split-csv"
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="address,share"
              className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-900"
            />
            <button
              type="button"
              onClick={importCsv}
              className="mt-2 px-3 py-2 rounded-lg border border-slate-700"
            >
              Apply CSV
            </button>
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-medium">Recipients</label>
            {recipients.map((recipient, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-3">
                <input
                  type="text"
                  placeholder="G... Stellar address"
                  value={recipient.address}
                  onChange={(e) => handleRecipientChange(idx, "address", e.target.value)}
                  disabled={isPaused || isSubmitting}
                  className="col-span-2 px-3 py-2 rounded-lg border border-slate-700 bg-slate-900"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  placeholder="Share %"
                  value={recipient.sharePercent}
                  onChange={(e) => handleRecipientChange(idx, "sharePercent", e.target.value)}
                  disabled={isPaused || isSubmitting}
                  className="px-3 py-2 rounded-lg border border-slate-700 bg-slate-900"
                />
              </div>
            ))}
          </div>

          <button
            type="submit"
            disabled={isPaused || checkingPause || isSubmitting}
            className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed font-medium flex items-center justify-center gap-2"
          >
            Review Split
          </button>
        </form>
      )}
    </div>
  );
}

export default SplitPay;
