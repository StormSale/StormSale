import { useState, useEffect } from "react";
import { fetchCampaignOnChain, fetchSaleOnChain, isContractPaused } from "../../lib/stellar";
import { Button } from "../ui/button";
import { useWeb3 } from "../../hooks/useWeb3";
import {
  checkContractEscrowSolvency,
  decodeSorobanContractError,
  parseUnitsToBigInt,
  type EscrowSolvencyCheck,
} from "../../lib/stellar";
import { SUPPORTED_ESCROW_ASSETS, STELLAR_CONFIG } from "../../config/stellar";
import {
  checkSep24WithdrawAvailability,
  getAutoSwapAvailability,
  resolveAnchorDomain,
  type FeatureAvailability,
} from "../../lib/anchorHealth";
import { dispatchClaimPayoutEvent } from "../../lib/affiliateKpis";
import { useNotification } from "../../context/NotificationContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import {
  Zap,
  Clock,
  CheckCircle2,
  Layers,
  ShieldCheck,
  CheckSquare,
  Square,
  Sparkles,
  Loader2,
  Repeat,
  Lock,
  Building2,
  ExternalLink,
} from "lucide-react";
import {
  type ClaimableCampaignItem,
  type BatchClaimReceipt,
  fetchAffiliateMaturedClaims,
  calculateTotalClaimableXlm,
  isBelowMinClaimThreshold,
  getMinClaimThreshold,
} from "../../lib/batchClaim";
import {
  checkDailyPayoutCap,
  recordAffiliateClaim,
  getRolling24HourClaimVolume,
  getNextResetTimeMs,
  formatTimeUntilReset,
} from "../../lib/payoutCap";
import { loadAffiliatePreferences, shouldDeliverAffiliateNotification } from "./AffiliateSettings";
import { resolveActiveSplitPlan } from "../../lib/commissionSplit";
import {
  type AutoSwapConfig,
  type SwapToken,
  quoteSwap,
  toBaseUnits,
  formatBaseUnits,
} from "../../lib/sorobanDex";
import {
  isAffiliatePaused,
  fetchAuthoritativeAffiliatePauseState,
} from "../../lib/fraudRiskEngine";
import {
  buildTaxStatus,
  computeWithholding,
  isTaxFormRequired,
  loadTaxStatus,
  resolveWithholdingPct,
  saveTaxStatus,
  type TaxFormInput,
  type TaxStatus,
} from "../../lib/taxCompliance";
import { TaxFormModal } from "./TaxFormModal";
import { TaxStatusBanner } from "./TaxStatusBanner";
import { motion, AnimatePresence } from "framer-motion";
import { Sep24WithdrawModal } from "./Sep24WithdrawModal";
import { BatchClaimReceiptModal } from "../../features/b2c/payouts/BatchClaimReceiptModal";
import { useLiveRates } from "../../hooks/useLiveRates";

const SWAP_TARGET_TOKENS: SwapToken[] = ["USDC", "EURC", "XLM"];
const SLIPPAGE_PRESETS = [50, 100, 300];

export interface ClaimPayoutsProps {
  /** Overrides the earnings figure used for the tax-form threshold (USD). */
  cumulativeEarningsUsd?: number;
}

export const ClaimPayouts = ({ cumulativeEarningsUsd }: ClaimPayoutsProps) => {
  const { userAddress, connectorType, batchClaimPayoutsOnChain, claimPayoutOnChain, refreshBalances } =
    useWeb3();
  const { showNotification } = useNotification();
  const { xlmUsd, isStale } = useLiveRates();
  // Affiliate tax compliance (Issue #457)
  const [submittedTaxStatus, setSubmittedTaxStatus] = useState<TaxStatus | null>(null);
  const [taxModalRequested, setTaxModalRequested] = useState(false);
  const [taxPromptDismissed, setTaxPromptDismissed] = useState(false);
  const taxStatus = submittedTaxStatus ?? loadTaxStatus(userAddress || "");

  const [campaigns, setCampaigns] = useState<ClaimableCampaignItem[]>([]);
  const [campaignPreflights, setCampaignPreflights] = useState<Record<number, { blocker: string | null; canClaim: boolean }>>({});
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isBatchClaiming, setIsBatchClaiming] = useState(false);
  const [claimingId, setClaimingId] = useState<number | null>(null);
  const [claimedTxHashes, setClaimedTxHashes] = useState<Record<number, string>>({});
  const [receipt, setReceipt] = useState<BatchClaimReceipt | null>(null);
  const [escrowSolvency, setEscrowSolvency] = useState<EscrowSolvencyCheck | null>(null);
  const [isCheckingEscrow, setIsCheckingEscrow] = useState(false);

  const [isFrozen, setIsFrozen] = useState(() =>
    userAddress ? isAffiliatePaused(userAddress) : false,
  );

  useEffect(() => {
    let active = true;
    if (!userAddress) {
      setIsFrozen(false);
      return;
    }
    setIsFrozen(isAffiliatePaused(userAddress));
    fetchAuthoritativeAffiliatePauseState(userAddress).then((paused) => {
      if (active) setIsFrozen(paused);
    });
    return () => {
      active = false;
    };
  }, [userAddress]);

  // Auto-Swap on Claim (Issue #127)
  const [autoSwapEnabled, setAutoSwapEnabled] = useState(false);
  const [targetToken, setTargetToken] = useState<SwapToken>("USDC");
  const [maxSlippageBps, setMaxSlippageBps] = useState(100);

  // SEP-0024 Fiat Payout Bridge (Issue #137)
  const [sep24ModalOpen, setSep24ModalOpen] = useState(false);

  // Issue #733: the off-ramp and Auto-Swap controls are gated on what the
  // active network can actually settle. The anchor's live /info endpoint is
  // checked before the withdrawal flow can open, and nothing is simulated
  // silently: an unavailable feature says why.
  const isTestnet = STELLAR_CONFIG.network !== "PUBLIC";
  const anchorDomain = resolveAnchorDomain();
  const [anchorAvailability, setAnchorAvailability] = useState<FeatureAvailability | "checking">(
    "checking",
  );
  useEffect(() => {
    let active = true;
    setAnchorAvailability("checking");
    void checkSep24WithdrawAvailability(anchorDomain, "USDC").then((result) => {
      if (active) setAnchorAvailability(result);
    });
    return () => {
      active = false;
    };
  }, [anchorDomain]);
  const autoSwapAvailability = getAutoSwapAvailability();
  const sep24Available = anchorAvailability !== "checking" && anchorAvailability.status === "available";

  // Daily Commission Payout Cap per Affiliate per 24-Hour Window (Issue #156)
  const DAILY_PAYOUT_CAP_XLM = 1000;
  const [current24hVolume, setCurrent24hVolume] = useState<number>(0);
  const [resetTimeMs, setResetTimeMs] = useState<number>(() => Date.now() + 24 * 60 * 60 * 1000);

  const refreshQuota = () => {
    if (!userAddress) return;
    getRolling24HourClaimVolume(userAddress).then((vol) => {
    setCurrent24hVolume(vol);
    setResetTimeMs(getNextResetTimeMs(userAddress));
    });
  };

  useEffect(() => {
    refreshQuota();
  }, [userAddress]);

  const remainingDailyQuota = Math.max(0, DAILY_PAYOUT_CAP_XLM - current24hVolume);
  const timeUntilReset = formatTimeUntilReset(resetTimeMs);
  const isDailyCapReached = remainingDailyQuota <= 0;

  useEffect(() => {
    async function loadClaims() {
      const data = await fetchAffiliateMaturedClaims(userAddress || "", {
        connectorType: connectorType ?? undefined,
      });
      setCampaigns(data);
      // Select all matured campaigns by default
      const matured = data.filter((c) => c.status === "matured").map((c) => c.campaignId);
      setSelectedIds(matured);

      const preflightMap: Record<number, { blocker: string | null; canClaim: boolean }> = {};
      const paused = await isContractPaused();
      const now = Math.floor(Date.now() / 1000);

      for (const camp of data) {
        if (camp.status === "claimed") {
          preflightMap[camp.campaignId] = { blocker: null, canClaim: false };
          continue;
    }
        try {
          const sale = await fetchSaleOnChain(camp.campaignId);
          const campaignData = await fetchCampaignOnChain(camp.campaignId);

          if (paused) {
            preflightMap[camp.campaignId] = { blocker: "Protocol Paused", canClaim: false };
          } else if (sale && sale.claimed) {
            preflightMap[camp.campaignId] = { blocker: "Already Claimed", canClaim: false };
          } else if (sale && !sale.approved_by_auditor) {
            preflightMap[camp.campaignId] = { blocker: "Waiting for Auditor", canClaim: false };
          } else if (campaignData && sale) {
            const clearingPeriod = campaignData.clearing_period || (camp.clearingPeriodDays * 86400);
            const maturityTime = sale.timestamp + clearing_period;
            if (now < maturityTime) {
              const diffSec = maturityTime - now;
              const hours = Math.floor(diffSec / 3600);
              const mins = Math.floor((diffSec % 3600) / 60);
              const timeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
              preflightMap[camp.campaignId] = { blocker: `Clears in ${timeStr}`, canClaim: false };
            } else {
              preflightMap[camp.campaignId] = { blocker: null, canClaim: true };
            }
          } else {
            preflightMap[camp.campaignId] = { blocker: null, canClaim: camp.status === "matured" };
          }
        } catch {
          preflightMap[camp.campaignId] = { blocker: null, canClaim: camp.status === "matured" };
        }
      }
      setCampaignPreflights(preflightMap);
    }
    loadClaims();
  }, [userAddress, connectorType]);

  const selectedCampaigns = campaigns.filter((c) => selectedIds.includes(c.campaignId));
  const totalWithdrawableXlm = calculateTotalClaimableXlm(selectedCampaigns);
  const pendingBalanceXlm = campaigns
    .filter((c) => c.status !== "claimed")
    .reduce((acc, c) => acc + c.claimableXlm, 0);
  const isBatchBelowMin = isBelowMinClaimThreshold(totalWithdrawableXlm, "XLM");
  const maturedCount = campaigns.filter((c) => c.status === "matured").length;

  const settlementAssetCode = selectedCampaigns[0]?.assetCode ?? "XLM";

  useEffect(() => {
    let active = true;
    if (totalWithdrawableXlm <= 0) {
      setEscrowSolvency(null);
      setIsCheckingEscrow(false);
      return;
    }

    const assetConfig =
      SUPPORTED_ESCROW_ASSETS[settlementAssetCode as keyof typeof SUPPORTED_ESCROW_ASSETS] ??
      SUPPORTED_ESCROW_ASSETS.XLM;
    let requiredAmount: bigint;
    try {
      requiredAmount = parseUnitsToBigInt(totalWithdrawableXlm, assetConfig.decimals);
    } catch {
      setEscrowSolvency(null);
      setIsCheckingEscrow(false);
      return;
    }

    setIsCheckingEscrow(true);
    checkContractEscrowSolvency({
      tokenAddress: assetConfig.contractAddress,
      requiredAmount,
    })
      .then((result) => {
        if (active) setEscrowSolvency(result);
      })
      .finally(() => {
        if (active) setIsCheckingEscrow(false);
      });

    return () => {
      active = false;
    };
  }, [totalWithdrawableXlm, settlementAssetCode]);

  const earningsUsd =
    cumulativeEarningsUsd ??
    campaigns.reduce((sum, c) => sum + c.claimableXlm, 0) * xlmUsd;
  const taxFormRequired = isTaxFormRequired(earningsUsd, taxStatus);
  const totalWithdrawableUsd = totalWithdrawableXlm * xlmUsd;
  const withholdingPct = resolveWithholdingPct(earningsUsd, taxStatus);
  const withholding = computeWithholding(totalWithdrawableXlm, withholdingPct);

  // Prompt once when cumulative earnings cross the regulatory threshold.
  const isTaxModalOpen = taxModalRequested || (taxFormRequired && !taxPromptDismissed);

  const closeTaxModal = () => {
    setTaxModalRequested(false);
    setTaxPromptDismissed(true);
  };

  const handleTaxFormSubmit = (input: TaxFormInput) => {
    const status = buildTaxStatus(input);
    saveTaxStatus(userAddress || "", status);
    setSubmittedTaxStatus(status);
    setTaxModalRequested(false);
    setTaxPromptDismissed(true);
  };

  // Build the auto-swap config from current selections. Disabled when the
  // affiliate targets XLM (their native payout) or has the toggle off.
  const autoSwapConfig: AutoSwapConfig | null =
    autoSwapEnabled && autoSwapAvailability.status === "available" && targetToken !== "XLM"
      ? { enabled: true, tokenIn: "XLM", targetToken, maxSlippageBps }
      : null;

  // Live quote preview for the currently selected claim total.
  const swapQuote = (() => {
    if (!autoSwapConfig || totalWithdrawableXlm <= 0) return null;
    try {
      return quoteSwap(
        toBaseUnits(totalWithdrawableXlm, "XLM"),
        "XLM",
        targetToken,
        maxSlippageBps,
      );
    } catch {
      return null;
    }
  })();

  const toggleSelectAll = () => {
    if (selectedIds.length === maturedCount) {
      setSelectedIds([]);
    } else {
      setSelectedIds(campaigns.filter((c) => c.status === "matured").map((c) => c.campaignId));
    }
  };

  const toggleSelectCampaign = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  // 1-Click Automated Batch Claim Dispatcher
  const handleBatchClaim = async () => {
    if (selectedCampaigns.length === 0) return;
    if (isBatchBelowMin) {
      showNotification({
        type: "error",
        title: "Below Minimum Claim",
        message: `Minimum claimable balance is ${getMinClaimThreshold("XLM")} XLM.`,
      });
      return;
    }

    if (isFrozen) {
      showNotification({
        type: "error",
        title: "Payout Claims Frozen",
        message: "Your affiliate account is paused pending fraud risk review by the advertiser.",
      });
      return;
    }

    // Verify rolling 24-hour payout cap constraint (Issue #156)
    const capCheck = await checkDailyPayoutCap(
      userAddress || "",
      totalWithdrawableXlm,
      DAILY_PAYOUT_CAP_XLM,
    );
    if (!capCheck.allowed) {
      showNotification({
        type: "error",
        title: "Daily Claim Cap Exceeded",
        message:
          capCheck.reason ||
          "Daily maximum payout cap reached. Please wait for the 24-hour window to reset.",
      });
      return;
    }

    setIsBatchClaiming(true);
    showNotification({
      type: "info",
      title: "Assembling Batch Claim",
      message: `Bundling ${selectedCampaigns.length} Soroban invocations into a single Stellar transaction...`,
    });

    try {
      // Apply the affiliate's auto-split plan (if enabled & valid) so the claimed
      // total is routed across vault destinations inside the same atomic envelope.
      const splitPlan = resolveActiveSplitPlan(loadAffiliatePreferences());
      const resultReceipt = await batchClaimPayoutsOnChain(
        selectedCampaigns,
        splitPlan,
        autoSwapConfig,
      );
      setReceipt(resultReceipt);

      const successfulCampaignIds = resultReceipt.itemizedClaims.map((item) => item.campaignId);

      if (successfulCampaignIds.length > 0) {
        successfulCampaignIds.forEach((id) => {
          const camp = selectedCampaigns.find((c) => c.campaignId === id);
          if (camp) {
            recordAffiliateClaim(userAddress || "", camp.campaignId, camp.claimableXlm);
          }
      });
      refreshQuota();

        setCampaigns((prev)
          => prev.map((c) => (successfulCampaignIds.includes(c.campaignId) ? { ...c, status: "claimed" } : c))
      );
        setSelectedIds((prev) => prev.filter((id) => !successfulCampaignIds.includes(id)));
      dispatchClaimPayoutEvent({ txHash: resultReceipt.txHash });

      if (shouldDeliverAffiliateNotification("payout")) {
        const swapNote = resultReceipt.autoSwap
          ? ` Auto-swapped ≈ ${resultReceipt.autoSwap.expectedOut} ${resultReceipt.autoSwap.tokenOut} via ${resultReceipt.autoSwap.routerName}.`
          : "";
        showNotification({
          type: "success",
          title: "Batch Commission Claim Settled!",
            message: `Claimed ${resultReceipt.totalClaimedXlm} XLM across ${resultReceipt.itemizedClaims.length} campaigns in live Soroban batches.${swapNote}`,
          confetti: true,
          });
        }
      }

      if (resultReceipt.failedClaims && resultReceipt.failedClaims.length > 0) {
        showNotification({
          type: "error",
          title: "Partial Batch Failure",
          message: `${resultReceipt.failedClaims.length} campaign(s) failed settlement and remain claimable for retry.`,
        });
      }
    } catch (err: any) {
      console.error("Batch claim failure:", err);
      showNotification({
        type: "error",
        title: "Batch Claim Failed",
        message: err.message || "Failed to execute batch claim transaction.",
      });
    } finally {
      setIsBatchClaiming(false);
    }
  };

  // Individual campaign claim fallback
  const handleSingleClaim = async (campaignId: number) => {
    if (isFrozen) {
      showNotification({
        type: "error",
        title: "Payout Claims Frozen",
        message: "Your affiliate account is paused pending fraud risk review by the advertiser.",
      });
      return;
    }

    const target = campaigns.find((c) => c.campaignId === campaignId);
    const claimAmount = target?.claimableXlm || 0;

    if (isBelowMinClaimThreshold(claimAmount, target?.assetCode)) {
      showNotification({
        type: "error",
        title: "Below Minimum Claim",
        message: `Minimum claimable balance is ${getMinClaimThreshold(target?.assetCode)} ${target?.assetCode ?? "XLM"}.`,
      });
      return;
    }

    // Verify rolling 24-hour payout cap constraint (Issue #156)
    const capCheck = await checkDailyPayoutCap(userAddress || "", claimAmount, DAILY_PAYOUT_CAP_XLM);
    if (!capCheck.allowed) {
      showNotification({
        type: "error",
        title: "Daily Claim Cap Exceeded",
        message:
          capCheck.reason ||
          "Daily maximum payout cap reached. Please wait for the 24-hour window to reset.",
      });
      return;
    }

    setClaimingId(campaignId);
    showNotification({
      type: "info",
      title: "Claiming Commission",
      message: `Submitting Soroban claim_payout for Campaign #${campaignId}...`,
    });

    try {
      const res = await claimPayoutOnChain(campaignId, target?.assetCode, claimAmount);
      recordAffiliateClaim(userAddress || "", campaignId, claimAmount);
      refreshQuota();
      const txHash = res.txHash;
      if (txHash) {
        setClaimedTxHashes((prev) => ({ ...prev, [campaignId]: txHash }));
      }
      setCampaigns((prev) =>
        prev.map((c) => (c.campaignId === campaignId ? { ...c, status: "claimed" } : c)),
      );
      void refreshBalances?.();
      dispatchClaimPayoutEvent({ txHash: res.txHash, campaignId });
      if (shouldDeliverAffiliateNotification("payout")) {
        showNotification({
          type: "success",
          title: "Commission Paid Out!",
          message: `Settled on Stellar ledger. Tx: ${res.txHash ? res.txHash.slice(0, 10) + "..." : "Confirmed"}`,
          confetti: true,
          receiptTxHash: res.txHash || undefined,
        });
      }
    } catch (err: any) {
      showNotification({
        type: "error",
        title: "Claim Failed",
        message: decodeSorobanContractError(err) || "Failed to claim commission.",
      });
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <div className="space-y-8 pb-12" data-testid="claim-payouts-view">
      {/* Page Title */}
      <div>
        <h2 className="text-3xl font-extrabold text-zinc-900 dark:text-white tracking-tight">
          Commission Claims & Payouts
        </h2>
        <p className="text-zinc-500 dark:text-zinc-400 mt-1 font-medium">
          Matured commissions cleared by Soroban smart contract escrow are ready to withdraw.
        </p>
      </div>

      {/* Frozen Alert Banner (#152) */}
      {isFrozen && (
        <div
          role="alert"
          className="p-5 rounded-3xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-100 flex items-start gap-3 shadow-md"
          data-testid="banner-affiliate-frozen"
        >
          <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Lock className="w-4 h-4" />
          </div>
          <div>
            <h4 className="font-extrabold text-sm">Commission Payouts Frozen Pending Review</h4>
            <p className="text-xs text-rose-700 dark:text-rose-300 mt-1 leading-relaxed">
              Your wallet has been paused from withdrawing or claiming commission payouts by the
              advertiser due to statistical conversion velocity anomalies or click injection flags.
              Please reach out to campaign compliance to request an unfreeze review.
            </p>
          </div>
        </div>
      )}

      {/* Tax form status banner (Issue #457) */}
      <TaxStatusBanner
        status={taxStatus}
        required={taxFormRequired}
        onOpenForm={() => setTaxModalRequested(true)}
      />
      <TaxFormModal
        isOpen={isTaxModalOpen}
        onClose={closeTaxModal}
        onSubmit={handleTaxFormSubmit}
      />

      {/* 24-Hour Rolling Commission Payout Quota Banner (Issue #156) */}
      <div
        className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        data-testid="daily-payout-cap-banner"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 border border-indigo-100 dark:border-indigo-500/20">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="font-extrabold text-sm text-zinc-900 dark:text-white">
                Rolling 24-Hour Claim Quota
              </h4>
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                  !isDailyCapReached
                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400"
                    : "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-400"
                }`}
              >
                {!isDailyCapReached ? "Quota Available" : "Daily Cap Reached"}
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Advertiser daily limit:{" "}
              <strong>{DAILY_PAYOUT_CAP_XLM.toLocaleString()} XLM / 24h</strong>. Remaining:{" "}
              <span className="font-bold text-zinc-900 dark:text-white">
                {remainingDailyQuota.toFixed(2)} XLM
              </span>
              {current24hVolume > 0 && ` (Claimed: ${current24hVolume.toFixed(2)} XLM)`}.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-zinc-400 font-medium">Window Reset:</span>
          <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20">
            {timeUntilReset}
          </span>
        </div>
      </div>

      {/* Hero Dispatcher Card: Automated Batch Claim Dispatcher */}
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-900 via-zinc-900 to-black text-white p-6 sm:p-8 shadow-2xl border border-indigo-500/20"
      >
        <div className="absolute top-0 right-0 -translate-y-12 translate-x-12 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-500/30 text-xs font-bold text-indigo-300">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Automated 1-Click Multi-Campaign Dispatcher</span>
            </div>

            <h3 className="text-2xl sm:text-3xl font-black tracking-tight">
              Batch Claim All Matured Commissions
            </h3>

            <p className="text-sm text-zinc-300 leading-relaxed">
              Bundle multiple <code className="font-mono text-indigo-300">claim_payout</code>{" "}
              Soroban contract calls into a single Stellar transaction. Sign once and withdraw all
              eligible XLM directly to your wallet without separate prompts.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-zinc-400">
              <span className="flex items-center">
                <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-400" />
                Single Transaction Envelope
              </span>
              <span className="flex items-center">
                <ShieldCheck className="w-3.5 h-3.5 mr-1 text-indigo-400" />
                Atomic Ledger Settlement
              </span>
              <span className="flex items-center">
                <Zap className="w-3.5 h-3.5 mr-1 text-amber-400" />
                Zero Multiple Approval Hassle
              </span>
            </div>
          </div>

          {/* Right Action Box */}
          <div className="bg-white/10 backdrop-blur-xl border border-white/15 rounded-3xl p-6 flex flex-col items-center justify-center text-center min-w-[280px] space-y-4">
            <div>
              <div className="flex items-center justify-center gap-1.5">
              <div className="text-xs uppercase font-extrabold tracking-wider text-indigo-300">
                Total Withdrawable
              </div>
                {isStale && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30" data-testid="stale-rate-badge">
                    Est.
                  </span>
                )}
              </div>
              <div className="text-3xl sm:text-4xl font-black text-white mt-1">
                {totalWithdrawableXlm.toFixed(2)}{" "}
                <span className="text-lg font-bold text-indigo-400">XLM</span>
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5" data-testid="total-usd-equivalent">
                ≈ ${totalWithdrawableUsd.toFixed(2)} USD
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5" data-testid="pending-balance">
                Pending: {pendingBalanceXlm.toFixed(2)} XLM
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5">
                {selectedCampaigns.length} Campaign{selectedCampaigns.length !== 1 ? "s" : ""}{" "}
                Selected
              </div>
              {withholdingPct > 0 && (
                <div
                  className="text-[11px] text-amber-300 mt-2 space-y-0.5"
                  data-testid="withholding-summary"
                >
                  <div data-testid="withholding-pct">Tax withholding: {withholdingPct}%</div>
                  <div data-testid="withholding-net">
                    Withheld {withholding.withheldXlm.toFixed(2)} XLM · Net{" "}
                    {withholding.netXlm.toFixed(2)} XLM
                  </div>
                </div>
              )}
            </div>

            {(isCheckingEscrow || escrowSolvency || totalWithdrawableXlm > 0) && (
              <div
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${
                  escrowSolvency?.status === "verified"
                    ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                    : escrowSolvency?.status === "insufficient"
                      ? "bg-rose-500/20 border-rose-400/40 text-rose-300"
                      : "bg-amber-500/20 border-amber-400/40 text-amber-300"
                }`}
                data-testid="escrow-solvency-badge"
                data-solvency-status={
                  isCheckingEscrow ? "loading" : (escrowSolvency?.status ?? "unavailable")
                }
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {isCheckingEscrow
                    ? "Verifying Escrow On-Chain..."
                    : escrowSolvency?.status === "verified"
                      ? "Escrow Verified On-Chain"
                      : escrowSolvency?.status === "insufficient"
                        ? "Escrow Insufficient On-Chain"
                        : "Escrow Check Unavailable"}
                </span>
              </div>
            )}

            <Button
              size="lg"
              onClick={handleBatchClaim}
              loading={isBatchClaiming}
              cooldown
              disabled={
                isBatchClaiming || selectedCampaigns.length === 0 || isFrozen || isBatchBelowMin
              }
              className={`w-full rounded-2xl text-white font-extrabold text-sm h-13 px-6 transition-transform border-0 ${
                isFrozen
                  ? "bg-zinc-800 text-zinc-400 cursor-not-allowed opacity-70"
                  : "bg-gradient-to-r from-indigo-500 via-sky-500 to-indigo-600 hover:from-indigo-400 hover:to-sky-400 shadow-xl shadow-indigo-500/30 hover:scale-[1.02]"
              }`}
              data-testid="btn-batch-claim"
            >
              {isBatchClaiming ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  <span>Signing Single Envelope...</span>
                </>
              ) : isFrozen ? (
                <>
                  <Lock className="w-4 h-4 mr-2 text-rose-400" />
                  <span>Payouts Frozen (Review Pending)</span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4 mr-2" />
                  <span>
                    Claim All ({selectedCampaigns.length} Campaigns) •{" "}
                    {totalWithdrawableXlm.toFixed(2)} XLM
                  </span>
                </>
              )}
            </Button>

            {/* SEP-0024 Fiat Payout Bridge (Issue #137) â€“ AC1 */}
            <Button
              variant="outline"
              onClick={() => sep24Available && setSep24ModalOpen(true)}
              disabled={isFrozen || !userAddress || !sep24Available}
              className="w-full rounded-2xl border-2 border-indigo-400/40 dark:border-indigo-600/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 font-bold text-xs h-10 transition-colors"
              data-testid="btn-sep24-withdraw"
            >
              <Building2 className="w-4 h-4 mr-2" />
              Withdraw to Local Bank (SEP-0024)
            </Button>
            <p
              className="text-[11px] text-zinc-500 dark:text-zinc-400 text-center"
              data-testid="sep24-anchor-status"
              role="status"
            >
              {anchorAvailability === "checking"
                ? `Checking ${anchorDomain ?? "the anchor"} for live withdrawal availability…`
                : anchorAvailability.status === "available"
                  ? `Bank withdrawals are live on ${isTestnet ? "Testnet" : "Mainnet"} via ${anchorDomain}.`
                  : `Bank withdrawals are unavailable on ${isTestnet ? "Testnet" : "Mainnet"}: ${anchorAvailability.reason}`}
            </p>
          </div>
        </div>
      </motion.div>

      {/* Auto-Swap on Claim configuration (#127) */}
      <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl overflow-hidden">
        <CardContent className="p-6 sm:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/10 dark:bg-sky-600/20 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Repeat className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  Auto-Swap on Claim
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 max-w-md">
                  Route claimed XLM through Soroban DEX pools (Soroswap / Phoenix) into your target
                  token atomically — the swap settles in the same transaction as the claim.
                </p>
                <p
                  className="text-[11px] font-semibold mt-1 text-amber-700 dark:text-amber-400"
                  data-testid="auto-swap-availability"
                >
                  {autoSwapAvailability.status === "unavailable"
                    ? `Unavailable on Mainnet: ${autoSwapAvailability.reason}`
                    : autoSwapAvailability.preview
                      ? "Testnet preview: quotes use illustrative pool reserves and are estimates, not live DEX prices."
                      : null}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={autoSwapEnabled}
              data-testid="auto-swap-toggle"
              disabled={autoSwapAvailability.status === "unavailable"}
              onClick={() => autoSwapAvailability.status === "available" && setAutoSwapEnabled((v) => !v)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                autoSwapEnabled ? "bg-sky-600" : "bg-slate-200 dark:bg-zinc-700"
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  autoSwapEnabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          {autoSwapEnabled && (
            <div className="grid md:grid-cols-2 gap-5 pt-2 border-t border-slate-100 dark:border-zinc-800">
              {/* Target token */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Target token
                </div>
                <div className="flex flex-wrap gap-2">
                  {SWAP_TARGET_TOKENS.map((token) => {
                    const isActive = targetToken === token;
                    return (
                      <button
                        key={token}
                        type="button"
                        onClick={() => setTargetToken(token)}
                        aria-pressed={isActive}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                          isActive
                            ? "bg-sky-600 border-sky-600 text-white"
                            : "bg-slate-50 dark:bg-zinc-950/50 border-slate-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-sky-300"
                        }`}
                      >
                        {token}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Slippage tolerance */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Max slippage tolerance
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {SLIPPAGE_PRESETS.map((bps) => {
                    const isActive = maxSlippageBps === bps;
                    return (
                      <button
                        key={bps}
                        type="button"
                        onClick={() => setMaxSlippageBps(bps)}
                        aria-pressed={isActive}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                          isActive
                            ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-transparent"
                            : "bg-slate-50 dark:bg-zinc-950/50 border-slate-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400"
                        }`}
                      >
                        {(bps / 100).toFixed(2)}%
                      </button>
                    );
                  })}
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.01}
                    aria-label="Custom slippage percent"
                    value={(maxSlippageBps / 100).toFixed(2)}
                    onChange={(e) => {
                      const pct = parseFloat(e.target.value);
                      if (Number.isFinite(pct)) {
                        setMaxSlippageBps(Math.max(0, Math.min(10000, Math.round(pct * 100))));
                      }
                    }}
                    className="w-24 h-8 rounded-lg border-2 border-slate-200 dark:border-zinc-800 bg-background px-2 text-xs font-mono text-right"
                  />
                </div>
              </div>

              {/* Quote preview */}
              <div className="md:col-span-2 rounded-2xl border border-sky-100 dark:border-sky-900/50 bg-sky-50/50 dark:bg-sky-950/10 p-4">
                {targetToken === "XLM" ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Targeting XLM means no swap — commissions settle in their native payout asset.
                  </p>
                ) : swapQuote ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="text-[11px] uppercase font-bold tracking-wider text-sky-700 dark:text-sky-300">
                        You will receive (estimated)
                      </div>
                      <div className="text-lg font-black text-zinc-900 dark:text-white mt-0.5">
                        {formatBaseUnits(swapQuote.expectedOut, swapQuote.to)} {swapQuote.to}
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        Min. out after {maxSlippageBps} bps slippage:{" "}
                        <span className="font-mono font-bold">
                          {formatBaseUnits(swapQuote.minimumOut, swapQuote.to)} {swapQuote.to}
                        </span>
                      </div>
                    </div>
                    <div className="text-left sm:text-right text-[11px] text-zinc-500 dark:text-zinc-400">
                      <div>
                        Router:{" "}
                        <span className="font-bold text-zinc-700 dark:text-zinc-300">
                          {swapQuote.routerName}
                        </span>
                      </div>
                      <div>Hops: {swapQuote.route.hops.length}</div>
                      <div>
                        Price impact:{" "}
                        <span className="font-mono font-bold">
                          {(swapQuote.priceImpactBps / 100).toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Select at least one matured campaign to preview a swap quote.
                  </p>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Campaigns Table */}
      <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl overflow-hidden">
        <CardHeader className="pt-6 px-6 sm:px-8 pb-4 border-b border-slate-100 dark:border-zinc-800/60 flex flex-row items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 bg-indigo-500/10 dark:bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 rounded-xl flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                Active Campaign Clearing Escrow
              </CardTitle>
              <CardDescription className="text-xs text-zinc-500">
                Select campaigns to include in your 1-click batch withdrawal.
              </CardDescription>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleSelectAll}
            className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center space-x-1.5"
          >
            {selectedIds.length === maturedCount ? (
              <>
                <CheckSquare className="w-4 h-4" />
                <span>Deselect All</span>
              </>
            ) : (
              <>
                <Square className="w-4 h-4" />
                <span>Select All ({maturedCount})</span>
              </>
            )}
          </button>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-b border-slate-100 dark:border-zinc-800/60 bg-slate-50 dark:bg-zinc-950/50">
                  <TableHead className="w-12 pl-6 py-4">
                    <span className="sr-only">Select</span>
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase tracking-wider text-zinc-500 py-4">
                    Campaign
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase tracking-wider text-zinc-500 py-4">
                    Matured Sales
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase tracking-wider text-zinc-500 py-4">
                    Claimable Commission
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase tracking-wider text-zinc-500 py-4">
                    Status
                  </TableHead>
                  <TableHead className="text-xs font-bold uppercase tracking-wider text-zinc-500 py-4 pr-6 text-right">
                    Individual Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {campaigns.map((camp) => {
                  const preflight = campaignPreflights[camp.campaignId];
                  const blocker = preflight?.blocker ?? null;
                  const isMatured = preflight ? preflight.canClaim : camp.status === "matured";
                  const isClaimed = camp.status === "claimed";
                  const isSelected = selectedIds.includes(camp.campaignId);

                  return (
                    <TableRow
                      key={camp.campaignId}
                      className={`border-b border-slate-50 dark:border-zinc-900 transition-colors ${
                        isSelected
                          ? "bg-indigo-50/40 dark:bg-indigo-950/20"
                          : "hover:bg-slate-50/50 dark:hover:bg-zinc-900/30"
                      }`}
                    >
                      <TableCell className="pl-6 py-4">
                        <button
                          type="button"
                          disabled={!isMatured}
                          title={blocker || undefined}
                          onClick={() => toggleSelectCampaign(camp.campaignId)}
                          className={`p-1 rounded-md transition-colors ${
                            !isMatured
                              ? "opacity-30 cursor-not-allowed text-zinc-400"
                              : isSelected
                                ? "text-indigo-600 dark:text-indigo-400"
                                : "text-zinc-400 hover:text-zinc-600"
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5" />
                          ) : (
                            <Square className="w-5 h-5" />
                          )}
                        </button>
                      </TableCell>

                      <TableCell className="py-4">
                        <div className="font-bold text-sm text-zinc-900 dark:text-white">
                          {camp.campaignName}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                          ID #{camp.campaignId} • Clearing: {camp.clearingPeriodDays}d window
                          {camp.status === "pending_audit" && (
                            <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 font-semibold">
                              Awaiting Auditor Approval
                            </span>
                          )}
                          {(camp.status === "in_clearing" || camp.status === "clearing") && (
                            <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300 font-semibold">
                              In Clearing
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="py-4 font-semibold text-xs text-zinc-700 dark:text-zinc-300">
                        {camp.maturedSalesCount} Verified Sales
                      </TableCell>

                      <TableCell className="py-4">
                        <span className="font-black text-sm text-indigo-600 dark:text-indigo-400 font-mono">
                          {camp.claimableXlm.toFixed(2)} XLM
                        </span>
                      </TableCell>

                      <TableCell className="py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                            isClaimed
                              ? "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                              : isMatured
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400"
                                : "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400"
                          }`}
                        >
                          {isClaimed ? (
                            <CheckCircle2 className="w-3 h-3 text-zinc-500" />
                          ) : isMatured ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Clock className="w-3 h-3 text-amber-500" />
                          )}
                          {isClaimed ? "Claimed" : isMatured ? "Matured • Cleared" : "In Clearing"}
                        </span>
                      </TableCell>

                      <TableCell className="py-4 pr-6 text-right">
                        {isClaimed && claimedTxHashes[camp.campaignId] ? (
                          <a
                            href={`https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(claimedTxHashes[camp.campaignId])}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                            data-testid={`tx-link-${camp.campaignId}`}
                          >
                            <span>View Tx</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        ) : (
                          <div title={blocker || undefined} className="inline-block">
                          <Button
                            size="sm"
                            loading={claimingId === camp.campaignId}
                            cooldown
                            disabled={
                              !isMatured ||
                              isBelowMinClaimThreshold(camp.claimableXlm, camp.assetCode) ||
                              claimingId === camp.campaignId ||
                              isBatchClaiming ||
                              isFrozen
                            }
                            onClick={() => handleSingleClaim(camp.campaignId)}
                            className={`rounded-xl text-xs font-semibold h-8 px-3 transition-colors ${
                              isFrozen
                                ? "bg-zinc-800 text-zinc-400 cursor-not-allowed opacity-70"
                                : isMatured
                                  ? "bg-zinc-900 hover:bg-zinc-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white"
                                  : "bg-slate-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed"
                            }`}
                            data-testid={`btn-claim-single-${camp.campaignId}`}
                          >
                            {isFrozen ? (
                              <>
                                <Lock className="w-3 h-3 mr-1 text-rose-400" />
                                <span>Frozen</span>
                                </>)
                              : blocker ? (
                                <>
                                  <Clock className="w-3 h-3 mr-1 text-amber-400" />
                                  <span>{blocker}</span>
                              </>
                            ) : (
                              <>
                                <Zap className="w-3 h-3 mr-1" />
                                <span>
                                  {claimingId === camp.campaignId ? "Claiming..." : "Claim Single"}
                                </span>
                              </>
                            )}
                          </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Success Modal Itemizing Claimed Amounts */}
      <AnimatePresence>
        {receipt && <BatchClaimReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />}
        {/* SEP-0024 Hosted Fiat Payout Bridge Modal (Issue #137) â€“ AC2 & AC3 */}
        <Sep24WithdrawModal
          open={sep24ModalOpen}
          onClose={() => setSep24ModalOpen(false)}
          userAddress={userAddress ?? ""}
          anchorDomain={anchorDomain ?? undefined}
          assetCode="USDC"
          data-testid="sep24-withdraw-modal-root"
        />
      </AnimatePresence>
    </div>
  );
};
