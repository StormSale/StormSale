import React, { useState } from "react";
import { Fingerprint, KeyRound, ShieldCheck, Sparkles, X, ArrowRight } from "lucide-react";
import { useWeb3 } from "../../hooks/useWeb3";
import { Button } from "../ui/button";

interface CryptoAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * End-user cryptographic Sign Up / Log In modal.
 * Uses WebAuthn Passkeys (with encrypted local key vault) or instant Testnet demo access,
 * deferring external wallet connections to an optional link for advanced users.
 */
export const CryptoAuthModal: React.FC<CryptoAuthModalProps> = ({ isOpen, onClose }) => {
  const { connectWallet } = useWeb3();
  const [accountName, setAccountName] = useState("");
  const [passphraseInput, setPassphraseInput] = useState("");
  const [showPassphraseUnlock, setShowPassphraseUnlock] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePasskeyAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsConnecting(true);
    try {
      await connectWallet("passkey", accountName.trim() || "StormSale User");
      onClose();
    } catch (err) {
      if (err instanceof Error && err.name === "PasskeyUnsupportedError") {
        setShowPassphraseUnlock(true);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Passkey authentication was cancelled. You can unlock with your Recovery Passphrase or try the Instant Demo Account below.",
        );
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handlePassphraseAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsConnecting(true);
    try {
      await connectWallet("passphrase", passphraseInput.trim());
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not unlock with that recovery passphrase.",
      );
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDemoStart = async () => {
    setError(null);
    setIsConnecting(true);
    try {
      await connectWallet("demo");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start demo session.");
    } finally {
      setIsConnecting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crypto-auth-title"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md transition-opacity"
        onClick={onClose}
      />

      <div className="relative w-full max-w-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden z-10 my-auto">
        <div className="p-6 pb-4 flex items-start justify-between border-b border-slate-100 dark:border-zinc-800/80">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Passwordless Cryptographic Account</span>
            </div>
            <h2
              id="crypto-auth-title"
              className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white tracking-tight mt-1"
            >
              Sign Up or Log In
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
              No browser extensions or seed phrases required. Your key is secured on your device.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {!showPassphraseUnlock ? (
            <form onSubmit={handlePasskeyAuth} className="space-y-3">
              <div>
                <label
                  htmlFor="crypto-auth-name"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Your Name or Email (optional)
                </label>
                <input
                  id="crypto-auth-name"
                  type="text"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="e.g. alex@brand.com"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <Button
                type="submit"
                disabled={isConnecting}
                className="w-full h-12 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-bold text-sm shadow-lg shadow-indigo-500/20 flex items-center justify-center gap-2 border-0"
              >
                <Fingerprint className="w-4 h-4" />
                <span>{isConnecting ? "Verifying..." : "Continue with Passkey"}</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </form>
          ) : (
            <form onSubmit={handlePassphraseAuth} className="space-y-3">
              <div>
                <label
                  htmlFor="crypto-auth-passphrase"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  12-Word Recovery Passphrase
                </label>
                <textarea
                  id="crypto-auth-passphrase"
                  rows={3}
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  placeholder="Enter your 12-word recovery passphrase..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <Button
                type="submit"
                disabled={isConnecting || !passphraseInput.trim()}
                className="w-full h-12 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-bold text-sm shadow-lg shadow-indigo-500/20 flex items-center justify-center gap-2 border-0"
              >
                <KeyRound className="w-4 h-4" />
                <span>{isConnecting ? "Unlocking..." : "Unlock with Passphrase"}</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </form>
          )}

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200 dark:border-zinc-800" />
            <span className="shrink-0 px-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              or test immediately
            </span>
            <div className="flex-grow border-t border-slate-200 dark:border-zinc-800" />
          </div>

          <Button
            type="button"
            variant="outline"
            disabled={isConnecting}
            onClick={handleDemoStart}
            className="w-full h-11 rounded-xl border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold text-sm flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4 text-emerald-500" />
            <span>Try Instant Demo Account</span>
          </Button>

          {error && (
            <p
              role="alert"
              className="text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-xl p-3"
            >
              {error}
            </p>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-50 dark:bg-zinc-950/60 border-t border-slate-100 dark:border-zinc-800/80 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>End-to-end encrypted</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowPassphraseUnlock((prev) => !prev);
            }}
            className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {showPassphraseUnlock ? "Use Passkey instead" : "Use Recovery Passphrase"}
          </button>
        </div>
      </div>
    </div>
  );
};
