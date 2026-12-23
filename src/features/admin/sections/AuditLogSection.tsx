import { useState } from "react";
import { ExternalLink, History, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { adminApi, type AuditAction, type AuditEntry } from "../api/adminApi";
import { explorerTxUrl } from "../api/contractActions";
import { Address, BackendGate, Notice, SectionCard, shortAddress } from "../components/AdminUi";
import { useAdminQuery } from "../hooks/useAdminQuery";
import type { AdminSectionProps } from "./types";

const ACTION_LABEL: Record<AuditAction, string> = {
  CONTRACT_PAUSE: "Contract paused",
  CONTRACT_UNPAUSE: "Contract resumed",
  ROLE_GRANT: "Role granted",
  ROLE_REVOKE: "Role revoked",
  ADMIN_TRANSFER: "Ownership transferred",
  SALE_AUDIT: "Sale approved",
  AFFILIATE_PAUSE: "Affiliate paused",
  AFFILIATE_UNPAUSE: "Affiliate unpaused",
  FRAUD_EVAL: "Fraud check",
  PAYMENT_RETRY: "Payment delivery retried",
  PAYMENT_REFUNDED_AFTER_DELIVERY: "Card refund after delivery",
};

export function AuditLogSection({ access }: AdminSectionProps) {
  const enabled = Boolean(access.backend.session?.isAdmin);
  const [action, setAction] = useState<AuditAction | "">("");
  const [extra, setExtra] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);

  const log = useAdminQuery(
    async () => {
      const res = await adminApi.auditLog({ action: action || undefined, limit: 50 });
      setExtra([]);
      setCursor(res.nextCursor);
      return res;
    },
    enabled,
    [action],
  );

  const loadMore = async () => {
    if (!cursor) return;
    const res = await adminApi.auditLog({ action: action || undefined, limit: 50, cursor });
    setExtra((prev) => [...prev, ...res.items]);
    setCursor(res.nextCursor);
  };

  const rows = [...(log.data?.items ?? []), ...extra];

  return (
    <SectionCard
      title="Audit log"
      icon={History}
      requirement="backend"
      description="Every admin action, stored by the backend. Contract actions link to their public transaction."
      actions={
        enabled ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void log.reload()}
            disabled={log.isLoading}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${log.isLoading ? "animate-spin" : ""}`} />{" "}
            Refresh
          </Button>
        ) : undefined
      }
    >
      <BackendGate access={access}>
        <div className="space-y-3">
          <select
            value={action}
            onChange={(e) => setAction(e.target.value as AuditAction | "")}
            aria-label="Filter by action"
            className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm text-zinc-900 dark:text-white"
          >
            <option value="">All actions</option>
            {(Object.keys(ACTION_LABEL) as AuditAction[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a]}
              </option>
            ))}
          </select>
          {log.error && <Notice tone="error">{log.error}</Notice>}
          {log.data && rows.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">Nothing recorded yet.</p>
          )}
          {rows.length > 0 && (
            <ol className="divide-y divide-slate-100 dark:divide-zinc-800">
              {rows.map((e) => (
                <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-zinc-900 dark:text-white">
                      {ACTION_LABEL[e.action] ?? e.action}
                    </div>
                    <div className="text-xs text-zinc-500">
                      by <Address value={e.actor} />
                      {e.target && (
                        <>
                          {" · "}target{" "}
                          <span className="font-mono" title={e.target}>
                            {shortAddress(e.target, 8, 6)}
                          </span>
                        </>
                      )}
                    </div>
                    {e.reason && (
                      <div className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
                        “{e.reason}”
                      </div>
                    )}
                  </div>
                  <div className="text-right text-xs text-zinc-500">
                    <div>{new Date(e.createdAt).toLocaleString()}</div>
                    {e.txHash && (
                      <a
                        href={explorerTxUrl(e.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        {shortAddress(e.txHash, 6, 6)} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {cursor && (
            <Button variant="outline" size="sm" onClick={() => void loadMore()}>
              Load more
            </Button>
          )}
        </div>
      </BackendGate>
    </SectionCard>
  );
}
