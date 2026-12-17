import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import {
  bindPasskeyToAddress,
  getPasskeysForAddress,
  verifyPasskeyBiometric,
  type PasskeyCredentialRecord,
} from "../../lib/passkeySigner";
import {
  isBackupVerified,
  loadPassphraseFromVault,
} from "../../lib/passphraseVault";

export interface SecuritySettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  stellarAddress: string;
  onOpenBackupModal?: (passphrase: string) => void;
}

const REVEAL_TIMEOUT_SECONDS = 30;

export const SecuritySettingsModal: React.FC<SecuritySettingsModalProps> = ({
  isOpen,
  onClose,
  stellarAddress,
  onOpenBackupModal,
}) => {
  const [passkeys, setPasskeys] = useState<PasskeyCredentialRecord[]>([]);
  const [backupVerified, setBackupVerified] = useState(() => isBackupVerified(stellarAddress));
  const [revealedPassphrase, setRevealedPassphrase] = useState<string | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(0);
  const [newDeviceLabel, setNewDeviceLabel] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const countdownRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen || !stellarAddress) return;
    setError(null);
    setStatusMessage(null);
    setRevealedPassphrase(null);
    setSecondsRemaining(0);
    setBackupVerified(isBackupVerified(stellarAddress));
    void getPasskeysForAddress(stellarAddress).then(setPasskeys);
  }, [isOpen, stellarAddress]);

  useEffect(() => {
    if (!revealedPassphrase || secondsRemaining <= 0) return;
    countdownRef.current = window.setTimeout(() => {
      setSecondsRemaining((prev) => {
        if (prev <= 1) {
          setRevealedPassphrase(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      if (countdownRef.current !== null) {
        window.clearTimeout(countdownRef.current);
      }
    };
  }, [revealedPassphrase, secondsRemaining]);

  if (!isOpen) return null;

  const handleRevealPassphrase = async () => {
    setError(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const verified = await verifyPasskeyBiometric(stellarAddress);
      if (!verified) {
        setError("Biometric Passkey verification failed.");
        return;
      }
      const entry = await loadPassphraseFromVault(stellarAddress);
      if (!entry?.passphrase) {
        setError("No encrypted passphrase found in this device vault.");
        return;
      }
      setRevealedPassphrase(entry.passphrase);
      setSecondsRemaining(REVEAL_TIMEOUT_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify Passkey biometrics.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddBackupPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const label = newDeviceLabel.trim() || "Secondary Security Key";
      const record = await bindPasskeyToAddress(stellarAddress, "StormSale User", label);
      setPasskeys((prev) => [...prev, record]);
      setNewDeviceLabel("");
      setStatusMessage(`Added "${label}" Passkey to your Stellar identity.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register secondary Passkey.");
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartBackupVerification = async () => {
    const entry = await loadPassphraseFromVault(stellarAddress);
    if (entry?.passphrase && onOpenBackupModal) {
      onClose();
      onOpenBackupModal(entry.passphrase);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-settings-title"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md transition-opacity"
        onClick={onClose}
      />

      <div className="relative w-full max-w-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden z-10 my-auto">
        <div className="p-6 pb-4 flex items-start justify-between border-b border-slate-100 dark:border-zinc-800">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Security &amp; Recovery</span>
            </div>
            <h2
              id="security-settings-title"
              className="text-xl font-black text-zinc-900 dark:text-white tracking-tight mt-1"
            >
              Passkeys &amp; Backup Passphrase
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-1 truncate">
              {stellarAddress}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security settings"
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Backup Status Section */}
          <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                  12-Word Backup Passphrase
                </h3>
              </div>
              {backupVerified ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" />
                  Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  <ShieldAlert className="w-3 h-3" />
                  Not Verified
                </span>
              )}
            </div>

            {revealedPassphrase ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                  <span data-testid="reveal-countdown">
                    Auto-hides in {secondsRemaining}s
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRevealedPassphrase(null);
                      setSecondsRemaining(0);
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    Hide now
                  </button>
                </div>
                <div
                  data-testid="revealed-passphrase-box"
                  className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 font-mono text-xs text-zinc-900 dark:text-zinc-100 leading-relaxed"
                >
                  {revealedPassphrase}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void handleRevealPassphrase()}
                  className="h-9 rounded-xl border-slate-200 dark:border-zinc-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Reveal Passphrase (Biometric Check)</span>
                </Button>
                {!backupVerified && onOpenBackupModal && (
                  <Button
                    type="button"
                    onClick={() => void handleStartBackupVerification()}
                    className="h-9 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold border-0"
                  >
                    Verify Backup Now
                  </Button>
                )}
              </div>
            )}
          </section>

          {/* Linked Device Passkeys Section */}
          <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Fingerprint className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                Registered Device Passkeys ({passkeys.length})
              </h3>
            </div>

            {passkeys.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No device passkeys found in local vault for this account.
              </p>
            ) : (
              <ul className="space-y-2">
                {passkeys.map((pk) => (
                  <li
                    key={pk.credentialId}
                    className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {pk.deviceLabel || pk.userName || "Device Passkey"}
                      </p>
                      <p className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        ID: {pk.credentialId.slice(0, 14)}…
                      </p>
                    </div>
                    <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                      Active
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={handleAddBackupPasskey} className="flex gap-2 pt-1">
              <input
                type="text"
                value={newDeviceLabel}
                onChange={(e) => setNewDeviceLabel(e.target.value)}
                placeholder="e.g. YubiKey 5C or iPhone"
                aria-label="Backup passkey device label"
                className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <Button
                type="submit"
                disabled={isBusy}
                className="h-9 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold border-0 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Backup Passkey</span>
              </Button>
            </form>
          </section>

          {statusMessage && (
            <p
              role="status"
              className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3"
            >
              {statusMessage}
            </p>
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
      </div>
    </div>
  );
};

