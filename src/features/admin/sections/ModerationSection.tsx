import { useState } from "react";
import { Flag, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { adminApi, type FraudFlag } from "../api/adminApi";
import {
  Address,
  BackendGate,
  ConfirmActionDialog,
  Notice,
  SectionCard,
} from "../components/AdminUi";
import { useAdminQuery } from "../hooks/useAdminQuery";
import type { AdminSectionProps } from "./types";

const RISK_STYLE: Record<FraudFlag["riskLevel"], string> = {
  LOW: "bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300",
  MEDIUM: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  HIGH: "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300",
  CRITICAL: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
};

export function ModerationSection({ access }: AdminSectionProps) {
  const enabled = Boolean(access.backend.session?.isAdmin);
  const flags = useAdminQuery(() => adminApi.fraudFlags(), enabled);
  const [target, setTarget] = useState<FraudFlag | null>(null);

  return (
    <SectionCard
      title="Fraud flags"
      icon={Flag}
      requirement="backend"
      description="Affiliates whose latest fraud check is high risk or who are paused."
      actions={
        enabled ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void flags.reload()}
            disabled={flags.isLoading}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${flags.isLoading ? "animate-spin" : ""}`} />{" "}
            Refresh
          </Button>
        ) : undefined
      }
    >
      <BackendGate access={access}>
        <div className="space-y-3">
          <Notice tone="info">
            Pausing here is an off-chain flag the platform uses to stop paying out. It does not
            block the contract. To block an affiliate on-chain, pause the contract or don't approve
            their sales.
          </Notice>
          {flags.error && <Notice tone="error">{flags.error}</Notice>}
          {flags.data && flags.data.items.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">No flagged affiliates.</p>
          )}
          {flags.data && flags.data.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr className="border-b border-slate-100 dark:border-zinc-800">
                    <th className="py-2 pr-3 font-medium">Affiliate</th>
                    <th className="py-2 pr-3 font-medium">Risk</th>
                    <th className="py-2 pr-3 font-medium">Reason</th>
                    <th className="py-2 pr-3 font-medium">Updated</th>
                    <th className="py-2 font-medium text-right">Payouts</th>
                  </tr>
                </thead>
                <tbody>
                  {flags.data.items.map((f) => (
                    <tr
                      key={f.affiliateAddress}
                      className="border-b border-slate-100 dark:border-zinc-800/60 last:border-0"
                    >
                      <td className="py-2.5 pr-3">
                        <Address
                          value={f.affiliateAddress}
                          className="text-zinc-900 dark:text-white"
                        />
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-bold ${RISK_STYLE[f.riskLevel]}`}
                        >
                          {f.riskLevel}
                        </span>
                      </td>
                      <td
                        className="py-2.5 pr-3 max-w-xs truncate text-zinc-600 dark:text-zinc-300"
                        title={f.reason ?? undefined}
                      >
                        {f.reason ?? "—"}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-zinc-500">
                        {new Date(f.updatedAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className={
                            f.isPaused
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }
                          onClick={() => setTarget(f)}
                        >
                          {f.isPaused ? "Unpause" : "Pause"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </BackendGate>

      <ConfirmActionDialog
        open={Boolean(target)}
        danger={!target?.isPaused}
        title={target?.isPaused ? "Unpause this affiliate?" : "Pause this affiliate?"}
        consequences={[
          <>
            Affiliate <Address value={target?.affiliateAddress} />
          </>,
          target?.isPaused
            ? "Platform payouts resume for this affiliate."
            : "The platform stops paying out to this affiliate.",
          "Off-chain only. Saved to the audit log.",
        ]}
        confirmLabel={target?.isPaused ? "Unpause" : "Pause"}
        onCancel={() => setTarget(null)}
        onConfirm={async (reason) => {
          if (!target) return;
          await adminApi.setAffiliatePaused(
            target.affiliateAddress,
            !target.isPaused,
            reason || undefined,
          );
          setTarget(null);
          await flags.reload();
        }}
      />
    </SectionCard>
  );
}
