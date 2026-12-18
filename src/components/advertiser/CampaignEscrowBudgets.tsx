import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Coins, RefreshCw } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { useSafeWeb3 } from "../../hooks/useWeb3";
import type { Campaign } from "../../features/b2b/campaigns/types";
import {
  LOW_ESCROW_RATIO,
  explorerTxUrl,
  fetchAdvertiserCampaigns,
  fetchOnChainCampaignState,
  isLowEscrow,
  isOnChainTxHash,
  type OnChainCampaignState,
} from "../../lib/advertiserCampaigns";
import { decodeSorobanContractError } from "../../lib/stellar";

export interface CampaignEscrowBudgetsProps {
  /** How often each campaign's `get_campaign(id).budget` is re-read. */
  pollingIntervalMs?: number;
  /** Injectable for tests; default to the live index + contract reads. */
  loadCampaigns?: (address: string) => Promise<Campaign[]>;
  readCampaign?: (campaignId: number) => Promise<OnChainCampaignState>;
}

interface BudgetRow {
  campaign: Campaign;
  budget: number;
  active: boolean;
}

const MIN_POLL_MS = 3000;

/**
 * Live per-campaign escrow budgets (#700).
 *
 * Every `log_sale` deducts the commission from `campaign.budget` on-chain, so
 * the budget is re-read from `get_campaign` on an interval. A campaign whose
 * remaining escrow drops below 20% of its initial budget gets a warning with a
 * one-click Top Up Budget form that submits the contract's `top_up_budget`.
 *
 * Renders nothing for the mock connector or without a wallet: those balances
 * would not be on-chain.
 */
export function CampaignEscrowBudgets({
  pollingIntervalMs = 5000,
  loadCampaigns = fetchAdvertiserCampaigns,
  readCampaign = fetchOnChainCampaignState,
}: CampaignEscrowBudgetsProps) {
  const web3 = useSafeWeb3();
  const address = web3?.userAddress ?? null;
  const live = Boolean(
    web3?.isConnected && address && web3.connectorType && web3.connectorType !== "mock",
  );
  const topUp = web3?.topUpCampaignEscrow;

  const [rows, setRows] = useState<BudgetRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [topUpTarget, setTopUpTarget] = useState<Campaign | null>(null);
  const [topUpAmount, setTopUpAmount] = useState("500");
  const [topUpState, setTopUpState] = useState<
    | { status: "idle" }
    | { status: "sending" }
    | { status: "done"; txHash?: string }
    | { status: "error"; message: string }
  >({ status: "idle" });
  const campaignsRef = useRef<Campaign[]>([]);

  const refreshBudgets = useCallback(async () => {
    const campaigns = campaignsRef.current;
    try {
      const next = await Promise.all(
        campaigns.map(async (campaign) => {
          const chain = await readCampaign(campaign.onChainId ?? Number(campaign.id));
          return { campaign, budget: chain.budget, active: chain.active };
        }),
      );
      setRows(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read campaign budgets.");
    }
  }, [readCampaign]);

  useEffect(() => {
    if (!live || !address) {
      campaignsRef.current = [];
      setRows(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    loadCampaigns(address)
      .then((campaigns) => {
        if (cancelled) return;
        campaignsRef.current = campaigns;
        setRows(
          campaigns.map((campaign) => ({
            campaign,
            budget: campaign.escrowBalance,
            active: campaign.status !== "Completed",
          })),
        );
        timer = setInterval(() => void refreshBudgets(), Math.max(MIN_POLL_MS, pollingIntervalMs));
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load your campaigns.");
        }
      });
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [live, address, loadCampaigns, refreshBudgets, pollingIntervalMs]);

  if (!live) return null;

  const lowRows = (rows ?? []).filter(
    (row) => row.active && isLowEscrow(row.budget, row.campaign.escrowInitial),
  );

  const submitTopUp = async () => {
    if (!topUpTarget || !topUp) return;
    const amount = Number(topUpAmount);
    if (!(amount > 0)) {
      setTopUpState({ status: "error", message: "Enter an amount greater than zero." });
      return;
    }
    setTopUpState({ status: "sending" });
    try {
      const result = await topUp(topUpTarget.onChainId ?? Number(topUpTarget.id), amount);
      setTopUpState({ status: "done", txHash: result?.txHash });
      await refreshBudgets();
    } catch (err) {
      setTopUpState({ status: "error", message: decodeSorobanContractError(err) });
    }
  };

  return (
    <section
      aria-labelledby="campaign-escrow-budgets-title"
      data-testid="campaign-escrow-budgets"
      className="mt-6 pt-4 border-t border-slate-100 dark:border-zinc-800/60"
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          id="campaign-escrow-budgets-title"
          className="text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2"
        >
          <Coins className="w-4 h-4 text-indigo-500" />
          Campaign escrow (live get_campaign budget)
        </h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void refreshBudgets()}
          className="h-8 rounded-lg text-xs"
        >
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-xs text-rose-600">
          {error}
        </p>
      )}

      {lowRows.length > 0 && (
        <div
          role="alert"
          data-testid="low-escrow-warning"
          className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-200"
        >
          <div className="flex items-start gap-2 text-sm font-semibold">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              Low escrow: {lowRows.map((r) => r.campaign.name).join(", ")}{" "}
              {lowRows.length === 1 ? "is" : "are"} below {Math.round(LOW_ESCROW_RATIO * 100)}% of
              the initial budget. New sales will revert with InsufficientBudget once it runs out.
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {lowRows.map((row) => (
              <Button
                key={row.campaign.id}
                type="button"
                size="sm"
                onClick={() => {
                  setTopUpTarget(row.campaign);
                  setTopUpState({ status: "idle" });
                }}
                className="h-8 rounded-lg bg-amber-600 text-white hover:bg-amber-500 text-xs"
              >
                Top Up Budget · {row.campaign.name}
              </Button>
            ))}
          </div>
        </div>
      )}

      {topUpTarget && (
        <form
          aria-label={`Top up ${topUpTarget.name}`}
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submitTopUp();
          }}
        >
          <Input
            type="number"
            min={0}
            step="any"
            aria-label="Top-up amount (XLM)"
            value={topUpAmount}
            onChange={(e) => setTopUpAmount(e.target.value)}
            className="h-9 w-40 rounded-lg"
          />
          <Button
            type="submit"
            size="sm"
            disabled={topUpState.status === "sending"}
            className="h-9"
          >
            {topUpState.status === "sending" ? "Submitting top_up_budget…" : "Submit top_up_budget"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9"
            onClick={() => setTopUpTarget(null)}
          >
            Cancel
          </Button>
          {topUpState.status === "error" && (
            <p role="alert" className="w-full text-xs text-rose-600">
              {topUpState.message}
            </p>
          )}
          {topUpState.status === "done" && (
            <p role="status" className="w-full text-xs text-emerald-600">
              Budget topped up.{" "}
              {isOnChainTxHash(topUpState.txHash) && (
                <a href={explorerTxUrl(topUpState.txHash)} target="_blank" rel="noreferrer">
                  View on Stellar Expert
                </a>
              )}
            </p>
          )}
        </form>
      )}

      {rows && rows.length === 0 && (
        <p className="mt-3 text-xs text-zinc-500">No on-chain campaigns for this wallet yet.</p>
      )}

      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => {
            const pct =
              row.campaign.escrowInitial > 0
                ? Math.round((row.budget / row.campaign.escrowInitial) * 100)
                : 0;
            return (
              <li
                key={row.campaign.id}
                data-testid={`campaign-budget-${row.campaign.onChainId ?? row.campaign.id}`}
                className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-zinc-950/40 px-3 py-2 text-xs"
              >
                <span className="font-semibold">{row.campaign.name}</span>
                <span>
                  {row.budget.toLocaleString(undefined, { maximumFractionDigits: 7 })} /{" "}
                  {row.campaign.escrowInitial.toLocaleString()} XLM ({pct}%)
                  {!row.active && " · closed"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
