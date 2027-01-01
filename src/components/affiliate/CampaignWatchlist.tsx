import { useEffect, useEffectEvent, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { Button } from "../ui/button";
import {
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Coins,
  PauseCircle,
  ShieldCheck,
  Star,
  StarOff,
  Trash2,
  Users,
} from "lucide-react";
import { useSafeWeb3 } from "../../hooks/useWeb3";
import { useCampaignWatchlist } from "../../hooks/useCampaignWatchlist";
import { useSorobanEventsActions } from "../../context/SorobanEventsContext";
import { useNotification } from "../../context/NotificationContext";
import {
  processDepositEscrowEvent,
  showBrowserNotification,
  type WatchlistDepositResult,
} from "../../lib/campaignWatchlist";
import type { SorobanStreamEvent } from "../../lib/sorobanEvents";

export interface CampaignWatchlistProps {
  /** Navigate to the public campaign marketplace / browser. */
  onBrowseCampaigns?: () => void;
}

const statusBadge = {
  active: {
    label: "Active",
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",
    icon: CheckCircle2,
  },
  paused: {
    label: "Paused",
    className:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
    icon: PauseCircle,
  },
  ended: {
    label: "Ended",
    className:
      "border-slate-200 bg-slate-100 text-slate-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
    icon: Clock,
  },
} as const;

export const CampaignWatchlist = ({ onBrowseCampaigns }: CampaignWatchlistProps) => {
  const web3 = useSafeWeb3();
  const {
    profileKey,
    campaigns,
    removeCampaign,
    notificationPermission,
    requestNotifications,
  } = useCampaignWatchlist(web3?.userAddress);

  const { showNotification } = useNotification();
  const sorobanActions = useSorobanEventsActions();
  const [recentDeposits, setRecentDeposits] = useState<WatchlistDepositResult[]>([]);

  const handleDepositEvent = useEffectEvent((event: SorobanStreamEvent) => {
    const result = processDepositEscrowEvent(profileKey, event);
    if (!result) return;
    setRecentDeposits((previous) => [result, ...previous].slice(0, 5));
    const delivered = showBrowserNotification(result.notification.title, {
      body: result.notification.body,
      tag: result.notification.tag,
    });
    showNotification({
      type: "info",
      title: result.notification.title,
      message: delivered
        ? result.notification.body
        : `${result.notification.body} Enable browser notifications to receive push alerts.`,
    });
  });

  useEffect(
    () =>
      sorobanActions.subscribeToTopic("deposit_escrow", (event) => handleDepositEvent(event)),
    [profileKey, sorobanActions],
  );

  const enableNotifications = async () => {
    const permission = await requestNotifications();
    if (permission === "granted") {
      showNotification({
        type: "success",
        title: "Browser Notifications Enabled",
        message:
          "You will receive a browser notification whenever a watched campaign receives new escrow funding.",
      });
    } else if (permission === "unsupported") {
      showNotification({
        type: "warning",
        title: "Notifications Unavailable",
        message: "This browser does not support Web Notifications.",
      });
    } else {
      showNotification({
        type: "warning",
        title: "Notifications Not Enabled",
        message:
          permission === "denied"
            ? "Browser notifications are blocked in your browser settings."
            : "Notification permission was dismissed. You can enable it later.",
      });
    }
  };

  return (
    <div className="space-y-6" data-testid="campaign-watchlist">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <span className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
            <Star className="h-3 w-3" />
            My Watchlist
          </span>
          <h2 className="text-3xl font-extrabold tracking-tight text-zinc-900 dark:text-white">
            Bookmarked Campaign Watchlist
          </h2>
          <p className="mt-2 max-w-2xl text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Bookmark campaigns from the marketplace to track their active status, commission rate,
            and live escrow reserve. Get notified the moment a merchant deposits more escrow.
          </p>
        </div>

        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-500" />
            Persisted to profile {profileKey.startsWith("user:") ? profileKey.slice(5, 13) + "…" : "local"}
          </div>
          {notificationPermission === "granted" ? (
            <span
              data-testid="watchlist-notification-status"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
            >
              <Bell className="h-3.5 w-3.5" />
              Browser escrow alerts enabled
            </span>
          ) : notificationPermission === "unsupported" ? (
            <span
              data-testid="watchlist-notification-status"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
            >
              <BellOff className="h-3.5 w-3.5" />
              Browser notifications unavailable
            </span>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void enableNotifications()}
              data-testid="watchlist-enable-notifications"
              className="rounded-xl"
            >
              <Bell className="mr-1.5 h-3.5 w-3.5" />
              {notificationPermission === "denied"
                ? "Notifications blocked"
                : "Enable browser alerts"}
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-[11px] font-medium text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-500" />
        </span>
        Listening for <code className="font-mono font-bold text-zinc-700 dark:text-zinc-300">deposit_escrow</code>{" "}
        contract events for {campaigns.length} watched campaign{campaigns.length === 1 ? "" : "s"}.
      </div>

      {recentDeposits.length > 0 && (
        <div className="space-y-2" data-testid="watchlist-recent-deposits">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Recent escrow deposits
          </h3>
          {recentDeposits.map((deposit, index) => (
            <div
              key={`${deposit.campaign.id}-${deposit.deposit.timestamp}-${index}`}
              className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
            >
              <Coins className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-bold">
                  {deposit.deposit.amount > 0
                    ? `+${deposit.deposit.amount.toLocaleString()} ${deposit.deposit.asset}`
                    : "New escrow funds"}{" "}
                  deposited to {deposit.campaign.name}
                </p>
                <p className="mt-0.5 text-[11px] opacity-80">
                  Current escrow reserve: {deposit.campaign.escrowReserve.toLocaleString()}{" "}
                  {deposit.campaign.escrowAsset}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {campaigns.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-500 dark:bg-amber-500/10 dark:text-amber-300">
            <Star className="h-7 w-7" />
          </div>
          <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
            No bookmarked campaigns yet
          </h3>
          <p className="mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
            Tap the star icon on any marketplace campaign card to save it here and monitor its
            escrow reserve.
          </p>
          {onBrowseCampaigns && (
            <Button
              type="button"
              onClick={onBrowseCampaigns}
              className="mt-5 rounded-xl"
              data-testid="watchlist-browse-campaigns"
            >
              <Star className="mr-1.5 h-4 w-4" />
              Browse campaigns
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {campaigns.map((campaign) => {
            const badge = statusBadge[campaign.status];
            const StatusIcon = badge.icon;
            return (
              <Card
                key={campaign.id}
                data-testid={`watchlist-card-${campaign.id}`}
                className="flex flex-col justify-between rounded-2xl border-slate-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/50"
              >
                <CardHeader className="p-5 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${badge.className}`}
                        >
                          <StatusIcon className="h-3 w-3" />
                          {badge.label}
                        </span>
                        <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-600 dark:border-indigo-800/50 dark:bg-indigo-900/40 dark:text-indigo-400">
                          {campaign.category}
                        </span>
                        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                          {campaign.asset} Escrow
                        </span>
                      </div>
                      <CardTitle className="text-lg font-bold leading-snug text-zinc-900 dark:text-white">
                        {campaign.name}
                      </CardTitle>
                      <CardDescription className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                        By {campaign.advertiser}
                      </CardDescription>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeCampaign(campaign.id)}
                      data-testid={`watchlist-remove-${campaign.id}`}
                      aria-label={`Remove ${campaign.name} from watchlist`}
                      title="Remove from watchlist"
                      className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-amber-500 transition-colors hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:hover:bg-amber-500/20"
                    >
                      <StarOff className="h-4 w-4" />
                    </button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 p-5 pt-0">
                  {campaign.description && (
                    <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                      {campaign.description}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-950">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        Commission Rate
                      </div>
                      <div className="mt-0.5 font-extrabold text-emerald-600 dark:text-emerald-400">
                        {campaign.commissionRate}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        Current Escrow Reserve
                      </div>
                      <div className="mt-0.5 inline-flex items-center gap-1 font-extrabold text-zinc-900 dark:text-white">
                        <Coins className="h-3.5 w-3.5 text-indigo-500" />
                        {campaign.escrowReserve.toLocaleString()} {campaign.escrowAsset}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      Clearing: {campaign.clearingPeriod}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      {campaign.totalPool}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => removeCampaign(campaign.id)}
                    className="w-full rounded-xl text-xs"
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Remove from watchlist
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default CampaignWatchlist;
