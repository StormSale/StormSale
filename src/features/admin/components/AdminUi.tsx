import React, { useEffect, useId, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Fingerprint,
  Loader2,
  Lock,
  X,
} from "lucide-react";
import { Button } from "../../../components/ui/button";
import { explorerTxUrl, type ContractActionResult } from "../api/contractActions";
import type { AdminAccess } from "../hooks/useAdminAccess";

export const shortAddress = (value: string | null | undefined, head = 6, tail = 4) =>
  !value
    ? "—"
    : value.length <= head + tail + 1
      ? value
      : `${value.slice(0, head)}…${value.slice(-tail)}`;

export const isStellarAccount = (value: string) => /^G[A-Z2-7]{55}$/.test(value.trim());

export function Address({
  value,
  className = "",
}: {
  value: string | null | undefined;
  className?: string;
}) {
  return (
    <span title={value ?? undefined} className={`font-mono ${className}`}>
      {shortAddress(value)}
    </span>
  );
}

export function SectionCard({
  title,
  description,
  icon: Icon,
  requirement,
  actions,
  children,
  tone = "default",
}: {
  title: string;
  description?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  requirement?: "on-chain" | "backend";
  actions?: React.ReactNode;
  children: React.ReactNode;
  tone?: "default" | "danger";
}) {
  return (
    <section
      className={`rounded-2xl border bg-white dark:bg-zinc-900 shadow-sm ${
        tone === "danger"
          ? "border-rose-300 dark:border-rose-900/70"
          : "border-slate-200 dark:border-zinc-800"
      }`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 px-5 py-4">
        <div className="flex items-start gap-3 min-w-0">
          {Icon && (
            <span
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                tone === "danger"
                  ? "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400"
                  : "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400"
              }`}
            >
              <Icon className="h-4.5 w-4.5" />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-zinc-900 dark:text-white">{title}</h2>
              {requirement && (
                <span className="rounded-full border border-slate-200 dark:border-zinc-700 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  {requirement === "on-chain" ? "Signed on-chain" : "Backend"}
                </span>
              )}
            </div>
            {description && (
              <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </header>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "good" | "warn" | "bad";
}) {
  const toneClass = {
    default: "text-zinc-900 dark:text-white",
    good: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    bad: "text-rose-600 dark:text-rose-400",
  }[tone];
  return (
    <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40 px-4 py-3">
      <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className={`mt-1 text-2xl font-black tabular-nums ${toneClass}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{hint}</div>}
    </div>
  );
}

export function Notice({
  tone,
  children,
  title,
}: {
  tone: "info" | "warn" | "error" | "success";
  title?: string;
  children: React.ReactNode;
}) {
  const styles = {
    info: "border-indigo-200 bg-indigo-50 text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200",
    warn: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200",
    error:
      "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200",
    success:
      "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200",
  }[tone];
  const Icon = tone === "success" ? CheckCircle2 : AlertTriangle;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${styles}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">
        {title && <div className="font-semibold">{title}</div>}
        <div className="break-words">{children}</div>
      </div>
    </div>
  );
}

export function TxResult({ result }: { result: ContractActionResult }) {
  return (
    <Notice tone="success" title="Confirmed on-chain">
      <a
        href={explorerTxUrl(result.txHash)}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 font-mono text-xs underline"
      >
        {shortAddress(result.txHash, 10, 8)} <ExternalLink className="h-3 w-3" />
      </a>
      {!result.audited && (
        <div className="mt-1 text-xs opacity-80">
          Not written to the backend audit log (no backend session). The transaction is still public
          on-chain.
        </div>
      )}
    </Notice>
  );
}

/** Shown in place of backend-powered content until the admin has a passkey session. */
export function BackendGate({
  access,
  children,
}: {
  access: AdminAccess;
  children: React.ReactNode;
}) {
  const { backend } = access;
  if (!backend.configured) {
    return (
      <Notice tone="warn" title="Backend not configured">
        Set <code className="font-mono">VITE_API_URL</code> to enable users, moderation, operations
        and the audit log.
      </Notice>
    );
  }
  if (!backend.session) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 p-4">
        <div className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
          <Fingerprint className="h-4 w-4 text-indigo-500" />
          Verify with your passkey to load platform data from the StormSale backend.
        </div>
        <Button size="sm" onClick={() => void backend.signIn()} disabled={backend.isSigningIn}>
          {backend.isSigningIn ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Fingerprint className="mr-2 h-4 w-4" />
          )}
          Verify with passkey
        </Button>
        {backend.error && <Notice tone="error">{backend.error}</Notice>}
      </div>
    );
  }
  if (!backend.session.isAdmin) {
    return (
      <Notice tone="warn" title="Not a backend admin">
        The backend does not recognise this account as a platform admin. Platform admins hold the
        contract's Admin role or are listed in the backend's{" "}
        <code className="font-mono">ADMIN_ADDRESSES</code>.
      </Notice>
    );
  }
  return <>{children}</>;
}

/** Shown in place of contract controls when the account is not the on-chain Admin. */
export function ChainGate({
  access,
  children,
}: {
  access: AdminAccess;
  children: React.ReactNode;
}) {
  if (access.isSandbox) {
    return <Notice tone="info">Contract actions are disabled for the demo account.</Notice>;
  }
  if (!access.contractConfigured) {
    return (
      <Notice tone="warn" title="Contract not configured">
        Set <code className="font-mono">VITE_STORMSALE_CONTRACT_ID</code> to enable contract
        controls.
      </Notice>
    );
  }
  if (!access.isOnChainAdmin) {
    return (
      <Notice tone="warn" title="Requires the on-chain Admin role">
        This account's contract role is <strong>{access.onChainRole ?? "unknown"}</strong>. The
        contract rejects these actions from anyone but an Admin.
      </Notice>
    );
  }
  return <>{children}</>;
}

/**
 * Confirmation for consequential actions: shows what will happen, optionally
 * requires typing a phrase, and collects a reason for the audit log.
 */
export function ConfirmActionDialog({
  open,
  title,
  consequences,
  confirmLabel,
  confirmPhrase,
  danger = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  consequences: React.ReactNode[];
  confirmLabel: string;
  confirmPhrase?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      setTyped("");
      setReason("");
      setError(null);
    }
  }, [open]);

  if (!open) return null;
  const phraseOk = !confirmPhrase || typed.trim() === confirmPhrase;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={busy ? undefined : onCancel}
      />
      <div className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                danger
                  ? "bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400"
                  : "bg-indigo-100 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400"
              }`}
            >
              {danger ? (
                <AlertTriangle className="h-4.5 w-4.5" />
              ) : (
                <Lock className="h-4.5 w-4.5" />
              )}
            </span>
            <h3 id={titleId} className="text-base font-bold text-zinc-900 dark:text-white">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-slate-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="mt-4 space-y-1.5 text-sm text-zinc-600 dark:text-zinc-300">
          {consequences.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-zinc-400" />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        <label className="mt-4 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
          Reason (saved to the audit log)
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            className="mt-1 w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            placeholder="e.g. Suspected exploit on campaign #12"
          />
        </label>

        {confirmPhrase && (
          <label className="mt-3 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Type <span className="font-mono text-rose-600 dark:text-rose-400">{confirmPhrase}</span>{" "}
            to confirm
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-label={`Type ${confirmPhrase} to confirm`}
              className="mt-1 w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </label>
        )}

        {error && (
          <div className="mt-3">
            <Notice tone="error">{error}</Notice>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant={danger ? "destructive" : "default"}
            disabled={busy || !phraseOk}
            onClick={() => void submit()}
          >
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {busy ? "Waiting for passkey…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
