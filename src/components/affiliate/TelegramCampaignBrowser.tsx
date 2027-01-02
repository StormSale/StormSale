import { useState, useEffect, useRef } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { useTelegram } from "../../hooks/useTelegram";
import { useWeb3 } from "../../hooks/useWeb3";
import { useNotification } from "../../context/NotificationContext";
import { useCampaignWatchlist } from "../../hooks/useCampaignWatchlist";
import { fetchLiveTelegramCampaigns } from "../../lib/liveTelegramCampaigns";
import { getCampaignContractQuery } from "../../lib/stellar";
import { buildTrackingLink } from "../../lib/campaignAccess";
import {
  Send,
  Copy,
  Check,
  Search,
  Coins,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Star,
  StarOff,
} from "lucide-react";

export interface AffiliateCampaignItem {
  id: string;
  name: string;
  advertiser: string;
  category: string;
  asset: "USDC" | "EURC" | "XLM";
  commissionRate: string;
  clearingPeriod: string;
  totalPool: string;
  activeAffiliates: number;
  contractAddress: string;
  description: string;
}

export const DEFAULT_TELEGRAM_CAMPAIGNS: AffiliateCampaignItem[] = [
  {
    id: "camp-usdc-101",
    name: "Stellar USDC High-Yield Staking",
    advertiser: "Stellar Lumens DeFi Alliance",
    category: "DeFi & Yield",
    asset: "USDC",
    commissionRate: "12% per deposit",
    clearingPeriod: "7 Days",
    totalPool: "25,000 USDC",
    activeAffiliates: 48,
    contractAddress: "CCAMPAIGN_USDC_YIELD_01",
    description:
      "Promote Circle USDC liquid staking on Soroban. Instant payouts after 7d clearing.",
  },
  {
    id: "camp-eurc-202",
    name: "EURC Cross-Border Remittance",
    advertiser: "EuroPay Stellar Rail",
    category: "Fintech & Payments",
    asset: "EURC",
    commissionRate: "10 EURC flat / user",
    clearingPeriod: "3 Days",
    totalPool: "15,000 EURC",
    activeAffiliates: 32,
    contractAddress: "CCAMPAIGN_EURC_REMIT_02",
    description: "Attract European Web3 remittances with sub-cent fees on Stellar.",
  },
  {
    id: "camp-xlm-303",
    name: "StormSale Genesis Community Booster",
    advertiser: "StormSale Foundation",
    category: "Crypto Ecosystem",
    asset: "XLM",
    commissionRate: "15% on sale",
    clearingPeriod: "14 Days",
    totalPool: "50,000 XLM",
    activeAffiliates: 95,
    contractAddress: "CCAMPAIGN_XLM_GENESIS_03",
    description: "Official StormSale decentralized affiliate protocol launch campaign.",
  },
  {
    id: "camp-web3-404",
    name: "Web3 Security Audit Pass",
    advertiser: "CertiK & Soroban Guild",
    category: "Security & Dev",
    asset: "USDC",
    commissionRate: "20% per pass",
    clearingPeriod: "10 Days",
    totalPool: "18,000 USDC",
    activeAffiliates: 21,
    contractAddress: "CCAMPAIGN_USDC_AUDIT_04",
    description: "Smart contract automated security scanning subscriptions.",
  },
];

export const MOCK_TELEGRAM_CAMPAIGNS = DEFAULT_TELEGRAM_CAMPAIGNS;

export async function fetchTelegramCampaigns(): Promise<AffiliateCampaignItem[]> {
  return DEFAULT_TELEGRAM_CAMPAIGNS;
}

type LiveCampaignsState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; campaigns: AffiliateCampaignItem[] };

export interface TelegramCampaignBrowserProps {
  /** Injectable for tests; defaults to the backend index + `get_campaign`. */
  loadLiveCampaigns?: () => Promise<AffiliateCampaignItem[]>;
}

const defaultLoadLiveCampaigns = () =>
  fetchLiveTelegramCampaigns({
    fetchFn: (...args) => fetch(...args),
    getCampaign: getCampaignContractQuery,
  });

export const TelegramCampaignBrowser = ({
  loadLiveCampaigns = defaultLoadLiveCampaigns,
}: TelegramCampaignBrowserProps = {}) => {
  const { isTelegram, user, platform, shareReferral, copyReferralLink, triggerHaptic } =
    useTelegram();
  const { userAddress, isConnected, xlmBalance, connectorType } = useWeb3();
  // #715: live wallets browse active, funded on-chain campaigns; the fixture
  // list stays for the mock connector and the disconnected preview.
  const live = Boolean(isConnected && userAddress && connectorType && connectorType !== "mock");
  const [liveState, setLiveState] = useState<LiveCampaignsState>({ status: "loading" });
  const [liveTick, setLiveTick] = useState(0);
  const { showNotification } = useNotification();
  const { isWatched, toggleCampaign } = useCampaignWatchlist(userAddress);

  const [campaigns, setCampaigns] = useState<AffiliateCampaignItem[]>(DEFAULT_TELEGRAM_CAMPAIGNS);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedAsset, setSelectedAsset] = useState<string>("ALL");
  const [minCommission, setMinCommission] = useState<number>(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!live) return;
    let active = true;
    loadLiveCampaigns()
      .then((loaded) => active && setLiveState({ status: "ready", campaigns: loaded }))
      .catch(
        (err: unknown) =>
          active &&
          setLiveState({
            status: "error",
            message: err instanceof Error ? err.message : "Campaigns could not be loaded.",
          }),
      );
    return () => {
      active = false;
    };
  }, [live, loadLiveCampaigns, liveTick]);

  const retryLive = () => {
    setLiveState({ status: "loading" });
    setLiveTick((t) => t + 1);
  };

  useEffect(() => {
    fetchTelegramCampaigns().then((loaded) => {
      if (Array.isArray(loaded) && loaded.length > 0) {
        setCampaigns(loaded);
      }
    });
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const hasPositiveBalance = Boolean(
    isConnected && userAddress && parseFloat(xlmBalance || "0") > 0,
  );

  const canPerformAffiliateAction = Boolean(isConnected && userAddress && hasPositiveBalance);

  const shownCampaigns = live
    ? liveState.status === "ready"
      ? liveState.campaigns
      : []
    : campaigns;

  const filteredCampaigns = shownCampaigns.filter((campaign) => {
    const matchesSearch =
      campaign.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      campaign.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      campaign.advertiser.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesAsset = selectedAsset === "ALL" || campaign.asset === selectedAsset;
    const rateNumber = parseFloat(campaign.commissionRate.replace(/[^0-9.]/g, "") || "0");
    const matchesCommission = minCommission === 0 || rateNumber > minCommission;
    return matchesSearch && matchesAsset && matchesCommission;
  });

  // Live: the app's tracking link (`/?campaign=<on-chain id>&ref=<G…>`),
  // which also refuses private campaigns the affiliate is not approved for.
  const referralFor = (campaignId: string): { url: string; error?: string } => {
    if (!userAddress) return { url: "" };
    if (!live) return { url: `https://stormsale.xyz/c/${campaignId}?ref=${userAddress}` };
    try {
      return { url: buildTrackingLink(campaignId, userAddress) };
    } catch (err) {
      return { url: "", error: err instanceof Error ? err.message : String(err) };
    }
  };
  const getReferralUrl = (campaignId: string) => referralFor(campaignId).url;

  const handleCopy = async (campaignId: string) => {
    if (!isConnected || !userAddress) {
      showNotification({
        type: "warning",
        title: "Sign-In Required",
        message: "Sign in with your passkey to copy referral links.",
      });
      return;
    }
    if (!hasPositiveBalance) {
      showNotification({
        type: "warning",
        title: "Active Balance Required",
        message:
          "Your Stellar account requires a positive balance to participate in affiliate campaigns.",
      });
      return;
    }

    const { url, error } = referralFor(campaignId);
    if (!url) {
      triggerHaptic("error");
      showNotification({
        type: "error",
        title: "Link Not Available",
        message: error ?? "A referral link could not be built for this campaign.",
      });
      return;
    }
    const success = await copyReferralLink(url);
    if (success) {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
      setCopiedId(campaignId);
      copyTimeoutRef.current = setTimeout(() => setCopiedId(null), 2500);
    } else {
      showNotification({
        type: "error",
        title: "Copy Failed",
        message: "Unable to copy referral link to clipboard.",
      });
    }
  };

  const handleShare = (campaign: AffiliateCampaignItem) => {
    if (!isConnected || !userAddress) {
      showNotification({
        type: "warning",
        title: "Sign-In Required",
        message: "Sign in with your passkey before sharing referral links.",
      });
      return;
    }
    if (!hasPositiveBalance) {
      showNotification({
        type: "warning",
        title: "Active Balance Required",
        message:
          "Your Stellar account requires a positive balance to participate in affiliate campaigns.",
      });
      return;
    }

    const { url, error } = referralFor(campaign.id);
    if (!url) {
      showNotification({
        type: "error",
        title: "Link Not Available",
        message: error ?? "A referral link could not be built for this campaign.",
      });
      return;
    }
    const shareText = `🔥 Check out "${campaign.name}" on StormSale! Earn ${campaign.commissionRate} in ${campaign.asset}. Join here:`;
    shareReferral(url, shareText);
  };

  const handleToggleWatchlist = (campaign: AffiliateCampaignItem) => {
    const watched = toggleCampaign({
      id: campaign.id,
      name: campaign.name,
      advertiser: campaign.advertiser,
      category: campaign.category,
      asset: campaign.asset,
      commissionRate: campaign.commissionRate,
      clearingPeriod: campaign.clearingPeriod,
      totalPool: campaign.totalPool,
      contractAddress: campaign.contractAddress,
      description: campaign.description,
      status: "active",
    });
    triggerHaptic("selection");
    showNotification({
      type: watched ? "success" : "info",
      title: watched ? "Added to My Watchlist" : "Removed from My Watchlist",
      message: watched
        ? `${campaign.name} is now bookmarked. You will be notified when new escrow is deposited.`
        : `${campaign.name} was removed from your watchlist.`,
    });
  };

  return (
    <div className="space-y-6">
      {/* TMA Native Context Header / Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-sky-600 via-indigo-600 to-indigo-700 text-white p-6 sm:p-8 shadow-xl">
        <div className="absolute top-0 right-0 -mt-6 -mr-6 w-36 h-36 bg-white/10 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-white/20 backdrop-blur-md text-sky-100 border border-white/20">
                <Smartphone className="w-3.5 h-3.5" />
                {isTelegram
                  ? `Telegram Mini App (${platform.toUpperCase()})`
                  : "TMA Optimized Client"}
              </span>
              {user && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/30 text-emerald-200 border border-emerald-400/30">
                  <Sparkles className="w-3 h-3" />
                  {user.username ? `@${user.username}` : user.first_name}
                </span>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Telegram Community Affiliate Hub
            </h2>
            <p className="text-sky-100 text-sm mt-1 max-w-xl">
              Browse verified Soroban campaigns, share one-click referral links directly into
              Telegram chats, and earn multi-asset commissions.
            </p>
          </div>

          <div className="flex items-center gap-3 bg-white/10 backdrop-blur-md p-3.5 rounded-2xl border border-white/20 shrink-0">
            <Coins className="w-6 h-6 text-yellow-300" />
            <div>
              <div className="text-[11px] font-bold text-sky-200 uppercase tracking-wider">
                Connected Affiliate
              </div>
              <div className="text-xs font-mono font-bold text-white">
                {isConnected && userAddress
                  ? `${userAddress.slice(0, 5)}...${userAddress.slice(-4)}`
                  : "Preview Mode"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-white dark:bg-zinc-900/60 p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-sm">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search campaigns, tokens, or advertisers..."
            className="pl-10 h-10 border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 text-sm"
          />
        </div>

        {/* Asset Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {["ALL", "USDC", "EURC", "XLM"].map((asset) => (
            <button
              key={asset}
              onClick={() => {
                triggerHaptic("selection");
                setSelectedAsset(asset);
              }}
              className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all ${
                selectedAsset === asset
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-slate-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700"
              }`}
            >
              {asset === "ALL" ? "All Assets" : asset}
            </button>
          ))}
          <button
            onClick={() => {
              triggerHaptic("selection");
              setMinCommission(minCommission === 10 ? 0 : 10);
            }}
            data-testid="filter-commission-rate"
            aria-pressed={minCommission > 0}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl transition-all border ${
              minCommission > 0
                ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                : "bg-slate-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-transparent hover:bg-slate-200 dark:hover:bg-zinc-700"
            }`}
          >
            {minCommission > 0 ? ">10% Commission" : "Min >10% Rate"}
          </button>
        </div>
      </div>

      {/* Campaigns Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {filteredCampaigns.map((campaign) => {
          const isCopied = copiedId === campaign.id;
          const referralUrl = getReferralUrl(campaign.id);

          return (
            <Card
              key={campaign.id}
              data-testid={`campaign-card-${campaign.id}`}
              className="border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 rounded-2xl shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
            >
              <CardHeader className="p-5 pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800/50">
                        {campaign.category}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                          campaign.asset === "USDC"
                            ? "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-900/50"
                            : campaign.asset === "EURC"
                              ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/50"
                              : "bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-900/50"
                        }`}
                      >
                        {campaign.asset} Escrow
                      </span>
                    </div>
                    <CardTitle className="text-lg font-bold text-zinc-900 dark:text-white leading-snug">
                      {campaign.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                      By {campaign.advertiser}
                    </CardDescription>
                  </div>

                  <div className="flex items-start gap-2 shrink-0">
                    <div className="text-right">
                      <div className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                        {campaign.commissionRate}
                      </div>
                      <div className="text-[10px] text-zinc-400 font-medium">
                        Clearing: {campaign.clearingPeriod}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleWatchlist(campaign)}
                      data-testid={`watchlist-toggle-${campaign.id}`}
                      aria-pressed={isWatched(campaign.id)}
                      aria-label={
                        isWatched(campaign.id)
                          ? `Remove ${campaign.name} from watchlist`
                          : `Add ${campaign.name} to watchlist`
                      }
                      title={
                        isWatched(campaign.id)
                          ? "Remove from My Watchlist"
                          : "Bookmark to My Watchlist"
                      }
                      className={`rounded-xl border p-2 transition-colors ${
                        isWatched(campaign.id)
                          ? "border-amber-200 bg-amber-50 text-amber-500 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:hover:bg-amber-500/20"
                          : "border-slate-200 bg-white text-zinc-400 hover:border-amber-300 hover:text-amber-500 dark:border-zinc-700 dark:bg-zinc-900"
                      }`}
                    >
                      {isWatched(campaign.id) ? (
                        <Star className="w-4 h-4 fill-current" />
                      ) : (
                        <StarOff className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-5 pt-0 space-y-4">
                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  {campaign.description}
                </p>

                {/* Pool & Affiliates stats bar */}
                <div className="flex items-center justify-between text-xs py-2 px-3 bg-slate-50 dark:bg-zinc-950 rounded-xl border border-slate-100 dark:border-zinc-800/80">
                  <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Pool: {campaign.totalPool}</span>
                  </div>
                  {!live && (
                    <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                      <Users className="w-3.5 h-3.5 text-indigo-500" />
                      <span>{campaign.activeAffiliates} Affiliates</span>
                    </div>
                  )}
                </div>

                {/* Referral Link Box */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={`referral-link-${campaign.id}`}
                    className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider"
                  >
                    Your Referral Link
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`referral-link-${campaign.id}`}
                      readOnly
                      value={
                        !isConnected || !userAddress
                          ? "Sign in to view referral link"
                          : !hasPositiveBalance
                            ? "Fund account with balance to activate link"
                            : referralUrl || "Apply to this private campaign to get a link"
                      }
                      className="h-9 text-xs font-mono bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 rounded-lg truncate select-all"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid={`btn-copy-campaign-${campaign.id}`}
                      disabled={!canPerformAffiliateAction}
                      onClick={() => handleCopy(campaign.id)}
                      className="h-9 px-3 rounded-lg border-slate-200 dark:border-zinc-800 shrink-0 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
                      title={
                        !canPerformAffiliateAction
                          ? "Sign in with a funded account to copy"
                          : "Copy Link (triggers haptic)"
                      }
                    >
                      {isCopied ? (
                        <Check className="w-4 h-4 text-emerald-500" />
                      ) : (
                        <Copy className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
                      )}
                    </Button>
                  </div>
                </div>

                {/* Action Buttons: 1-Click Share & Copy */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Button
                    disabled={!canPerformAffiliateAction}
                    onClick={() => handleShare(campaign)}
                    className="h-10 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Share to Chat
                  </Button>

                  <Button
                    variant="outline"
                    disabled={!canPerformAffiliateAction}
                    onClick={() => handleCopy(campaign.id)}
                    className={`h-10 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                      isCopied
                        ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400"
                        : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {live && liveState.status === "loading" && (
        <p role="status" className="text-center py-12 text-sm font-semibold text-zinc-500">
          Loading live campaigns from Soroban…
        </p>
      )}
      {live && liveState.status === "error" && (
        <div
          role="alert"
          className="text-center py-12 bg-white dark:bg-zinc-900/50 rounded-2xl border border-rose-200 dark:border-rose-900"
        >
          <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">
            Live campaigns could not be loaded: {liveState.message}
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={retryLive}>
            Retry
          </Button>
        </div>
      )}
      {live && liveState.status === "ready" && liveState.campaigns.length === 0 && (
        <div className="text-center py-12 bg-white dark:bg-zinc-900/50 rounded-2xl border border-slate-200 dark:border-zinc-800">
          <p className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            No active funded campaigns on-chain right now.
          </p>
        </div>
      )}
      {filteredCampaigns.length === 0 && shownCampaigns.length > 0 && (
        <div className="text-center py-12 bg-white dark:bg-zinc-900/50 rounded-2xl border border-slate-200 dark:border-zinc-800">
          <p className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            No campaigns found matching "{searchQuery}".
          </p>
        </div>
      )}
    </div>
  );
};
