import { useState } from "react";
import { CreditCard, ExternalLink, Landmark, RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import type { TopUpStatus } from "../../../lib/paymentsApi";
import { adminApi, type AdminPayment } from "../api/adminApi";
import { explorerTxUrl } from "../api/contractActions";
import {
  Address,
  BackendGate,
  ConfirmActionDialog,
  Notice,
  SectionCard,
  StatTile,
} from "../components/AdminUi";
import { useAdminQuery } from "../hooks/useAdminQuery";
import type { AdminSectionProps } from "./types";

const FILTERS: { value: TopUpStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "FAILED", label: "Failed" },
  { value: "AWAITING_TRUSTLINE", label: "Needs trustline" },
  { value: "PAID", label: "Paid, not delivered" },
  { value: "FULFILLED", label: "Delivered" },
  { value: "PENDING", label: "Awaiting payment" },
  { value: "REFUNDED", label: "Refunded" },
];
const RETRYABLE: ReadonlySet<TopUpStatus> = new Set(["FAILED", "AWAITING_TRUSTLINE", "PAID"]);

const statusTone = (status: string) =>
  status === "FULFILLED" || status === "completed"
    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
    : status === "FAILED" || status === "error"
      ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
      : "bg-slate-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";

/** Card top-ups (Polar) and anchor ramps, with an audited delivery retry. */
export function PaymentsSection({ access }: AdminSectionProps) {
  const enabled = Boolean(access.backend.session?.isAdmin);
  const [status, setStatus] = useState<TopUpStatus | "">("FAILED");
  const overview = useAdminQuery(() => adminApi.overview(), enabled);
  const payments = useAdminQuery(
    () => adminApi.payments({ status: status || undefined, limit: 50 }),
    enabled,
    [status],
  );
  const ramps = useAdminQuery(() => adminApi.ramps({ limit: 50 }), enabled);
  const [retrying, setRetrying] = useState<AdminPayment | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const byStatus = overview.data?.payments?.byStatus ?? {};

  return (
    <div className="space-y-5">
      <SectionCard
        title="Card top-ups"
        icon={CreditCard}
        requirement="backend"
        description="Card purchases through Polar, delivered from the treasury account. Retrying first checks the treasury's history for the order memo, so it cannot pay twice."
        actions={
          enabled ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void payments.reload()}
              disabled={payments.isLoading}
            >
              <RefreshCw
                className={`mr-1.5 h-3.5 w-3.5 ${payments.isLoading ? "animate-spin" : ""}`}
              />{" "}
              Refresh
            </Button>
          ) : undefined
        }
      >
        <BackendGate access={access}>
          {overview.data?.payments && (
            <div className="mb-4 grid gap-3 sm:grid-cols-4">
              <StatTile
                label="Card top-ups"
                value={overview.data.payments.cardEnabled ? "On" : "Off"}
                tone={overview.data.payments.cardEnabled ? "good" : "warn"}
                hint={
                  overview.data.payments.treasury ? (
                    <Address value={overview.data.payments.treasury} />
                  ) : (
                    "No treasury"
                  )
                }
              />
              <StatTile label="Delivered" value={byStatus.FULFILLED ?? 0} tone="good" />
              <StatTile
                label="Need attention"
                value={(byStatus.FAILED ?? 0) + (byStatus.AWAITING_TRUSTLINE ?? 0)}
                tone={(byStatus.FAILED ?? 0) > 0 ? "bad" : "default"}
              />
              <StatTile label="Open ramps" value={overview.data.counts.openRamps ?? 0} />
            </div>
          )}
          <div className="mb-3 flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.value || "all"}
                type="button"
                aria-pressed={status === f.value}
                onClick={() => setStatus(f.value)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  status === f.value
                    ? "border-indigo-500 bg-indigo-600 text-white"
                    : "border-slate-200 dark:border-zinc-700"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
          {payments.error && <Notice tone="error">{payments.error}</Notice>}
          {payments.data && payments.data.items.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">No top-ups match.</p>
          )}
          {payments.data && payments.data.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr className="border-b border-slate-100 dark:border-zinc-800">
                    <th className="py-2 pr-3 font-medium">When</th>
                    <th className="py-2 pr-3 font-medium">Account</th>
                    <th className="py-2 pr-3 font-medium">Paid → delivered</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {payments.data.items.map((p) => (
                    <tr
                      key={p.id}
                      data-testid="admin-payment-row"
                      className="border-b border-slate-100 last:border-0 dark:border-zinc-800/60"
                    >
                      <td className="whitespace-nowrap py-2.5 pr-3 text-zinc-500">
                        {new Date(p.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-3 text-xs">
                        <Address value={p.address} />
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-xs">
                        ${p.usd.toFixed(2)} → {p.assetAmount} {p.asset}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-bold ${statusTone(p.status)}`}
                        >
                          {p.status}
                        </span>
                        {p.failureReason && (
                          <div className="mt-1 max-w-xs text-xs text-zinc-500">
                            {p.failureReason}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {p.txHash && (
                          <a
                            href={explorerTxUrl(p.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="mr-2 inline-flex"
                            aria-label="Delivery transaction"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-indigo-600" />
                          </a>
                        )}
                        {RETRYABLE.has(p.status) && (
                          <Button size="sm" variant="outline" onClick={() => setRetrying(p)}>
                            <RotateCcw className="mr-1 h-3.5 w-3.5" /> Retry
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </BackendGate>
      </SectionCard>

      <SectionCard
        title="Bank deposits & cash-outs"
        icon={Landmark}
        requirement="backend"
        description="SEP-24 ramps users started with anchors. ✓ means the anchor itself reported the status."
      >
        <BackendGate access={access}>
          {ramps.error && <Notice tone="error">{ramps.error}</Notice>}
          {ramps.data && ramps.data.items.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">No ramps yet.</p>
          )}
          {ramps.data && ramps.data.items.length > 0 && (
            <ul className="divide-y divide-slate-100 text-sm dark:divide-zinc-800">
              {ramps.data.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {r.kind === "DEPOSIT" ? "Deposit" : "Cash-out"} {r.amountIn ?? ""} {r.assetCode}{" "}
                    · <Address value={r.address} /> ·{" "}
                    <span className="text-zinc-500">{r.anchorDomain}</span>
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-bold ${statusTone(r.status)}`}
                  >
                    {r.status}
                    {r.anchorConfirmed ? " ✓" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </BackendGate>
      </SectionCard>

      <ConfirmActionDialog
        open={retrying !== null}
        title="Retry delivery"
        consequences={
          retrying
            ? [
                `Delivers ${retrying.assetAmount} ${retrying.asset} from the treasury to ${retrying.address}.`,
                `If an earlier delivery with memo ${retrying.id} exists, it is linked instead of paying twice.`,
                "The retry and your reason are written to the audit log.",
              ]
            : []
        }
        confirmLabel="Retry delivery"
        onCancel={() => setRetrying(null)}
        onConfirm={async (reason) => {
          if (!retrying) return;
          if (reason.length < 3) throw new Error("Give a short reason (at least 3 characters).");
          const updated = await adminApi.retryPayment(retrying.id, reason);
          setNotice({
            tone: updated.status === "FULFILLED" ? "success" : "error",
            text: `${retrying.id}: ${updated.status}${updated.failureReason ? ` — ${updated.failureReason}` : ""}`,
          });
          setRetrying(null);
          void payments.reload();
          void overview.reload();
        }}
      />
    </div>
  );
}
