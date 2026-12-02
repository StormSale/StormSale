import type { Dispatch, SetStateAction } from "react";
import { AlertTriangle, CheckCircle2, ShieldCheck, X, Zap } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import type { AutoTopUpConfig } from "../../../lib/escrowTopUp";
import type { Campaign } from "./types";

interface AutoTopUpSettingsModalProps {
  campaign: Campaign;
  formConfig: AutoTopUpConfig;
  setFormConfig: Dispatch<SetStateAction<AutoTopUpConfig | null>>;
  isCampaignLowEscrow: (campaign: Campaign) => boolean;
  tokenAllowance: number;
  customAllowanceAmount: string;
  setCustomAllowanceAmount: (value: string) => void;
  isApprovingAllowance: boolean;
  canRefillEscrow: boolean;
  onAuthorizeAllowance: (amount: number) => void;
  onClose: () => void;
  onSave: () => void;
}

export function AutoTopUpSettingsModal({
  campaign,
  formConfig,
  setFormConfig,
  isCampaignLowEscrow,
  tokenAllowance,
  customAllowanceAmount,
  setCustomAllowanceAmount,
  isApprovingAllowance,
  canRefillEscrow,
  onAuthorizeAllowance,
  onClose,
  onSave,
}: AutoTopUpSettingsModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl max-w-xl w-full p-6 sm:p-8 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between border-b border-slate-100 dark:border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                Automated Escrow Top-Up Settings
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {campaign.name} ({campaign.contractAddress})
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Current Escrow Balance
            </span>
            <div className="text-xl font-extrabold text-zinc-900 dark:text-white mt-0.5">
              {campaign.escrowBalance.toLocaleString()} XLM
              <span className="text-xs font-normal text-zinc-500 ml-2">
                (of {campaign.escrowInitial.toLocaleString()} XLM initial)
              </span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Health
            </span>
            <div
              className={`text-sm font-black mt-0.5 ${
                isCampaignLowEscrow(campaign)
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-emerald-600 dark:text-emerald-400"
              }`}
            >
              {((campaign.escrowBalance / campaign.escrowInitial) * 100).toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40">
          <div>
            <div className="font-bold text-sm text-zinc-900 dark:text-white">
              Enable Automated Top-Up
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              Automatically refill escrow when balance drops below your defined threshold
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={formConfig.enabled}
            aria-label="Enable automated top-up"
            onClick={() =>
              setFormConfig((prev) => (prev ? { ...prev, enabled: !prev.enabled } : null))
            }
            className={`w-12 h-7 rounded-full transition-colors relative p-1 ${
              formConfig.enabled ? "bg-indigo-600" : "bg-slate-300 dark:bg-zinc-700"
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                formConfig.enabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider">
              1. Trigger Threshold
            </label>
            <div className="flex rounded-lg bg-slate-100 dark:bg-zinc-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() =>
                  setFormConfig((prev) =>
                    prev ? { ...prev, thresholdType: "percentage", thresholdValue: 15 } : null,
                  )
                }
                className={`px-3 py-1 rounded-md font-bold transition-all ${
                  formConfig.thresholdType === "percentage"
                    ? "bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-sm"
                    : "text-zinc-500"
                }`}
              >
                Percentage (%)
              </button>
              <button
                type="button"
                onClick={() =>
                  setFormConfig((prev) =>
                    prev ? { ...prev, thresholdType: "fixed", thresholdValue: 500 } : null,
                  )
                }
                className={`px-3 py-1 rounded-md font-bold transition-all ${
                  formConfig.thresholdType === "fixed"
                    ? "bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-sm"
                    : "text-zinc-500"
                }`}
              >
                Fixed XLM
              </button>
            </div>
          </div>

          {formConfig.thresholdType === "percentage" ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                {[10, 15, 20, 25, 30].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() =>
                      setFormConfig((prev) => (prev ? { ...prev, thresholdValue: pct } : null))
                    }
                    className={`flex-1 h-9 rounded-xl text-xs font-bold transition-all ${
                      formConfig.thresholdValue === pct
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "bg-slate-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Triggers when escrow drops below{" "}
                <strong className="text-indigo-600 dark:text-indigo-400">
                  {((formConfig.thresholdValue / 100) * campaign.escrowInitial).toFixed(0)} XLM
                </strong>{" "}
                ({formConfig.thresholdValue}% of initial escrow).
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <Input
                type="number"
                value={formConfig.thresholdValue}
                onChange={(e) =>
                  setFormConfig((prev) =>
                    prev
                      ? { ...prev, thresholdValue: Math.max(1, parseInt(e.target.value) || 0) }
                      : null,
                  )
                }
                placeholder="e.g. 500"
                className="h-11 rounded-xl"
              />
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Triggers when escrow drops below{" "}
                <strong className="text-indigo-600 dark:text-indigo-400">
                  {formConfig.thresholdValue.toLocaleString()} XLM
                </strong>
                .
              </p>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <label className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider">
            2. Refill Deposit Amount (XLM)
          </label>
          <div className="grid grid-cols-4 gap-2">
            {[500, 1000, 2500, 5000].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() =>
                  setFormConfig((prev) => (prev ? { ...prev, topUpAmount: amt } : null))
                }
                className={`h-9 rounded-xl text-xs font-bold transition-all ${
                  formConfig.topUpAmount === amt
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-slate-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
                }`}
              >
                +{amt.toLocaleString()}
              </button>
            ))}
          </div>
          <Input
            type="number"
            value={formConfig.topUpAmount}
            onChange={(e) =>
              setFormConfig((prev) =>
                prev ? { ...prev, topUpAmount: Math.max(10, parseInt(e.target.value) || 0) } : null,
              )
            }
            placeholder="Custom refill amount"
            className="h-11 rounded-xl"
          />
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-500" />
              <span className="text-xs font-bold text-zinc-900 dark:text-white uppercase tracking-wider">
                3. Pre-Authorized Allowance
              </span>
            </div>
            <span className="text-xs font-mono font-bold text-zinc-900 dark:text-white">
              Available: {tokenAllowance.toLocaleString()} XLM
            </span>
          </div>

          {tokenAllowance >= formConfig.topUpAmount ? (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Allowance Ready:</span> Your pre-authorized allowance (
                {tokenAllowance.toLocaleString()} XLM) covers the{" "}
                {formConfig.topUpAmount.toLocaleString()} XLM refill amount. Automated funding will
                trigger smoothly without transaction halts.
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 space-y-2">
              <div className="text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Allowance Deficit:</span> You have{" "}
                  {tokenAllowance.toLocaleString()} XLM pre-authorized, but the refill requires{" "}
                  {formConfig.topUpAmount.toLocaleString()} XLM (Deficit: -
                  {(formConfig.topUpAmount - tokenAllowance).toLocaleString()} XLM).
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Input
                  type="number"
                  value={customAllowanceAmount}
                  onChange={(e) => setCustomAllowanceAmount(e.target.value)}
                  placeholder="Amount to approve"
                  className="h-9 text-xs rounded-xl flex-1 bg-white dark:bg-zinc-900"
                />
                <Button
                  size="sm"
                  onClick={() => onAuthorizeAllowance(parseFloat(customAllowanceAmount) || 5000)}
                  disabled={isApprovingAllowance || !canRefillEscrow}
                  className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
                >
                  {isApprovingAllowance ? "Approving..." : "Pre-Authorize"}
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span>Daily Top-Up Cap (Safeguard)</span>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-zinc-700 dark:text-zinc-300">
              {formConfig.topUpCountToday} / {formConfig.maxTopUpsPerDay} used today
            </span>
          </div>
        </div>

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
            onClick={onSave}
            className="flex-1 h-11 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-md"
          >
            Save Settings
          </Button>
        </div>
      </div>
    </div>
  );
}
