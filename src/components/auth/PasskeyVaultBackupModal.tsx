import React, { useState } from "react";
import { CheckCircle2, Download, FileKey2, Lock, ShieldAlert, Upload, X } from "lucide-react";
import { Button } from "../ui/button";
import {
  PASSKEY_BACKUP_EXTENSION,
  PASSKEY_BACKUP_MIN_PASSWORD_LENGTH,
  downloadPasskeyBackupFile,
  exportEncryptedPasskeyVault,
  importEncryptedPasskeyVault,
  type PasskeyVaultRestoreResult,
} from "../../lib/passkeySigner";

export interface PasskeyVaultBackupModalProps {
  isOpen: boolean;
  initialMode?: "export" | "restore";
  allowExport?: boolean;
  onClose: () => void;
  onRestored?: (result: PasskeyVaultRestoreResult) => void | Promise<void>;
}

export const PasskeyVaultBackupModal: React.FC<PasskeyVaultBackupModalProps> = ({
  isOpen,
  initialMode = "export",
  allowExport = true,
  onClose,
  onRestored,
}) => {
  const [mode, setMode] = useState<"export" | "restore">(allowExport ? initialMode : "restore");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [backupFileContent, setBackupFileContent] = useState<string>("");
  const [backupFileName, setBackupFileName] = useState<string>("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const resetMessages = () => {
    setError(null);
    setSuccessMessage(null);
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    resetMessages();
    const file = event.target.files?.[0];
    if (!file) {
      setBackupFileContent("");
      setBackupFileName("");
      return;
    }
    try {
      const text = await file.text();
      setBackupFileContent(text);
      setBackupFileName(file.name);
    } catch {
      setError("Could not read the selected backup file.");
    }
  };

  const handleExport = async (event: React.FormEvent) => {
    event.preventDefault();
    resetMessages();

    if (password.trim().length < PASSKEY_BACKUP_MIN_PASSWORD_LENGTH) {
      setError(
        `Please enter a passphrase of at least ${PASSKEY_BACKUP_MIN_PASSWORD_LENGTH} characters.`,
      );
      return;
    }
    if (password !== confirmPassword) {
      setError("Passphrases do not match.");
      return;
    }

    setIsProcessing(true);
    try {
      const backup = await exportEncryptedPasskeyVault(password);
      const fileName = downloadPasskeyBackupFile(backup);
      setPassword("");
      setConfirmPassword("");
      setSuccessMessage(
        `Encrypted backup saved as ${fileName} (${backup.recordCount} credential${backup.recordCount === 1 ? "" : "s"}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export Passkey vault backup.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRestore = async (event: React.FormEvent) => {
    event.preventDefault();
    resetMessages();

    if (!backupFileContent.trim()) {
      setError(`Please select a ${PASSKEY_BACKUP_EXTENSION} backup file.`);
      return;
    }
    if (!password.trim()) {
      setError("Please enter the passphrase used to encrypt this backup.");
      return;
    }

    setIsProcessing(true);
    try {
      const result = await importEncryptedPasskeyVault(backupFileContent, password);
      setPassword("");
      setSuccessMessage(
        `Restored Passkey vault for ${result.primaryAddress.slice(0, 6)}...${result.primaryAddress.slice(-4)}.`,
      );
      await onRestored?.(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to decrypt Passkey vault backup.");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-backup-modal-title"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md transition-opacity"
        onClick={onClose}
      />

      <div className="relative w-full max-w-md bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden z-10 my-auto">
        <div className="p-6 pb-4 flex items-start justify-between border-b border-slate-100 dark:border-zinc-800/80">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <FileKey2 className="w-3.5 h-3.5" />
              <span>Encrypted Vault Backup ({PASSKEY_BACKUP_EXTENSION})</span>
            </div>
            <h2
              id="vault-backup-modal-title"
              className="text-xl font-black text-zinc-900 dark:text-white tracking-tight mt-1"
            >
              {mode === "export" ? "Export Encrypted Vault" : "Restore Encrypted Vault"}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              {mode === "export"
                ? "Protect your Passkey credentials with AES-256-GCM encryption for cross-browser recovery."
                : "Import a .stormkey.json backup file to verify its checksum and restore your Stellar address."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close vault backup dialog"
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {allowExport && (
          <div
            role="tablist"
            aria-label="Vault backup action"
            className="px-6 pt-4 grid grid-cols-2 gap-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "export"}
              onClick={() => {
                resetMessages();
                setMode("export");
              }}
              className={`h-9 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                mode === "export"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Backup</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "restore"}
              onClick={() => {
                resetMessages();
                setMode("restore");
              }}
              className={`h-9 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                mode === "restore"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Restore Backup</span>
            </button>
          </div>
        )}

        <div className="p-6 space-y-4">
          {mode === "export" ? (
            <form onSubmit={handleExport} className="space-y-3">
              <div>
                <label
                  htmlFor="vault-export-password"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Backup Encryption Passphrase
                </label>
                <input
                  id="vault-export-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="vault-export-confirm"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Confirm Passphrase
                </label>
                <input
                  id="vault-export-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter backup passphrase"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <Button
                type="submit"
                disabled={isProcessing}
                className="w-full h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                <span>{isProcessing ? "Encrypting..." : "Download .stormkey.json"}</span>
              </Button>
            </form>
          ) : (
            <form onSubmit={handleRestore} className="space-y-3">
              <div>
                <label
                  htmlFor="vault-restore-file"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Select {PASSKEY_BACKUP_EXTENSION} File
                </label>
                <input
                  id="vault-restore-file"
                  type="file"
                  accept=".json,.stormkey.json,application/json"
                  onChange={(e) => void handleFileChange(e)}
                  className="w-full text-xs text-zinc-600 dark:text-zinc-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 dark:file:bg-indigo-950 dark:file:text-indigo-300"
                />
                {backupFileName && (
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                    Loaded: {backupFileName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="vault-restore-password"
                  className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5"
                >
                  Backup Decryption Passphrase
                </label>
                <input
                  id="vault-restore-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter backup passphrase"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <Button
                type="submit"
                disabled={isProcessing}
                className="w-full h-11 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />
                <span>{isProcessing ? "Verifying & Decrypting..." : "Verify & Restore Vault"}</span>
              </Button>
            </form>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-xl p-3"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-start gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-3"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
