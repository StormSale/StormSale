import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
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
import { CONTRACT_ADDRESSES } from "../../config/contracts";
import {
  createTargetedCampaignContractCall,
  decodeSorobanContractError,
  formatStellarAddress,
  parseUnitsToBigInt,
  verifyCampaignCreationTx,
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
  Zap,
  Target,
  Clock,
  DollarSign,
  Coins,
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
} from "lucide-react";
import { setCampaignVisibility } from "../../lib/campaignAccess";
import { publishCampaignPolicy } from "../../lib/applicationsApi";
import {
  MAX_COMMISSION_TIERS,
  MOCK_TIER_SCOPE,
  buildCommissionTierMetadata,
  clearPendingCommissionTiers,
  getAllPendingCommissionTiers,
  normalizeTxHash,
  restorePendingCommissionTiers,
  savePendingCommissionTiers,
  validateCommissionTiers,
  type CommissionTier,
  type CommissionTierScope,
  type PendingCommissionTiers,
} from "../../lib/commissionTiers";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../../config/stellar";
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

/**
 * A wallet approval the user definitively rejected (declined in the wallet)
 * vs an unknown outcome (network/timeout — the approval may have landed).
 * Only definitive rejections may clear a retained pending tier record.
 */
export const isDefinitiveWalletRejection = (error: unknown): boolean => {
  const record = error as { code?: unknown; name?: unknown; message?: unknown } | null;
  if (record?.code === 4001 || record?.code === "ACTION_REJECTED") return true;
  const text = `${record?.name ?? ""} ${record?.message ?? String(error ?? "")}`.toLowerCase();
  return /user (rejected|denied|cancelled|canceled|declined)|rejected by user|request rejected|transaction rejected by user|action_rejected/.test(
    text,
  );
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
  // Tiered commissions (#102): optional performance tiers above the base
  // rate. Rows stay as strings while editing; they are parsed and validated
  // with validateCommissionTiers at submit time.
  const [tiersEnabled, setTiersEnabled] = useState(false);
  const [tierRows, setTierRows] = useState<{ minSales: string; ratePercent: string }[]>([
    { minSales: "100", ratePercent: "" },
  ]);
  // Tier schedules retained for save-only recovery when a campaign was
  // created but the metadata save did not complete (see lib/commissionTiers).
  // One record per creation attempt: attempts never overwrite or clear
  // each other, so this is a list with per-attempt recovery inputs.
  const [pendingTiers, setPendingTiers] = useState<PendingCommissionTiers[]>([]);
  const [recoveryInputs, setRecoveryInputs] = useState<
    Record<string, { campaignId: string; txHash: string }>
  >({});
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
  const isSigningWallet =
    connectorType === "freighter" ||
    connectorType === "albedo" ||
    connectorType === "xbull" ||
    connectorType === "ledger" ||
    connectorType === "passkey";
  const isLiveWallet = Boolean(isConnected && userAddress && isSigningWallet);
  // Tier records are scoped to their deployment; mock/demo records are kept
  // separate so a synthetic campaign id can never collide with a live one.
  const tierScope: CommissionTierScope = isLiveWallet
    ? { kind: "live", network: STELLAR_CONFIG.network, contractId: STELLAR_CONFIG.contractId }
    : MOCK_TIER_SCOPE;
  const tierScopeKey =
    tierScope.kind === "mock" ? "mock" : `live:${tierScope.network}:${tierScope.contractId}`;

  // Merge freshly read / newly retained records into the in-memory list by
  // attempt id. In-memory records for this advertiser + deployment are
  // never dropped by a reload: if storage cannot be read, recovery must
  // stay visible instead of disappearing.
  // Current advertiser/scope for async merges: a submit that began under a
  // previous wallet must not resurrect its records into the new wallet's
  // recovery state, so merges check refs, not captured render values.
  const currentAdvertiserRef = useRef(userAddress);
  const currentTierScopeKeyRef = useRef(tierScopeKey);
  // Refs are only read from effects/async merges, so publish the committed
  // advertiser/scope after commit instead of mutating during render (a
  // discarded/concurrent render must not leak its wallet into merges).
  useLayoutEffect(() => {
    currentAdvertiserRef.current = userAddress;
    currentTierScopeKeyRef.current = tierScopeKey;
  }, [userAddress, tierScopeKey]);
  const mergePendingTiers = (incoming: PendingCommissionTiers[]) => {
    const advertiser = currentAdvertiserRef.current;
    const scopeKey = currentTierScopeKeyRef.current;
    const matchesCurrent = (record: PendingCommissionTiers) => {
      const recordScopeKey =
        record.scope.kind === "mock"
          ? "mock"
          : `live:${record.scope.network}:${record.scope.contractId}`;
      return record.advertiser === advertiser && recordScopeKey === scopeKey;
    };
    setPendingTiers((previous) => {
      const byAttempt = new Map<string, PendingCommissionTiers>();
      for (const record of previous) {
        if (matchesCurrent(record)) byAttempt.set(record.attemptId, record);
      }
      for (const record of incoming) {
        if (matchesCurrent(record)) byAttempt.set(record.attemptId, record);
      }
      return [...byAttempt.values()].sort((a, b) => a.createdAt - b.createdAt);
    });
  };

  useEffect(() => {
    // Recovery state is scoped to advertiser + deployment: switching
    // wallet/network must never show (or act on) the previous
    // advertiser's pending banners or typed recovery inputs.
    setRecoveryInputs({});
    if (!userAddress) {
      setPendingTiers([]);
      return;
    }
    setPendingTiers((previous) =>
      previous.filter((record) => {
        const recordScopeKey =
          record.scope.kind === "mock"
            ? "mock"
            : `live:${record.scope.network}:${record.scope.contractId}`;
        return record.advertiser === userAddress && recordScopeKey === tierScopeKey;
      }),
    );
    try {
      mergePendingTiers(getAllPendingCommissionTiers(userAddress, tierScope));
    } catch {
      // Storage could not be read: keep whatever recovery records are
      // already in memory rather than clearing the banner.
    }
    // tierScope is derived from tierScopeKey; depend on the stable key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userAddress, tierScopeKey]);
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
  const allowanceDeficit = Math.max(0, budgetNum - currentAssetAllowance);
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
        message: "Please connect your Freighter wallet first",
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

    // Tiered commissions: validate the tier table against the base rate
    // before any wallet interaction, so a bad table never reaches signing.
    const parsedTiers: CommissionTier[] = tiersEnabled
      ? tierRows.map((row) => ({
          minSales: Number(row.minSales),
          ratePercent: Number(row.ratePercent),
        }))
      : [];
    if (tiersEnabled) {
      const tierErrors = validateCommissionTiers(Number(result.data.commissionRate), parsedTiers);
      if (tierErrors.length > 0) {
        setErrors({ commissionTiers: tierErrors[0] });
        showNotification({
          type: "error",
          title: "Validation Error",
          message: tierErrors[0],
        });
        return;
      }
    }

    if (!isConnected) {
      showNotification({
        type: "error",
        title: "Wallet Not Connected",
        message: "Please connect your Freighter wallet first",
      });
      return;
    }

    if (!isSigningWallet) {
      showNotification({
        type: "error",
        title: "Signing Wallet Required",
        message:
          "Campaign creation requires a signing wallet (Freighter, Albedo, xBull, Ledger, or Passkey). Read-only and demo connections cannot create campaigns.",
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

    // Retain the tier schedule only after every pre-creation check above
    // has passed (validation, wallet, reserve, role, fee), but before the
    // escrow commits: if creation or the
    // metadata save is interrupted, the pending record lets the advertiser
    // restore the tiers against the confirmed campaign without funding a
    // second escrow. If it cannot be retained, stop before signing.
    let pendingTierRecord: PendingCommissionTiers | null = null;
    if (tiersEnabled && parsedTiers.length > 0 && userAddress) {
      try {
        pendingTierRecord = savePendingCommissionTiers({
          campaignId: null,
          campaignName: result.data.campaignName,
          advertiser: userAddress,
          baseRatePercent: Number(result.data.commissionRate),
          tiers: parsedTiers,
          scope: tierScope,
        });
        mergePendingTiers([pendingTierRecord]);
      } catch (pendingError: unknown) {
        showNotification({
          type: "error",
          title: "Commission Tiers Could Not Be Retained",
          message: `Your tier schedule could not be stored for recovery (${
            pendingError instanceof Error ? pendingError.message : "unknown error"
          }), so the campaign was not created. Fix storage access and try again, or disable tiers.`,
        });
        return;
      }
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
        // Definitive wallet rejection: no campaign will be created for
        // this attempt, so its pending record must not linger. Unknown
        // outcomes keep the record — the approval may have landed.
        if (pendingTierRecord && isDefinitiveWalletRejection(error)) {
          const rejectedAttemptId = pendingTierRecord.attemptId;
          try {
            clearPendingCommissionTiers(
              pendingTierRecord.advertiser,
              pendingTierRecord.scope,
              rejectedAttemptId,
            );
          } catch {
            // Cleanup failure must not leave approval stuck in "approving";
            // the banner state below still drops the attempt.
          }
          setPendingTiers((previous) =>
            previous.filter((record) => record.attemptId !== rejectedAttemptId),
          );
          pendingTierRecord = null;
        }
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

      // Persist the creation tx hash the moment submission is accepted —
      // before confirmation polling and every later await — so an
      // interruption in that window cannot lose the recovery evidence.
      const persistCreationEvidence = (txHash: string) => {
        if (!pendingTierRecord || !txHash) return;
        const evidenced: PendingCommissionTiers = {
          ...pendingTierRecord,
          creationTxHash: txHash.trim().toLowerCase(),
        };
        pendingTierRecord = evidenced;
        try {
          savePendingCommissionTiers(evidenced);
        } catch {
          // Keep the in-memory record; the banner merge below retains it.
        }
        mergePendingTiers([evidenced]);
      };
      const campaignResult =
        audienceType === "B2B" && userAddress
          ? await createTargetedCampaignContractCall(
              userAddress,
              Number(result.data.commissionRate),
              parseInt(result.data.clearingPeriod, 10),
              budgetNum,
              audienceType,
              connectorType || "freighter",
              selectedAsset,
              persistCreationEvidence,
            )
          : await createCampaignOnChain(
              result.data.campaignName,
              budgetNum,
              Number(result.data.commissionRate),
              parseInt(result.data.clearingPeriod, 10),
              selectedAsset,
              persistCreationEvidence,
            );

      // Bind recovery evidence immediately on receipt, before any further
      // await (visibility/metadata saves) can be interrupted.
      if (pendingTierRecord && (campaignResult.campaignId !== null || campaignResult.txHash)) {
        const boundEarly: PendingCommissionTiers = {
          ...pendingTierRecord,
          campaignId:
            campaignResult.campaignId === null
              ? pendingTierRecord.campaignId
              : String(campaignResult.campaignId),
          creationTxHash: campaignResult.txHash
            ? campaignResult.txHash.trim().toLowerCase()
            : pendingTierRecord.creationTxHash,
        };
        pendingTierRecord = boundEarly;
        try {
          savePendingCommissionTiers(boundEarly);
        } catch {
          // In-memory record below still drives recovery.
        }
        mergePendingTiers([boundEarly]);
      }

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
      // For tiered campaigns this post is also the backend tier save, so
      // the pending record below is only cleared once it has succeeded.
      let tierMetadataSaved = !(tiersEnabled && parsedTiers.length > 0);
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
          // Full tier mapping persisted with campaign metadata: the escrow
          // contract has no tier entrypoint yet (base rate is on-chain),
          // so this is backend persistence, not an on-chain tier write.
          commissionTiers:
            tiersEnabled && parsedTiers.length > 0
              ? buildCommissionTierMetadata(Number(result.data.commissionRate), parsedTiers)
              : undefined,
        });
        tierMetadataSaved = true;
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

      // Persist the tier table as campaign metadata (the contract takes the
      // base rate on-chain; see lib/commissionTiers). Same non-blocking rule
      // as visibility: the escrow exists, so a storage failure must not read
      // as a failed creation. The pending record retained before creation is
      // bound to the verified campaign id first, then restored save-only; on
      // any failure it stays for recovery from the banner below. A live
      // campaign whose id the receipt did not confirm (null) is never saved
      // against a guessed id.
      if (pendingTierRecord) {
        // Bind this attempt to whatever the receipt confirmed — campaign id
        // and/or creation tx hash — before trying the save, so recovery can
        // verify the target campaign belongs to this attempt. The bound
        // record is kept in memory even if storage reads/writes fail.
        const boundRecord: PendingCommissionTiers = {
          ...pendingTierRecord,
          campaignId: campaignResult.campaignId === null ? null : String(campaignResult.campaignId),
          creationTxHash: campaignResult.txHash
            ? campaignResult.txHash.trim().toLowerCase()
            : pendingTierRecord.creationTxHash,
        };
        try {
          const bound = savePendingCommissionTiers(boundRecord);
          if (!tierMetadataSaved) {
            // Backend tier persistence failed above: keep the pending
            // record for the save-only retry instead of clearing it on
            // the local save alone.
            throw new Error(
              "the tier schedule was not saved to the backend yet; use the recovery banner to retry the save",
            );
          }
          if (campaignResult.campaignId === null) {
            throw new Error("the contract did not report the new campaign id");
          }
          restorePendingCommissionTiers(
            bound,
            campaignResult.campaignId,
            campaignResult.txHash ?? null,
          );
          // Clear only this attempt from the banner list; other attempts'
          // unresolved schedules stay.
          setPendingTiers((previous) =>
            previous.filter((record) => record.attemptId !== bound.attemptId),
          );
        } catch (tierError: unknown) {
          console.error("Campaign created, but its commission tiers were not saved:", tierError);
          mergePendingTiers([boundRecord]);
          showNotification({
            type: "warning",
            title: "Campaign Created — Commission Tiers Not Saved",
            message: `Campaign ${
              campaignResult.campaignId === null ? "" : `#${campaignResult.campaignId} `
            }is live on-chain at the base rate, but its tier table could not be saved: ${
              tierError instanceof Error ? tierError.message : "unknown error"
            }. Do not create it again — use the recovery banner to save the tiers against this campaign.`,
          });
        }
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
      setTiersEnabled(false);
      setTierRows([{ minSales: "100", ratePercent: "" }]);
    } catch (error: any) {
      // Definitive signing rejection (including when allowance was already
      // sufficient and approval was skipped): no campaign was created for
      // this attempt, so clear its pending record. If a creation hash was
      // already recorded, submission was accepted — keep the record, as
      // with any unknown outcome.
      if (
        pendingTierRecord &&
        !pendingTierRecord.creationTxHash &&
        isDefinitiveWalletRejection(error)
      ) {
        const rejectedAttemptId = pendingTierRecord.attemptId;
        try {
          clearPendingCommissionTiers(
            pendingTierRecord.advertiser,
            pendingTierRecord.scope,
            rejectedAttemptId,
          );
        } catch {
          // Banner state still drops the attempt below.
        }
        setPendingTiers((previous) =>
          previous.filter((record) => record.attemptId !== rejectedAttemptId),
        );
        pendingTierRecord = null;
      }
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

  // Save-only recovery for a retained tier schedule: writes the tiers
  // against the already-created campaign. Never creates or funds anything.
  // An unbound record must present the creation tx hash recorded for its
  // attempt, so the schedule cannot be attached to the wrong campaign;
  // only that attempt's record is cleared on success or discard.
  const handleRestorePendingTiers = async (pending: PendingCommissionTiers) => {
    const inputs = recoveryInputs[pending.attemptId] ?? { campaignId: "", txHash: "" };
    const campaignId = pending.campaignId ?? inputs.campaignId.trim();
    // Normalize once (trim + lowercase) and use the normalized form for
    // comparison, on-chain verification, the backend POST and local
    // restoration, so case/whitespace variants of the same hash match
    // while a genuinely different hash is still rejected.
    const enteredTxHash = normalizeTxHash(inputs.txHash);
    const recordedTxHash = normalizeTxHash(pending.creationTxHash);
    const evidenceTxHash = enteredTxHash ?? recordedTxHash;
    try {
      // A manually entered id must be the campaign the recorded creation
      // tx actually created, verified on the deployment — matching the
      // hash string alone does not prove the id belongs to this attempt.
      if (
        pending.scope.kind === "live" &&
        (pending.campaignId === null || recordedTxHash === null)
      ) {
        if (
          !evidenceTxHash ||
          (recordedTxHash !== null && evidenceTxHash !== recordedTxHash)
        ) {
          throw new Error(
            "Enter the creation transaction hash recorded for this attempt so the campaign can be verified before saving. The pending record was kept.",
          );
        }
        const verified = await verifyCampaignCreationTx(evidenceTxHash);
        if (!verified || String(verified.campaignId) !== String(Number(campaignId))) {
          throw new Error(
            `The creation transaction did not create campaign #${campaignId} on this deployment; refusing to attach the tiers to it. The pending record was kept.`,
          );
        }
      }
      // Backend tier save first (save-only retry): the pending record is
      // cleared by the local restore below only after this succeeds.
      if (pending.scope.kind === "live") {
        if (!evidenceTxHash || !/^[0-9a-f]{64}$/i.test(evidenceTxHash)) {
          throw new Error(
            "A confirmed creation transaction hash is required to save the tiers to the backend. The pending record was kept.",
          );
        }
        await postCampaignMetadata({
          campaignId: Number(campaignId),
          txHash: evidenceTxHash,
          name: pending.campaignName ?? undefined,
          advertiserAddress: pending.advertiser,
          commissionTiers: buildCommissionTierMetadata(pending.baseRatePercent, pending.tiers),
        });
      }
      const record = restorePendingCommissionTiers(pending, campaignId, evidenceTxHash);
      setPendingTiers((previous) =>
        previous.filter((entry) => entry.attemptId !== pending.attemptId),
      );
      setRecoveryInputs((previous) => {
        const next = { ...previous };
        delete next[pending.attemptId];
        return next;
      });
      showNotification({
        type: "success",
        title: "Commission Tiers Saved",
        message: `Tier table saved against campaign #${record.campaignId}. No new campaign was created.`,
      });
    } catch (restoreError: unknown) {
      showNotification({
        type: "error",
        title: "Commission Tiers Still Not Saved",
        message:
          restoreError instanceof Error
            ? restoreError.message
            : "The tier table could not be saved. Check the campaign id and creation transaction hash and try again.",
      });
    }
  };

  const handleDiscardPendingTiers = (pending: PendingCommissionTiers) => {
    try {
      clearPendingCommissionTiers(pending.advertiser, pending.scope, pending.attemptId);
    } catch {
      // Storage cleanup failed; still drop the banner for this attempt.
    }
    setPendingTiers((previous) =>
      previous.filter((entry) => entry.attemptId !== pending.attemptId),
    );
    setRecoveryInputs((previous) => {
      const next = { ...previous };
      delete next[pending.attemptId];
      return next;
    });
  };

  const presetPeriods = [
    { label: "Instant (0s — Testnet / Fast Payout)", value: "0" },
    { label: "1 Hour", value: "3600" },
    { label: "24 Hours", value: "86400" },
    { label: "7 Days", value: "604800" },
    { label: "14 Days", value: "1209600" },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-8">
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

      {pendingTiers.map((pending) => {
        const inputs = recoveryInputs[pending.attemptId] ?? { campaignId: "", txHash: "" };
        const canVerify = pending.campaignId !== null || pending.creationTxHash !== null;
        return (
          <div
            key={pending.attemptId}
            className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-3"
            data-testid="pending-commission-tiers"
            data-attempt-id={pending.attemptId}
            role="alert"
          >
            <div className="flex items-start space-x-3">
              <TriangleAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h5 className="font-bold text-sm text-amber-950 dark:text-amber-200">
                  Commission tiers waiting to be saved
                  {pending.campaignId ? ` for campaign #${pending.campaignId}` : ""}
                </h5>
                <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                  Base {pending.baseRatePercent}% with{" "}
                  {pending.tiers
                    .map((tier) => `${tier.ratePercent}% at ${tier.minSales} sales`)
                    .join(", ")}
                  .{" "}
                  {pending.campaignId
                    ? "Save them against the existing campaign — do not create the campaign again."
                    : pending.creationTxHash
                      ? "If the campaign was created, enter its confirmed id and the creation transaction hash to save the tiers against it — the hash must match this attempt, so the tiers cannot land on the wrong campaign. Do not create it again. Discard this if no campaign was created."
                      : "This schedule has no confirmed campaign id or creation transaction hash on record, so it cannot be verified against a campaign and cannot be attached manually. Discard it if no campaign was created for it."}
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
              {(!pending.campaignId || !pending.creationTxHash) && canVerify && (
                <>
                  <Input
                    type="number"
                    min="1"
                    step="1"
                    aria-label="Confirmed campaign id for tier recovery"
                    placeholder="Confirmed campaign id"
                    value={inputs.campaignId}
                    onChange={(e) =>
                      setRecoveryInputs((previous) => ({
                        ...previous,
                        [pending.attemptId]: { ...inputs, campaignId: e.target.value },
                      }))
                    }
                    className="h-10 sm:max-w-56 border-amber-200 dark:border-amber-800 rounded-xl bg-white dark:bg-zinc-900"
                  />
                  <Input
                    type="text"
                    aria-label="Creation transaction hash for tier recovery"
                    placeholder="Creation transaction hash"
                    value={inputs.txHash}
                    onChange={(e) =>
                      setRecoveryInputs((previous) => ({
                        ...previous,
                        [pending.attemptId]: { ...inputs, txHash: e.target.value },
                      }))
                    }
                    className="h-10 sm:max-w-72 border-amber-200 dark:border-amber-800 rounded-xl bg-white dark:bg-zinc-900"
                  />
                </>
              )}
              {canVerify && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleRestorePendingTiers(pending)}
                  disabled={
                    !pending.campaignId && (!inputs.campaignId.trim() || !inputs.txHash.trim())
                  }
                >
                  Save tiers to existing campaign
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleDiscardPendingTiers(pending)}
              >
                Discard
              </Button>
            </div>
          </div>
        );
      })}

      <Card className="border-0 shadow-xl bg-white/80 dark:bg-zinc-900/80 backdrop-blur-md rounded-3xl overflow-hidden">
        <CardHeader className="p-8 border-b border-slate-100 dark:border-zinc-800/80">
          <div className="flex items-center space-x-4">
            <div className="w-14 h-14 bg-zinc-900 dark:bg-indigo-600 rounded-xl flex items-center justify-center shadow-md">
              <Zap className="w-7 h-7 text-white" />
            </div>
            <div>
              <CardTitle className="text-2xl font-bold text-zinc-900 dark:text-white">
                Create Campaign & Escrow Funding
              </CardTitle>
              <CardDescription className="text-zinc-500 dark:text-zinc-400 mt-1">
                Configure affiliate rates, budget allowance, and on-chain escrow
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="px-8 pb-8">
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
                  Your active role is <strong>{currentRole}</strong>. Creating smart contract
                  campaigns is restricted to <strong>Admin</strong> or{" "}
                  <strong>Editor / Marketing Manager</strong>.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSequentialApproveAndCreate} noValidate>
            <div className="space-y-8">
              <InputField
                label="Campaign Name"
                description="Give your campaign a recognizable name"
                error={errors.campaignName}
                required
              >
                <Input
                  value={campaignName}
                  onChange={(e) => {
                    setCampaignName(e.target.value);
                    if (errors.campaignName) setErrors((prev) => ({ ...prev, campaignName: "" }));
                  }}
                  placeholder="e.g., Summer Sale 2024"
                  variant={errors.campaignName ? "error" : "default"}
                  className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                />
              </InputField>

              <InputField
                label="Campaign Audience Mode"
                description="Choose between B2C Creator referrals or B2B Partner enterprise distribution"
                required
              >
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setAudienceType("B2C")}
                    className={`h-12 px-4 rounded-xl border text-sm font-semibold transition-all ${
                      audienceType === "B2C"
                        ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400"
                    }`}
                  >
                    B2C Creator
                  </button>
                  <button
                    type="button"
                    onClick={() => setAudienceType("B2B")}
                    className={`h-12 px-4 rounded-xl border text-sm font-semibold transition-all ${
                      audienceType === "B2B"
                        ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400"
                    }`}
                  >
                    B2B Partner
                  </button>
                </div>
              </InputField>

              <InputField
                label="Campaign Description"
                htmlFor="campaign-description"
                description="Shown to affiliates; saved to the backend after on-chain confirmation"
              >
                <Input
                  id="campaign-description"
                  aria-label="Campaign Description"
                  value={campaignDescription}
                  onChange={(e) => setCampaignDescription(e.target.value)}
                  placeholder="e.g., 20% commission on premium subscriptions"
                  className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                />
              </InputField>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <InputField label="Product URL" htmlFor="campaign-product-url" description="Landing page affiliates promote">
                  <Input
                    id="campaign-product-url"
                    aria-label="Product URL"
                    value={productUrl}
                    onChange={(e) => setProductUrl(e.target.value)}
                    placeholder="https://example.com/product"
                    className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                  />
                </InputField>
                <InputField label="Brand" htmlFor="campaign-brand" description="Brand name shown with the campaign">
                  <Input
                    id="campaign-brand"
                    aria-label="Brand"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="e.g., Acme"
                    className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                  />
                </InputField>
              </div>

              <InputField
                label="Escrow Settlement Currency"
                description="Select native XLM or Circle SAC stablecoin (USDC, EURC) for commission escrow"
                required
              >
                <div className="space-y-3">
                  <div className="relative">
                    <select
                      id="asset-selector"
                      aria-label="Escrow Settlement Currency"
                      value={selectedAsset}
                      onChange={(e) => setSelectedAsset(e.target.value as SupportedEscrowAssetCode)}
                      className="w-full h-12 pl-4 pr-10 appearance-none border border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 text-zinc-900 dark:text-white font-medium text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600 dark:focus:ring-indigo-500 transition-all cursor-pointer"
                    >
                      <option value="XLM">
                        XLM — Stellar Lumens (Native) · Balance: {assetBalances?.XLM ?? "0.00"} XLM
                      </option>
                      <option value="USDC">
                        USDC — USD Coin (Circle SAC) · Balance: {assetBalances?.USDC ?? "0.00"} USDC
                      </option>
                      <option value="EURC">
                        EURC — Euro Coin (Circle SAC) · Balance: {assetBalances?.EURC ?? "0.00"}{" "}
                        EURC
                      </option>
                    </select>
                    <div className="absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-400">
                      <ChevronDown className="w-4 h-4" />
                    </div>
                  </div>

                  {/* SAC Asset Specification Banner */}
                  <div className="p-4 rounded-xl border border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/20 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
                        <Coins className="w-4 h-4 text-indigo-500" />
                        {SUPPORTED_ESCROW_ASSETS[selectedAsset].name}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-400">
                        {selectedAsset === "XLM" ? "Native Asset" : "Circle SAC Token"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-indigo-100/60 dark:border-indigo-900/30 text-zinc-600 dark:text-zinc-400">
                      <div>
                        <span className="font-semibold text-zinc-500 dark:text-zinc-400">
                          SAC Contract:{" "}
                        </span>
                        <span
                          className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200"
                          title={SUPPORTED_ESCROW_ASSETS[selectedAsset].contractAddress}
                        >
                          {SUPPORTED_ESCROW_ASSETS[selectedAsset].contractAddress.slice(0, 8)}...
                          {SUPPORTED_ESCROW_ASSETS[selectedAsset].contractAddress.slice(-6)}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-zinc-500 dark:text-zinc-400">
                          Wallet Balance:{" "}
                        </span>
                        <span className="font-bold text-zinc-900 dark:text-white">
                          {assetBalances?.[selectedAsset] ?? "0.00"} {selectedAsset}
                        </span>
                      </div>
                    </div>

                    {selectedAsset !== "XLM" && (
                      <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-medium flex items-center gap-1.5 pt-0.5">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        SAC Allowance Workflow: Auto-authorizes token approval on Circle SAC before
                        escrow deployment.
                      </p>
                    )}
                  </div>
                </div>
              </InputField>

              <div className="grid md:grid-cols-2 gap-6">
                <InputField
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Commission Rate
                      <TerminologyTooltip term="commission_rate" iconOnly />
                    </span>
                  }
                  description="Percentage commission for affiliates (1–50%)"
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
                      className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                    />
                    <div className="absolute right-4 top-1/2 transform -translate-y-1/2 text-zinc-400 font-medium">
                      %
                    </div>
                  </div>
                </InputField>

                <InputField
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Campaign Budget
                      <TerminologyTooltip term="escrow" iconOnly />
                    </span>
                  }
                  description="Total budget allocated for commissions and escrow deposit"
                  error={errors.budget}
                  required
                >
                  <div className="space-y-1.5">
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
                        className="h-12 pr-28 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                        required
                      />
                      <div className="absolute right-3 top-1/2 transform -translate-y-1/2 flex items-center gap-2">
                        {isXlmBudget && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleMaxBudget}
                            disabled={!canUseMax}
                            className="h-8 rounded-lg px-3 text-xs font-bold border-slate-200 dark:border-zinc-700 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10"
                          >
                            Max
                          </Button>
                        )}
                        <span className="text-zinc-400 font-bold uppercase text-xs">
                          {selectedAsset}
                        </span>
                      </div>
                    </div>
                    {budget &&
                      parseFloat(budget) > parseFloat(assetBalances?.[selectedAsset] || "0") && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          Warning: Budget exceeds current {selectedAsset} balance (
                          {assetBalances?.[selectedAsset] ?? "0.00"}).
                        </p>
                      )}
                    {exceedsSpendable && (
                      <p className="text-xs font-medium text-red-600 dark:text-red-400 flex items-start gap-1.5">
                        <TriangleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>
                          Amount exceeds your spendable balance of {formatXlm(spendableXlm)} XLM.
                          The Stellar minimum reserve keeps {formatXlm(reserveXlm)} XLM locked.
                        </span>
                      </p>
                    )}
                  </div>
                </InputField>
              </div>

              {/* Tiered multi-level commission structure (#102) */}
              <div className="p-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p
                      id="commission-tiers-label"
                      className="font-bold text-zinc-900 dark:text-white"
                    >
                      Tiered Commissions
                    </p>
                    <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                      Configure higher rates for sales milestones — e.g. base{" "}
                      {commissionRate || "10"}%, then 15% once an affiliate passes 100 sales.
                      Tiers are configuration only for now: they are saved with the campaign
                      but do not affect payouts yet, so affiliates are still paid at the base
                      rate set on-chain until tier enforcement ships.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tiersEnabled}
                    aria-labelledby="commission-tiers-label"
                    data-testid="toggle-commission-tiers"
                    onClick={() => {
                      setTiersEnabled((v) => !v);
                      if (errors.commissionTiers)
                        setErrors((prev) => ({ ...prev, commissionTiers: "" }));
                    }}
                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      tiersEnabled ? "bg-indigo-600" : "bg-slate-300 dark:bg-zinc-700"
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                        tiersEnabled ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                {tiersEnabled && (
                  <div className="space-y-3">
                    {tierRows.map((row, index) => (
                      <div
                        key={index}
                        className="flex flex-col sm:flex-row sm:items-center gap-3"
                        data-testid={`commission-tier-row-${index}`}
                      >
                        <span className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 sm:w-16 shrink-0">
                          Tier {index + 1}
                        </span>
                        <div className="relative flex-1">
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            aria-label={`Tier ${index + 1} sales threshold`}
                            value={row.minSales}
                            onChange={(e) => {
                              const value = e.target.value;
                              setTierRows((prev) =>
                                prev.map((r, i) => (i === index ? { ...r, minSales: value } : r)),
                              );
                              if (errors.commissionTiers)
                                setErrors((prev) => ({ ...prev, commissionTiers: "" }));
                            }}
                            placeholder="e.g., 100"
                            className="h-11 pr-20 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-white dark:bg-zinc-900"
                          />
                          <div className="absolute right-4 top-1/2 transform -translate-y-1/2 text-zinc-400 font-medium text-xs">
                            sales
                          </div>
                        </div>
                        <div className="relative flex-1">
                          <Input
                            type="number"
                            min="1"
                            max="50"
                            aria-label={`Tier ${index + 1} commission rate percent`}
                            value={row.ratePercent}
                            onChange={(e) => {
                              const value = e.target.value;
                              setTierRows((prev) =>
                                prev.map((r, i) =>
                                  i === index ? { ...r, ratePercent: value } : r,
                                ),
                              );
                              if (errors.commissionTiers)
                                setErrors((prev) => ({ ...prev, commissionTiers: "" }));
                            }}
                            placeholder="e.g., 15"
                            className="h-11 pr-10 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-white dark:bg-zinc-900"
                          />
                          <div className="absolute right-4 top-1/2 transform -translate-y-1/2 text-zinc-400 font-medium">
                            %
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`Remove tier ${index + 1}`}
                          disabled={tierRows.length <= 1}
                          onClick={() => setTierRows((prev) => prev.filter((_, i) => i !== index))}
                          className="h-11 rounded-xl px-3 text-xs font-bold border-slate-200 dark:border-zinc-700"
                        >
                          Remove
                        </Button>
                      </div>
                    ))}

                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={tierRows.length >= MAX_COMMISSION_TIERS}
                        onClick={() =>
                          setTierRows((prev) => [...prev, { minSales: "", ratePercent: "" }])
                        }
                        className="h-10 rounded-xl px-4 text-xs font-bold border-slate-200 dark:border-zinc-700 text-indigo-600 dark:text-indigo-400"
                      >
                        Add tier
                      </Button>
                      <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        Thresholds must increase and each tier must pay at least the level below it
                        (max {MAX_COMMISSION_TIERS} tiers).
                      </p>
                    </div>

                    {errors.commissionTiers && (
                      <p
                        className="text-xs font-medium text-red-600 dark:text-red-400 flex items-start gap-1.5"
                        role="alert"
                        data-testid="commission-tiers-error"
                      >
                        <TriangleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>{errors.commissionTiers}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Reserve & spendable balance awareness */}
              <div className="rounded-2xl border border-slate-100 dark:border-zinc-800/50 bg-slate-50 dark:bg-zinc-950/50 p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <Wallet className="w-4 h-4" />
                    Escrow Capacity
                  </div>
                  <InfoTooltip
                    label="Base reserve"
                    text={`Stellar accounts must hold a minimum reserve: two base reserves (2 × ${formatXlm(baseReserveXlm)} XLM) plus ${formatXlm(baseReserveXlm)} XLM for each subentry — trustlines, open offers, data entries, and extra signers. Sponsorships can raise or lower how much this account must hold. Reserved funds cannot be spent or escrowed.`}
                  />
                </div>

                {!isConnected ? (
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Connect a wallet to see how much XLM is available to escrow.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3 text-sm">
                      <div className="space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Balance
                        </p>
                        <p className="font-bold text-zinc-900 dark:text-white">
                          {isReserveLoading ? "…" : `${formatXlm(balanceXlm)} XLM`}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Min. Reserve
                        </p>
                        <p className="font-bold text-amber-600 dark:text-amber-400">
                          {isReserveLoading ? "…" : `-${formatXlm(reserveXlm)} XLM`}
                        </p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                          Spendable
                        </p>
                        <p className="font-bold text-emerald-600 dark:text-emerald-400">
                          {isReserveLoading ? "…" : `${formatXlm(spendableXlm)} XLM`}
                        </p>
                      </div>
                    </div>

                    {subentries > 0 && (
                      <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        {subentries} subentr{subentries === 1 ? "y" : "ies"} detected (trustlines,
                        open offers, data entries, or extra signers) locking an additional{" "}
                        {formatXlm(subentries * baseReserveXlm)} XLM.
                      </p>
                    )}

                    {isReserveUnavailable && isReserveReady ? (
                      <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                        Live reserve data is unavailable right now, so trustlines and offers may not
                        be counted. Figures use your wallet balance with the default base reserve,
                        and Max is disabled until the account can be loaded.
                      </p>
                    ) : (
                      isFallback &&
                      isReserveReady && (
                        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                          Live reserve data is unavailable right now; using your wallet balance with
                          the default base reserve.
                        </p>
                      )
                    )}
                  </>
                )}
              </div>

              <InputField
                label={
                  <span className="inline-flex items-center gap-1.5">
                    Payout Clearing Period
                    <TerminologyTooltip term="clearing_period" iconOnly />
                  </span>
                }
                description="Time before affiliates can claim commissions (0s for instant payout)"
                error={errors.clearingPeriod}
                required
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-3">
                    {presetPeriods.map((period) => (
                      <Button
                        key={period.value}
                        type="button"
                        variant={clearingPeriod === period.value ? "default" : "outline"}
                        className={`flex-1 h-12 rounded-xl transition-all font-semibold ${
                          clearingPeriod === period.value
                            ? "bg-zinc-900 dark:bg-indigo-600 text-white shadow-md border-0"
                            : "border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                        }`}
                        onClick={() => {
                          setClearingPeriod(period.value);
                          if (errors.clearingPeriod)
                            setErrors((prev) => ({ ...prev, clearingPeriod: "" }));
                        }}
                      >
                        {period.label}
                      </Button>
                    ))}
                  </div>

                  <div className="relative">
                    <Input
                      type="number"
                      value={clearingPeriod}
                      onChange={(e) => {
                        setClearingPeriod(e.target.value);
                        if (errors.clearingPeriod)
                          setErrors((prev) => ({ ...prev, clearingPeriod: "" }));
                      }}
                      placeholder="Or enter custom period in seconds"
                      variant={errors.clearingPeriod ? "error" : "default"}
                      className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950"
                    />
                    <div className="absolute right-4 top-1/2 transform -translate-y-1/2 text-zinc-400 font-medium">
                      seconds
                    </div>
                  </div>
                </div>
              </InputField>

              {/* Daily Commission Payout Cap per Affiliate (Issue #156) */}
              <InputField
                label={
                  <span className="inline-flex items-center gap-1.5">
                    Daily Maximum Payout Cap (Optional XLM / 24h)
                    <InfoTooltip text="Set an optional rolling 24-hour commission claim cap per affiliate (e.g. 1,000 XLM / day) to limit liability." />
                  </span>
                }
                description="Optional maximum payout an affiliate may claim every 24 hours"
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
                    className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950 pr-24"
                    data-testid="input-daily-payout-cap"
                  />
                  <div className="absolute right-4 top-1/2 transform -translate-y-1/2 text-zinc-400 font-medium text-xs">
                    XLM / 24h
                  </div>
                </div>
              </InputField>

              {/* Attribution Model & Window Engine (Issue #151) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <InputField
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Attribution Model
                      <InfoTooltip text="Choose whether first-touch or last-touch affiliate receives the conversion commission." />
                    </span>
                  }
                  description="First-Click or Last-Click attribution"
                >
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant={attributionModel === "last_click" ? "default" : "outline"}
                      className={`flex-1 h-12 rounded-xl transition-all font-semibold text-xs ${
                        attributionModel === "last_click"
                          ? "bg-zinc-900 dark:bg-indigo-600 text-white shadow-md border-0"
                          : "border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                      }`}
                      onClick={() => setAttributionModel("last_click")}
                      data-testid="btn-attr-last-click"
                    >
                      Last-Click (Default)
                    </Button>
                    <Button
                      type="button"
                      variant={attributionModel === "first_click" ? "default" : "outline"}
                      className={`flex-1 h-12 rounded-xl transition-all font-semibold text-xs ${
                        attributionModel === "first_click"
                          ? "bg-zinc-900 dark:bg-indigo-600 text-white shadow-md border-0"
                          : "border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                      }`}
                      onClick={() => setAttributionModel("first_click")}
                      data-testid="btn-attr-first-click"
                    >
                      First-Click
                    </Button>
                  </div>
                </InputField>

                <InputField
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Attribution Window
                      <InfoTooltip text="Attribution window duration. Conversions beyond the window are treated as uncommissioned direct sales." />
                    </span>
                  }
                  description="Expiration window for referral clicks"
                >
                  <div className="grid grid-cols-4 gap-2">
                    {(["1", "7", "30", "60"] as const).map((days) => (
                      <Button
                        key={days}
                        type="button"
                        variant={attributionWindowDays === days ? "default" : "outline"}
                        className={`h-12 rounded-xl transition-all font-semibold text-xs ${
                          attributionWindowDays === days
                            ? "bg-zinc-900 dark:bg-indigo-600 text-white shadow-md border-0"
                            : "border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                        }`}
                        onClick={() => setAttributionWindowDays(days)}
                        data-testid={`btn-attr-window-${days}`}
                      >
                        {days}d
                      </Button>
                    ))}
                  </div>
                </InputField>
              </div>

              {/* Visibility: public, or private with manual approval */}
              <div className="flex items-start justify-between gap-4 p-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950">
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
                      className="font-bold text-zinc-900 dark:text-white"
                    >
                      Private / Application Required
                    </p>
                    <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                      {isPrivate
                        ? "Affiliates must apply with their promotional channels. Only affiliates you approve can generate tracking links or be credited with sales. The approval list is saved in this browser for now, so manage applications from this device."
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

              {/* A/B Testing Attribution Optimizer for Landing Variants (#155) */}
              <LandingVariantConfig
                enabled={abTestingEnabled}
                onToggleEnabled={setAbTestingEnabled}
                variants={landingVariants}
                onChange={setLandingVariants}
              />

              {/* REAL-TIME TOKEN ALLOWANCE & ESCROW FLOW PANEL */}
              <div className="bg-slate-50 dark:bg-zinc-950/70 p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 space-y-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                    <h4 className="font-bold text-zinc-900 dark:text-white uppercase tracking-wider text-xs">
                      Soroban Escrow & Allowance Gate
                    </h4>
                  </div>
                  <div className="flex items-center space-x-3">
                    <span className="text-xs px-2.5 py-1 rounded-full font-medium bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/40">
                      SEP-41 / SAC Standard
                    </span>
                    <button
                      type="button"
                      onClick={handleManualRefreshAllowance}
                      disabled={isRefreshingAllowance}
                      className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition-colors p-1"
                      title="Refresh token allowance"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${isRefreshingAllowance ? "animate-spin" : ""}`}
                      />
                    </button>
                  </div>
                </div>

                {/* Allowance Status Metrics */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-white dark:bg-zinc-900 p-4 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 space-y-1">
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 font-medium flex items-center justify-between">
                      <span>Current Allowance</span>
                      <span className="text-[10px] font-mono text-zinc-400">
                        {formatStellarAddress(CONTRACT_ADDRESSES.CAMPAIGN_ESCROW)}
                      </span>
                    </div>
                    <div className="text-xl font-bold text-zinc-900 dark:text-white font-mono">
                      {currentAssetAllowance.toLocaleString()}{" "}
                      <span className="text-xs font-sans text-zinc-400 font-normal">
                        {selectedAsset}
                      </span>
                    </div>
                  </div>

                  <div className="bg-white dark:bg-zinc-900 p-4 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 space-y-1">
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                      Required Deposit
                    </div>
                    <div className="text-xl font-bold text-zinc-900 dark:text-white font-mono">
                      {budgetNum.toLocaleString()}{" "}
                      <span className="text-xs font-sans text-zinc-400 font-normal">
                        {selectedAsset}
                      </span>
                    </div>
                  </div>

                  <div className="bg-white dark:bg-zinc-900 p-4 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 space-y-1">
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                      Allowance Status
                    </div>
                    <div className="flex items-center space-x-1.5 pt-0.5">
                      {budgetNum <= 0 ? (
                        <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                          Awaiting budget input
                        </span>
                      ) : isAllowanceSufficient ? (
                        <div className="flex items-center space-x-1.5 text-emerald-600 dark:text-emerald-400 font-semibold text-xs">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Allowance Sufficient</span>
                        </div>
                      ) : (
                        <div className="flex items-center space-x-1.5 text-amber-600 dark:text-amber-400 font-semibold text-xs">
                          <AlertCircle className="w-4 h-4" />
                          <span>
                            Approval Needed (-{allowanceDeficit.toLocaleString()} {selectedAsset})
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Sequential Two-Step Visual Progress Tracker */}
                <div className="p-4 rounded-xl bg-white dark:bg-zinc-900/90 border border-slate-200/80 dark:border-zinc-800/80">
                  <div className="text-xs font-bold text-zinc-600 dark:text-zinc-400 uppercase tracking-wider mb-3">
                    Transaction Pipeline
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 relative">
                    {/* Step 1 Box */}
                    <div
                      className={`p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                        flowStep === "approving"
                          ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30 ring-2 ring-indigo-500/20"
                          : isAllowanceSufficient ||
                              flowStep === "approved" ||
                              flowStep === "success"
                            ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/50"
                      }`}
                    >
                      <div className="flex items-center space-x-3">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs ${
                            flowStep === "approving"
                              ? "bg-indigo-600 text-white animate-pulse"
                              : isAllowanceSufficient ||
                                  flowStep === "approved" ||
                                  flowStep === "success"
                                ? "bg-emerald-500 text-white"
                                : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                          }`}
                        >
                          {isAllowanceSufficient ||
                          flowStep === "approved" ||
                          flowStep === "success" ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : (
                            "1"
                          )}
                        </div>
                        <div>
                          <div className="font-bold text-sm text-zinc-900 dark:text-white">
                            Token Approval
                          </div>
                          <div className="text-xs text-zinc-500 dark:text-zinc-400">
                            {flowStep === "approving"
                              ? "Signing approval..."
                              : isAllowanceSufficient ||
                                  flowStep === "approved" ||
                                  flowStep === "success"
                                ? "Allowance Granted"
                                : `Authorize ${budgetNum ? budgetNum + " " + selectedAsset : "Escrow"}`}
                          </div>
                        </div>
                      </div>
                      {flowStep === "approving" && (
                        <div className="w-4 h-4 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                      )}
                    </div>

                    {/* Step 2 Box */}
                    <div
                      className={`p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                        flowStep === "creating"
                          ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30 ring-2 ring-indigo-500/20"
                          : flowStep === "success"
                            ? "border-emerald-300 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/50"
                      }`}
                    >
                      <div className="flex items-center space-x-3">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs ${
                            flowStep === "creating"
                              ? "bg-indigo-600 text-white animate-pulse"
                              : flowStep === "success"
                                ? "bg-emerald-500 text-white"
                                : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                          }`}
                        >
                          {flowStep === "success" ? <CheckCircle2 className="w-4 h-4" /> : "2"}
                        </div>
                        <div>
                          <div className="font-bold text-sm text-zinc-900 dark:text-white">
                            Create Escrow
                          </div>
                          <div className="text-xs text-zinc-500 dark:text-zinc-400">
                            {flowStep === "creating"
                              ? "Deploying contract..."
                              : flowStep === "success"
                                ? "Escrow Live"
                                : "Lock budget on Stellar"}
                          </div>
                        </div>
                      </div>
                      {flowStep === "creating" && (
                        <div className="w-4 h-4 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Summary Card */}
              <div className="bg-slate-50 dark:bg-zinc-950/50 p-6 rounded-2xl border border-slate-100 dark:border-zinc-800/50">
                <h4 className="font-bold text-zinc-900 dark:text-white uppercase tracking-wider text-xs mb-4">
                  Campaign Summary
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
                  <div className="space-y-2">
                    <div className="flex items-center text-zinc-500 dark:text-zinc-400 font-medium">
                      <Target className="w-4 h-4 mr-2" />
                      Commission Rate
                    </div>
                    <div className="font-bold text-zinc-900 dark:text-white text-lg">
                      {commissionRate || "0"}%
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center text-zinc-500 dark:text-zinc-400 font-medium">
                      <Clock className="w-4 h-4 mr-2" />
                      Clearing Period
                    </div>
                    <div className="font-bold text-zinc-900 dark:text-white text-lg">
                      {clearingPeriod ? Math.round(parseInt(clearingPeriod) / 86400) : "0"} days
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center text-zinc-500 dark:text-zinc-400 font-medium">
                      <DollarSign className="w-4 h-4 mr-2" />
                      Initial Escrow Deposit
                    </div>
                    <div className="font-bold text-zinc-900 dark:text-white text-lg">
                      {budget || "0"} {selectedAsset}
                    </div>
                  </div>
                </div>
              </div>

              {/* ACTION BUTTONS: Sequential 1-Click vs Step-by-Step */}
              <div className="space-y-3 pt-2">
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
                {isMultiSigAccount && (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl flex items-center justify-between text-xs text-amber-800 dark:text-amber-300">
                    <div className="flex items-center space-x-2">
                      <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        Multi-signature escrow approval active. Co-signer signatures can be
                        coordinated via SEP-0030.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openMultiSigModal()}
                      className="text-xs font-bold underline hover:text-amber-700 ml-2 shrink-0 cursor-pointer"
                    >
                      Multi-Sig Console
                    </button>
                  </div>
                )}
                {!isAllowanceSufficient && budgetNum > 0 ? (
                  <div className="space-y-3">
                    <Button
                      type="submit"
                      loading={isExecuting}
                      cooldown
                      disabled={
                        isExecuting || !canCreateCampaign || isReserveBlocked || isLiveBlocked
                      }
                      title={
                        exceedsSpendable
                          ? `Budget exceeds your spendable balance of ${formatXlm(spendableXlm)} XLM`
                          : undefined
                      }
                      className="w-full h-14 bg-indigo-600 hover:bg-indigo-700 text-white text-base md:text-lg font-bold shadow-lg shadow-indigo-600/20 rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      data-testid="btn-approve-and-create"
                    >
                      {!canCreateCampaign ? (
                        <div className="flex items-center justify-center space-x-2">
                          <Lock className="w-5 h-5" />
                          <span>Action Locked ({currentRole} Restricted)</span>
                        </div>
                      ) : flowStep === "approving" ? (
                        <div className="flex items-center space-x-3">
                          <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          <span>Step 1/2: Approving {selectedAsset} Allowance...</span>
                        </div>
                      ) : flowStep === "creating" ? (
                        <div className="flex items-center space-x-3">
                          <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          <span>Step 2/2: Deploying {selectedAsset} Campaign Escrow...</span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center space-x-2">
                          <Zap className="w-5 h-5" />
                          <span>Approve & Launch {selectedAsset} Campaign</span>
                          <ArrowRight className="w-4 h-4 ml-1 opacity-80" />
                        </div>
                      )}
                    </Button>

                    <div className="flex items-center justify-center gap-2 pt-1">
                      <span className="text-xs text-zinc-400 font-medium">
                        Or perform steps manually:
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isExecuting || !canCreateCampaign}
                        onClick={handleApproveAllowanceOnly}
                        className="text-xs h-8 rounded-lg border-zinc-300 dark:border-zinc-700 font-semibold disabled:opacity-50"
                      >
                        <Lock className="w-3.5 h-3.5 mr-1" />
                        Approve Allowance Only
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="submit"
                    loading={isExecuting}
                    cooldown
                    disabled={
                      isExecuting || !canCreateCampaign || isReserveBlocked || isLiveBlocked
                    }
                    title={
                      exceedsSpendable
                        ? `Budget exceeds your spendable balance of ${formatXlm(spendableXlm)} XLM`
                        : undefined
                    }
                    className="w-full h-14 bg-zinc-900 hover:bg-zinc-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-lg font-bold shadow-lg rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    data-testid="btn-create-campaign"
                  >
                    {!canCreateCampaign ? (
                      <div className="flex items-center space-x-2">
                        <Lock className="w-5 h-5" />
                        <span>Action Locked ({currentRole} Restricted)</span>
                      </div>
                    ) : flowStep === "creating" ? (
                      <div className="flex items-center space-x-3">
                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>Creating {selectedAsset} Campaign Escrow...</span>
                      </div>
                    ) : (
                      <div className="flex items-center space-x-2">
                        <Zap className="w-5 h-5" />
                        <span>Launch {selectedAsset} Campaign (Escrow Ready)</span>
                      </div>
                    )}
                  </Button>
                )}
              </div>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};
