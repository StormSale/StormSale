import React, { useContext, useEffect, useState } from "react";
import { type AdvertiserBrandConfig, evaluateWcagCompliance } from "../../lib/branding";
import { Web3Context } from "../../context/Web3Context";
import {
  decodeSorobanContractError,
  getCampaignContractQuery,
  type CampaignContractData,
} from "../../lib/stellar";
import { isValidReferralStellarAddress, parseCampaignIdParam } from "../../lib/referralAttribution";
import { useCheckoutAttribution } from "../../hooks/useCheckoutAttribution";
import { fetchCampaign } from "../../utils/api";
import {
  Shield,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  X,
  Copy,
  Check,
  ShoppingBag,
  Star,
  StarOff,
} from "lucide-react";
import { Button } from "../ui/button";
import { useCampaignWatchlist } from "../../hooks/useCampaignWatchlist";
import { mergeCampaignMetadata } from "../../lib/api";

interface BrandedCampaignViewProps {
  brandConfig: AdvertiserBrandConfig;
  onClose?: () => void;
  isStandalone?: boolean;
  /** Campaign to load; defaults to the `?c=` URL parameter (#706). */
  campaignId?: number | string | null;
}

interface CampaignBackendMetadata {
  name?: string;
  description?: string;
  category?: string;
  productUrl?: string;
  brand?: string;
}

type CampaignLoadState =
  | { status: "missing" | "invalid" | "loading" }
  | {
      status: "loaded";
      campaign: CampaignContractData;
      metadata: CampaignBackendMetadata | null;
    }
  | { status: "not-found" }
  | { status: "error"; message: string };

/** Formats an on-chain commission rate (basis points) as a percentage. */
export function formatCampaignCommission(commissionRateBps: number): string {
  const percent = commissionRateBps / 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, "")}%`;
}

/** Formats a smallest-unit escrow balance (7 decimals) with its asset code. */
export function formatCampaignBudget(stroops: bigint, assetCode: string = "XLM"): string {
  const negative = stroops < 0n;
  const absolute = negative ? -stroops : stroops;
  const whole = (absolute / 10_000_000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (absolute % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""} ${assetCode}`;
}

/** Formats an on-chain clearing period (seconds) for display. */
export function formatClearingPeriod(clearingPeriodSecs: number): string {
  if (!Number.isFinite(clearingPeriodSecs) || clearingPeriodSecs <= 0) return "Immediate";
  const units: Array<[number, string]> = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  const parts: string[] = [];
  let remaining = Math.floor(clearingPeriodSecs);
  for (const [size, label] of units) {
    const value = Math.floor(remaining / size);
    if (value > 0) {
      parts.push(`${value} ${label}${value === 1 ? "" : "s"}`);
      remaining -= value * size;
    }
    if (parts.length === 2) break;
  }
  return parts.join(" ");
}

export interface CampaignAvailability {
  purchasable: boolean;
  label: "Active" | "Closed" | "Out of Budget";
}

/** A campaign can only take purchases while active with budget remaining. */
export function getCampaignAvailability(campaign: CampaignContractData): CampaignAvailability {
  if (!campaign.active) return { purchasable: false, label: "Closed" };
  if (campaign.remaining_budget <= 0n) return { purchasable: false, label: "Out of Budget" };
  return { purchasable: true, label: "Active" };
}

function metadataString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 280) : undefined;
}

function toBackendMetadata(value: unknown): CampaignBackendMetadata | null {
  if (!value || typeof value !== "object") return null;
  let record = value as Record<string, unknown>;
  // Accept { data | campaign | metadata } envelopes like the #702 client.
  for (const key of ["data", "campaign", "metadata"]) {
    const inner = record[key];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      record = inner as Record<string, unknown>;
      break;
    }
  }
  const metadata: CampaignBackendMetadata = {
    name: metadataString(record.name ?? record.title ?? record.campaignName),
    description: metadataString(record.description ?? record.desc),
    category: metadataString(record.category),
    productUrl: metadataString(
      record.productUrl ?? record.product_url ?? record.url ?? record.externalUrl,
    ),
    brand: metadataString(record.brand ?? record.brandName ?? record.brand_name),
  };
  return metadata.name ||
    metadata.description ||
    metadata.category ||
    metadata.productUrl ||
    metadata.brand
    ? metadata
    : null;
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export const BrandedCampaignView: React.FC<BrandedCampaignViewProps> = ({
  brandConfig,
  onClose,
  isStandalone = false,
  campaignId: campaignIdProp,
}) => {
  const contrast = evaluateWcagCompliance(brandConfig.primaryColor);
  const textColor = contrast.recommendedTextColor;
  const web3 = useContext(Web3Context);
  const userAddress = web3?.userAddress ?? null;
  const { isWatched, toggleCampaign } = useCampaignWatchlist(web3?.userAddress);
  const [copiedCampaignId, setCopiedCampaignId] = useState<number | null>(null);
  const [purchasingCampaignId, setPurchasingCampaignId] = useState<number | null>(null);
  const [saleReceipt, setSaleReceipt] = useState<{
    campaignId: number;
    txHash?: string;
    error?: string;
  } | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  const [rawCampaignId] = useState<string | null>(() => {
    if (campaignIdProp !== undefined && campaignIdProp !== null) return String(campaignIdProp);
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("c");
  });
  const campaignId = parseCampaignIdParam(rawCampaignId);
  const [loadState, setLoadState] = useState<CampaignLoadState>(() =>
    rawCampaignId === null || rawCampaignId === ""
      ? { status: "missing" }
      : campaignId === null
        ? { status: "invalid" }
        : { status: "loading" },
  );

  const { attribution, selfReferralBlocked } = useCheckoutAttribution(userAddress, campaignId);

  // Load the live campaign from the Soroban contract, enriched with backend
  // metadata when that service has any. No mock fallback (#706).
  useEffect(() => {
    if (campaignId === null) {
      setLoadState(
        rawCampaignId === null || rawCampaignId === ""
          ? { status: "missing" }
          : { status: "invalid" },
      );
      return;
    }
    let cancelled = false;
    setLoadState({ status: "loading" });
    void (async () => {
      const [contractResult, metadataResult] = await Promise.allSettled([
        getCampaignContractQuery(campaignId),
        fetchCampaign(String(campaignId)),
      ]);
      if (cancelled) return;
      if (contractResult.status === "rejected") {
        setLoadState({
          status: "error",
          message:
            decodeSorobanContractError(contractResult.reason) ||
            "Could not read this campaign from Stellar.",
        });
        return;
      }
      if (!contractResult.value) {
        setLoadState({ status: "not-found" });
        return;
      }
      setLoadState({
        status: "loaded",
        campaign: contractResult.value,
        metadata:
          metadataResult.status === "fulfilled" ? toBackendMetadata(metadataResult.value) : null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [campaignId, rawCampaignId, reloadCount]);

  const campaign = loadState.status === "loaded" ? loadState.campaign : null;
  const availability = campaign ? getCampaignAvailability(campaign) : null;
  const attributedAffiliate = attribution?.affiliateAddress ?? "";
  // Copying a referral link shares the connected wallet when it is a real
  // Stellar address; otherwise it re-shares the attributed affiliate.
  const shareableRef =
    userAddress && isValidReferralStellarAddress(userAddress) ? userAddress : attributedAffiliate;

  // Merge backend metadata (name/description/product URL/brand, #702) over
  // the live campaign; unavailable metadata falls back to "Campaign #<id>".
  const backendMetadata = loadState.status === "loaded" ? loadState.metadata : null;
  const mergedMetadata = campaign
    ? mergeCampaignMetadata(
        campaign.id,
        backendMetadata
          ? {
              campaignId: campaign.id,
              name: backendMetadata.name,
              description: backendMetadata.description,
              productUrl: backendMetadata.productUrl,
              brand: backendMetadata.brand,
            }
          : null,
      )
    : null;
  const displayName =
    mergedMetadata?.name ?? (campaign ? `Campaign #${campaign.id}` : "");

  const handleCopyReferralLink = async (campaignId: number) => {
    if (typeof window === "undefined") return;
    const base = `${window.location.origin}/?brand=${encodeURIComponent(brandConfig.subdomain)}`;
    const link = shareableRef
      ? `${base}&c=${campaignId}&ref=${encodeURIComponent(shareableRef)}`
      : `${base}&c=${campaignId}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedCampaignId(campaignId);
      setTimeout(() => setCopiedCampaignId((prev) => (prev === campaignId ? null : prev)), 2000);
    } catch {
      // Fallback if clipboard is blocked
    }
  };

  const handleTestSale = async (campaignId: number) => {
    if (!campaign || !availability?.purchasable) {
      setSaleReceipt({
        campaignId,
        error: `This campaign is ${availability?.label.toLowerCase() ?? "unavailable"} and cannot take purchases.`,
      });
      return;
    }
    if (selfReferralBlocked) {
      setSaleReceipt({
        campaignId,
        error: "Self-referral is not allowed: the connected wallet is the attributed affiliate.",
      });
      return;
    }
    if (!web3?.isConnected || typeof web3.logSaleOnChain !== "function") {
      setSaleReceipt({
        campaignId,
        error: "Sign in first to record a verified referral sale on Stellar Testnet.",
      });
      return;
    }
    // Credit the attributed affiliate captured from the referral link; with
    // no attribution the connected wallet is credited for the test purchase.
    const affiliateTarget = attributedAffiliate || web3.userAddress || "";
    if (!affiliateTarget) {
      setSaleReceipt({ campaignId, error: "No affiliate is attributed to this checkout yet." });
      return;
    }
    setPurchasingCampaignId(campaignId);
    setSaleReceipt(null);
    try {
      const res = await web3.logSaleOnChain(
        campaignId,
        affiliateTarget,
        100,
        undefined,
        campaign.commissionRatePercent,
      );
      setSaleReceipt({ campaignId, txHash: res.txHash });
    } catch (err) {
      setSaleReceipt({
        campaignId,
        error: decodeSorobanContractError(err) || "Could not record referral sale.",
      });
    } finally {
      setPurchasingCampaignId(null);
    }
  };

  return (
    <div
      className={`min-h-screen bg-slate-50 dark:bg-zinc-950 font-sans text-zinc-900 dark:text-white ${
        isStandalone ? "fixed inset-0 z-50 overflow-y-auto" : ""
      }`}
      style={
        {
          "--brand-primary": brandConfig.primaryColor,
          "--brand-secondary": brandConfig.secondaryColor,
        } as React.CSSProperties
      }
    >
      {/* Top Bar for Dynamic Subdomain Notice */}
      <div className="bg-zinc-900 text-white text-xs px-4 py-2 flex items-center justify-between border-b border-zinc-800">
        <div className="flex items-center space-x-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="font-mono text-zinc-400">
            https://
            {brandConfig.customDomain || `${brandConfig.subdomain}.stormsale.io`}
          </span>
          <span className="bg-zinc-800 text-[10px] uppercase font-bold px-2 py-0.5 rounded text-zinc-300">
            Verified Merchant Subdomain
          </span>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            className="text-zinc-400 hover:text-white flex items-center space-x-1 text-xs transition-colors"
          >
            <span>Close Preview</span>
            <X className="w-4 h-4 ml-1" />
          </button>
        )}
      </div>

      {/* Brand Header */}
      <header className="sticky top-0 z-40 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border-b border-slate-200/80 dark:border-zinc-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          <div className="flex items-center space-x-4">
            <img
              src={brandConfig.logoUrl}
              alt={brandConfig.brandName}
              className="w-12 h-12 rounded-2xl object-cover shadow-md border border-slate-200 dark:border-zinc-700"
              onError={(e) => {
                // Fallback icon placeholder if image fails to load
                (e.target as HTMLImageElement).src =
                  "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=200&auto=format&fit=crop&q=80";
              }}
            />
            <div>
              <h1 className="text-xl font-black tracking-tight text-zinc-900 dark:text-white">
                {brandConfig.brandName}
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                {brandConfig.tagline}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <div className="hidden sm:flex items-center space-x-1 text-xs text-zinc-500 dark:text-zinc-400 mr-2">
              <Shield className="w-3.5 h-3.5 text-emerald-500" />
              <span>Soroban Escrow Protected</span>
            </div>
            <Button
              style={{
                backgroundColor: brandConfig.primaryColor,
                color: textColor,
              }}
              className="rounded-xl font-bold text-sm shadow-lg hover:opacity-90 transition-opacity"
            >
              {brandConfig.ctaText || "Join Brand Marketplace"}
            </Button>
          </div>
        </div>
      </header>

      {/* Hero Banner Section */}
      <div className="relative overflow-hidden bg-zinc-900 text-white">
        <div
          className="absolute inset-0 bg-cover bg-center opacity-30 blur-[1px]"
          style={{ backgroundImage: `url(${brandConfig.bannerUrl})` }}
        />
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(135deg, ${brandConfig.primaryColor}88 0%, #09090b 100%)`,
          }}
        />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28">
          <div className="max-w-3xl space-y-6">
            <div className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-xs font-semibold text-white">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>Official Merchant Partner Portal</span>
            </div>

            <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight leading-tight">
              {brandConfig.heroHeadline}
            </h2>

            <p className="text-base sm:text-lg text-zinc-200 leading-relaxed max-w-2xl">
              {brandConfig.heroSubtitle}
            </p>

            <div className="pt-2 flex flex-wrap gap-4">
              <Button
                size="lg"
                style={{
                  backgroundColor: brandConfig.primaryColor,
                  color: textColor,
                }}
                className="rounded-2xl font-black text-base shadow-2xl hover:opacity-95 px-8 h-14"
              >
                <span>{brandConfig.ctaText}</span>
                <ArrowRight className="w-5 h-5 ml-2" />
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="rounded-2xl bg-white/10 hover:bg-white/20 text-white border-white/30 backdrop-blur-md h-14 px-6 text-base font-bold"
              >
                Contact Merchant
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Stats Bar */}
      <div className="bg-white dark:bg-zinc-900 border-b border-slate-200 dark:border-zinc-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
            <div>
              <div
                className="text-2xl sm:text-3xl font-black"
                style={{ color: brandConfig.primaryColor }}
              >
                {campaign ? formatCampaignCommission(campaign.commission_rate) : "—"}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 font-semibold mt-1">
                Campaign Commission Rate
              </div>
            </div>
            <div>
              <div
                className="text-2xl sm:text-3xl font-black"
                style={{ color: brandConfig.secondaryColor }}
              >
                {campaign
                  ? formatCampaignBudget(
                      campaign.remaining_budget,
                      campaign.assetCode ?? (campaign.asset ? "units" : "XLM"),
                    )
                  : "—"}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 font-semibold mt-1">
                Remaining Escrow Budget
              </div>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-black text-emerald-600 dark:text-emerald-400">
                {availability ? availability.label : "—"}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 font-semibold mt-1">
                Campaign Status
              </div>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-black text-purple-600 dark:text-purple-400">
                {campaign ? formatClearingPeriod(campaign.clearing_period) : "—"}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 font-semibold mt-1">
                Maturity Clearing Window
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Campaign (from ?c=, read from the Soroban contract) */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-8">
          <div>
            <h3 className="text-2xl sm:text-3xl font-black tracking-tight">
              Campaign on Stellar Escrow
            </h3>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
              Live terms read directly from the Soroban escrow contract
            </p>
          </div>
          {brandConfig.ipfsHash && (
            <div className="mt-4 md:mt-0 flex items-center space-x-2 text-xs font-mono text-zinc-500">
              <span>Decentralized IPFS Metadata:</span>
              <span className="font-bold text-zinc-800 dark:text-zinc-200">
                {brandConfig.ipfsHash}
              </span>
            </div>
          )}
        </div>

        {loadState.status === "missing" && (
          <div
            data-testid="live-campaign-missing"
            className="max-w-2xl mx-auto bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-8 text-center space-y-2"
          >
            <h4 className="text-lg font-bold">Open a campaign link</h4>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              This page shows one live campaign. Add its id to the link, for example{" "}
              <span className="font-mono">
                ?brand={brandConfig.subdomain}&amp;c=&lt;campaignId&gt;
              </span>
              , to load its on-chain terms.
            </p>
          </div>
        )}

        {loadState.status === "invalid" && (
          <div
            data-testid="live-campaign-invalid"
            role="alert"
            className="max-w-2xl mx-auto bg-white dark:bg-zinc-900 border border-rose-200 dark:border-rose-900 rounded-3xl p-8 text-center space-y-2"
          >
            <h4 className="text-lg font-bold">Invalid campaign link</h4>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              The campaign id in this link is not a whole-number campaign id. Check the link and try
              again.
            </p>
          </div>
        )}

        {loadState.status === "loading" && (
          <div
            data-testid="live-campaign-loading"
            role="status"
            className="max-w-2xl mx-auto bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-8 text-center"
          >
            <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">
              Loading campaign #{campaignId} from Stellar…
            </p>
          </div>
        )}

        {(loadState.status === "not-found" || loadState.status === "error") && (
          <div
            data-testid="live-campaign-unavailable"
            role="alert"
            className="max-w-2xl mx-auto bg-white dark:bg-zinc-900 border border-rose-200 dark:border-rose-900 rounded-3xl p-8 text-center space-y-4"
          >
            <div className="space-y-2">
              <h4 className="text-lg font-bold">
                {loadState.status === "not-found"
                  ? `Campaign #${campaignId} was not found on-chain`
                  : "Could not load this campaign"}
              </h4>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {loadState.status === "not-found"
                  ? "No campaign with this id exists in the escrow contract. Check the link and try again."
                  : loadState.message}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => setReloadCount((count) => count + 1)}
              className="rounded-xl font-semibold text-xs"
            >
              Retry
            </Button>
          </div>
        )}

        {loadState.status === "loaded" && campaign && availability && (
          <div className="max-w-2xl mx-auto">
            <div
              data-testid="live-campaign-card"
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm hover:shadow-xl transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-zinc-500 mb-2">
                  <span className="px-2.5 py-1 bg-slate-100 dark:bg-zinc-800 rounded-full font-mono">
                    #{campaign.id}
                  </span>
                  <span
                    data-testid="live-campaign-status"
                    className={
                      availability.purchasable
                        ? "text-emerald-600 dark:text-emerald-400 font-bold flex items-center"
                        : "text-rose-600 dark:text-rose-400 font-bold flex items-center"
                    }
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                    {availability.label}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        toggleCampaign({
                          id: String(campaign.id),
                          name: displayName,
                          advertiser: mergedMetadata?.brand || brandConfig.brandName,
                          category: backendMetadata?.category || "Live Campaign",
                          asset: campaign.assetCode ?? (campaign.asset ? "units" : "XLM"),
                          commissionRate: formatCampaignCommission(campaign.commission_rate),
                          clearingPeriod: formatClearingPeriod(campaign.clearing_period),
                          totalPool: formatCampaignBudget(
                            campaign.remaining_budget,
                            campaign.assetCode ?? (campaign.asset ? "units" : "XLM"),
                          ),
                          description:
                            mergedMetadata?.description ||
                            `Live campaign #${campaign.id} on Stellar escrow.`,
                          status: availability.purchasable ? "active" : "ended",
                          escrowReserve: Number(campaign.remaining_budget) / 10_000_000,
                          escrowAsset: campaign.assetCode ?? "XLM",
                        })
                      }
                      data-testid={`branded-watchlist-toggle-${campaign.id}`}
                      aria-pressed={isWatched(String(campaign.id))}
                      aria-label={
                        isWatched(String(campaign.id))
                          ? `Remove ${displayName} from watchlist`
                          : `Add ${displayName} to watchlist`
                      }
                      title={
                        isWatched(String(campaign.id))
                          ? "Remove from My Watchlist"
                          : "Bookmark to My Watchlist"
                      }
                      className={`rounded-lg border p-1.5 transition-colors ${
                        isWatched(String(campaign.id))
                          ? "border-amber-200 bg-amber-50 text-amber-500 dark:border-amber-500/30 dark:bg-amber-500/10"
                          : "border-slate-200 bg-white text-zinc-400 hover:border-amber-300 hover:text-amber-500 dark:border-zinc-700 dark:bg-zinc-900"
                      }`}
                    >
                      {isWatched(String(campaign.id)) ? (
                        <Star className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <StarOff className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <h4 className="text-lg font-bold text-zinc-900 dark:text-white mt-1">
                  {displayName}
                </h4>
                {backendMetadata?.category && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Category: {backendMetadata.category}
                  </p>
                )}
                {mergedMetadata?.description && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    {mergedMetadata.description}
                  </p>
                )}
                {mergedMetadata?.productUrl && (
                  <a
                    href={mergedMetadata.productUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline hover:opacity-80"
                  >
                    {mergedMetadata.brand || "View product"}
                  </a>
                )}

                <div className="mt-6 p-4 rounded-2xl bg-slate-50 dark:bg-zinc-800/50 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Commission Rate:</span>
                    <span
                      className="font-bold text-base"
                      style={{ color: brandConfig.primaryColor }}
                    >
                      {formatCampaignCommission(campaign.commission_rate)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Remaining Budget:</span>
                    <span className="font-bold text-zinc-800 dark:text-zinc-200">
                      {formatCampaignBudget(
                        campaign.remaining_budget,
                        campaign.assetCode ?? (campaign.asset ? "units" : "XLM"),
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Clearing Period:</span>
                    <span className="font-bold text-zinc-800 dark:text-zinc-200">
                      {formatClearingPeriod(campaign.clearing_period)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-500">Status:</span>
                    <span className="font-bold text-zinc-800 dark:text-zinc-200">
                      {campaign.active ? "Active" : "Closed"}
                    </span>
                  </div>
                  {campaign.advertiser && (
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Advertiser:</span>
                      <span
                        className="font-bold font-mono text-zinc-800 dark:text-zinc-200"
                        title={campaign.advertiser}
                      >
                        {shortAddress(campaign.advertiser)}
                      </span>
                    </div>
                  )}
                </div>

                <div
                  data-testid="checkout-affiliate"
                  className="mt-4 p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 text-xs space-y-1"
                >
                  {selfReferralBlocked ? (
                    <p className="text-rose-600 dark:text-rose-400 font-semibold">
                      Self-referral is not allowed: the connected wallet is the attributed
                      affiliate, so no affiliate will be credited for this checkout.
                    </p>
                  ) : attribution ? (
                    <>
                      <p className="text-zinc-500">Affiliate credited at checkout:</p>
                      <p
                        className="font-bold font-mono text-zinc-800 dark:text-zinc-200 break-all"
                        title={attribution.affiliateAddress}
                      >
                        {shortAddress(attribution.affiliateAddress)}
                      </p>
                      <p className="text-zinc-500">
                        Attribution saved until{" "}
                        {new Date(attribution.expiresAt).toLocaleDateString()}.
                      </p>
                    </>
                  ) : (
                    <p className="text-zinc-500">
                      No affiliate attributed yet. Open a referral link (
                      <span className="font-mono">?c={campaign.id}&amp;ref=G…</span>) and the
                      affiliate will be saved here for checkout.
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-6 space-y-2.5">
                <Button
                  type="button"
                  onClick={() => handleCopyReferralLink(campaign.id)}
                  style={{
                    backgroundColor: brandConfig.primaryColor,
                    color: textColor,
                  }}
                  className="w-full rounded-xl font-bold text-sm shadow hover:opacity-90 flex items-center justify-center gap-2"
                >
                  {copiedCampaignId === campaign.id ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Referral Link Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Join & Copy Referral Link</span>
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  data-testid="live-campaign-test-purchase"
                  disabled={
                    purchasingCampaignId === campaign.id ||
                    !availability.purchasable ||
                    selfReferralBlocked
                  }
                  onClick={() => handleTestSale(campaign.id)}
                  className="w-full rounded-xl font-semibold text-xs flex items-center justify-center gap-2"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>
                    {purchasingCampaignId === campaign.id
                      ? "Recording Sale..."
                      : availability.purchasable
                        ? "Complete Test Purchase (100 XLM)"
                        : `Test Purchase Unavailable (${availability.label})`}
                  </span>
                </Button>

                {saleReceipt?.campaignId === campaign.id && saleReceipt.txHash && (
                  <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 break-all">
                    Sale recorded: {saleReceipt.txHash.slice(0, 18)}...
                  </p>
                )}
                {saleReceipt?.campaignId === campaign.id && saleReceipt.error && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    {saleReceipt.error}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <footer className="border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 py-8 text-center text-xs text-zinc-500">
        <p>
          © 2026 {brandConfig.brandName}. Powered by{" "}
          <span className="font-bold text-zinc-800 dark:text-zinc-200">StormSale Protocol</span> on
          the Stellar Network.
        </p>
      </footer>
    </div>
  );
};
