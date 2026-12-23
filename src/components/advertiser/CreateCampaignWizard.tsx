import React, { useMemo, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { useSafeWeb3 } from "../../hooks/useWeb3";
import { useNotification } from "../../context/NotificationContext";
import { useAccountReserve } from "../../hooks/useAccountReserve";
import { useCreateCampaignFee, useOnChainRole } from "../../hooks/useAdvertiserLive";
import {
  announceCampaignsChanged,
  campaignShareLink,
  canCreateCampaigns,
  fundingBreakdown,
} from "../../lib/advertiserLive";
import { decodeSorobanContractError, parseUnitsToBigInt } from "../../lib/stellar";
import { postCampaignMetadata } from "../../lib/api";
import { SUPPORTED_ESCROW_ASSETS } from "../../config/stellar";
import {
  AdvertiserRoleBanner,
  CampaignReceiptCard,
  FundingBreakdownPanel,
} from "./AdvertiserLivePanels";
import {
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Zap,
  ShieldCheck,
  Coins,
  Copy,
  ExternalLink,
  Layers,
  Sparkles,
  Link as LinkIcon,
  Globe,
  Image as ImageIcon,
  Check,
} from "lucide-react";

interface CreateCampaignWizardProps {
  onCampaignCreated?: (campaign: any) => void;
  onNavigateToMyCampaigns?: () => void;
}

export const CreateCampaignWizard: React.FC<CreateCampaignWizardProps> = ({
  onCampaignCreated,
  onNavigateToMyCampaigns,
}) => {
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  // Step 1: Basic Details
  const [title, setTitle] = useState("Summer Promo 2026");
  const [description, setDescription] = useState(
    "High-converting seasonal promotion for premium Web3 services and products.",
  );
  const [bannerImage, setBannerImage] = useState(
    "https://images.unsplash.com/photo-1556742049-0a67e557224f?auto=format&fit=crop&w=800",
  );
  const [externalUrl, setExternalUrl] = useState("https://stormsale.io/promo/summer2026");

  // Step 2: Budget & Rewards
  const [currency, setCurrency] = useState<"USDC" | "XLM" | "EURC">("USDC");
  const [budget, setBudget] = useState("1000");
  const [commissionRate, setCommissionRate] = useState("10");
  const [maxReferralDepth, setMaxReferralDepth] = useState("2");

  // Step 3: Escrow Funding & Wallet Signature
  const [isSigning, setIsSigning] = useState(false);
  const [isDepositConfirmed, setIsDepositConfirmed] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);

  // Step 4 & 5: Created Campaign & Shareable Link
  // Null until the contract reports the new campaign's id (#698).
  const [createdCampaignId, setCreatedCampaignId] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const web3 = useSafeWeb3();
  const isContractPaused = Boolean(web3?.isContractPaused);
  const createCampaignOnChain = web3?.createCampaignOnChain;
  const userAddress = web3?.userAddress;
  const connectorType = web3?.connectorType;
  const isSigningWallet =
    connectorType === "freighter" ||
    connectorType === "albedo" ||
    connectorType === "xbull" ||
    connectorType === "ledger" ||
    connectorType === "passkey";
  const { showNotification } = useNotification();

  const CLEARING_PERIOD_SECS = 86400;
  const budgetNum = Number(budget);
  const commissionNum = Number(commissionRate);
  const isValidInput =
    Number.isFinite(budgetNum) && budgetNum > 0 && commissionNum > 0 && commissionNum <= 100;

  // #694 / #697: the same live pre-flight checks as the single-page form.
  const onChainRole = useOnChainRole(userAddress);
  const isRoleBlocked =
    onChainRole.status === "ready" && !!onChainRole.role && !canCreateCampaigns(onChainRole.role);
  const { spendableXlm, isReady: isReserveReady } = useAccountReserve(
    userAddress ?? null,
    web3?.xlmBalance ?? 0,
  );
  const feeArgs = useMemo(
    () =>
      userAddress && isValidInput && currentStep === 3
        ? {
            advertiser: userAddress,
            commissionRatePercent: commissionNum,
            clearingPeriodSecs: CLEARING_PERIOD_SECS,
            budgetStroops: parseUnitsToBigInt(budget, SUPPORTED_ESCROW_ASSETS[currency].decimals),
          }
        : null,
    [userAddress, isValidInput, currentStep, commissionNum, budget, currency],
  );
  const feeEstimate = useCreateCampaignFee(isRoleBlocked ? null : feeArgs);
  const breakdown =
    feeArgs && feeEstimate.status === "ready" && feeEstimate.feeStroops !== null && isReserveReady
      ? fundingBreakdown({
          budgetStroops: feeArgs.budgetStroops,
          feeStroops: feeEstimate.feeStroops,
          spendableXlm,
          budgetIsXlm: currency === "XLM",
        })
      : null;
  const isLiveBlocked = isRoleBlocked || (!!breakdown && !breakdown.sufficient);

  const handleSignAndDeposit = async () => {
    if (isContractPaused) {
      showNotification({
        type: "error",
        title: "Protocol Paused",
        message: "Campaign creation is disabled while the contract is paused.",
      });
      return;
    }
    if (typeof createCampaignOnChain !== "function") {
      showNotification({
        type: "error",
        title: "Wallet Not Connected",
        message: "Connect a wallet to sign the escrow deposit.",
      });
      return;
    }
    if (!isValidInput) {
      showNotification({
        type: "error",
        title: "Invalid Budget or Commission",
        message: "Go back and enter a positive budget and a commission between 0 and 100%.",
      });
      return;
    }
    if (isLiveBlocked) return;
    setIsSigning(true);
    try {
      if (!userAddress) {
        throw new Error("Connect your wallet before creating a campaign. No escrow was deposited.");
      }
      if (!isSigningWallet) {
        throw new Error(
          "Campaign creation requires a signing wallet (Freighter, Albedo, xBull, Ledger, or Passkey). Read-only and demo connections cannot create campaigns. No escrow was deposited.",
        );
      }
      // No fallback values: an id or hash shown here must come from the chain.
      const res = await createCampaignOnChain(
        title,
        budgetNum,
        commissionNum,
        CLEARING_PERIOD_SECS,
        currency,
      );
      // An unreadable id/hash is reported on the receipt, never invented
      // (#698) — and metadata is only POSTed for a confirmed live campaign
      // id + transaction hash, so it can never bind to a guessed campaign.
      const hasConfirmedCampaign =
        !!res?.campaignId &&
        Number.isInteger(res.campaignId) &&
        res.campaignId > 0 &&
        !!res?.txHash &&
        /^[0-9a-f]{64}$/i.test(res.txHash);
      const result = {
        campaignId:
          res?.campaignId && Number.isInteger(res.campaignId) && res.campaignId > 0
            ? res.campaignId
            : null,
        txHash: res?.txHash && /^[0-9a-f]{64}$/i.test(res.txHash) ? res.txHash : null,
      };

      if (hasConfirmedCampaign) {
        // Persist metadata to the live backend keyed by (campaignId, txHash)
        // immediately after on-chain confirmation (#702). Non-fatal.
        try {
          await postCampaignMetadata({
            campaignId: result.campaignId as number,
            txHash: result.txHash as string,
            name: title,
            description: description.trim() || undefined,
            productUrl: externalUrl.trim() || undefined,
            advertiserAddress: userAddress,
          });
        } catch (metadataError) {
          console.error("Campaign created, but metadata was not saved:", metadataError);
          showNotification({
            type: "warning",
            title: "Campaign Created — Metadata Not Saved",
            message: `Campaign #${result.campaignId} is live on-chain, but its title/description could not be saved to the backend. Do not create it again.`,
          });
        }
      } else {
        showNotification({
          type: "warning",
          title: "Campaign Created — Metadata Not Saved",
          message:
            "The contract did not return a confirmed campaign ID and transaction hash, so no metadata was saved. Verify the transaction before retrying; do not create it again.",
        });
      }

      setCreatedCampaignId(result.campaignId);
      setTxHash(result.txHash);
      setIsDepositConfirmed(true);
      announceCampaignsChanged();

      if (hasConfirmedCampaign) {
        showNotification({
          type: "success",
          title: "Escrow Deposit Confirmed",
          message: `Successfully locked ${budget} ${currency} in Soroban smart contract escrow.`,
        });
      }

      if (hasConfirmedCampaign) onCampaignCreated?.({
        id: result.campaignId,
        txHash: result.txHash,
        name: title,
        description,
        budget: parseFloat(budget),
        commissionRate: parseFloat(commissionRate),
        status: "Active",
        currency,
        bannerImage,
        externalUrl,
        referralDepth: parseInt(maxReferralDepth, 10),
      });
    } catch (err: unknown) {
      showNotification({
        type: "error",
        title: "Signature or Escrow Failed",
        message: decodeSorobanContractError(err) || "Deposit failed.",
      });
    } finally {
      setIsSigning(false);
    }
  };

  const shareableLink =
    createdCampaignId !== null ? campaignShareLink(createdCampaignId, userAddress) : "";

  const handleCopyLink = () => {
    if (!shareableLink) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(shareableLink).catch(() => {});
    }
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 3000);
    showNotification({
      type: "success",
      title: "Link Copied",
      message: "Affiliate referral link copied to clipboard.",
    });
  };

  const stepsList = [
    { num: 1, label: "Basic Details" },
    { num: 2, label: "Budget & Rules" },
    { num: 3, label: "Escrow Deposit" },
    { num: 4, label: "Active Review" },
    { num: 5, label: "Shareable Link" },
  ];

  return (
    <div className="space-y-6">
      {/* 5-Step Progress Tracker */}
      <div className="p-4 sm:p-6 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl shadow-sm">
        <div className="flex items-center justify-between gap-2 overflow-x-auto pb-2 sm:pb-0">
          {stepsList.map((step) => {
            const isCompleted = currentStep > step.num;
            const isCurrent = currentStep === step.num;
            return (
              <div key={step.num} className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (step.num <= currentStep || isDepositConfirmed) {
                      setCurrentStep(step.num as any);
                    }
                  }}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    isCurrent
                      ? "bg-indigo-600 text-white shadow-sm"
                      : isCompleted
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                        : "bg-slate-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed"
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black ${
                      isCurrent
                        ? "bg-white text-indigo-600"
                        : isCompleted
                          ? "bg-emerald-500 text-white"
                          : "bg-zinc-300 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300"
                    }`}
                  >
                    {isCompleted ? <Check className="w-3 h-3" /> : step.num}
                  </span>
                  <span>{step.label}</span>
                </button>
                {step.num < 5 && (
                  <ChevronRight className="w-4 h-4 text-zinc-300 dark:text-zinc-700 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 1: Basic Details */}
      {currentStep === 1 && (
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-md bg-white dark:bg-zinc-900 rounded-3xl">
          <CardHeader className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-2xl">
                <Sparkles className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Create Campaign: Step 1 (Basic Details)
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Specify campaign title, description, banner graphic, and external landing URL.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <Label
                htmlFor="wizard-title"
                className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
              >
                Campaign Title
              </Label>
              <Input
                id="wizard-title"
                data-testid="wizard-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Summer Promo 2026"
                className="h-12 rounded-xl"
                required
              />
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="wizard-description"
                className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
              >
                Campaign Description
              </Label>
              <textarea
                id="wizard-description"
                data-testid="wizard-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe campaign goals and incentives..."
                rows={3}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-600"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label
                  htmlFor="wizard-banner-image"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-indigo-500" />
                  Banner Image URL
                </Label>
                <Input
                  id="wizard-banner-image"
                  data-testid="wizard-banner-image"
                  value={bannerImage}
                  onChange={(e) => setBannerImage(e.target.value)}
                  placeholder="https://example.com/banner.png"
                  className="h-12 rounded-xl font-mono text-xs"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="wizard-external-url"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5"
                >
                  <Globe className="w-3.5 h-3.5 text-indigo-500" />
                  External Campaign URL
                </Label>
                <Input
                  id="wizard-external-url"
                  data-testid="wizard-external-url"
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://merchant.com/campaign"
                  className="h-12 rounded-xl font-mono text-xs"
                  required
                />
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                data-testid="wizard-next-step-1"
                onClick={() => setCurrentStep(2)}
                className="h-11 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-sm flex items-center gap-2"
              >
                <span>Next: Budget & Rules</span>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 2: Budget Allocation & Audience Rules */}
      {currentStep === 2 && (
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-md bg-white dark:bg-zinc-900 rounded-3xl">
          <CardHeader className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-2xl">
                <Coins className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Step 2: Budget & Rewards
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Configure budget (1,000 USDC), commission per sale (10%), and max referral depth
                  (2 tiers).
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label
                  htmlFor="wizard-currency"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
                >
                  Escrow Settlement Currency
                </Label>
                <select
                  id="wizard-currency"
                  data-testid="wizard-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as any)}
                  className="w-full h-12 px-4 appearance-none border border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 text-zinc-900 dark:text-white font-medium text-sm focus:ring-2 focus:ring-indigo-600"
                >
                  <option value="USDC">USDC — USD Coin (Circle SAC)</option>
                  <option value="XLM">XLM — Stellar Lumens (Native)</option>
                  <option value="EURC">EURC — Euro Coin (Circle SAC)</option>
                </select>
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="wizard-budget"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
                >
                  Campaign Budget ({currency})
                </Label>
                <Input
                  id="wizard-budget"
                  data-testid="wizard-budget"
                  type="number"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="1000"
                  className="h-12 rounded-xl"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label
                  htmlFor="wizard-commission-rate"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300"
                >
                  Commission per Sale (%)
                </Label>
                <Input
                  id="wizard-commission-rate"
                  data-testid="wizard-commission-rate"
                  type="number"
                  min="1"
                  max="50"
                  value={commissionRate}
                  onChange={(e) => setCommissionRate(e.target.value)}
                  placeholder="10"
                  className="h-12 rounded-xl"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="wizard-referral-depth"
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5"
                >
                  <Layers className="w-3.5 h-3.5 text-indigo-500" />
                  Max Referral Depth
                </Label>
                <Input
                  id="wizard-referral-depth"
                  data-testid="wizard-referral-depth"
                  type="number"
                  min="1"
                  max="3"
                  value={maxReferralDepth}
                  onChange={(e) => setMaxReferralDepth(e.target.value)}
                  placeholder="2"
                  className="h-12 rounded-xl"
                />
              </div>
            </div>

            <div className="flex justify-between pt-4 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCurrentStep(1)}
                className="h-11 px-6 rounded-xl font-bold text-xs flex items-center gap-2"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </Button>
              <Button
                type="button"
                data-testid="wizard-next-step-2"
                onClick={() => setCurrentStep(3)}
                className="h-11 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-sm flex items-center gap-2"
              >
                <span>Next: Escrow Deposit</span>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3: Mock Wallet Signature & Soroban Escrow Funding */}
      {currentStep === 3 && (
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-md bg-white dark:bg-zinc-900 rounded-3xl">
          <CardHeader className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-2xl">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Step 3: Soroban Escrow Funding
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Authorize Soroban token approval and lock initial escrow budget.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 sm:p-8 space-y-6">
            <div className="p-5 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/20 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-zinc-700 dark:text-zinc-300">
                  Escrow Deposit Summary
                </span>
                <span className="text-xs font-mono font-black text-indigo-600 dark:text-indigo-400">
                  {budget} {currency}
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Tokens will be transferred from your connected wallet into the StormSale Soroban
                smart contract escrow. Commission payouts are automatically settled upon conversion
                confirmation.
              </p>
            </div>

            {isDepositConfirmed ? (
              <div data-testid="escrow-confirmed-box">
                <CampaignReceiptCard
                  campaignId={createdCampaignId}
                  txHash={txHash}
                  advertiser={userAddress}
                  asset={currency}
                />
              </div>
            ) : (
              <div className="text-center py-4 space-y-4 text-left">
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
                  asset={currency}
                  status={feeEstimate.status}
                  breakdown={breakdown}
                  error={feeEstimate.error}
                />
                <Button
                  type="button"
                  data-testid="wizard-sign-escrow"
                  disabled={isSigning || isLiveBlocked || isContractPaused}
                  onClick={handleSignAndDeposit}
                  className="h-12 px-8 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-bold text-sm shadow-md"
                >
                  <Zap className="w-4 h-4 mr-2" />
                  {isContractPaused
                    ? "Paused — Create Campaign Disabled"
                    : isSigning
                      ? "Signing via Wallet..."
                      : "Sign & Deposit Escrow"}
                </Button>
              </div>
            )}

            <div className="flex justify-between pt-4 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCurrentStep(2)}
                className="h-11 px-6 rounded-xl font-bold text-xs flex items-center gap-2"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </Button>
              <Button
                type="button"
                data-testid="wizard-next-step-3"
                disabled={!isDepositConfirmed}
                onClick={() => setCurrentStep(4)}
                className="h-11 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-sm flex items-center gap-2"
              >
                <span>Next: Review Active Campaign</span>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 4: Verify Campaign Appears on Dashboard with status ACTIVE */}
      {currentStep === 4 && (
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-md bg-white dark:bg-zinc-900 rounded-3xl">
          <CardHeader className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-2xl">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Step 4: Campaign Live on Advertiser Dashboard
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Verify campaign status is active and smart contract parameters are deployed.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 sm:p-8 space-y-6">
            <div
              data-testid="wizard-campaign-card"
              className="p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-black text-zinc-900 dark:text-white">{title}</h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">{description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    data-testid="campaign-status-badge"
                    className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700"
                  >
                    ACTIVE
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200 dark:border-zinc-800 text-xs">
                <div>
                  <span className="text-zinc-400 font-medium block">Escrow Balance</span>
                  <span className="font-bold text-zinc-900 dark:text-white">
                    {budget} {currency}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-400 font-medium block">Commission</span>
                  <span className="font-bold text-zinc-900 dark:text-white">{commissionRate}%</span>
                </div>
                <div>
                  <span className="text-zinc-400 font-medium block">Referral Depth</span>
                  <span className="font-bold text-zinc-900 dark:text-white">
                    {maxReferralDepth} Tiers
                  </span>
                </div>
                <div>
                  <span className="text-zinc-400 font-medium block">Contract State</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">Deployed</span>
                </div>
              </div>
            </div>

            <div className="flex justify-between pt-4 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCurrentStep(3)}
                className="h-11 px-6 rounded-xl font-bold text-xs flex items-center gap-2"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </Button>
              <Button
                type="button"
                data-testid="wizard-next-step-4"
                onClick={() => setCurrentStep(5)}
                className="h-11 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-sm flex items-center gap-2"
              >
                <span>Next: Generate Shareable Link</span>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 5: Verify Shareable Affiliate Campaign Link is Generated & Functional */}
      {currentStep === 5 && (
        <Card className="border border-slate-200 dark:border-zinc-800 shadow-md bg-white dark:bg-zinc-900 rounded-3xl">
          <CardHeader className="p-6 sm:p-8 border-b border-slate-100 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 rounded-2xl">
                <LinkIcon className="w-6 h-6" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Step 5: Shareable Affiliate Campaign Link
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Share this dedicated link with affiliates or distribute via marketing channels.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 sm:p-8 space-y-6">
            <div className="p-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 space-y-3">
              <Label className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                Shareable Affiliate Link
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="wizard-share-link"
                  data-testid="shareable-affiliate-link"
                  readOnly
                  value={shareableLink}
                  className="h-12 rounded-xl font-mono text-xs bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white"
                />
                <Button
                  type="button"
                  data-testid="copy-affiliate-link"
                  disabled={!shareableLink}
                  onClick={handleCopyLink}
                  className="h-12 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shrink-0 flex items-center gap-1.5"
                >
                  {copiedLink ? (
                    <Check className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{copiedLink ? "Copied!" : "Copy Link"}</span>
                </Button>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <ExternalLink className="w-3.5 h-3.5 text-indigo-500" />
                <span>
                  {createdCampaignId !== null
                    ? `Affiliates navigating to this URL automatically join Campaign #${createdCampaignId} and earn ${commissionRate}% commission.`
                    : "The contract did not report this campaign's id, so no link can be built. Check the transaction in Step 3."}
                </span>
              </p>
            </div>

            <div className="flex justify-between pt-4 border-t border-slate-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCurrentStep(4)}
                className="h-11 px-6 rounded-xl font-bold text-xs flex items-center gap-2"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </Button>
              {onNavigateToMyCampaigns && (
                <Button
                  type="button"
                  data-testid="wizard-view-campaigns"
                  onClick={onNavigateToMyCampaigns}
                  className="h-11 px-6 rounded-xl bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 text-white font-bold text-xs"
                >
                  Go to My Campaigns
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
