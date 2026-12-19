import { useEffect, useId, useState } from "react";
import { AlertTriangle, RotateCcw, X } from "lucide-react";
import { Button } from "../ui/button";
import type { Campaign } from "../../features/b2b/campaigns/types";
import {
  fetchOnChainCampaignState,
  type OnChainCampaignState,
} from "../../lib/advertiserCampaigns";

export interface RefundEscrowDialogProps {
  campaign: Campaign;
  /** Read the refundable budget live from `get_campaign` (false in the sandbox). */
  live: boolean;
  isSubmitting: boolean;
  onCancel: () => void;
  /** Called with the exact refundable budget shown to the advertiser. */
  onConfirm: (refundable: number) => void;
  /** Injectable for tests; defaults to the live contract read. */
  readCampaign?: (campaignId: number) => Promise<OnChainCampaignState>;
}

type BudgetState =
  | { status: "loading" }
  | { status: "ready"; budget: number; active: boolean }
  | { status: "error"; message: string };

/**
 * Confirmation step for `refund_escrow` (#693). Closing a campaign returns all
 * of its remaining escrow and sets `active: false` on-chain, so the advertiser
 * sees the exact refundable budget, read from the contract, before signing.
 */
export function RefundEscrowDialog({
  campaign,
  live,
  isSubmitting,
  onCancel,
  onConfirm,
  readCampaign = fetchOnChainCampaignState,
}: RefundEscrowDialogProps) {
  const titleId = useId();
  const [state, setState] = useState<BudgetState>(() =>
    live
      ? { status: "loading" }
      : {
          status: "ready",
          budget: campaign.escrowBalance,
          active: campaign.status !== "Completed",
        },
  );

  useEffect(() => {
    if (!live) return;
    const campaignId = campaign.onChainId;
    if (campaignId === undefined) {
      setState({ status: "error", message: "This campaign has no on-chain id." });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    readCampaign(campaignId)
      .then((chain) => {
        if (!cancelled) setState({ status: "ready", budget: chain.budget, active: chain.active });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "Could not read the campaign budget.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [live, campaign.onChainId, readCampaign]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSubmitting) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isSubmitting, onCancel]);

  const refundable = state.status === "ready" ? state.budget : 0;
  const canConfirm = state.status === "ready" && refundable > 0 && !isSubmitting;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="refund-escrow-dialog"
        className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-lg font-bold text-zinc-900 dark:text-white">
            Close campaign and refund escrow?
          </h2>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            aria-label="Cancel refund"
            className="rounded-lg p-1 text-zinc-400 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {campaign.name} (#{campaign.onChainId ?? campaign.id}) will be marked closed on-chain and
          stop accepting sales. This cannot be undone.
        </p>

        <div className="mt-5 rounded-2xl bg-slate-50 p-4 dark:bg-zinc-950" aria-live="polite">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Refundable escrow {live ? "(live get_campaign)" : "(sandbox)"}
          </div>
          {state.status === "loading" && (
            <div role="status" className="mt-1 text-sm text-zinc-500">
              Reading the on-chain budget…
            </div>
          )}
          {state.status === "ready" && (
            <div data-testid="refundable-amount" className="mt-1 text-2xl font-black">
              {refundable.toLocaleString(undefined, { maximumFractionDigits: 7 })} XLM
            </div>
          )}
          {state.status === "error" && (
            <div role="alert" className="mt-1 flex items-center gap-2 text-sm text-rose-600">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {state.message}
            </div>
          )}
          {state.status === "ready" && refundable <= 0 && (
            <div role="alert" className="mt-1 text-sm text-amber-600">
              There is no remaining escrow to refund.
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => onConfirm(refundable)}
            disabled={!canConfirm}
            className="bg-indigo-600 text-white hover:bg-indigo-700"
          >
            <RotateCcw className="mr-2 h-4 w-4" />
            {isSubmitting ? "Refunding…" : "Confirm refund"}
          </Button>
        </div>
      </div>
    </div>
  );
}
