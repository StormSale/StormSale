import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, ArrowRight, Send, Download, Printer } from "lucide-react";
import { Button } from "../ui/button";
import { getStellarExpertUrl } from "../../lib/stellar/explorer";
import {
  downloadSplitReceiptCsv,
  getSplitContractQuery,
  type SplitReceiptData,
} from "../../lib/splitReceipt";
import { shareSplitReceiptToTelegram } from "../../lib/telegram";

export interface SplitReceiptViewProps {
  splitId: string;
  onRunOwnSplit?: () => void;
}

export function SplitReceiptView({ splitId, onRunOwnSplit }: SplitReceiptViewProps) {
  const [receipt, setReceipt] = useState<SplitReceiptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    getSplitContractQuery(splitId)
      .then((data) => {
        if (!active) return;
        setReceipt(data);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Unable to load split receipt");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [splitId]);

  const receiptUrl =
    typeof window !== "undefined" ? `${window.location.origin}/split/${splitId}` : `/split/${splitId}`;

  const handleCopyLink = async () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(receiptUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-slate-200">
        Loading split receipt #{splitId}...
      </div>
    );
  }

  if (error || !receipt) {
    return (
      <div className="max-w-2xl mx-auto p-6 rounded-2xl border border-rose-200 dark:border-rose-900/40 bg-white dark:bg-zinc-900 text-rose-600 dark:text-rose-400">
        {error ?? `Split #${splitId} was not found on-chain.`}
      </div>
    );
  }

  return (
    <section className="max-w-2xl mx-auto p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-900 dark:text-slate-100 shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 pb-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Verified Split Receipt
          </p>
          <h1 className="text-2xl font-bold">Split #{receipt.splitId}</h1>
        </div>
        <a
          href={getStellarExpertUrl("tx", receipt.txHash)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          View on Stellar Expert
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Payer</dt>
          <dd className="font-mono break-all">{receipt.payer}</dd>
        </div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Total Amount</dt>
          <dd className="font-semibold">
            {receipt.totalAmount} {receipt.asset}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Recipients</dt>
          <dd>{receipt.recipientCount}</dd>
        </div>
        <div>
          <dt className="text-slate-500 dark:text-slate-400">Timestamp</dt>
          <dd>{new Date(receipt.timestamp).toLocaleString()}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap gap-3 pt-2">
        <Button variant="outline" onClick={handleCopyLink}>
          {copied ? <Check className="w-4 h-4 mr-1.5" /> : <Copy className="w-4 h-4 mr-1.5" />}
          {copied ? "Copied" : "Copy Receipt Link"}
        </Button>
        <Button
          variant="outline"
          onClick={() => shareSplitReceiptToTelegram(receiptUrl, receipt.totalAmount, receipt.asset)}
        >
          <Send className="w-4 h-4 mr-1.5" />
          Share to Telegram
        </Button>
        <Button variant="outline" onClick={() => downloadSplitReceiptCsv(receipt)}>
          <Download className="w-4 h-4 mr-1.5" />
          Export CSV
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            if (typeof window !== "undefined") window.print();
          }}
        >
          <Printer className="w-4 h-4 mr-1.5" />
          Print / PDF
        </Button>
        <Button onClick={onRunOwnSplit}>
          Run Your Own Split
          <ArrowRight className="w-4 h-4 ml-1.5" />
        </Button>
      </div>
    </section>
  );
}
