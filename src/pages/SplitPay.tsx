import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useSorobanEventsActions } from "../context/SorobanEventsContext";
import { getStellarExpertUrl } from "../lib/stellar/explorer";
import type { SplitReceiptData } from "../lib/splitReceipt";
import type { SorobanStreamEvent } from "../lib/sorobanEvents";

function parseSplitExecutedEvent(event: SorobanStreamEvent): SplitReceiptData | null {
  const val = event.value as Record<string, unknown> | undefined;
  if (!val) return null;
  const splitId = String(val.splitId ?? val.split_id ?? event.id);
  const txHash = String(val.txHash ?? val.tx_hash ?? event.id);
  return {
    splitId,
    payer: String(val.payer ?? ""),
    asset: String(val.asset ?? "XLM"),
    totalAmount: String(val.totalAmount ?? val.total_amount ?? "0"),
    recipientCount: Number(val.recipientCount ?? val.recipient_count ?? 0),
    timestamp: event.ledgerClosedAt || new Date().toISOString(),
    txHash,
  };
}

export function SplitPay() {
  const { subscribeToTopic } = useSorobanEventsActions();
  const [history, setHistory] = useState<SplitReceiptData[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/splits", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: SplitReceiptData[]) => {
        if (active && Array.isArray(rows)) {
          setHistory(rows);
        }
      })
      .catch(() => {
        // Ignore if backend indexer is not configured; live events still hydrate table
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return subscribeToTopic("split/executed", (event) => {
      const parsed = parseSplitExecutedEvent(event);
      if (!parsed) return;
      setHistory((prev) => {
        if (prev.some((item) => item.splitId === parsed.splitId)) return prev;
        return [parsed, ...prev];
      });
    });
  }, [subscribeToTopic]);

  return (
    <div className="container mx-auto px-4 py-8 max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Split History</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Live on-chain splits hydrated from Soroban split/executed events.
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-zinc-800 text-xs uppercase text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3">Split ID</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Asset</th>
              <th className="px-4 py-3">Total Amount</th>
              <th className="px-4 py-3">Recipients</th>
              <th className="px-4 py-3">Transaction</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                  Loading split history...
                </td>
              </tr>
            ) : history.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                  No on-chain splits recorded yet.
                </td>
              </tr>
            ) : (
              history.map((row) => (
                <tr key={row.splitId}>
                  <td className="px-4 py-3 font-mono">#{row.splitId}</td>
                  <td className="px-4 py-3">{new Date(row.timestamp).toLocaleDateString()}</td>
                  <td className="px-4 py-3">{row.asset}</td>
                  <td className="px-4 py-3 font-semibold">{row.totalAmount}</td>
                  <td className="px-4 py-3">{row.recipientCount}</td>
                  <td className="px-4 py-3">
                    <a
                      href={getStellarExpertUrl("tx", row.txHash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Stellar Expert
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
