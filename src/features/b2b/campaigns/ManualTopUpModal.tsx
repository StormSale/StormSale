import { Coins, X } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import type { Campaign } from "./types";

interface ManualTopUpModalProps {
  campaign: Campaign;
  tokenAllowance: number;
  amount: string;
  setAmount: (value: string) => void;
  isApprovingAllowance: boolean;
  canRefillEscrow: boolean;
  isSubmitting: boolean;
  onAuthorizeAllowance: (amount: number) => void;
  onClose: () => void;
  onConfirm: (campaign: Campaign, amount: number) => void;
}

export function ManualTopUpModal({
  campaign,
  tokenAllowance,
  amount,
  setAmount,
  isApprovingAllowance,
  canRefillEscrow,
  isSubmitting,
  onAuthorizeAllowance,
  onClose,
  onConfirm,
}: ManualTopUpModalProps) {
  const parsedAmount = parseFloat(amount) || 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-start justify-between border-b border-slate-100 dark:border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                Top Up Campaign Escrow
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{campaign.name}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 space-y-2">
          <div className="flex justify-between text-xs">
            <span className="text-zinc-500">Current Escrow Balance:</span>
            <span className="font-bold text-zinc-900 dark:text-white font-mono">
              {campaign.escrowBalance.toLocaleString()} XLM
            </span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-zinc-500">Pre-Authorized Allowance:</span>
            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
              {tokenAllowance.toLocaleString()} XLM
            </span>
          </div>
        </div>

        <div className="space-y-3">
          <label className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider">
            Deposit Amount (XLM)
          </label>
          <div className="grid grid-cols-4 gap-2">
            {[500, 1000, 2500, 5000].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setAmount(String(amt))}
                className={`h-9 rounded-xl text-xs font-bold transition-all ${
                  amount === String(amt)
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-slate-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                +{amt.toLocaleString()}
              </button>
            ))}
          </div>
          <Input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Enter XLM amount"
            className="h-11 rounded-xl"
          />
        </div>

        {parseFloat(amount) > tokenAllowance && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 text-xs text-amber-800 dark:text-amber-300 space-y-2">
            <p>
              Deposit amount ({parseFloat(amount).toLocaleString()} XLM) exceeds pre-authorized
              allowance ({tokenAllowance.toLocaleString()} XLM).
            </p>
            <Button
              size="sm"
              onClick={() => onAuthorizeAllowance(parsedAmount || 2000)}
              disabled={isApprovingAllowance || !canRefillEscrow}
              className="w-full h-8 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs"
            >
              {isApprovingAllowance ? "Approving Allowance..." : "Approve Required Allowance"}
            </Button>
          </div>
        )}

        <div className="flex items-center gap-3 pt-2 border-t border-slate-100 dark:border-zinc-800">
          <Button
            variant="outline"
            type="button"
            onClick={onClose}
            className="flex-1 h-11 rounded-xl"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isSubmitting || !canRefillEscrow}
            onClick={() => onConfirm(campaign, parsedAmount)}
            className="flex-1 h-11 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-md"
          >
            {isSubmitting ? "Depositing..." : "Confirm Deposit"}
          </Button>
        </div>
      </div>
    </div>
  );
}
