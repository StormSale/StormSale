import { useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "../ui/button";
import { resolveDispute } from "../../lib/disputesApi";
import { useLiveDisputes } from "../../hooks/useLiveDisputes";

interface LiveDisputeQueueProps {
  advertiser: string;
  /** Injectable for tests. */
  resolve?: typeof resolveDispute;
  list?: Parameters<typeof useLiveDisputes>[2];
}

/**
 * Disputes routed to the connected advertiser by `/api/disputes` (#717).
 * Accepting or rejecting a ticket is recorded by the backend, so the
 * affiliate sees the decision on their own device.
 */
export function LiveDisputeQueue({
  advertiser,
  resolve = resolveDispute,
  list,
}: LiveDisputeQueueProps) {
  const { state, refresh } = useLiveDisputes({ advertiser }, 15_000, list);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (id: string, status: "RESOLVED" | "REJECTED") => {
    setBusyId(id);
    setError(null);
    try {
      await resolve(id, { advertiser, status });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const open = state.status === "ready" ? state.disputes.filter((d) => d.status === "OPEN") : [];

  return (
    <section
      data-testid="live-dispute-queue"
      aria-labelledby="live-dispute-queue-title"
      className="bg-white/80 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm"
    >
      <div className="flex items-center justify-between gap-4 mb-4">
        <h3 id="live-dispute-queue-title" className="font-bold text-base flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-amber-500" />
          Affiliate disputes
          {state.status === "ready" && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase">
              {open.length} open
            </span>
          )}
        </h3>
        <Button type="button" variant="outline" size="sm" onClick={refresh}>
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      {error && (
        <p role="alert" className="mb-3 text-xs text-rose-600">
          {error}
        </p>
      )}
      {state.status === "loading" && (
        <p role="status" className="text-sm text-zinc-500">
          Loading disputes…
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="text-sm text-rose-600">
          Disputes could not be loaded: {state.message}
        </p>
      )}
      {state.status === "ready" && state.disputes.length === 0 && (
        <p className="text-sm text-zinc-500">No disputes have been filed against your campaigns.</p>
      )}
      {state.status === "ready" && state.disputes.length > 0 && (
        <ul className="space-y-3">
          {state.disputes.map((d) => (
            <li
              key={d.id}
              data-testid={`queue-dispute-${d.id}`}
              className="p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-1">
                <div className="font-semibold">
                  {d.status} · Campaign #{d.campaignId} · {d.reason.replace(/_/g, " ")}
                </div>
                <div className="font-mono break-all">Affiliate: {d.affiliate}</div>
                <div className="font-mono break-all">Tx: {d.txHash}</div>
                <p>{d.description}</p>
              </div>
              {d.status === "OPEN" && (
                <div className="flex gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === d.id}
                    onClick={() => void decide(d.id, "RESOLVED")}
                  >
                    Accept
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyId === d.id}
                    onClick={() => void decide(d.id, "REJECTED")}
                  >
                    Reject
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
