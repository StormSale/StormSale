import React, { useState, useEffect, useMemo } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { InputField } from "../../components/ui/input-group";
import { InfoTooltip, TerminologyTooltip } from "../../components/ui/tooltip";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { useWeb3 } from "../../hooks/useWeb3";
import { useAccountReserve } from "../../hooks/useAccountReserve";
import { useNotification } from "../../context/NotificationContext";
import { useOrganization } from "../../hooks/useOrganization";
import {
  getCreateCampaignSchema,
  getFieldErrors,
  isPlainDecimalAmount,
} from "../../lib/validation";
import {
  createTargetedCampaignContractCall,
  decodeSorobanContractError,
  parseUnitsToBigInt,
  type AudienceType,
} from "../../lib/stellar";
import { postCampaignMetadata } from "../../lib/api";
import {
  announceCampaignsChanged,
  canCreateCampaigns,
  fundingBreakdown,
} from "../../lib/advertiserLive";
import { useCreateCampaignFee, useOnChainRole } from "../../hooks/useAdvertiserLive";
import {
  AdvertiserRoleBanner,
  CampaignReceiptCard,
  FundingBreakdownPanel,
} from "./AdvertiserLivePanels";
import {
  ChevronDown,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  RefreshCw,
  Lock,
  Globe,
  TriangleAlert,
  Wallet,
  Sparkles,
  Rocket,
  PlusCircle,
  SlidersHorizontal,
} from "lucide-react";
import { navigateTo } from "../../lib/appNavigation";
import { setCampaignVisibility } from "../../lib/campaignAccess";
import { publishCampaignPolicy } from "../../lib/applicationsApi";
import { SUPPORTED_ESCROW_ASSETS } from "../../config/stellar";
import type { SupportedEscrowAssetCode } from "../../config/stellar";
import { LandingVariantConfig } from "./LandingVariantConfig";
import type { LandingPageVariant } from "../../utils/abTesting";

const STROOPS_PER_XLM_DIGITS = 7;

const formatXlm = (value: number): string =>
  value.toFixed(STROOPS_PER_XLM_DIGITS).replace(/\.?0+$/, "") || "0";

/**
 * Converts a decimal XLM amount to integer stroops (1 XLM = 10^7 stroops)
 * without floating point drift. Extra fractional digits are truncated.
 */
export const toStroops = (value: string | number): bigint => {
  // `toFixed` switches to exponent notation at 1e21; whole numbers that large
  // are already integers, so scale them directly instead of returning 0.
  if (typeof value === "number" && Number.isFinite(value) && value >= 1e21) {
    return BigInt(value) * 10n ** BigInt(STROOPS_PER_XLM_DIGITS);
  }
  const raw =
    typeof value === "number"
      ? Number.isFinite(value)
        ? value.toFixed(STROOPS_PER_XLM_DIGITS)
        : "0"
      : value.trim();
  const match = /^(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match) return 0n;
  const whole = match[1] || "0";
  const frac = (match[2] ?? "")
    .slice(0, STROOPS_PER_XLM_DIGITS)
    .padEnd(STROOPS_PER_XLM_DIGITS, "0");
  return BigInt(whole) * 10n ** BigInt(STROOPS_PER_XLM_DIGITS) + BigInt(frac);
};

export type FlowStep =
  "idle" | "checking" | "approving" | "approved" | "creating" | "success" | "error";

export const CreateCampaignForm = () => {
  const [selectedAsset, setSelectedAsset] = useState<SupportedEscrowAssetCode>("XLM");
  const [commissionRate, setCommissionRate] = useState("");
  const [clearingPeriod, setClearingPeriod] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [campaignDescription, setCampaignDescription] = useState("");
  const [productUrl, setProductUrl] = useState("");
  const [brand, setBrand] = useState("");
  const [budget, setBudget] = useState("");
  const [dailyPayoutCap, setDailyPayoutCap] = useState("");
  const [attributionModel, setAttributionModel] = useState<"last_click" | "first_click">(
    "last_click",
  );
  const [attributionWindowDays, setAttributionWindowDays] = useState<"1" | "7" | "30" | "60">("30");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [flowStep, setFlowStep] = useState<FlowStep>("idle");
  const [isRefreshingAllowance, setIsRefreshingAllowance] = useState(false);
  // Private campaigns require affiliates to apply and be approved before they
  // can generate tracking links or be credited with sales.
  const [isPrivate, setIsPrivate] = useState(false);
  const [audienceType, setAudienceType] = useState<AudienceType>("B2C");
  const [abTestingEnabled, setAbTestingEnabled] = useState(false);
  const [landingVariants, setLandingVariants] = useState<LandingPageVariant[]>([
    { id: "var_a", name: "Variant A (Control)", url: "https://", weight: 50 },
    { id: "var_b", name: "Variant B (Promo)", url: "https://", weight: 50 },
  ]);
  const [lastCreatedCampaign, setLastCreatedCampaign] = useState<{
    campaignId: number | null;
    txHash?: string;
    asset: SupportedEscrowAssetCode;
  } | null>(null);

  const [assetAllowances, setAssetAllowances] = useState<Record<SupportedEscrowAssetCode, number>>({
    XLM: 0,
    USDC: 0,
    EURC: 0,
  });

  const {
    createCampaignOnChain,
    isConnected,
    userAddress,
    connectorType,
    xlmBalance,
    tokenAllowance,
    refreshTokenAllowance,
    approveTokenAllowance,
    assetBalances,
    isMultiSigAccount,
    openMultiSigModal,
  } = useWeb3();
  const isSigningWallet = connectorType === "passkey" || connectorType === "passphrase";
  const isLiveWallet = Boolean(isConnected && userAddress && isSigningWallet);
  const { showNotification } = useNotification();
  const { hasCapability, currentRole } = useOrganization();
  const canCreateCampaign = hasCapability("campaign:create");

  // Numeric calculations
  const parsedBudget = parseFloat(budget);
  const maxDecimals = SUPPORTED_ESCROW_ASSETS[selectedAsset]?.decimals ?? 7;
  const fracDigits = budget.includes(".") ? (budget.split(".")[1]?.length ?? 0) : 0;
  // Only plain decimals are accepted: `parseFloat("1e3")` is 1000 while the
  // stroop conversion cannot read exponent notation, which would otherwise let
  // an over-budget amount slip past the spendable-balance check.
  const isPlainBudget = isPlainDecimalAmount(budget);
  const isValidBudget = Boolean(
    budget &&
    isPlainBudget &&
    !isNaN(parsedBudget) &&
    isFinite(parsedBudget) &&
    parsedBudget > 0 &&
    fracDigits <= maxDecimals,
  );
  const budgetNum = isValidBudget ? parsedBudget : 0;
  const currentAssetAllowance = assetAllowances[selectedAsset] ?? tokenAllowance;
  const isAllowanceSufficient = isConnected && isValidBudget && currentAssetAllowance >= budgetNum;
  const isExecuting = flowStep === "approving" || flowStep === "creating";

  const {
    spendableXlm,
    reserveXlm,
    balanceXlm,
    subentries,
    baseReserveXlm,
    isLoading: isReserveLoading,
    isReady: isReserveReady,
    isFallback,
    isUnavailable: isReserveUnavailable,
    refresh: refreshReserve,
  } = useAccountReserve(userAddress, xlmBalance);

  // The minimum reserve only constrains XLM escrow deposits; USDC/EURC budgets
  // do not spend the native balance.
  const isXlmBudget = selectedAsset === "XLM";
  // Until the reserve lookup for this address settles, spendable XLM is unknown.
  const isReservePending = isXlmBudget && isConnected && !isReserveReady;
  // Compare as integer stroops so a budget even one stroop over the limit is rejected.
  const exceedsSpendable =
    isXlmBudget &&
    isConnected &&
    isReserveReady &&
    isValidBudget &&
    toStroops(budget) > toStroops(spendableXlm);
  const isReserveBlocked = isReservePending || exceedsSpendable;

  // #694: create_campaign rejects wallets without the on-chain Advertiser
  // (or Admin) role, so check it before the user signs anything.
  const onChainRole = useOnChainRole(userAddress);
  const isRoleBlocked =
    onChainRole.status === "ready" && !!onChainRole.role && !canCreateCampaigns(onChainRole.role);

  // #697: dry-run create_campaign for the network fee and check that
  // spendable XLM covers budget + fee, not the budget alone.
  const commissionNum = Number(commissionRate);
  const clearingNum = Number(clearingPeriod);
  const feeArgs = useMemo(
    () =>
      isConnected &&
      userAddress &&
      isValidBudget &&
      commissionNum > 0 &&
      commissionNum <= 100 &&
      Number.isInteger(clearingNum) &&
      clearingNum > 0
        ? {
            advertiser: userAddress,
            commissionRatePercent: commissionNum,
            clearingPeriodSecs: clearingNum,
            budgetStroops: parseUnitsToBigInt(
              budget,
              SUPPORTED_ESCROW_ASSETS[selectedAsset].decimals,
            ),
            audience: audienceType,
          }
        : null,
    [
      isConnected,
      userAddress,
      isValidBudget,
      commissionNum,
      clearingNum,
      budget,
      selectedAsset,
      audienceType,
    ],
  );
  const feeEstimate = useCreateCampaignFee(isRoleBlocked ? null : feeArgs);
  const breakdown =
    feeArgs && feeEstimate.status === "ready" && feeEstimate.feeStroops !== null && isReserveReady
      ? fundingBreakdown({
          budgetStroops: feeArgs.budgetStroops,
          feeStroops: feeEstimate.feeStroops,
          spendableXlm,
          budgetIsXlm: isXlmBudget,
        })
      : null;
  const isFeeBlocked = !!breakdown && !breakdown.sufficient;
  const isLiveBlocked = isRoleBlocked || isFeeBlocked;

  // Max must never offer an amount that could break the real reserve, so it is
  // unavailable while live Horizon data is missing (subentries unknown).
  const canUseMax = isConnected && isReserveReady && !isReserveUnavailable && spendableXlm > 0;

  const handleMaxBudget = () => {
    // Like a manual edit, Max replaces the amount, so stale errors and a
    // finished flow state must not linger on the new value.
    if (errors.budget) setErrors((prev) => ({ ...prev, budget: "" }));
    if (flowStep === "success" || flowStep === "error") setFlowStep("idle");
    if (!canUseMax) {
      setBudget("");
      return;
    }
    setBudget(formatXlm(spendableXlm));
  };

  // Poll or refresh allowance on address change, mount, or asset switch
  useEffect(() => {
    if (isConnected && userAddress) {
      refreshTokenAllowance(undefined, selectedAsset).then((val) => {
        setAssetAllowances((prev) => ({ ...prev, [selectedAsset]: val }));
      });
    }
  }, [isConnected, userAddress, selectedAsset, refreshTokenAllowance]);

  const handleManualRefreshAllowance = async () => {
    setIsRefreshingAllowance(true);
    try {
      const val = await refreshTokenAllowance(undefined, selectedAsset);
      setAssetAllowances((prev) => ({ ...prev, [selectedAsset]: val }));
      showNotification({
        type: "info",
        title: "Allowance Refreshed",
        message: `Current token allowance: ${val} ${selectedAsset}`,
      });
    } finally {
      setIsRefreshingAllowance(false);
    }
  };

  // Step 1: Approve Token Allowance Only
  const handleApproveAllowanceOnly = async () => {
    if (!canCreateCampaign) {
      showNotification({
        type: "error",
        title: "Permission Denied",
        message: `Your role '${currentRole}' is not authorized to create campaigns or approve allowances.`,
      });
      return;
    }

    if (!isConnected) {
      showNotification({
        type: "error",
        title: "Wallet Not Connected",
        message: "Sign in with your passkey first",
      });
      return;
    }

    if (!isValidBudget) {
      showNotification({
        type: "error",
        title: "Invalid Budget",
        message:
          fracDigits > maxDecimals
            ? `Budget for ${selectedAsset} supports at most ${maxDecimals} decimal places.`
            : "Please enter a valid positive budget amount.",
      });
      return;
    }

    setFlowStep("approving");
    try {
      showNotification({
        type: "info",
        title: "Step 1: Approving Token Allowance",
        message: `Approving ${budgetNum} ${selectedAsset} for the Escrow Contract...`,
      });

      const res = await approveTokenAllowance(budgetNum, undefined, selectedAsset);
      setAssetAllowances((prev) => ({ ...prev, [selectedAsset]: budgetNum }));

      showNotification({
        type: "success",
        title: "Allowance Approved!",
        message: `Approved ${budgetNum} ${selectedAsset} allowance. Tx: ${
          res.txHash ? res.txHash.slice(0, 10) + "..." : "Confirmed"
        }`,
      });
      setFlowStep("approved");
    } catch (error: any) {
      console.error("Error approving allowance:", error);
      showNotification({
        type: "error",
        title: "Approval Failed",
        message: decodeSorobanContractError(error) || "Failed to approve token allowance",
      });
      setFlowStep("error");
    }
  };

  // Sequential Two-Step Execution: "Step 1: Approve" -> "Step 2: Create Escrow"
  const handleSequentialApproveAndCreate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrors({});

    if (!canCreateCampaign) {
      showNotification({
        type: "error",
        title: "Permission Denied",
        message: `Your role '${currentRole}' is not permitted to create campaigns. Requires Admin or Editor role.`,
      });
      return;
    }

    const result = getCreateCampaignSchema(maxDecimals).safeParse({
      campaignName,
      commissionRate,
      budget,
      clearingPeriod,
      dailyPayoutCap: dailyPayoutCap.trim() || undefined,
      attributionModel,
      attributionWindowDays,
    });

    if (!result.success) {
      const fieldErrors = getFieldErrors(result.error);
      setErrors(fieldErrors);
      showNotification({
        type: "error",
        title: "Validation Error",
        message: Object.values(fieldErrors)[0] || "Please check the form fields",
      });
      return;
    }

    if (!isConnected) {
      showNotification({
        type: "error",
        title: "Wallet Not Connected",
        message: "Sign in with your passkey first",
      });
      return;
    }

    if (!isSigningWallet) {
      showNotification({
        type: "error",
        title: "Signing Wallet Required",
        message:
          "Campaign creation requires signing in with your passkey or recovery passphrase. Read-only and demo connections cannot create campaigns.",
      });
      return;
    }

    // Enforce the Stellar minimum reserve: escrow can only draw from spendable balance.
    if (isReservePending) {
      showNotification({
        type: "info",
        title: "Checking Balance",
        message: "Still loading your account reserve. Please try again in a moment.",
      });
      return;
    }

    if (exceedsSpendable) {
      showNotification({
        type: "error",
        title: "Insufficient Spendable Balance",
        message: `Budget exceeds your spendable balance of ${formatXlm(spendableXlm)} XLM. ${formatXlm(reserveXlm)} XLM is locked by the Stellar minimum reserve.`,
      });
      return;
    }

    if (isRoleBlocked) {
      showNotification({
        type: "error",
        title: "Advertiser Role Required",
        message: `This wallet's on-chain role is ${onChainRole.role}. Ask a StormSale admin to grant the Advertiser role before creating a campaign.`,
      });
      return;
    }

    if (isFeeBlocked && breakdown) {
      showNotification({
        type: "error",
        title: "Insufficient XLM for Budget + Fee",
        message: `You need ${formatXlm(breakdown.shortfallXlm)} more spendable XLM to cover the budget and the estimated network fee.`,
      });
      return;
    }

    // Step 1: If allowance is insufficient, execute approval first
    if (!isAllowanceSufficient) {
      setFlowStep("approving");
      try {
        showNotification({
          type: "info",
          title: "Step 1/2: Approving Token Allowance",
          message: `Approving ${budgetNum} ${selectedAsset} for the Escrow Contract...`,
        });

        await approveTokenAllowance(budgetNum, undefined, selectedAsset);
        setAssetAllowances((prev) => ({ ...prev, [selectedAsset]: budgetNum }));

        showNotification({
          type: "success",
          title: "Step 1/2 Complete: Allowance Approved",
          message: "Token allowance granted. Automatically proceeding to create campaign escrow...",
        });
        setFlowStep("approved");
      } catch (error: any) {
        console.error("Error during sequential approval step:", error);
        showNotification({
          type: "error",
          title: "Step 1 Failed (Approval)",
          message:
            decodeSorobanContractError(error) ||
            "Failed to approve token allowance. Sequence aborted.",
        });
        setFlowStep("error");
        return;
      }
    }

    // Step 2: Create Escrow and Deposit Budget
    setFlowStep("creating");
    try {
      showNotification({
        type: "info",
        title: "Step 2/2: Deploying Soroban Escrow",
        message: `Locking ${budgetNum} ${selectedAsset} budget and creating campaign on Stellar...`,
      });

      const campaignResult =
        audienceType === "B2B" && userAddress
          ? await createTargetedCampaignContractCall(
              userAddress,
              Number(result.data.commissionRate),
              parseInt(result.data.clearingPeriod, 10),
              budgetNum,
              audienceType,
              connectorType || "passkey",
              selectedAsset,
            )
          : await createCampaignOnChain(
              result.data.campaignName,
              budgetNum,
              Number(result.data.commissionRate),
              parseInt(result.data.clearingPeriod, 10),
              selectedAsset,
            );

      // Record the access policy. This runs after the budget is already locked
      // in escrow, so a failure here must not be reported as a failed
      // creation: the campaign exists, and retrying would lock a second escrow.
      let visibilitySaved = true;
      try {
        if (campaignResult.campaignId === null) {
          throw new Error("the contract did not report the new campaign id");
        }
        setCampaignVisibility(
          campaignResult.campaignId,
          userAddress ?? "",
          isPrivate ? "private" : "public",
        );
        // #716: affiliates on other devices read the setting from the backend.
        if (isLiveWallet) {
          await publishCampaignPolicy(
            campaignResult.campaignId,
            userAddress ?? "",
            isPrivate ? "private" : "public",
          );
        }
      } catch (visibilityError: any) {
        visibilitySaved = false;
        console.error("Campaign created, but its access setting was not saved:", visibilityError);
        showNotification({
          type: "warning",
          title: "Campaign Created — Access Setting Not Saved",
          message: `Campaign ${campaignResult.campaignId === null ? "" : `#${campaignResult.campaignId} `}is live on-chain, but its ${
            isPrivate ? "private" : "public"
          } setting could not be saved: ${visibilityError?.message ?? "unknown error"}. Do not create it again.`,
        });
      }

      // Persist display metadata to the live backend keyed by
      // (campaignId, txHash) so title/description survive across
      // browsers/devices (#702). Non-fatal: the campaign is already live.
      try {
        if (
          campaignResult.campaignId === null ||
          !Number.isInteger(campaignResult.campaignId) ||
          campaignResult.campaignId <= 0 ||
          !/^[0-9a-f]{64}$/i.test(campaignResult.txHash ?? "")
        ) {
          throw new Error(
            "No confirmed on-chain campaign ID/transaction hash; metadata was not saved.",
          );
        }
        await postCampaignMetadata({
          campaignId: campaignResult.campaignId,
          txHash: campaignResult.txHash ?? "",
          name: result.data.campaignName,
          description: campaignDescription.trim() || undefined,
          productUrl: productUrl.trim() || undefined,
          brand: brand.trim() || undefined,
          advertiserAddress: userAddress ?? undefined,
        });
      } catch (metadataError) {
        console.error("Campaign created, but metadata was not saved:", metadataError);
        showNotification({
          type: "warning",
          title: "Campaign Created — Metadata Not Saved",
          message:
            campaignResult.campaignId === null
              ? "The campaign is live on-chain, but the contract did not report its id, so its name/description could not be saved to the backend. Do not create it again."
              : `Campaign #${campaignResult.campaignId} is live on-chain, but its name/description could not be saved to the backend and will show as "Campaign #${campaignResult.campaignId}" until saved. Do not create it again.`,
        });
      }

      showNotification({
        type: "success",
        title:
          isPrivate && visibilitySaved
            ? "Private Campaign Live on Stellar!"
            : "Campaign Escrow Live on Stellar!",
        message: `Campaign ${campaignResult.campaignId === null ? "" : `#${campaignResult.campaignId} `}deployed with ${selectedAsset} escrow. Tx: ${
          campaignResult.txHash ? campaignResult.txHash.slice(0, 10) + "..." : "Confirmed"
        }`,
      });

      setLastCreatedCampaign({
        campaignId: campaignResult.campaignId,
        txHash: campaignResult.txHash,
        asset: selectedAsset,
      });
      announceCampaignsChanged();

      setFlowStep("success");
      // The escrow deposit just reduced the on-chain XLM balance; reload the
      // reserve snapshot so Max and the spendable check do not use stale data.
      void refreshReserve();
      setCommissionRate("");
      setClearingPeriod("");
      setCampaignName("");
      setCampaignDescription("");
      setProductUrl("");
      setBrand("");
      setBudget("");
      setErrors({});
      setIsPrivate(false);
    } catch (error: any) {
      console.error("Error creating campaign:", error);
      showNotification({
        type: "error",
        title: "Failed to Create Campaign",
        message:
          decodeSorobanContractError(error) ||
          "An error occurred while creating the campaign on Stellar",
      });
      setFlowStep("error");
    }
  };

  const presetPeriods = [
    { label: "Instant", value: "0" },
    { label: "1 hour", value: "3600" },
    { label: "1 day", value: "86400" },
    { label: "7 days", value: "604800" },
    { label: "14 days", value: "1209600" },
  ];
  const isPresetPeriod = presetPeriods.some((p) => p.value === clearingPeriod);

  const assetBalance = parseFloat(assetBalances?.[selectedAsset] || "0");
  const showAddMoney =
    isConnected && (assetBalance <= 0 || (isValidBudget && budgetNum > assetBalance));
  const commissionValid = commissionNum > 0 && commissionNum <= 50;
  const exampleEarning = commissionValid ? formatXlm((100 * commissionNum) / 100) : null;

  const chipClass = (active: boolean) =>
    `h-10 px-4 rounded-xl border text-sm font-semibold transition-all ${
      active
        ? "border-indigo-600 bg-indigo-600 text-white shadow-sm dark:border-indigo-500 dark:bg-indigo-600"
        : "border-slate-200 bg-white text-zinc-700 hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-indigo-700"
    }`;
  const inputClass =
    "h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-white dark:bg-zinc-950";

  const launchLabel = !canCreateCampaign ? (
    <span className="flex items-center gap-2">
      <Lock className="w-5 h-5" />
      Action Locked ({currentRole} Restricted)
    </span>
  ) : flowStep === "approving" ? (
    <span className="flex items-center gap-3">
      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
      Step 1 of 2: approving {selectedAsset} spending…
    </span>
  ) : flowStep === "creating" ? (
    <span className="flex items-center gap-3">
      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
      {isAllowanceSufficient ? "" : "Step 2 of 2: "}locking budget and creating campaign…
    </span>
  ) : !isAllowanceSufficient && budgetNum > 0 ? (
    <span className="flex items-center gap-2">
      <Rocket className="w-5 h-5" />
      Approve & Launch {selectedAsset} Campaign
      <ArrowRight className="w-4 h-4 opacity-80" />
    </span>
  ) : (
    <span className="flex items-center gap-2">
      <Rocket className="w-5 h-5" />
      Launch {selectedAsset} Campaign
    </span>
  );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* #698: the receipt stays until dismissed, even after the form is reused. */}
      {lastCreatedCampaign && (
        <CampaignReceiptCard
          campaignId={lastCreatedCampaign.campaignId}
          txHash={lastCreatedCampaign.txHash}
          advertiser={userAddress}
          asset={lastCreatedCampaign.asset}
          onDismiss={() => setLastCreatedCampaign(null)}
        />
      )}

      <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900 rounded-3xl overflow-hidden">
        <CardHeader className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-sm">
              <Sparkles className="w-6 h-6 text-white" />
            </div>
            <div>
              <CardTitle className="text-2xl font-bold text-zinc-900 dark:text-white">
                Create a campaign
              </CardTitle>
              <CardDescription className="text-zinc-500 dark:text-zinc-400 mt-1">
                Describe your offer, set the reward, and fund it. Affiliates can start promoting as
                soon as it&apos;s live.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-6 sm:p-8">
          {!canCreateCampaign && (
            <div
              className="p-4 mb-6 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-start gap-3"
              data-testid="campaign-create-locked-banner"
              role="alert"
            >
              <Lock className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs">
                <div className="font-bold">Campaign Creation Locked</div>
                <p className="mt-0.5 text-amber-700 dark:text-amber-400">
                  Your active role is <strong>{currentRole}</strong>. Only an <strong>Admin</strong>{" "}
                  or <strong>Editor / Marketing Manager</strong> can create campaigns.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSequentialApproveAndCreate} noValidate className="space-y-10">
            {/* ── 1. The offer ─────────────────────────────────────────── */}
            <FormSection
              step={1}
              title="What are you promoting?"
              hint="This is what affiliates see when they browse campaigns."
            >
              <InputField label="Campaign name" error={errors.campaignName} required>
                <Input
                  value={campaignName}
                  onChange={(e) => {
                    setCampaignName(e.target.value);
                    if (errors.campaignName) setErrors((prev) => ({ ...prev, campaignName: "" }));
                  }}
                  placeholder="e.g., Summer Sale 2024"
                  variant={errors.campaignName ? "error" : "default"}
                  className={inputClass}
                />
              </InputField>

              <InputField
                label="Short description"
                htmlFor="campaign-description"
                description="Optional. One line about the offer."
              >
                <Input
                  id="campaign-description"
                  aria-label="Campaign Description"
                  value={campaignDescription}
                  onChange={(e) => setCampaignDescription(e.target.value)}
                  placeholder="e.g., 20% commission on premium subscriptions"
                  className={inputClass}
                />
              </InputField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <InputField
                  label="Product link"
                  htmlFor="campaign-product-url"
                  description="Optional. The page affiliates send people to."
                >
                  <Input
                    id="campaign-product-url"
                    aria-label="Product URL"
                    value={productUrl}
                    onChange={(e) => setProductUrl(e.target.value)}
                    placeholder="https://example.com/product"
                    className={inputClass}
                  />
                </InputField>
                <InputField label="Brand" htmlFor="campaign-brand" description="Optional.">
                  <Input
                    id="campaign-brand"
                    aria-label="Brand"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="e.g., Acme"
                    className={inputClass}
                  />
                </InputField>
              </div>
            </FormSection>

            {/* ── 2. Reward & budget ───────────────────────────────────── */}
            <FormSection
              step={2}
              title="Reward and budget"
              hint="The budget is locked in a Stellar escrow and only pays affiliates for real sales."
            >
              <InputField label="Pay rewards in" required>
                <div
                  role="radiogroup"
                  aria-label="Escrow Settlement Currency"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3"
                >
                  {(Object.keys(SUPPORTED_ESCROW_ASSETS) as SupportedEscrowAssetCode[]).map(
                    (code) => {
                      const active = selectedAsset === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-testid={`asset-option-${code}`}
                          onClick={() => setSelectedAsset(code)}
                          className={`rounded-2xl border p-3.5 text-left transition-all ${
                            active
                              ? "border-indigo-600 ring-2 ring-indigo-600/20 bg-indigo-50/60 dark:border-indigo-500 dark:bg-indigo-950/30"
                              : "border-slate-200 bg-white hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-950"
                          }`}
                        >
                          <span className="flex items-center justify-between">
                            <span className="font-bold text-zinc-900 dark:text-white">{code}</span>
                            {active && <CheckCircle2 className="w-4 h-4 text-indigo-600" />}
                          </span>
                          <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                            {SUPPORTED_ESCROW_ASSETS[code].name}
                          </span>
                          <span className="mt-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                            You have {assetBalances?.[code] ?? "0.00"} {code}
                          </span>
                        </button>
                      );
                    },
                  )}
                </div>
              </InputField>

              <div className="grid md:grid-cols-2 gap-5">
                <InputField
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Commission per sale
                      <TerminologyTooltip term="commission_rate" iconOnly />
                    </span>
                  }
                  description={
                    exampleEarning
                      ? `On a 100 ${selectedAsset} sale, the affiliate earns ${exampleEarning} ${selectedAsset}.`
                      : "Between 1% and 50% of each sale."
                  }
                  error={errors.commissionRate}
                  required
                >
                  <div className="relative">
                    <Input
                      type="number"
                      min="1"
                      max="50"
                      value={commissionRate}
                      onChange={(e) => {
                        setCommissionRate(e.target.value);
                        if (errors.commissionRate)
                          setErrors((prev) => ({ ...prev, commissionRate: "" }));
                      }}
                      placeholder="e.g., 15 for 15%"
                      variant={errors.commissionRate ? "error" : "default"}
                      className={inputClass}
                    />
                    <div className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 font-medium">
                      %
                    </div>
                  </div>
                </InputField>

                <InputField
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Total budget
                      <TerminologyTooltip term="escrow" iconOnly />
                    </span>
                  }
                  description="The most you'll pay out in total. Unused budget can be refunded."
                  error={errors.budget}
                  required
                >
                  <div className="relative">
                    <Input
                      type="number"
                      min="1"
                      value={budget}
                      onChange={(e) => {
                        setBudget(e.target.value);
                        if (errors.budget) setErrors((prev) => ({ ...prev, budget: "" }));
                        if (flowStep === "success" || flowStep === "error") {
                          setFlowStep("idle");
                        }
                      }}
                      placeholder="e.g., 1000"
                      variant={exceedsSpendable || errors.budget ? "error" : "default"}
                      className={`${inputClass} pr-28`}
                      required
                    />
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
                      {isXlmBudget && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleMaxBudget}
                          disabled={!canUseMax}
                          className="h-8 rounded-lg px-3 text-xs font-bold border-slate-200 dark:border-zinc-700 text-indigo-600 dark:text-indigo-400"
                        >
                          Max
                        </Button>
                      )}
                      <span className="text-zinc-400 font-bold uppercase text-xs">
                        {selectedAsset}
                      </span>
                    </div>
                  </div>
                </InputField>
              </div>

              {/* Balance, reserve and a way to top up */}
              <div
                className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/60 p-4 space-y-2 text-sm"
                data-testid="campaign-balance-panel"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold text-zinc-700 dark:text-zinc-200">
                    <Wallet className="w-4 h-4 text-indigo-500" />
                    Available to lock
                    {isXlmBudget && (
                      <InfoTooltip
                        label="Base reserve"
                        text={`Stellar keeps a small amount of XLM locked in every account: 2 × ${formatXlm(baseReserveXlm)} XLM plus ${formatXlm(baseReserveXlm)} XLM for each trustline, offer, data entry or extra signer. That part can't be spent or escrowed.`}
                      />
                    )}
                  </span>
                  {!isConnected ? (
                    <span className="text-xs text-zinc-500">Sign in to see your balance.</span>
                  ) : isXlmBudget ? (
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      {isReserveLoading ? "…" : `${formatXlm(spendableXlm)} XLM`}
                    </span>
                  ) : (
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      {assetBalances?.[selectedAsset] ?? "0.00"} {selectedAsset}
                    </span>
                  )}
                </div>

                {isConnected && isXlmBudget && !isReserveLoading && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Balance {formatXlm(balanceXlm)} XLM, of which {formatXlm(reserveXlm)} XLM is
                    kept by Stellar as the account reserve.
                    {subentries > 0 &&
                      ` ${subentries} subentr${subentries === 1 ? "y" : "ies"} detected (trustlines, offers, data entries or extra signers).`}
                  </p>
                )}
                {isConnected && isXlmBudget && isReserveUnavailable && isReserveReady && (
                  <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                    Live reserve data is unavailable right now, so trustlines and offers may not be
                    counted. Max is disabled until the account can be loaded.
                  </p>
                )}
                {isConnected &&
                  isXlmBudget &&
                  isFallback &&
                  isReserveReady &&
                  !isReserveUnavailable && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Live reserve data is unavailable right now; using your balance with the
                      default reserve.
                    </p>
                  )}
                {exceedsSpendable && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-start gap-1.5">
                    <TriangleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    Amount exceeds your spendable balance of {formatXlm(spendableXlm)} XLM.
                  </p>
                )}
                {!exceedsSpendable && isValidBudget && budgetNum > assetBalance && (
                  <p className="text-xs font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    The budget is more than your {selectedAsset} balance.
                  </p>
                )}
                {showAddMoney && (
                  <button
                    type="button"
                    onClick={() => navigateTo("funds")}
                    data-testid="campaign-add-money"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    Add money by card or bank
                  </button>
                )}
              </div>

              <InputField
                label={
                  <span className="inline-flex items-center gap-1.5">
                    When can affiliates withdraw?
                    <TerminologyTooltip term="clearing_period" iconOnly />
                  </span>
                }
                description="A waiting time after each sale lets you catch refunds and fraud first."
                error={errors.clearingPeriod}
                required
              >
                <div className="flex flex-wrap gap-2">
                  {presetPeriods.map((period) => (
                    <button
                      key={period.value}
                      type="button"
                      aria-pressed={clearingPeriod === period.value}
                      className={chipClass(clearingPeriod === period.value)}
                      onClick={() => {
                        setClearingPeriod(period.value);
                        if (errors.clearingPeriod)
                          setErrors((prev) => ({ ...prev, clearingPeriod: "" }));
                      }}
                    >
                      {period.label}
                    </button>
                  ))}
                </div>
              </InputField>

              {/* Visibility: public, or private with manual approval */}
              <div className="flex items-start justify-between gap-4 p-4 rounded-2xl border border-slate-200 dark:border-zinc-800">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isPrivate
                        ? "bg-amber-100 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        : "bg-emerald-100 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    }`}
                  >
                    {isPrivate ? (
                      <Lock className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Globe className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <p
                      id="campaign-private-label"
                      className="font-semibold text-zinc-900 dark:text-white"
                    >
                      Private / Application Required
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                      {isPrivate
                        ? "Affiliates apply first and only the ones you approve can get tracking links or earn from sales. Applications are kept in this browser for now, so review them on this device."
                        : "Any affiliate can generate a tracking link and promote this campaign."}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPrivate}
                  aria-labelledby="campaign-private-label"
                  onClick={() => setIsPrivate((v) => !v)}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    isPrivate ? "bg-indigo-600" : "bg-slate-300 dark:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      isPrivate ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Everything most campaigns never touch */}
              <details className="group rounded-2xl border border-slate-200 dark:border-zinc-800">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-zinc-400" />
                    More options
                    <span className="font-normal text-zinc-500 dark:text-zinc-400">
                      audience, custom wait, payout cap, attribution, A/B links
                    </span>
                  </span>
                  <ChevronDown className="w-4 h-4 text-zinc-400 transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-6 border-t border-slate-100 p-4 dark:border-zinc-800">
                  <InputField
                    label="Who promotes it?"
                    description="Creators share with their followers; partners resell to businesses."
                  >
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        aria-pressed={audienceType === "B2C"}
                        onClick={() => setAudienceType("B2C")}
                        className={chipClass(audienceType === "B2C")}
                      >
                        B2C Creator
                      </button>
                      <button
                        type="button"
                        aria-pressed={audienceType === "B2B"}
                        onClick={() => setAudienceType("B2B")}
                        className={chipClass(audienceType === "B2B")}
                      >
                        B2B Partner
                      </button>
                    </div>
                  </InputField>

                  <InputField
                    label="Custom withdrawal wait"
                    description="In seconds, if none of the presets fit."
                  >
                    <div className="relative">
                      <Input
                        type="number"
                        value={isPresetPeriod ? "" : clearingPeriod}
                        onChange={(e) => {
                          setClearingPeriod(e.target.value);
                          if (errors.clearingPeriod)
                            setErrors((prev) => ({ ...prev, clearingPeriod: "" }));
                        }}
                        placeholder="Or enter custom period in seconds"
                        className={inputClass}
                      />
                      <div className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 text-xs font-medium">
                        seconds
                      </div>
                    </div>
                  </InputField>

                  {/* Daily Commission Payout Cap per Affiliate (Issue #156) */}
                  <InputField
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        Daily payout cap per affiliate
                        <InfoTooltip text="Optional rolling 24-hour limit on what one affiliate can claim, to cap your exposure." />
                      </span>
                    }
                    description="Leave blank for no limit."
                    error={errors.dailyPayoutCap}
                  >
                    <div className="relative">
                      <Input
                        type="number"
                        value={dailyPayoutCap}
                        onChange={(e) => {
                          setDailyPayoutCap(e.target.value);
                          if (errors.dailyPayoutCap)
                            setErrors((prev) => ({ ...prev, dailyPayoutCap: "" }));
                        }}
                        placeholder="e.g. 1000 (leave blank for unlimited)"
                        variant={errors.dailyPayoutCap ? "error" : "default"}
                        className={`${inputClass} pr-24`}
                        data-testid="input-daily-payout-cap"
                      />
                      <div className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400 font-medium text-xs">
                        XLM / 24h
                      </div>
                    </div>
                  </InputField>

                  {/* Attribution Model & Window Engine (Issue #151) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <InputField
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          Who gets credit?
                          <InfoTooltip text="When several affiliates referred the same buyer, pay the last one they clicked or the first." />
                        </span>
                      }
                    >
                      <div className="flex gap-2">
                        <button
                          type="button"
                          aria-pressed={attributionModel === "last_click"}
                          className={`flex-1 ${chipClass(attributionModel === "last_click")}`}
                          onClick={() => setAttributionModel("last_click")}
                          data-testid="btn-attr-last-click"
                        >
                          Last click
                        </button>
                        <button
                          type="button"
                          aria-pressed={attributionModel === "first_click"}
                          className={`flex-1 ${chipClass(attributionModel === "first_click")}`}
                          onClick={() => setAttributionModel("first_click")}
                          data-testid="btn-attr-first-click"
                        >
                          First click
                        </button>
                      </div>
                    </InputField>

                    <InputField
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          Referral link lasts
                          <InfoTooltip text="Sales after this many days from the click don't earn a commission." />
                        </span>
                      }
                    >
                      <div className="grid grid-cols-4 gap-2">
                        {(["1", "7", "30", "60"] as const).map((days) => (
                          <button
                            key={days}
                            type="button"
                            aria-pressed={attributionWindowDays === days}
                            className={chipClass(attributionWindowDays === days)}
                            onClick={() => setAttributionWindowDays(days)}
                            data-testid={`btn-attr-window-${days}`}
                          >
                            {days}d
                          </button>
                        ))}
                      </div>
                    </InputField>
                  </div>

                  {/* A/B Testing Attribution Optimizer for Landing Variants (#155) */}
                  <LandingVariantConfig
                    enabled={abTestingEnabled}
                    onToggleEnabled={setAbTestingEnabled}
                    variants={landingVariants}
                    onChange={setLandingVariants}
                  />
                </div>
              </details>
            </FormSection>

            {/* ── 3. Review & launch ───────────────────────────────────── */}
            <FormSection step={3} title="Review and launch">
              <div
                className="rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 p-4 text-sm text-zinc-700 dark:text-zinc-200 leading-relaxed"
                data-testid="campaign-summary"
              >
                <p>
                  <strong>{campaignName.trim() || "Your campaign"}</strong> pays affiliates{" "}
                  <strong>{commissionRate || "–"}%</strong> of each sale in{" "}
                  <strong>{selectedAsset}</strong>, from a budget of{" "}
                  <strong>
                    {budget || "–"} {selectedAsset}
                  </strong>{" "}
                  locked in escrow.
                </p>
                <p className="mt-1 text-zinc-600 dark:text-zinc-400">
                  Affiliates can withdraw {describeWait(clearingPeriod)} after a sale.{" "}
                  {isPrivate ? "Only affiliates you approve can join." : "Any affiliate can join."}
                </p>
              </div>

              {userAddress && (
                <AdvertiserRoleBanner
                  address={userAddress}
                  status={onChainRole.status}
                  role={onChainRole.role}
                  error={onChainRole.error}
                  onRetry={onChainRole.retry}
                />
              )}
              <FundingBreakdownPanel
                asset={selectedAsset}
                status={feeEstimate.status}
                breakdown={breakdown}
                error={feeEstimate.error}
              />

              {isConnected && budgetNum > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    {isAllowanceSufficient ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                        The escrow is already allowed to take {budgetNum.toLocaleString()}{" "}
                        {selectedAsset}: one signature launches it.
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4 text-indigo-500" />
                        You&apos;ll confirm twice: allow the escrow to take{" "}
                        {budgetNum.toLocaleString()} {selectedAsset}, then lock it.
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleManualRefreshAllowance}
                    disabled={isRefreshingAllowance}
                    className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                    title="Refresh token allowance"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isRefreshingAllowance ? "animate-spin" : ""}`}
                    />
                  </button>
                </div>
              )}

              {isMultiSigAccount && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl flex items-center justify-between text-xs text-amber-800 dark:text-amber-300">
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                    This account needs co-signers. Collect their signatures in the console.
                  </span>
                  <button
                    type="button"
                    onClick={() => openMultiSigModal()}
                    className="text-xs font-bold underline ml-2 shrink-0"
                  >
                    Multi-Sig Console
                  </button>
                </div>
              )}

              <Button
                type="submit"
                loading={isExecuting}
                cooldown
                disabled={isExecuting || !canCreateCampaign || isReserveBlocked || isLiveBlocked}
                title={
                  exceedsSpendable
                    ? `Budget exceeds your spendable balance of ${formatXlm(spendableXlm)} XLM`
                    : undefined
                }
                className="w-full h-14 bg-indigo-600 hover:bg-indigo-700 text-white text-base md:text-lg font-bold shadow-lg shadow-indigo-600/20 rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                data-testid={
                  !isAllowanceSufficient && budgetNum > 0
                    ? "btn-approve-and-create"
                    : "btn-create-campaign"
                }
              >
                {launchLabel}
              </Button>

              {!isAllowanceSufficient && budgetNum > 0 && (
                <div className="text-center">
                  <button
                    type="button"
                    disabled={isExecuting || !canCreateCampaign}
                    onClick={handleApproveAllowanceOnly}
                    className="text-xs font-semibold text-zinc-500 hover:text-zinc-800 hover:underline disabled:opacity-50 dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    Approve Allowance Only (launch later)
                  </button>
                </div>
              )}
            </FormSection>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};

/** "right away" / "1 hour" / "3 days", from a seconds string. */
function describeWait(seconds: string): string {
  const s = Number(seconds);
  if (!seconds.trim() || !Number.isFinite(s) || s < 0) return "–";
  if (s === 0) return "right away";
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (s % 86400 === 0) return unit(s / 86400, "day");
  if (s % 3600 === 0) return unit(s / 3600, "hour");
  if (s % 60 === 0) return unit(s / 60, "minute");
  return unit(s, "second");
}

function FormSection({
  step,
  title,
  hint,
  children,
}: {
  step: number;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`campaign-step-${step}`} className="space-y-5">
      <div className="flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">
          {step}
        </span>
        <div>
          <h3
            id={`campaign-step-${step}`}
            className="text-base font-bold text-zinc-900 dark:text-white"
          >
            {title}
          </h3>
          {hint && <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">{hint}</p>}
        </div>
      </div>
      <div className="space-y-5 sm:pl-10">{children}</div>
    </section>
  );
}
