import React, { useEffect, useMemo, useState } from "react";
import Papa from "papaparse";
import { AlertTriangle, CheckCircle2, Loader2, Split } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  decodeSorobanContractError,
  executeSplitContractCall,
  isPausedContractQuery,
} from "../lib/stellar";

// Split Pay helpers (presets, bps math, federation, encrypted rosters)
// live in ../lib/splitPay; re-exported here for existing imports/tests.
export {
  ROSTERS_STORAGE_KEY,
  SPLIT_PRESETS,
  TOTAL_BPS,
  applyEqualSplit,
  applySplitPreset,
  buildExecuteSplitPayload,
  calculateTokenPayouts,
  computeEqualSplitBps,
  loadTeamRosters,
  resolveSplitRecipientInput,
  saveTeamRosters,
  validateRosterRecipients,
} from "../lib/splitPay";
export type {
  SplitPreset,
  SplitRecipient,
  TeamRoster,
  TeamRosterRecipient,
} from "../lib/splitPay";

/** Editable form row (percent-based); converted to bps on submit. */
interface SplitPayRow {
  address: string;
  sharePercent: string;
}

export const DEFAULT_TEAMMATES: SplitPayRow[] = [
  { address: "", sharePercent: "33.34" },
  { address: "", sharePercent: "33.33" },
  { address: "", sharePercent: "33.33" },
];

export function equalShares(count: number): string[] {
  if (count <= 0) return [];
  const base = Math.floor(10000 / count);
  const remainder = 10000 - base * count;
  return Array.from({ length: count }, (_, index) =>
    ((index === 0 ? base + remainder : base) / 100).toFixed(2),
  );
}

// Named export for upstream tests/imports; default export below for
// App.tsx's lazy route (m.default). Keep both.
export function SplitPay() {
  const { userAddress: publicKey, connectorType, isConnected, isContractPaused } = useWeb3();
  const walletType = connectorType ?? "freighter";
  const [queriedPaused, setQueriedPaused] = useState(false);
  const isPaused = Boolean(isContractPaused) || queriedPaused;
  const [checkingPause, setCheckingPause] = useState(true);
  const [totalAmount, setTotalAmount] = useState("100");
  const [recipients, setRecipients] = useState<SplitPayRow[]>(DEFAULT_TEAMMATES);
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
        if (active) setQueriedPaused(paused);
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

  const handleRecipientChange = (index: number, field: keyof SplitPayRow, value: string) => {
    setRecipients((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    );
  };

  const handleEqualSplit = () => {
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
              onClick={handleEqualSplit}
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
