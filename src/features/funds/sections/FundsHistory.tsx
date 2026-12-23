import { useCallback, useEffect, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import { ExternalLink, History, Loader2, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Notice, SectionCard } from "../../admin/components/AdminUi";
import { explorerTxUrl } from "../../admin/api/contractActions";
import { addTrustline } from "../../../lib/anchor";
import {
  listRampRecords,
  listTopUps,
  retryTopUp,
  TOPUP_IN_PROGRESS,
  type PaymentsConfig,
  type RampRecord,
  type TopUp,
} from "../../../lib/paymentsApi";

const TOPUP_LABEL: Record<TopUp["status"], string> = {
  PENDING: "Awaiting card payment",
  PAID: "Paid · delivering",
  FULFILLING: "Delivering",
  AWAITING_TRUSTLINE: "Paid · needs trustline",
  FULFILLED: "Delivered",
  FAILED: "Needs support",
  EXPIRED: "Expired",
  REFUNDED: "Refunded",
};

/** Card top-ups and anchor ramps for this account (from the backend). */
export function FundsHistory({
  address,
  sign,
  config,
  hasSession,
  onSignIn,
}: {
  address: string;
  sign: ((xdr: string) => Promise<string>) | null;
  config: PaymentsConfig | null;
  hasSession: boolean;
  onSignIn: () => void;
}) {
  const [topUps, setTopUps] = useState<TopUp[]>([]);
  const [ramps, setRamps] = useState<RampRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [t, r] = await Promise.all([listTopUps(), listRampRecords()]);
      setTopUps(t.items);
      setRamps(r.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasSession) void load();
  }, [hasSession, load]);

  // Keep polling while a card payment is still being delivered.
  useEffect(() => {
    if (
      !hasSession ||
      !topUps.some((t) => TOPUP_IN_PROGRESS.has(t.status) && t.status !== "PENDING")
    )
      return;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [hasSession, topUps, load]);

  const fixTrustline = async (order: TopUp) => {
    if (!sign || !config) return;
    setBusyId(order.id);
    setError(null);
    try {
      await addTrustline(address, new Asset("USDC", config.usdcIssuer), sign);
      await retryTopUp(order.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the trustline");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SectionCard
      title="History"
      icon={History}
      requirement="backend"
      actions={
        hasSession ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Refresh history"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        ) : null
      }
    >
      {!hasSession ? (
        <Button variant="outline" onClick={onSignIn}>
          Verify with passkey to load history
        </Button>
      ) : (
        <div className="space-y-5">
          {error && <Notice tone="error">{error}</Notice>}
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
              Card top-ups
            </h3>
            {topUps.length === 0 ? (
              <p className="text-sm text-zinc-500">None yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                {topUps.map((t) => (
                  <li
                    key={t.id}
                    data-testid="topup-row"
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  >
                    <span>
                      ${t.usd.toFixed(2)} →{" "}
                      <span className="font-mono">
                        {t.assetAmount} {t.asset}
                      </span>
                      <span className="ml-2 text-xs text-zinc-500">
                        {new Date(t.createdAt).toLocaleString()}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs font-semibold">{TOPUP_LABEL[t.status]}</span>
                      {t.status === "PENDING" && t.checkoutUrl && (
                        <a href={t.checkoutUrl} className="text-xs text-indigo-600 hover:underline">
                          Pay
                        </a>
                      )}
                      {t.status === "AWAITING_TRUSTLINE" && sign && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void fixTrustline(t)}
                          disabled={busyId === t.id}
                        >
                          {busyId === t.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                          Add USDC &amp; deliver
                        </Button>
                      )}
                      {t.txHash && (
                        <a
                          href={explorerTxUrl(t.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="View delivery transaction"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-indigo-600" />
                        </a>
                      )}
                    </span>
                    {t.failureReason && t.status !== "FULFILLED" && (
                      <p className="w-full text-xs text-zinc-500">{t.failureReason}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
              Bank deposits &amp; cash-outs
            </h3>
            {ramps.length === 0 ? (
              <p className="text-sm text-zinc-500">None yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
                {ramps.map((r) => (
                  <li
                    key={r.id}
                    data-testid="ramp-row"
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  >
                    <span>
                      {r.kind === "DEPOSIT" ? "Deposit" : "Cash-out"} {r.amountIn ?? ""}{" "}
                      {r.assetCode}
                      <span className="ml-2 text-xs text-zinc-500">
                        {r.anchorDomain} · {new Date(r.createdAt).toLocaleString()}
                      </span>
                    </span>
                    <span className="text-xs font-semibold">
                      {r.status.replace(/_/g, " ")}
                      {r.anchorConfirmed ? " ✓" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}
