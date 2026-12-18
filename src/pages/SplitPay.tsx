import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Split } from "lucide-react";
import { useWeb3 } from "../context/Web3Context";
import {
  decodeSorobanContractError,
  executeSplitContractCall,
  isPausedContractQuery,
} from "../lib/stellar";

interface SplitRecipient {
  address: string;
  sharePercent: string;
}

export default function SplitPay() {
  const { userAddress: publicKey, connectorType: walletType, isConnected } = useWeb3();
  const [isPaused, setIsPaused] = useState(false);
  const [checkingPause, setCheckingPause] = useState(true);
  const [totalAmount, setTotalAmount] = useState("100");
  const [recipients, setRecipients] = useState<SplitRecipient[]>([
    { address: "", sharePercent: "50" },
    { address: "", sharePercent: "50" },
  ]);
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

  const handleRecipientChange = (index: number, field: keyof SplitRecipient, value: string) => {
    setRecipients((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setTxHash(null);

    if (isPaused) {
      setErrorMessage("Contract is currently paused for maintenance.");
      return;
    }

    if (!isConnected || !publicKey) {
      setErrorMessage("Please connect your Stellar wallet first.");
      return;
    }

    const amount = Number(totalAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setErrorMessage("Enter a valid positive XLM amount.");
      return;
    }

    const addresses = recipients.map((r) => r.address.trim()).filter(Boolean);
    const bpsShares = recipients
      .filter((r) => r.address.trim())
      .map((r) => Math.round(Number(r.sharePercent) * 100));

    setIsSubmitting(true);
    try {
      const res = await (executeSplitContractCall as (...args: unknown[]) => Promise<{ txHash: string }>)(
        publicKey,
        addresses,
        bpsShares,
        amount,
        walletType,
      );
      setTxHash(res.txHash);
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
        <div className="flex items-center gap-2 p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 text-sm">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span>Split executed: {txHash}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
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
          {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
          Execute Split
        </button>
      </form>
    </div>
  );
}
