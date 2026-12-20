import { motion } from "framer-motion";
import { CheckCircle2, ExternalLink, X } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { formatStroopsAsXlm } from "../../../lib/commissionSplit";
import type { BatchClaimReceipt } from "../../../lib/batchClaim";

interface BatchClaimReceiptModalProps {
  receipt: BatchClaimReceipt;
  onClose: () => void;
}

export function BatchClaimReceiptModal({ receipt, onClose }: BatchClaimReceiptModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-md"
      />

      <motion.div
        initial={{ scale: 0.95, opacity: 0, y: 15 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0, y: 15 }}
        className="relative w-full max-w-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-2xl p-6 sm:p-8 space-y-6 z-10 my-auto"
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-xl font-black text-zinc-900 dark:text-white">
                Batch Payout Complete!
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Settled on Stellar Ledger in a single transaction.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/40 rounded-2xl text-center space-y-1">
          <div className="text-xs uppercase font-extrabold text-emerald-700 dark:text-emerald-400">
            Total Commission Received
          </div>
          <div className="text-3xl font-black text-emerald-900 dark:text-emerald-200">
            +{receipt.totalClaimedXlm.toFixed(2)} XLM
          </div>
          <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
            Transaction: {receipt.txHash.slice(0, 12)}...{receipt.txHash.slice(-8)}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Itemized Campaign Breakdown ({receipt.itemizedClaims.length} Campaigns)
          </div>
          <div className="rounded-2xl border border-slate-100 dark:border-zinc-800 overflow-hidden divide-y divide-slate-100 dark:divide-zinc-800">
            {receipt.itemizedClaims.map((item) => (
              <div
                key={item.campaignId}
                className="p-3.5 flex items-center justify-between text-xs bg-slate-50/50 dark:bg-zinc-900/50 gap-3"
              >
                <div className="min-w-0">
                  <div className="font-bold text-zinc-900 dark:text-white truncate">{item.campaignName}</div>
                  <div className="text-[11px] font-mono text-zinc-500 flex items-center gap-2">
                    <span>Campaign #{item.campaignId}</span>
                    {item.txHash && (
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${item.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        <span>{item.txHash.slice(0, 8)}...</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
                <div className="font-mono font-black text-sm text-indigo-600 dark:text-indigo-400 shrink-0">
                  +{item.claimedXlm.toFixed(2)} XLM
                </div>
              </div>
            ))}
          </div>
        </div>

        {receipt.splitAllocations && receipt.splitAllocations.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
              Auto-Split Payment Operations ({receipt.paymentOperationCount} ops • same transaction)
            </div>
            <div className="rounded-2xl border border-sky-100 dark:border-sky-900/50 overflow-hidden divide-y divide-sky-100 dark:divide-sky-900/40 bg-sky-50/40 dark:bg-sky-950/10">
              {receipt.splitAllocations.map((alloc, i) => (
                <div
                  key={`${alloc.address}-${i}`}
                  className="p-3.5 flex items-center justify-between text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300">
                        Op #{receipt.itemizedClaims.length + i + 1}
                      </span>
                      <span className="truncate">{alloc.label || "Destination"}</span>
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 mt-1">
                      {alloc.address.slice(0, 6)}...{alloc.address.slice(-4)} • {alloc.percentage}%
                      • balance after payout: {formatStroopsAsXlm(BigInt(alloc.amountStroops))} XLM
                    </div>
                  </div>
                  <div className="font-mono font-black text-sm text-sky-700 dark:text-sky-300 ml-3 shrink-0">
                    +{alloc.amountXlm.toFixed(2)} XLM
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {receipt.autoSwap && (
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
              Atomic Cross-DEX Swap ({receipt.autoSwap.routerName} • {receipt.autoSwap.hopCount} hop
              {receipt.autoSwap.hopCount === 1 ? "" : "s"})
            </div>
            <div className="rounded-2xl border border-sky-100 dark:border-sky-900/50 bg-sky-50/40 dark:bg-sky-950/10 p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">Swapped in</span>
                <span className="font-mono font-bold text-zinc-900 dark:text-white">
                  {receipt.autoSwap.amountIn} {receipt.autoSwap.tokenIn}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">Received (est.)</span>
                <span className="font-mono font-black text-sky-700 dark:text-sky-300">
                  {receipt.autoSwap.expectedOut} {receipt.autoSwap.tokenOut}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Minimum out ({(receipt.autoSwap.maxSlippageBps / 100).toFixed(2)}% slippage)
                </span>
                <span className="font-mono font-bold text-zinc-700 dark:text-zinc-300">
                  {receipt.autoSwap.minimumOut} {receipt.autoSwap.tokenOut}
                </span>
              </div>
              <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 pt-1 border-t border-sky-100 dark:border-sky-900/40">
                Path: {receipt.autoSwap.footprint.join(" → ")}
              </div>
            </div>
          </div>
        )}

        <div className="pt-2 flex items-center justify-between">
          <a
            href={`https://stellar.expert/explorer/testnet/tx/${receipt.txHash}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center"
          >
            <span>Verify on Stellar Expert</span>
            <ExternalLink className="w-3.5 h-3.5 ml-1" />
          </a>

          <Button
            onClick={onClose}
            className="rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-xs font-bold px-5 h-9"
          >
            Done
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
