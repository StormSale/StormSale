import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import {
  markBackupVerified,
  normalizePassphrase,
  pickVerificationIndices,
} from "../../lib/passphraseVault";

export interface PassphraseBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  passphrase: string;
  stellarAddress: string;
  onVerified?: () => void;
  onRemindLater?: () => void;
}

export const PassphraseBackupModal: React.FC<PassphraseBackupModalProps> = ({
  isOpen,
  onClose,
  passphrase,
  stellarAddress,
  onVerified,
  onRemindLater,
}) => {
  const words = useMemo(() => {
    const normalized = normalizePassphrase(passphrase);
    return Array.isArray(normalized) ? normalized : String(normalized).split(" ").filter(Boolean);
  }, [passphrase]);
  const [isRevealed, setIsRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [step, setStep] = useState<"display" | "verify">("display");
  const [checkIndices, setCheckIndices] = useState<number[]>(() => pickVerificationIndices(12, 3));
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const clipboardTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStep("display");
    setIsRevealed(false);
    setCopied(false);
    setVerifyError(null);
    setAnswers({});
    setCheckIndices(pickVerificationIndices(Math.max(words.length, 12), 3));
  }, [isOpen, passphrase, words.length]);

  useEffect(() => {
    return () => {
      if (clipboardTimerRef.current !== null) {
        window.clearTimeout(clipboardTimerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(passphrase);
      setCopied(true);
      if (clipboardTimerRef.current !== null) {
        window.clearTimeout(clipboardTimerRef.current);
      }
      clipboardTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        void navigator.clipboard?.writeText("").catch(() => {});
      }, 30000);
    } catch {
      setVerifyError("Clipboard access is unavailable. Please write down the 12 words manually.");
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyError(null);

    for (const idx of checkIndices) {
      const entered = (answers[idx] || "").trim().toLowerCase();
      const expected = (words[idx] || "").trim().toLowerCase();
      if (!entered || entered !== expected) {
        setVerifyError(`Word #${idx + 1} does not match your backup passphrase. Please check and try again.`);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      await markBackupVerified(stellarAddress);
      onVerified?.();
      onClose();
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Could not save verification status.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemindLater = () => {
    onRemindLater?.();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="passphrase-backup-title"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md transition-opacity"
        onClick={handleRemindLater}
      />

      <div className="relative w-full max-w-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden z-10 my-auto">
        <div className="p-6 pb-4 flex items-start justify-between border-b border-slate-100 dark:border-zinc-800">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Passphrase Backup Onboarding</span>
            </div>
            <h2
              id="passphrase-backup-title"
              className="text-xl font-black text-zinc-900 dark:text-white tracking-tight mt-1"
            >
              {step === "display" ? "Save Your 12-Word Passphrase" : "Verify 3 Words to Confirm"}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
              {step === "display"
                ? "Store these 12 words offline. They restore your Stellar identity if you lose this device."
                : "Enter the requested word positions to confirm your backup before handling funds."}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRemindLater}
            aria-label="Close passphrase backup dialog"
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {step === "display" ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsRevealed((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {isRevealed ? (
                    <>
                      <EyeOff className="w-4 h-4" />
                      <span>Hide passphrase</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-4 h-4" />
                      <span>Click to reveal passphrase</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-700 transition-colors"
                >
                  {copied ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Copied! Auto-clears in 30s</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy 12 words</span>
                    </>
                  )}
                </button>
              </div>

              <div
                data-testid="passphrase-word-grid"
                className={`grid grid-cols-3 gap-2.5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-4 transition-all ${
                  isRevealed ? "" : "blur-sm select-none"
                }`}
                aria-label="12-word backup passphrase grid"
              >
                {words.map((word, idx) => (
                  <div
                    key={`${idx}-${word}`}
                    className="flex items-center gap-2 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-2 text-xs font-mono"
                  >
                    <span className="text-zinc-400 dark:text-zinc-500 w-5 text-right shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {word}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Never share these 12 words. Anyone with this passphrase can derive and control your
                  Stellar account.
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <Button
                  type="button"
                  onClick={() => {
                    setVerifyError(null);
                    setStep("verify");
                  }}
                  className="flex-1 h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm border-0"
                >
                  I&apos;ve Saved It — Verify 3 Words
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleRemindLater}
                  className="h-11 rounded-xl border-slate-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 font-semibold text-sm"
                >
                  Remind me later
                </Button>
              </div>
            </>
          ) : (
            <form onSubmit={handleVerifySubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {checkIndices.map((wordIndex) => (
                  <div key={wordIndex}>
                    <label
                      htmlFor={`verify-word-${wordIndex}`}
                      className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                    >
                      Word #{wordIndex + 1}
                    </label>
                    <input
                      id={`verify-word-${wordIndex}`}
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={answers[wordIndex] || ""}
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [wordIndex]: e.target.value }))
                      }
                      placeholder={`Word #${wordIndex + 1}`}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm font-mono text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                ))}
              </div>

              {verifyError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-xl p-3"
                >
                  {verifyError}
                </p>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5">
                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm border-0 flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{isSubmitting ? "Verifying..." : "Confirm Backup"}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStep("display")}
                  className="h-11 rounded-xl border-slate-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 font-semibold text-sm"
                >
                  Back to Passphrase
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

