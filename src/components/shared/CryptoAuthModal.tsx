import React, { useState } from "react";
import {
  ArrowRight,
  FileKey2,
  Fingerprint,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useWeb3 } from "../../hooks/useWeb3";
import { Button } from "../ui/button";
import { PassphraseBackupModal } from "../auth/PassphraseBackupModal";
import { PasskeyVaultBackupModal } from "../auth/PasskeyVaultBackupModal";
import {
  PASSPHRASE_WORD_COUNT,
  deriveKeypairFromPassphrase,
  isBackupVerified,
  loadPassphraseFromVault,
  savePassphraseToVault,
  validatePassphrase,
} from "../../lib/passphraseVault";
import { bindPasskeyToAddress } from "../../lib/passkeySigner";

interface CryptoAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type AuthTab = "passkey" | "recover";

/**
 * End-user cryptographic Sign Up / Log In & Recovery modal.
 * Passkey-only cryptographic authentication with 12-word passphrase backup & recovery.
 */
export const CryptoAuthModal: React.FC<CryptoAuthModalProps> = ({ isOpen, onClose }) => {
  const { connectWallet } = useWeb3();
  const [activeTab, setActiveTab] = useState<AuthTab>("passkey");
  const [accountName, setAccountName] = useState("");
  const [recoveryWords, setRecoveryWords] = useState<string[]>(() =>
    Array.from({ length: PASSPHRASE_WORD_COUNT }, () => ""),
  );
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isVaultRestoreOpen, setIsVaultRestoreOpen] = useState(false);
  const [backupPrompt, setBackupPrompt] = useState<{
    passphrase: string;
    stellarAddress: string;
  } | null>(null);

  if (!isOpen && !backupPrompt && !isVaultRestoreOpen) return null;

  const handlePasskeyAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsConnecting(true);
    try {
      await connectWallet("passkey", accountName.trim() || "StormSale User");
      const entry = await loadPassphraseFromVault();
      if (entry && !isBackupVerified(entry.stellarAddress)) {
        setBackupPrompt({
          passphrase: entry.passphrase,
          stellarAddress: entry.stellarAddress,
        });
        return;
      }
      onClose();
    } catch (err) {
      if (err instanceof Error && err.name === "PasskeyUnsupportedError") {
        setActiveTab("recover");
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

  const handleWordChange = (index: number, rawValue: string) => {
    const tokens = rawValue.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length > 1) {
      setRecoveryWords((prev) => {
        const next = [...prev];
        for (let i = 0; i < PASSPHRASE_WORD_COUNT; i++) {
          if (i >= index && tokens[i - index]) {
            next[i] = tokens[i - index];
          } else if (tokens.length === PASSPHRASE_WORD_COUNT) {
            next[i] = tokens[i];
          }
        }
        return next;
      });
      return;
    }

    setRecoveryWords((prev) => {
      const next = [...prev];
      next[index] = rawValue.toLowerCase();
      return next;
    });
  };

  const handleRecoverWithPassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const phrase = recoveryWords.join(" ");
    const validation = validatePassphrase(phrase);
    if (!validation.valid) {
      setError(validation.error || "Please enter a valid 12-word recovery passphrase.");
      return;
    }

    setIsConnecting(true);
    try {
      const keypair = await deriveKeypairFromPassphrase(phrase);
      const recoveredAddress = keypair.publicKey();
      await bindPasskeyToAddress(recoveredAddress, "Recovered Passkey", "Recovered Device Passkey");
      await savePassphraseToVault(phrase, recoveredAddress, true);
      await connectWallet("passkey", recoveredAddress);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to recover account from passphrase. Please verify all 12 words.",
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

  if (isVaultRestoreOpen) {
    return (
      <PasskeyVaultBackupModal
        isOpen={true}
        initialMode="restore"
        allowExport={false}
        onClose={() => setIsVaultRestoreOpen(false)}
        onRestored={async (result) => {
          await connectWallet("passkey", result.primaryAddress);
          setIsVaultRestoreOpen(false);
          onClose();
        }}
      />
    );
  }

  if (backupPrompt) {
    return (
      <PassphraseBackupModal
        isOpen={true}
        passphrase={backupPrompt.passphrase}
        stellarAddress={backupPrompt.stellarAddress}
        onVerified={() => {
          setBackupPrompt(null);
          onClose();
        }}
        onRemindLater={() => {
          setBackupPrompt(null);
          onClose();
        }}
        onClose={() => {
          setBackupPrompt(null);
          onClose();
        }}
      />
    );
  }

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
              <span>Passkey-Only Cryptographic Account</span>
            </div>
            <h2
              id="crypto-auth-title"
              className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white tracking-tight mt-1"
            >
              {activeTab === "passkey" ? "Sign Up or Log In" : "Recover with Passphrase"}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
              {activeTab === "passkey"
                ? "No browser extensions required. Your key is secured on your device."
                : "Enter or paste your 12-word passphrase to restore your Stellar identity and bind a new device Passkey."}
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

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="px-6 pt-4 grid grid-cols-2 gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "passkey"}
            onClick={() => {
              setError(null);
              setActiveTab("passkey");
            }}
            className={`h-9 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
              activeTab === "passkey"
                ? "bg-indigo-600 text-white shadow-sm"
                : "bg-slate-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
            }`}
          >
            <Fingerprint className="w-3.5 h-3.5" />
            <span>Passkey Sign In</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "recover"}
            onClick={() => {
              setError(null);
              setActiveTab("recover");
            }}
            className={`h-9 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
              activeTab === "recover"
                ? "bg-indigo-600 text-white shadow-sm"
                : "bg-slate-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Recover with Passphrase</span>
          </button>
        </div>

        <div className="p-6 space-y-4">
          {activeTab === "passkey" ? (
            <>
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
            </>
          ) : (
            <form onSubmit={handleRecoverWithPassphrase} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {recoveryWords.map((word, index) => (
                  <div key={index}>
                    <label htmlFor={`recover-word-${index}`} className="sr-only">
                      Word {index + 1}
                    </label>
                    <input
                      id={`recover-word-${index}`}
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={word}
                      onChange={(e) => handleWordChange(index, e.target.value)}
                      placeholder={`${index + 1}. word`}
                      aria-label={`Word ${index + 1}`}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-mono text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                ))}
              </div>

              <Button
                type="submit"
                disabled={isConnecting}
                className="w-full h-11 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-bold text-sm shadow-lg shadow-indigo-500/20 flex items-center justify-center gap-2 border-0"
              >
                <Fingerprint className="w-4 h-4" />
                <span>
                  {isConnecting
                    ? "Restoring & Binding Passkey..."
                    : "Restore Identity & Bind Passkey"}
                </span>
              </Button>

              <Button
                type="button"
                variant="outline"
                data-testid="open-vault-restore-btn"
                onClick={() => {
                  setError(null);
                  setIsVaultRestoreOpen(true);
                }}
                className="w-full h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <FileKey2 className="w-3.5 h-3.5" />
                <span>Restore Encrypted Backup (.stormkey.json)</span>
              </Button>
            </form>
          )}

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
          <span className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
            WebAuthn Passkey Auth
          </span>
        </div>
      </div>
    </div>
  );
};
