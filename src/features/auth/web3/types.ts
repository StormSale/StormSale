import type { WalletType } from "../../../lib/stellar";
import type { SupportedEscrowAssetCode } from "../../../config/stellar";
import type { ClaimableCampaignItem, BatchClaimReceipt } from "../../../lib/batchClaim";
import type { SplitPlan } from "../../../lib/commissionSplit";
import type { AutoSwapConfig } from "../../../lib/sorobanDex";
import type { PasskeyCredentialRecord } from "../../../lib/passkeySigner";
import type { MultiSigAccountInfo } from "../../../lib/multisig";
import type { RpcEndpointStatus, RpcFailoverEvent } from "../../../lib/rpcFallback";
import type { TwoTierCommissionSplit } from "../../../types/referral";
import type { TxQueueStatusSummary } from "../../../lib/txQueue";
import type { Eip1193Provider, EvmSigner } from "../../../utils/web3";
import type { Sep10AuthSession, Sep10AuthResult } from "../../../lib/sep10Auth";

export interface OptimisticAction {
  id: string;
  type: string;
  description: string;
  timestamp: number;
  status: "pending" | "confirmed" | "reverted";
  rollbackSnapshot: {
    xlmBalance: string;
    assetBalances: Record<SupportedEscrowAssetCode, string>;
    tokenAllowance: number;
  };
}

export function extractTransactionHash(result: unknown): string | undefined {
  if (!result || typeof result !== "object" || !("txHash" in result)) return undefined;
  const hash = (result as { txHash?: unknown }).txHash;
  return typeof hash === "string" && hash.length > 0 ? hash : undefined;
}

export function extractTransactionError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type TransactionAnnouncementAmount<T> = string | ((result?: T) => string | undefined);

export interface Web3ContextType {
  userAddress: string | null;
  userRole: string | null;
  isConnected: boolean;
  isStellarNetwork: boolean;
  network: string;
  xlmBalance: string;
  assetBalances: Record<SupportedEscrowAssetCode, string>;
  connectorType: WalletType | null;
  isWalletModalOpen: boolean;
  ledgerBipPath: string;
  setLedgerBipPath: (path: string) => void;
  openWalletModal: () => void;
  closeWalletModal: () => void;
  connectWallet: (
    connectorType?: WalletType,
    customAddress?: string,
    derivationPath?: string,
  ) => Promise<void>;
  disconnectWallet: () => void;
  updateUserRole: (role: string) => Promise<void>;
  requestFriendbotFunding: () => Promise<boolean>;
  refreshBalances: () => Promise<void>;
  approveAllowance: (
    tokenAddress: string,
    spenderAddress: string,
    amount: number,
  ) => Promise<{ success: boolean; txHash?: string }>;

  // Soroban Smart Contract Operations
  createCampaignOnChain: (
    name: string,
    budgetAmount: number,
    commissionRatePercent: number,
    clearingPeriodSecs: number,
    assetCode?: SupportedEscrowAssetCode,
  ) => Promise<{
    success: boolean;
    /** Null when the contract result could not be read (see createCampaignContractCall). */
    campaignId: number | null;
    txHash?: string;
    asset?: SupportedEscrowAssetCode;
  }>;

  logSaleOnChain: (
    campaignId: number,
    affiliateAddress: string,
    amountXlm: number,
    recruiterAddress?: string,
    commissionRatePercent?: number,
  ) => Promise<{ success: boolean; txHash?: string; split?: TwoTierCommissionSplit }>;

  claimPayoutOnChain: (
    campaignId: number,
    assetCode?: SupportedEscrowAssetCode,
    payoutAmount?: number,
  ) => Promise<{
    success: boolean;
    txHash?: string;
    asset?: SupportedEscrowAssetCode;
  }>;
  refundCampaignEscrow: (campaignId: number) => Promise<{ success: boolean; txHash?: string }>;
  topUpCampaignEscrow: (
    campaignId: number,
    amount: number,
    assetCode?: SupportedEscrowAssetCode,
  ) => Promise<{ success: boolean; txHash?: string; toppedUpAmount?: number }>;

  batchClaimPayoutsOnChain: (
    campaigns: ClaimableCampaignItem[],
    splitPlan?: SplitPlan | null,
    autoSwap?: AutoSwapConfig | null,
  ) => Promise<BatchClaimReceipt>;

  auditSaleOnChain: (
    campaignId: number,
    saleId: string,
    approved: boolean,
  ) => Promise<{ success: boolean; txHash?: string }>;

  executeSplitOnChain: (
    campaignId: number,
    amount: number,
  ) => Promise<{ success: boolean; txHash?: string }>;

  registerPasskeyAccount: (userName?: string) => Promise<PasskeyCredentialRecord>;

  // Token Allowance & Escrow Operations
  tokenAllowance: number;
  refreshTokenAllowance: (
    spender?: string,
    assetCode?: SupportedEscrowAssetCode,
    ownerAddress?: string,
  ) => Promise<number>;
  approveTokenAllowance: (
    amount: number,
    spender?: string,
    assetCode?: SupportedEscrowAssetCode,
  ) => Promise<{ success: boolean; txHash?: string }>;

  // Optimistic UI & Revert Logic (#68)
  optimisticActions: OptimisticAction[];
  isOptimisticActive: boolean;

  // Account Sequence Desynchronization Recovery & In-Flight Tx Queue (#130)
  txQueueStatus: TxQueueStatusSummary;
  isTxQueueBusy: boolean;

  // Stellar SEP-0030 Multi-Signature Campaign Escrow
  multiSigInfo: MultiSigAccountInfo | null;
  isMultiSigAccount: boolean;
  isMultiSigModalOpen: boolean;
  activeMultiSigXdr: string | null;
  activeMultiSigDescription: string | null;
  openMultiSigModal: (initialXdr?: string, actionDescription?: string) => void;
  closeMultiSigModal: () => void;
  refreshMultiSigInfo: (address?: string) => Promise<MultiSigAccountInfo | null>;

  // RPC Fallback & Multi-Endpoint Status (#109)
  activeRpcEndpoint: RpcEndpointStatus;
  rpcEndpoints: RpcEndpointStatus[];
  rpcFailoverHistory: RpcFailoverEvent[];
  rpcTimeoutMs: number;
  isRpcModalOpen: boolean;
  openRpcModal: () => void;
  closeRpcModal: () => void;
  switchRpcEndpoint: (idOrUrl: string) => void;
  simulateRpcFailover: (reason?: string) => void;
  checkRpcHealth: () => Promise<void>;
  addCustomRpcEndpoint: (name: string, url: string, isLocal?: boolean) => void;
  backendStatus: "online" | "offline" | "unconfigured";

  // Compatibility helpers for legacy form callers
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  factoryContract: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getCampaignContract: (address: string) => any;
  provider: Eip1193Provider | null;
  signer: EvmSigner | null;
  evmChainId: string | null;
  walletLabel: string;
  switchToStellarNetwork: () => Promise<boolean>;

  // Stellar SEP-0010 Challenge-Response Authentication (#112)
  sep10Session: Sep10AuthSession | null;
  authenticateSep10: (role?: string) => Promise<Sep10AuthResult>;
  /**
   * Global pause flag (#724): `is_paused()` on-chain for live wallets, the
   * local sandbox kill-switch for the mock connector.
   */
  protocolPaused?: boolean;
  /** Why the on-chain pause flag could not be read, if it could not. */
  protocolPauseError?: string | null;
  refreshProtocolPaused?: () => Promise<void>;
  isContractPaused: boolean;
  refreshContractPaused: () => Promise<void>;
}
