import type { Dispatch, SetStateAction } from "react";
import {
  approveTokenAllowance as approveTokenAllowanceCall,
  createCampaignContractCall,
  logSaleContractCall,
  claimPayoutContractCall,
  refundCampaignEscrowContractCall,
  decodeSorobanContractError,
  auditSaleContractCall,
  executeSplitContractCall,
  getSplitContractQuery,
  type SplitRecipientInput,
  type WalletType,
} from "../../../lib/stellar";
import { topUpCampaignEscrowContractCall } from "../../../lib/escrowTopUp";
import { announceCampaignsChanged } from "../../../lib/advertiserLive";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../../../config/stellar";
import type { SupportedEscrowAssetCode } from "../../../config/stellar";
import { dispatchWebhookEvent } from "../../../lib/webhookEngine";
import { assertNotSanctioned } from "../../../lib/sanctions";
import type { ClaimableCampaignItem } from "../../../lib/batchClaim";
import type { SplitPlan } from "../../../lib/commissionSplit";
import type { AutoSwapConfig } from "../../../lib/sorobanDex";
import { isAffiliatePaused } from "../../../lib/fraudRiskEngine";
import { recordReferralSale } from "../../../lib/referralTree";
import type { TransactionAnnouncementAmount } from "./types";

interface UseSorobanOperationsParams {
  userAddress: string | null;
  connectorType: WalletType | null;
  xlmBalance: string;
  assetBalances: Record<SupportedEscrowAssetCode, string>;
  tokenAllowance: number;
  setXlmBalance: Dispatch<SetStateAction<string>>;
  setAssetBalances: Dispatch<SetStateAction<Record<SupportedEscrowAssetCode, string>>>;
  setTokenAllowance: Dispatch<SetStateAction<number>>;
  refreshBalance: (
    address: string,
    overrideConnector?: WalletType,
    requestId?: number,
  ) => Promise<string | void | undefined>;
  refreshTokenAllowance: (
    spender?: string,
    assetCode?: SupportedEscrowAssetCode,
    ownerAddress?: string,
    requestId?: number,
  ) => Promise<number>;
  getAccountGeneration?: () => number;
  executeWithOptimismAndQueue: <T>(
    actionType: string,
    description: string,
    optimisticMutator: () => {
      previousSnapshot: {
        xlmBalance: string;
        assetBalances: Record<SupportedEscrowAssetCode, string>;
        tokenAllowance: number;
      };
    },
    operation: (sequence: string) => Promise<T>,
    amount?: TransactionAnnouncementAmount<T>,
  ) => Promise<T>;
}

// Explicit sandbox connectors: simulated receipts/balances are allowed only here.
const isSandboxConnector = (connector: WalletType | null): connector is "demo" | "mock" =>
  connector === "demo" || connector === "mock";

// Passkey/passphrase sign cryptographically. Legacy wallets also route to the
// cryptographic contract path, where the signing dispatcher throws honestly
// for connectors this build cannot sign with — never a fabricated success.
const isCryptographicSigner = (
  connector: WalletType | null,
): connector is
  "passkey" | "passphrase" | "freighter" | "albedo" | "xbull" | "ledger" | "walletconnect" =>
  connector === "passkey" ||
  connector === "passphrase" ||
  connector === "freighter" ||
  connector === "albedo" ||
  connector === "xbull" ||
  connector === "ledger" ||
  connector === "walletconnect";

export function useSorobanOperations({
  userAddress,
  connectorType,
  xlmBalance,
  assetBalances,
  tokenAllowance,
  setXlmBalance,
  setAssetBalances,
  setTokenAllowance,
  refreshBalance,
  refreshTokenAllowance,
  getAccountGeneration,
  executeWithOptimismAndQueue,
}: UseSorobanOperationsParams) {
  const boundGeneration = getAccountGeneration?.();

  const assertOriginCurrent = (originGeneration: number | undefined) => {
    if (
      originGeneration !== undefined &&
      getAccountGeneration &&
      getAccountGeneration() !== originGeneration
    ) {
      throw new Error("Active account changed while operation was pending; operation aborted.");
    }
  };

  const scheduleGuardedRefresh = (
    targetAddress: string,
    originGeneration: number | undefined,
    delayMs: number,
    allowanceAssetCode?: SupportedEscrowAssetCode,
  ) => {
    setTimeout(() => {
      if (
        originGeneration !== undefined &&
        getAccountGeneration &&
        getAccountGeneration() !== originGeneration
      ) {
        return;
      }
      void refreshBalance(targetAddress, undefined, originGeneration);
      if (allowanceAssetCode) {
        void refreshTokenAllowance(undefined, allowanceAssetCode, targetAddress, originGeneration);
      }
    }, delayMs);
  };
  const createCampaignOnChain = (
    name: string,
    budgetAmount: number,
    commissionRatePercent: number,
    clearingPeriodSecs: number,
    assetCode: SupportedEscrowAssetCode = "XLM",
    onSubmitted?: (txHash: string) => void,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    const originGeneration = boundGeneration;
    assertOriginCurrent(originGeneration);

    return executeWithOptimismAndQueue(
      "create_campaign",
      `Create campaign "${name}" (${budgetAmount} ${assetCode})`,
      () => {
        const snapshot = {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        };
        if (assetCode === "XLM") {
          const current = parseFloat(xlmBalance) || 0;
          setXlmBalance(Math.max(0, current - budgetAmount).toFixed(2));
        } else {
          const current = parseFloat(assetBalances[assetCode]) || 0;
          setAssetBalances((prev) => ({
            ...prev,
            [assetCode]: Math.max(0, current - budgetAmount).toFixed(2),
          }));
        }
        setTokenAllowance((prev) => Math.max(0, prev - budgetAmount));
        return { previousSnapshot: snapshot };
      },
      async () => {
        await assertNotSanctioned(userAddress, "create-campaign");
        console.log(
          `[Soroban] Creating campaign "${name}": Budget=${budgetAmount} ${assetCode}, Rate=${commissionRatePercent}%, Clearing=${clearingPeriodSecs}s`,
        );

        if (assetCode !== "XLM" && isCryptographicSigner(connectorType)) {
          const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode];
          if (assetConfig) {
            console.log(
              `[Soroban SAC] Authorizing ${budgetAmount} ${assetCode} allowance on SAC contract ${assetConfig.contractAddress} for escrow ${STELLAR_CONFIG.contractId}`,
            );
            await approveTokenAllowanceCall(
              userAddress,
              assetConfig.contractAddress,
              STELLAR_CONFIG.contractId,
              budgetAmount,
              connectorType,
              assetConfig.decimals,
            );
          }
        }

        if (isCryptographicSigner(connectorType)) {
          const res = await createCampaignContractCall(
            userAddress,
            commissionRatePercent,
            clearingPeriodSecs,
            budgetAmount,
            connectorType,
            assetCode,
            onSubmitted,
          );
          if (res.success) {
            void dispatchWebhookEvent("campaign.created", {
              // The id is null when the contract result could not be read.
              id: `campaign_${res.campaignId ?? res.txHash}`,
              event: "campaign.created",
              created_at: new Date().toISOString(),
              campaign_id: res.campaignId,
              campaign_name: name,
              advertiser_address: userAddress,
              budget: budgetAmount,
              currency: assetCode || "XLM",
              commission_rate_percent: commissionRatePercent,
              clearing_period_seconds: clearingPeriodSecs,
              tx_hash: res.txHash,
              status: "created",
            });
          }
          scheduleGuardedRefresh(userAddress, originGeneration, 1000, assetCode);
          return res;
        }

        // Never fabricate a campaign confirmation: create_campaign requires
        // a real Stellar wallet that can sign the Soroban invocation.
        // Read-only/mock connectors must not produce a synthetic campaign
        // ID/hash that downstream code would treat as confirmed.
        throw new Error(
          `create_campaign requires a connected Stellar wallet (Freighter, Albedo, xBull, Ledger, or Passkey); current connector: ${connectorType ?? "none"}. No escrow was deposited.`,
        );
      },
      `${budgetAmount} ${assetCode}`,
    );
  };

  const logSaleOnChain = async (
    campaignId: number,
    affiliateAddress: string,
    amountXlm: number,
    recruiterAddress?: string,
    commissionRatePercent?: number,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    assertOriginCurrent(boundGeneration);

    return executeWithOptimismAndQueue(
      "log_sale",
      `Log sale for Campaign #${campaignId}: Affiliate=${affiliateAddress}, Amount=${amountXlm} XLM`,
      () => ({
        previousSnapshot: {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        },
      }),
      async () => {
        console.log(
          `[Soroban] Logging sale for Campaign #${campaignId}: Affiliate=${affiliateAddress}, Amount=${amountXlm} XLM`,
        );

        if (!isCryptographicSigner(connectorType)) {
          // #713: never fabricate a sale confirmation. log_sale requires a
          // real Stellar wallet that can sign the Soroban invocation.
          throw new Error(
            `log_sale requires a connected Stellar wallet (Freighter, Albedo, xBull, Ledger, or Passkey); current connector: ${connectorType ?? "none"}.`,
          );
        }

        const res = await logSaleContractCall(
          userAddress,
          campaignId,
          affiliateAddress,
          amountXlm,
          connectorType,
          recruiterAddress,
          commissionRatePercent,
        );
        if (!res.success || !res.txHash) {
          const detail =
            res && typeof res === "object" && "error" in res
              ? String((res as { error?: unknown }).error ?? "")
              : "";
          throw new Error(
            decodeSorobanContractError(
              detail || "log_sale returned no transaction hash; sale is not confirmed on-chain.",
            ),
          );
        }

        const split = recordReferralSale({
          campaignId,
          saleAmountXlm: amountXlm,
          sellingAffiliateAddress: affiliateAddress,
          totalCommissionRatePercent: commissionRatePercent ?? 10.0,
          txHash: res.txHash,
        });

        void dispatchWebhookEvent("conversion.confirmed", {
          id: `sale_${res.txHash}`,
          event: "conversion.confirmed",
          created_at: new Date().toISOString(),
          campaign_id: campaignId,
          affiliate_address: affiliateAddress,
          sale_amount_xlm: amountXlm,
          commission_earned_xlm: split.sellingAffiliateCommissionXlm,
          recruiter_address: split.recruiterAddress,
          recruiter_override_xlm: split.recruiterOverrideCommissionXlm,
          tx_hash: res.txHash,
        });

        return { ...res, split };
      },
      `${amountXlm} XLM`,
    );
  };

  const claimPayoutOnChain = async (
    campaignId: number,
    assetCode?: SupportedEscrowAssetCode,
    payoutAmount?: number,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    const originGeneration = boundGeneration;
    assertOriginCurrent(originGeneration);
    if (isAffiliatePaused(userAddress)) {
      throw new Error(
        `Payout claim rejected: Affiliate address ${userAddress} is paused due to fraud risk review.`,
      );
    }
    if (typeof window !== "undefined" && window.__SIMULATE_LOW_GAS__) {
      throw new Error(
        "Transaction failed: tx_insufficient_fee (Insufficient gas / resource fee for Soroban contract invocation)",
      );
    }
    await assertNotSanctioned(userAddress, "claim-payout");
    assertOriginCurrent(originGeneration);

    return executeWithOptimismAndQueue(
      "claim_payout",
      `Claim payout for Campaign #${campaignId}${assetCode ? ` in ${assetCode}` : ""}`,
      () => ({
        previousSnapshot: {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        },
      }),
      async () => {
        console.log(
          `[Soroban] Claiming payout for Campaign #${campaignId}${assetCode ? ` in ${assetCode}` : ""} by ${userAddress}`,
        );

        if (isCryptographicSigner(connectorType)) {
          const res = await claimPayoutContractCall(
            userAddress,
            campaignId,
            connectorType,
            assetCode,
          );
          if (res.success) {
            void dispatchWebhookEvent("payout.created", {
              id: `payout_${res.txHash}`,
              event: "payout.created",
              created_at: new Date().toISOString(),
              payout_id: res.txHash,
              campaign_id: campaignId,
              affiliate_address: userAddress,
              currency: (res.asset as string) || (assetCode as string) || "XLM",
              tx_hash: res.txHash,
              status: "claimed",
            });
          }
          void refreshBalance(userAddress, undefined, originGeneration);
          scheduleGuardedRefresh(userAddress, originGeneration, 1500);
          return res;
        }

        if (!isSandboxConnector(connectorType)) {
          throw new Error(`Claim payout is not supported for ${connectorType ?? "none"} wallets.`);
        }
        const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
        {
          try {
            const { fetchAffiliateMaturedClaims } = await import("../../../lib/batchClaim");
            // Sandbox fixtures are scoped to the explicit mock connector.
            const camps = await fetchAffiliateMaturedClaims(userAddress, {
              connectorType: "mock",
            });
            const targetCamp = camps.find((c) => c.campaignId === campaignId);
            if (targetCamp?.claimableXlm) {
              setXlmBalance((prev) =>
                (parseFloat(prev || "0") + targetCamp.claimableXlm).toFixed(2),
              );
            }
          } catch (err) {
            console.warn("Could not update mock claim balance:", err);
          }
        }
        return {
          success: true,
          txHash: mockTxHash,
          ...(assetCode ? { asset: assetCode } : {}),
        };
      },
      (result) => {
        const receipt = (result && typeof result === "object" ? result : {}) as {
          asset?: unknown;
          claimedAmount?: unknown;
          amount?: unknown;
        };
        const receiptAmount = receipt.claimedAmount ?? receipt.amount;
        const quantity =
          payoutAmount ?? (typeof receiptAmount === "number" ? receiptAmount : undefined);
        const resolvedAsset =
          (typeof receipt.asset === "string" ? receipt.asset : "") || assetCode || "XLM";

        return quantity !== undefined ? `${quantity} ${resolvedAsset}` : undefined;
      },
    );
  };

  const refundCampaignEscrow = async (campaignId: number) => {
    if (!userAddress) throw new Error("Wallet not connected");
    const originGeneration = boundGeneration;
    assertOriginCurrent(originGeneration);

    return executeWithOptimismAndQueue(
      "refund_escrow",
      `Refund unused escrow for Campaign #${campaignId}`,
      () => ({
        previousSnapshot: {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        },
      }),
      async () => {
        console.log(
          `[Soroban] Refunding unused escrow for Campaign #${campaignId} by ${userAddress}`,
        );

        if (isCryptographicSigner(connectorType)) {
          const res = await refundCampaignEscrowContractCall(
            userAddress,
            campaignId,
            connectorType,
          );
          void refreshBalance(userAddress, undefined, originGeneration);
          scheduleGuardedRefresh(userAddress, originGeneration, 1500);
          announceCampaignsChanged();
          return res;
        }

        if (!isSandboxConnector(connectorType)) {
          throw new Error(`Escrow refund is not supported for ${connectorType ?? "none"} wallets.`);
        }
        const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
        return {
          success: true,
          txHash: mockTxHash,
        };
      },
    );
  };

  const topUpCampaignEscrow = async (
    campaignId: number,
    amount: number,
    assetCode: SupportedEscrowAssetCode = "XLM",
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    const originGeneration = boundGeneration;
    assertOriginCurrent(originGeneration);

    return executeWithOptimismAndQueue(
      "topup_escrow",
      `Top up escrow for Campaign #${campaignId} with ${amount} ${assetCode}`,
      () => {
        const snapshot = {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        };
        if (assetCode === "XLM") {
          const current = parseFloat(xlmBalance) || 0;
          setXlmBalance(Math.max(0, current - amount).toFixed(2));
        } else {
          const current = parseFloat(assetBalances[assetCode]) || 0;
          setAssetBalances((prev) => ({
            ...prev,
            [assetCode]: Math.max(0, current - amount).toFixed(2),
          }));
        }
        setTokenAllowance((prev) => Math.max(0, prev - amount));
        return { previousSnapshot: snapshot };
      },
      async () => {
        console.log(
          `[Soroban] Topping up escrow for Campaign #${campaignId} by ${userAddress} with ${amount} ${assetCode}`,
        );

        if (isCryptographicSigner(connectorType)) {
          const res = await topUpCampaignEscrowContractCall(
            userAddress,
            campaignId,
            amount,
            connectorType,
            assetCode,
          );
          scheduleGuardedRefresh(userAddress, originGeneration, 1000, assetCode);
          announceCampaignsChanged();
          return res;
        }

        if (!isSandboxConnector(connectorType)) {
          throw new Error(`Escrow top-up is not supported for ${connectorType ?? "none"} wallets.`);
        }
        const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
        if (typeof window !== "undefined" && window.localStorage) {
          const stored = window.localStorage.getItem(
            `mock_allowance_${userAddress}_${STELLAR_CONFIG.contractId}`,
          );
          if (stored) {
            const updated = Math.max(0, parseFloat(stored) - amount);
            window.localStorage.setItem(
              `mock_allowance_${userAddress}_${STELLAR_CONFIG.contractId}`,
              updated.toString(),
            );
          }
        }
        return {
          success: true,
          txHash: mockTxHash,
          toppedUpAmount: amount,
        };
      },
      `${amount} ${assetCode}`,
    );
  };

  const batchClaimPayoutsOnChain = async (
    campaigns: ClaimableCampaignItem[],
    splitPlan?: SplitPlan | null,
    autoSwap?: AutoSwapConfig | null,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    const originGeneration = boundGeneration;
    assertOriginCurrent(originGeneration);
    if (isAffiliatePaused(userAddress)) {
      throw new Error(
        `Payout claim rejected: Affiliate address ${userAddress} is paused due to fraud risk review.`,
      );
    }
    if (typeof window !== "undefined" && window.__SIMULATE_LOW_GAS__) {
      throw new Error(
        "Transaction failed: tx_insufficient_fee (Insufficient gas / resource fee for Soroban contract invocation)",
      );
    }
    await assertNotSanctioned(userAddress, "batch-claim-payout");
    assertOriginCurrent(originGeneration);
    const { executeBatchCommissionClaim } = await import("../../../lib/batchClaim");
    if (!connectorType) throw new Error("Wallet not connected");
    const res = await executeBatchCommissionClaim(
      userAddress,
      campaigns,
      connectorType,
      splitPlan,
      autoSwap,
    );
    if (isSandboxConnector(connectorType)) {
      if (
        originGeneration === undefined ||
        !getAccountGeneration ||
        getAccountGeneration() === originGeneration
      ) {
        setXlmBalance((prev) => (parseFloat(prev || "0") + res.totalClaimedXlm).toFixed(2));
      }
    } else {
      scheduleGuardedRefresh(userAddress, originGeneration, 1000);
    }
    return res;
  };

  const factoryContract = {
    createCampaign: async (rate: string, period: string) => {
      const res = await createCampaignOnChain(
        "Campaign",
        1000,
        parseFloat(rate) || 10,
        parseInt(period) || 604800,
        "XLM",
      );
      return {
        wait: async () => res,
      };
    },
    joinCampaign: async (campaignAddr: string) => {
      console.log(`[Soroban] Joined campaign: ${campaignAddr}`);
      return {
        wait: async () => ({ success: true }),
      };
    },
  };

  const getCampaignContract = (address: string) => ({
    logEncryptedSale: async (
      affiliate: string,
      amount: string,
      _payload: unknown,
      _advKey: unknown,
      _affKey: unknown,
      commissionRate?: number,
    ) => {
      const parsedId = parseInt(address, 10);
      const campaignId = Number.isFinite(parsedId) && parsedId > 0 ? parsedId : 1;
      const res = await logSaleOnChain(
        campaignId,
        affiliate,
        parseFloat(amount) || 0,
        undefined,
        commissionRate,
      );
      return {
        wait: async () => res,
      };
    },
    grantAuditAccess: async (saleId: string, auditor: string, _key: unknown) => {
      console.log(`[Soroban] Granted audit access for sale ${saleId} to ${auditor}`);
      return {
        wait: async () => ({ success: true }),
      };
    },
  });

  const auditSaleOnChain = async (campaignId: number, saleId: string, approved: boolean) => {
    if (!userAddress) throw new Error("Wallet not connected");
    return executeWithOptimismAndQueue(
      "audit_sale",
      `Audit sale ${saleId} on Campaign #${campaignId}`,
      () => ({
        previousSnapshot: {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        },
      }),
      async () => {
        if (!connectorType) throw new Error("Wallet not connected");
        const signerMode: WalletType = isSandboxConnector(connectorType) ? "demo" : connectorType;
        return auditSaleContractCall(userAddress, campaignId, saleId, approved, signerMode);
      },
    );
  };

  const executeSplitOnChain = async (
    assetCode: SupportedEscrowAssetCode,
    totalAmount: number,
    recipients: SplitRecipientInput[],
  ) => {
    if (!userAddress || !connectorType) {
      throw new Error("Wallet must be connected to execute split");
    }
    return executeSplitContractCall(userAddress, assetCode, totalAmount, recipients, connectorType);
  };

  return {
    createCampaignOnChain,
    logSaleOnChain,
    claimPayoutOnChain,
    refundCampaignEscrow,
    topUpCampaignEscrow,
    batchClaimPayoutsOnChain,
    auditSaleOnChain,
    executeSplitOnChain,
    getSplitContractQuery,
    factoryContract,
    getCampaignContract,
  };
}
