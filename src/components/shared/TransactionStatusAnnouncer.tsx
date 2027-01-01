import React, { useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, Loader2, X, XCircle, History, Usb } from "lucide-react";
import {
  clearLedgerSigningPrompt,
  subscribeLedgerSigningPrompt,
  type LedgerSigningPrompt,
} from "../../lib/ledgerSigningPrompt";

export type TransactionAnnouncementStatus =
  "idle" | "submitting" | "queued" | "confirmed" | "failed" | "critical";

export type TransactionLifecycleStage =
  "simulating" | "signing" | "confirming" | "settled" | "failed";

export interface TransactionAnnouncement {
  id?: string;
  status: TransactionAnnouncementStatus;
  stage?: TransactionLifecycleStage;
  transactionHash?: string;
  amount?: string | number;
  assetCode?: string;
  description?: string;
  error?: string;
  network?: string;
}

export interface RecentConfirmedTransaction {
  hash: string;
  description?: string;
  amount?: string | number;
  assetCode?: string;
  network: string;
  confirmedAt: string;
}

export const RECENT_TX_STORAGE_KEY = "stormsale:recent_confirmed_txs";
const MAX_RECENT_TXS = 10;

export const LIFECYCLE_STEPS: ReadonlyArray<{
  key: Exclude<TransactionLifecycleStage, "failed">;
  label: string;
}> = [
  { key: "simulating", label: "Simulating" },
  { key: "signing", label: "Signing" },
  { key: "confirming", label: "Confirming on Stellar" },
  { key: "settled", label: "Settled" },
];

export function buildStellarExpertTxUrl(txHash: string, network: string = "TESTNET"): string {
  const segment = network.toUpperCase() === "PUBLIC" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/tx/${encodeURIComponent(txHash.trim())}`;
}

export function resolveTransactionStage(
  announcement: Pick<TransactionAnnouncement, "status" | "stage">,
): TransactionLifecycleStage | null {
  if (announcement.status === "idle") return null;
  if (announcement.stage) return announcement.stage;
  switch (announcement.status) {
    case "submitting":
      return "signing";
    case "queued":
      return "confirming";
    case "confirmed":
      return "settled";
    case "failed":
    case "critical":
      return "failed";
    default:
      return null;
  }
}

export function loadRecentConfirmedTxs(): RecentConfirmedTransaction[] {
  if (typeof window === "undefined" || !window.sessionStorage) return [];
  try {
    const raw = window.sessionStorage.getItem(RECENT_TX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentConfirmedTransaction =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as RecentConfirmedTransaction).hash === "string" &&
        (item as RecentConfirmedTransaction).hash.trim().length > 0,
    );
  } catch {
    return [];
  }
}

export function persistConfirmedTx(
  entry: Omit<RecentConfirmedTransaction, "confirmedAt"> & { confirmedAt?: string },
): RecentConfirmedTransaction[] {
  const hash = entry.hash.trim();
  if (!hash) return loadRecentConfirmedTxs();

  const existing = loadRecentConfirmedTxs().filter((tx) => tx.hash !== hash);
  const next: RecentConfirmedTransaction[] = [
    {
      ...entry,
      hash,
      network: entry.network || "TESTNET",
      confirmedAt: entry.confirmedAt ?? new Date().toISOString(),
    },
    ...existing,
  ].slice(0, MAX_RECENT_TXS);

  if (typeof window !== "undefined" && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(RECENT_TX_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or private browsing restrictions.
    }
  }
  return next;
}

export interface TransactionAnnouncementText {
  polite: string;
  assertive: string;
}

const STATUS_LABELS: Record<TransactionAnnouncementStatus, string> = {
  idle: "",
  submitting: "Submitting transaction.",
  queued: "Transaction queued for confirmation.",
  confirmed: "Transaction confirmed.",
  failed: "Transaction failed.",
  critical: "Critical transaction error.",
};

const visuallyHidden: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

export function buildTransactionAnnouncementText(
  announcement: TransactionAnnouncement,
): TransactionAnnouncementText {
  if (announcement.status === "idle") {
    return { polite: "", assertive: "" };
  }

  const hash = announcement.transactionHash?.trim();
  const amount = announcement.amount;
  const details = [
    amount !== undefined && amount !== ""
      ? `Amount: ${amount}${announcement.assetCode ? ` ${announcement.assetCode}` : ""}.`
      : "",
    hash ? `Transaction hash: ${hash}.` : "Transaction hash pending.",
    announcement.description ? `Details: ${announcement.description}.` : "",
    announcement.error ? `Reason: ${announcement.error}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const message = `${STATUS_LABELS[announcement.status]} ${details}`.trim();
  const isError = announcement.status === "failed" || announcement.status === "critical";

  return isError ? { polite: "", assertive: message } : { polite: message, assertive: "" };
}

export type TransactionStatusAnnouncerProps = TransactionAnnouncement;

export const TransactionStatusAnnouncer: React.FC<TransactionStatusAnnouncerProps> = ({
  id,
  status = "idle",
  transactionHash,
  amount,
  assetCode,
  description,
  error,
}) => {
  const { polite, assertive } = buildTransactionAnnouncementText({
    status,
    transactionHash,
    amount,
    assetCode,
    description,
    error,
  });

  const renderMessage = (text: string, channel: "polite" | "assertive") =>
    text ? (
      <span
        key={`${channel}-${id ?? "idle"}`}
        data-testid={`transaction-announcement-${channel}-message`}
      >
        {text}
      </span>
    ) : null;

  return (
    <div data-testid="transaction-status-announcer" data-status={status} style={visuallyHidden}>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-relevant="additions text"
        data-testid="transaction-announcement-polite"
      >
        {renderMessage(polite, "polite")}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        aria-relevant="additions text"
        data-testid="transaction-announcement-assertive"
      >
        {renderMessage(assertive, "assertive")}
      </div>
    </div>
  );
};

export interface TransactionStatusDrawerProps {
  announcement: TransactionAnnouncement;
  pendingCount?: number;
  isProcessing?: boolean;
  network?: string;
  onDismiss?: () => void;
}

export const TransactionStatusDrawer: React.FC<TransactionStatusDrawerProps> = ({
  announcement,
  pendingCount = 0,
  isProcessing = false,
  network = "TESTNET",
  onDismiss,
}) => {
  const [recentTxs, setRecentTxs] = useState<RecentConfirmedTransaction[]>(() =>
    loadRecentConfirmedTxs(),
  );
  const [showHistory, setShowHistory] = useState(false);
  const [ledgerPrompt, setLedgerPrompt] = useState<LedgerSigningPrompt | null>(null);

  useEffect(() => {
    return subscribeLedgerSigningPrompt((prompt) => {
      if (!prompt || prompt.step === "completed") {
        setLedgerPrompt(null);
      } else {
        setLedgerPrompt(prompt);
      }
    });
  }, []);

  const activeNetwork = announcement.network || network;
  const stage = resolveTransactionStage(announcement);
  const txHash = announcement.transactionHash?.trim();

  useEffect(() => {
    if (announcement.status === "confirmed" && txHash) {
      setRecentTxs(
        persistConfirmedTx({
          hash: txHash,
          description: announcement.description,
          amount: announcement.amount,
          assetCode: announcement.assetCode,
          network: activeNetwork,
        }),
      );
    }
  }, [
    announcement.id,
    announcement.status,
    announcement.description,
    announcement.amount,
    announcement.assetCode,
    txHash,
    activeNetwork,
  ]);

  const hasActiveTx = stage !== null || isProcessing || pendingCount > 0 || ledgerPrompt !== null;
  if (!hasActiveTx && recentTxs.length === 0) {
    return null;
  }

  const activeStepIndex =
    stage && stage !== "failed" ? LIFECYCLE_STEPS.findIndex((s) => s.key === stage) : -1;

  const handleDismiss = () => {
    clearLedgerSigningPrompt();
    setLedgerPrompt(null);
    onDismiss?.();
  };

  const canDismiss = Boolean(onDismiss) || ledgerPrompt?.step === "failed";

  return (
    <aside
      aria-label="Live transaction status tracker"
      data-testid="transaction-status-drawer"
      className="fixed bottom-4 left-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 shadow-2xl backdrop-blur-md p-4 text-xs"
    >
      {hasActiveTx && (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {stage === "settled" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : stage === "failed" ? (
                <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 text-indigo-500 animate-spin shrink-0" />
              )}
              <div className="min-w-0">
                <div className="font-bold text-zinc-900 dark:text-white truncate">
                  {announcement.description || "Soroban Transaction"}
                </div>
                {pendingCount > 0 && (
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {pendingCount} queued in wallet pipeline
                  </div>
                )}
              </div>
            </div>
            {canDismiss && (
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Dismiss transaction status"
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <ol aria-label="Transaction lifecycle stages" className="grid grid-cols-4 gap-1.5">
            {LIFECYCLE_STEPS.map((step, index) => {
              const isCompleted = activeStepIndex > index || stage === "settled";
              const isCurrent = activeStepIndex === index && stage !== "settled";
              return (
                <li
                  key={step.key}
                  data-testid={`tx-stage-${step.key}`}
                  data-active={isCurrent ? "true" : "false"}
                  data-completed={isCompleted ? "true" : "false"}
                  className={`rounded-lg px-1.5 py-1 text-center text-[10px] font-semibold border transition-colors ${
                    isCompleted
                      ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                      : isCurrent
                        ? "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700"
                        : "bg-slate-50 dark:bg-zinc-800/50 text-zinc-400 border-slate-200 dark:border-zinc-800"
                  }`}
                >
                  {step.label}
                </li>
              );
            })}
          </ol>

          {ledgerPrompt && (
            <div
              data-testid="ledger-signing-prompt"
              className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-2.5 text-[11px] text-emerald-800 dark:text-emerald-200 space-y-1.5"
            >
              <div className="flex items-center gap-1.5 font-bold">
                <Usb className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{ledgerPrompt.title}</span>
              </div>
              <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                {ledgerPrompt.message}
              </p>
              <ol className="list-decimal list-inside space-y-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                {ledgerPrompt.steps.map((stepText, idx) => (
                  <li key={idx}>{stepText}</li>
                ))}
              </ol>
              {ledgerPrompt.details?.blindSigningWarning && (
                <p className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  {ledgerPrompt.details.blindSigningWarning}
                </p>
              )}
            </div>
          )}

          {announcement.error && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
              {announcement.error}
            </div>
          )}

          {txHash && (
            <a
              href={buildStellarExpertTxUrl(txHash, activeNetwork)}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="active-tx-explorer-link"
              className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <span>
                View on Stellar Expert ({txHash.slice(0, 8)}...{txHash.slice(-6)})
              </span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      {recentTxs.length > 0 && (
        <div
          className={
            hasActiveTx ? "mt-3 pt-2.5 border-t border-slate-200 dark:border-zinc-800" : ""
          }
        >
          <button
            type="button"
            onClick={() => setShowHistory((prev) => !prev)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400"
          >
            <span className="inline-flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              <span>Recent Confirmed ({recentTxs.length})</span>
            </span>
            <span>{showHistory ? "Hide" : "Show"}</span>
          </button>

          {showHistory && (
            <ul
              data-testid="recent-confirmed-tx-list"
              className="mt-2 space-y-1.5 max-h-40 overflow-y-auto"
            >
              {recentTxs.map((tx) => (
                <li
                  key={tx.hash}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-zinc-800/60 px-2 py-1.5"
                >
                  <span className="truncate text-[11px] text-zinc-700 dark:text-zinc-200">
                    {tx.description || "Confirmed transaction"}
                  </span>
                  <a
                    href={buildStellarExpertTxUrl(tx.hash, tx.network)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                  >
                    <span>{tx.hash.slice(0, 6)}...</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
};
