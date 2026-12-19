import { ArrowRight, Megaphone, Plus, Shield, TrendingUp, Users } from "lucide-react";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { STELLAR_CONFIG } from "../../config/stellar";
import { explorerTxUrl, isStellarTxHash, type AdvertiserKpis } from "../../lib/advertiserLive";
import type { LiveStatus } from "../../hooks/useAdvertiserLive";

const xlm = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} XLM`;

const EMPTY: AdvertiserKpis = {
  activeCampaigns: 0,
  totalCampaigns: 0,
  totalLockedEscrowXlm: 0,
  verifiedSales: 0,
  paidCommissionsXlm: 0,
  escrowByCampaign: [],
  recentEvents: [],
};

export interface LiveKpiState {
  status: LiveStatus;
  kpis: AdvertiserKpis | null;
  error?: string;
}

/** Where the figures come from, shown under the cards. */
function sourceNote(state: LiveKpiState): string {
  if (state.status === "idle") {
    return "Live figures appear once a Stellar wallet is connected to the deployed StormSale contract.";
  }
  if (state.status === "loading" && !state.kpis) return "Reading campaigns from Stellar Testnet…";
  if (state.status === "error") {
    return `Could not refresh from Stellar Testnet: ${state.error}.${
      state.kpis ? " Showing the last figures read." : ""
    }`;
  }
  return "Read live from the StormSale contract on Stellar Testnet.";
}

/**
 * Overview KPI cards computed from live contract state (#699). With no live
 * data they show zeros and an onboarding prompt, never placeholder figures.
 */
export function AdvertiserKpiCards({
  state,
  onCreateCampaign,
}: {
  state: LiveKpiState;
  onCreateCampaign: () => void;
}) {
  const kpis = state.kpis ?? EMPTY;
  const maxLocked = Math.max(0, ...kpis.escrowByCampaign.map((c) => c.lockedXlm));
  const showOnboarding = state.status !== "loading" && kpis.totalCampaigns === 0;

  return (
    <div className="space-y-3 mb-8" data-testid="advertiser-kpis">
      {showOnboarding && (
        <div
          data-testid="advertiser-kpi-onboarding"
          className="p-5 rounded-2xl border border-dashed border-indigo-300 dark:border-indigo-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <p className="text-sm text-zinc-700 dark:text-zinc-300">
            No campaigns on-chain yet. Create one to lock escrow and start tracking partner sales.
          </p>
          <Button onClick={onCreateCampaign} className="rounded-xl shrink-0">
            <Plus className="w-4 h-4 mr-1" />
            Create your first campaign
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="md:col-span-2 bg-white/80 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-800 rounded-[2rem] shadow-sm">
          <CardContent className="p-8 h-full flex flex-col justify-between">
            <div className="flex justify-between items-start mb-8">
              <div>
                <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
                  Total Locked Escrow
                </p>
                <p
                  className="text-5xl font-black text-zinc-900 dark:text-white"
                  data-testid="kpi-locked-escrow"
                >
                  {xlm(kpis.totalLockedEscrowXlm)}
                </p>
              </div>
              <div className="w-12 h-12 bg-indigo-50 dark:bg-indigo-500/10 rounded-2xl flex items-center justify-center">
                <TrendingUp className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
              </div>
            </div>
            {kpis.escrowByCampaign.length > 0 ? (
              <div
                className="relative h-32 w-full flex items-end gap-2"
                aria-label="Locked escrow per active campaign"
                data-testid="kpi-escrow-bars"
              >
                {kpis.escrowByCampaign.map((c) => (
                  <div
                    key={c.id}
                    title={`Campaign #${c.id}: ${xlm(c.lockedXlm)}`}
                    className="w-full bg-indigo-200 dark:bg-indigo-900/50 rounded-t-sm"
                    style={{
                      height: `${maxLocked > 0 ? Math.max(4, (c.lockedXlm / maxLocked) * 100) : 4}%`,
                    }}
                  />
                ))}
              </div>
            ) : (
              <p className="text-xs text-zinc-500">No escrow is locked in an active campaign.</p>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card className="flex-1 bg-white/80 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-800 rounded-[2rem] shadow-sm">
            <CardContent className="p-6 h-full flex items-center space-x-4">
              <div className="w-12 h-12 bg-emerald-50 dark:bg-emerald-500/10 rounded-2xl flex items-center justify-center">
                <Megaphone className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                  Active Campaigns
                </p>
                <div className="flex items-baseline space-x-2">
                  <p
                    className="text-3xl font-black text-zinc-900 dark:text-white"
                    data-testid="kpi-active-campaigns"
                  >
                    {kpis.activeCampaigns}
                  </p>
                  <span className="text-xs font-bold text-zinc-500">
                    of {kpis.totalCampaigns} created
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="flex-1 bg-white/80 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-800 rounded-[2rem] shadow-sm">
            <CardContent className="p-6 h-full flex items-center space-x-4">
              <div className="w-12 h-12 bg-amber-50 dark:bg-amber-500/10 rounded-2xl flex items-center justify-center">
                <Users className="w-6 h-6 text-amber-600 dark:text-amber-400" />
              </div>
              <div>
                <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                  Verified Sales
                </p>
                <div className="flex items-baseline space-x-2">
                  <p
                    className="text-3xl font-black text-zinc-900 dark:text-white"
                    data-testid="kpi-verified-sales"
                  >
                    {kpis.verifiedSales}
                  </p>
                  <span
                    className="text-xs font-bold text-amber-600"
                    data-testid="kpi-paid-commissions"
                  >
                    {xlm(kpis.paidCommissionsXlm)} paid out
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <p
        className="text-xs text-zinc-500 dark:text-zinc-400"
        role="status"
        data-testid="advertiser-kpi-source"
      >
        {sourceNote(state)} Sales and payouts cover the RPC's recent event window.
      </p>
    </div>
  );
}

const EVENT_LABELS: Record<string, string> = {
  "camp/created": "Campaign Created",
  "camp/topup": "Escrow Topped Up",
  "camp/refund": "Escrow Refunded",
  "sale/logged": "Sale Logged",
  "sale/audited": "Sale Audited",
  "payout/claimed": "Commission Paid",
};

/** The advertiser's most recent contract events, each linked to its transaction. */
export function AdvertiserEventLedger({ state }: { state: LiveKpiState }) {
  const events = state.kpis?.recentEvents ?? [];
  return (
    <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm rounded-[2rem] bg-white/50 dark:bg-zinc-900/30">
      <CardHeader className="border-b border-slate-100 dark:border-zinc-800/50 p-6 md:p-8">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
              Event Ledger
            </CardTitle>
            <CardDescription className="text-zinc-500 dark:text-zinc-400 mt-1">
              Your campaigns' recent on-chain contract events
            </CardDescription>
          </div>
          <Shield className="w-6 h-6 text-indigo-500" />
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {events.length === 0 ? (
          <p className="p-6 text-sm text-zinc-500" data-testid="event-ledger-empty">
            No contract events for your campaigns yet.
          </p>
        ) : (
          <ul
            className="divide-y divide-slate-100 dark:divide-zinc-800/50"
            data-testid="event-ledger"
          >
            {events.map((event, index) => {
              const kind = event.topics.slice(0, 2).join("/");
              const campaignId = Array.isArray(event.value) ? String(event.value[0]) : "?";
              return (
                <li key={`${event.txHash ?? "event"}-${index}`} className="p-6 text-sm">
                  <div className="flex items-center justify-between font-bold text-zinc-900 dark:text-white">
                    <span>{EVENT_LABELS[kind] ?? kind}</span>
                    <span className="font-mono text-xs">Campaign #{campaignId}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-zinc-500 mt-1">
                    {isStellarTxHash(event.txHash) ? (
                      <a
                        href={explorerTxUrl(event.txHash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono underline"
                      >
                        Tx: {event.txHash.slice(0, 4)}…{event.txHash.slice(-4)}
                      </a>
                    ) : (
                      <span />
                    )}
                    {event.ledgerClosedAt && (
                      <time dateTime={event.ledgerClosedAt}>
                        {new Date(event.ledgerClosedAt).toLocaleString()}
                      </time>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="p-4 border-t border-slate-100 dark:border-zinc-800/50">
          <Button
            asChild
            variant="ghost"
            className="w-full text-indigo-600 dark:text-indigo-400 font-bold rounded-xl h-12"
          >
            <a
              href={`${STELLAR_CONFIG.explorerUrl}/contract/${STELLAR_CONFIG.contractId}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View Contract on Explorer <ArrowRight className="w-4 h-4 ml-2" />
            </a>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
