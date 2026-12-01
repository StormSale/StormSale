import { createContext, useContext, useState, useCallback, useEffect } from "react";
import type { ReactNode } from "react";
import {
  connectFreighterWallet,
  connectAlbedoWallet,
  connectXbullWallet,
  checkFreighterInstalled,
  getCurrentNetwork,
  fetchXlmBalance,
  fetchAssetBalances,
  approveTokenAllowance as approveTokenAllowanceCall,
  fundTestnetAccount,
  createCampaignContractCall,
  logSaleContractCall,
  claimPayoutContractCall,
  getTokenAllowanceQuery,
  approveTokenContractCall,
  refundCampaignEscrowContractCall,
} from "../lib/stellar";
import { topUpCampaignEscrowContractCall } from "../lib/escrowTopUp";
import type { WalletType } from "../lib/stellar";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import type { SupportedEscrowAssetCode } from "../config/stellar";
import { registerUser } from "../utils/api";
import { dispatchWebhookEvent } from "../lib/webhookEngine";
import { assertNotSanctioned } from "../lib/sanctions";
import type { ClaimableCampaignItem, BatchClaimReceipt } from "../lib/batchClaim";
import type { SplitPlan } from "../lib/commissionSplit";
import type { AutoSwapConfig } from "../lib/sorobanDex";
import { isAffiliatePaused } from "../lib/fraudRiskEngine";
import type { PasskeyCredentialRecord } from "../lib/passkeySigner";
import { purgeOnLogout } from "../lib/storage";
import type { MultiSigAccountInfo } from "../lib/multisig";
import { inspectMultiSigAccount } from "../lib/multisig";
import {
  rpcFallbackManager,
  type RpcEndpointStatus,
  type RpcFailoverEvent,
} from "../lib/rpcFallback";
import { recordReferralSale } from "../lib/referralTree";
import type { TwoTierCommissionSplit } from "../types/referral";
import { txQueueManager, type TxQueueStatusSummary } from "../lib/txQueue";
import {
  addBlockdagChain,
  createSigner,
  getInjectedProvider,
  isBlockdagChain,
  lookupPrimaryName,
  truncateAddress,
  type Eip1193Provider,
  type EvmSigner,
} from "../utils/web3";
import { useTransactionAnnouncer } from "./TransactionAnnouncementContext";
import {
  authenticateWithSep10,
  getActiveSep10Session,
  clearSep10Session,
  type Sep10AuthSession,
  type Sep10AuthResult,
} from "../lib/sep10Auth";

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

function extractTransactionHash(result: unknown): string | undefined {
  if (!result || typeof result !== "object" || !("txHash" in result)) return undefined;
  const hash = (result as { txHash?: unknown }).txHash;
  return typeof hash === "string" && hash.length > 0 ? hash : undefined;
}

function extractTransactionError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type TransactionAnnouncementAmount<T> = string | ((result?: T) => string | undefined);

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
    campaignId: number;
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

  // Compatibility helpers for legacy form callers
  factoryContract: any;
  getCampaignContract: (address: string) => any;
  provider: Eip1193Provider | null;
  signer: EvmSigner | null;
  evmChainId: string | null;
  isBlockdagNetwork: boolean;
  walletLabel: string;
  addBlockdagNetwork: () => Promise<boolean>;
  switchToStellarNetwork: () => Promise<boolean>;

  // Stellar SEP-0010 Challenge-Response Authentication (#112)
  sep10Session: Sep10AuthSession | null;
  authenticateSep10: (role?: string) => Promise<Sep10AuthResult>;
}

export const Web3Context = createContext<Web3ContextType | undefined>(undefined);

export function useSafeWeb3(): Web3ContextType | undefined {
  return useContext(Web3Context);
}

export const WALLET_SESSION_STORAGE_KEY = "stormsale.wallet.session";

export interface StoredWalletSession {
  userAddress: string;
  connectorType: WalletType;
  userRole?: string | null;
  network?: string;
}

export function readStoredWalletSession(): StoredWalletSession | null {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(WALLET_SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.userAddress === "string" && parsed.userAddress.length > 0) {
          return parsed;
        }
      }
    }
  } catch {
    // Degrade gracefully
  }
  return null;
}

export function saveStoredWalletSession(session: StoredWalletSession | null) {
  try {
    if (typeof localStorage !== "undefined") {
      if (session) {
        localStorage.setItem(WALLET_SESSION_STORAGE_KEY, JSON.stringify(session));
      } else {
        localStorage.removeItem(WALLET_SESSION_STORAGE_KEY);
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("storage"));
      }
    }
  } catch {
    // Degrade gracefully
  }
}

export function Web3Provider({
  children,
  overrideAddress,
  initialUserAddress,
}: {
  children: ReactNode;
  overrideAddress?: string | null;
  initialUserAddress?: string | null;
}) {
  const initialSession = readStoredWalletSession();
  const [userAddress, setUserAddress] = useState<string | null>(
    overrideAddress ?? initialUserAddress ?? initialSession?.userAddress ?? null,
  );
  const [userRole, setUserRole] = useState<string | null>(
    initialSession?.userRole ?? null,
  );
  const [isConnected, setIsConnected] = useState(
    Boolean(overrideAddress ?? initialUserAddress ?? initialSession?.userAddress),
  );
  const [network, setNetwork] = useState<string>(
    initialSession?.network ?? STELLAR_CONFIG.network,
  );
  const [xlmBalance, setXlmBalance] = useState<string>(() => {
    if (initialSession?.connectorType === "mock") return "10000.00";
    return "0.00";
  });
  const [assetBalances, setAssetBalances] = useState<Record<SupportedEscrowAssetCode, string>>({
    XLM: "0.00",
    USDC: "0.00",
    EURC: "0.00",
  });
  const [tokenAllowance, setTokenAllowance] = useState<number>(0);
  const [connectorType, setConnectorType] = useState<WalletType | null>(
    initialSession?.connectorType ?? null,
  );
  const [ledgerBipPath, setLedgerBipPath] = useState<string>("44'/148'/0'");
  const [isWalletModalOpen, setIsWalletModalOpen] = useState(false);
  const [evmProvider, setEvmProvider] = useState<Eip1193Provider | null>(null);
  const [evmSigner, setEvmSigner] = useState<EvmSigner | null>(null);
  const [evmChainId, setEvmChainId] = useState<string | null>(null);
  const [walletLabel, setWalletLabel] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleStorage = () => {
      const session = readStoredWalletSession();
      if (session?.userAddress) {
        setUserAddress(session.userAddress);
        setConnectorType(session.connectorType);
        setIsConnected(true);
        if (session.userRole !== undefined) {
          setUserRole(session.userRole);
        }
        if (session.network) {
          setNetwork(session.network);
        }
        if (session.connectorType === "mock") {
          setXlmBalance("10000.00");
        }
      } else {
        if (!overrideAddress && !initialUserAddress) {
          setUserAddress(null);
          setConnectorType(null);
          setIsConnected(false);
          setUserRole(null);
          setXlmBalance("0.00");
        }
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  }, [overrideAddress, initialUserAddress]);

  // Stellar SEP-0030 Multi-Sig State
  const [multiSigInfo, setMultiSigInfo] = useState<MultiSigAccountInfo | null>(null);
  const [isMultiSigModalOpen, setIsMultiSigModalOpen] = useState(false);
  const [activeMultiSigXdr, setActiveMultiSigXdr] = useState<string | null>(null);
  const [activeMultiSigDescription, setActiveMultiSigDescription] = useState<string | null>(null);

  // In-flight optimistic operations state (#68)
  const [optimisticActions, setOptimisticActions] = useState<OptimisticAction[]>([]);
  const isOptimisticActive = optimisticActions.some((a) => a.status === "pending");

  // In-flight sequential transaction queue state (#130)
  const [txQueueStatus, setTxQueueStatus] = useState<TxQueueStatusSummary>(() =>
    txQueueManager.getStatus(),
  );
  const isTxQueueBusy = txQueueStatus.isProcessing || txQueueStatus.pendingCount > 0;
  const { announceTransaction } = useTransactionAnnouncer();

  useEffect(() => {
    txQueueManager.setAccount(userAddress);
    const unsubscribe = txQueueManager.subscribe((status) => {
      setTxQueueStatus(status);
    });
    return unsubscribe;
  }, [userAddress]);

  useEffect(() => {
    txQueueManager.sequenceFetcher = async (addr: string) => {
      try {
        const server = rpcFallbackManager.getActiveRpcServer();
        const acc = await server.getAccount(addr);
        return acc.sequenceNumber();
      } catch {
        return (BigInt(Date.now()) * 1000n).toString();
      }
    };
  }, []);

  const executeWithOptimismAndQueue = <T,>(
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
  ): Promise<T> => {
    const actionId = `opt_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const snapshotStartTime = performance.now();
    const announcementAmount = (result?: T): string | undefined =>
      typeof amount === "function" ? amount(result) : amount;

    // 1. Instant optimistic state update (<50ms latency guarantee)
    const { previousSnapshot } = optimisticMutator();
    const action: OptimisticAction = {
      id: actionId,
      type: actionType,
      description,
      timestamp: Date.now(),
      status: "pending",
      rollbackSnapshot: previousSnapshot,
    };
    setOptimisticActions((prev) => [action, ...prev.slice(0, 19)]);
    announceTransaction({ status: "submitting", amount: announcementAmount(), description });
    console.log(
      `[Optimistic UI] Applied optimistic update for "${description}" in ${(
        performance.now() - snapshotStartTime
      ).toFixed(2)}ms`,
    );

    // 2. Sequential Queue Execution with Sequence Desync Auto-Recovery (#130)
    return (async () => {
      try {
        const result = await txQueueManager.enqueue(actionType, description, async (seq) => {
          return await operation(seq);
        });
        const transactionHash = extractTransactionHash(result);
        const resolvedAmount = announcementAmount(result);
        const wasUnsuccessful = Boolean(
          result && typeof result === "object" && "success" in result && result.success === false,
        );

        if (transactionHash) {
          announceTransaction({
            status: "queued",
            amount: resolvedAmount,
            description,
            transactionHash,
          });
        }

        if (wasUnsuccessful) {
          announceTransaction({
            status: "failed",
            amount: resolvedAmount,
            description,
            transactionHash,
            error: "Transaction was not successful",
          });
        } else {
          announceTransaction({
            status: "confirmed",
            amount: resolvedAmount,
            description,
            transactionHash,
          });
        }

        // Mark confirmed on success
        setOptimisticActions((prev) =>
          prev.map((a) => (a.id === actionId ? { ...a, status: "confirmed" } : a)),
        );
        return result;
      } catch (err: unknown) {
        announceTransaction({
          status: "failed",
          amount: announcementAmount(),
          description,
          error: extractTransactionError(err),
        });
        // 3. Reliable State Revert on Txn Failure (#68)
        console.warn(
          `[Optimistic UI] Operation failed, reverting state for "${description}":`,
          err,
        );
        setXlmBalance(previousSnapshot.xlmBalance);
        setAssetBalances(previousSnapshot.assetBalances);
        setTokenAllowance(previousSnapshot.tokenAllowance);
        setOptimisticActions((prev) =>
          prev.map((a) => (a.id === actionId ? { ...a, status: "reverted" } : a)),
        );
        throw err;
      }
    })();
  };

  // Stellar SEP-0010 Authentication Session State (#112)
  const [sep10Session, setSep10Session] = useState<Sep10AuthSession | null>(() =>
    getActiveSep10Session(),
  );

  const authenticateSep10 = useCallback(
    async (roleOverride?: string): Promise<Sep10AuthResult> => {
      if (!userAddress) throw new Error("Wallet not connected");
      const targetRole = roleOverride || userRole || "affiliate";
      const isMock = connectorType === "mock";
      const result = await authenticateWithSep10(userAddress, targetRole, isMock);
      if (result.success && result.session) {
        setSep10Session(result.session);
        if (result.session.role) {
          setUserRole(result.session.role);
        }
      }
      return result;
    },
    [userAddress, userRole, connectorType],
  );

  const openWalletModal = () => setIsWalletModalOpen(true);
  const closeWalletModal = () => setIsWalletModalOpen(false);

  const openMultiSigModal = useCallback((initialXdr?: string, actionDescription?: string) => {
    if (initialXdr !== undefined) setActiveMultiSigXdr(initialXdr);
    if (actionDescription !== undefined) setActiveMultiSigDescription(actionDescription);
    setIsMultiSigModalOpen(true);
  }, []);

  const closeMultiSigModal = useCallback(() => {
    setIsMultiSigModalOpen(false);
  }, []);

  const refreshMultiSigInfo = useCallback(
    async (targetAddress?: string) => {
      const addr = targetAddress || userAddress;
      if (!addr) {
        setMultiSigInfo(null);
        return null;
      }
      try {
        const info = await inspectMultiSigAccount(addr);
        setMultiSigInfo(info);
        return info;
      } catch (err) {
        console.warn("Could not inspect multi-sig account info:", err);
        return null;
      }
    },
    [userAddress],
  );

  const isMultiSigAccount = !!(multiSigInfo && multiSigInfo.isMultiSig);

  // RPC Fallback Management State (#109)
  const [activeRpcEndpoint, setActiveRpcEndpoint] = useState<RpcEndpointStatus>(() =>
    rpcFallbackManager.getActiveEndpoint(),
  );
  const [rpcEndpoints, setRpcEndpoints] = useState<RpcEndpointStatus[]>(() =>
    rpcFallbackManager.getAllEndpoints(),
  );
  const [rpcFailoverHistory, setRpcFailoverHistory] = useState<RpcFailoverEvent[]>(() =>
    rpcFallbackManager.getFailoverHistory(),
  );
  const [isRpcModalOpen, setIsRpcModalOpen] = useState(false);

  const openRpcModal = useCallback(() => setIsRpcModalOpen(true), []);
  const closeRpcModal = useCallback(() => setIsRpcModalOpen(false), []);

  const switchRpcEndpoint = useCallback((idOrUrl: string) => {
    const target = rpcFallbackManager.setActiveEndpoint(idOrUrl);
    setActiveRpcEndpoint({ ...target });
    setRpcEndpoints(rpcFallbackManager.getAllEndpoints());
  }, []);

  const simulateRpcFailover = useCallback((reason?: string) => {
    const next = rpcFallbackManager.failoverToNext(reason || "Manual simulated failover");
    setActiveRpcEndpoint({ ...next });
    setRpcEndpoints(rpcFallbackManager.getAllEndpoints());
    setRpcFailoverHistory(rpcFallbackManager.getFailoverHistory());
  }, []);

  const checkRpcHealth = useCallback(async () => {
    const updated = await rpcFallbackManager.checkAllHealth();
    setRpcEndpoints([...updated]);
    setActiveRpcEndpoint({ ...rpcFallbackManager.getActiveEndpoint() });
  }, []);

  const addCustomRpcEndpoint = useCallback(
    (name: string, url: string, isLocal: boolean = false) => {
      const id = `custom-${Date.now()}`;
      rpcFallbackManager.addEndpoint({
        id,
        name,
        url,
        type: isLocal ? "local" : "backup",
        isLocal,
      });
      setRpcEndpoints(rpcFallbackManager.getAllEndpoints());
    },
    [],
  );

  // Subscribe to RPC Fallback Manager events for live reactive UI updates
  useEffect(() => {
    const unsubscribe = rpcFallbackManager.subscribe((event) => {
      setActiveRpcEndpoint({ ...event.active });
      setRpcEndpoints([...event.endpoints]);
      setRpcFailoverHistory(rpcFallbackManager.getFailoverHistory());
    });
    void rpcFallbackManager.checkAllHealth().catch(() => {});
    return () => {
      unsubscribe();
    };
  }, []);

  // Refresh balance whenever userAddress changes
  const refreshBalance = useCallback(async (address: string) => {
    try {
      const bal = await fetchXlmBalance(address);
      setXlmBalance(bal);
      const multi = await fetchAssetBalances(address);
      setAssetBalances(multi);
    } catch (err) {
      console.warn("Could not fetch balance:", err);
    }
  }, []);

  const refreshBalances = useCallback(async () => {
    if (userAddress) {
      await refreshBalance(userAddress);
    }
  }, [userAddress, refreshBalance]);

  const approveAllowance = useCallback(
    async (tokenAddress: string, spenderAddress: string, amount: number) => {
      if (!userAddress) throw new Error("Wallet not connected");
      return approveTokenAllowanceCall(
        userAddress,
        tokenAddress,
        spenderAddress,
        amount,
        connectorType || "freighter",
      );
    },
    [userAddress, connectorType],
  );

  // Refresh token allowance on-chain
  const refreshTokenAllowance = useCallback(
    async (
      spender?: string,
      assetCode: SupportedEscrowAssetCode = "XLM",
      ownerAddress?: string,
    ) => {
      const activeOwner = ownerAddress || userAddress;
      if (!activeOwner) {
        setTokenAllowance(0);
        return 0;
      }
      try {
        const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
        const allowance = await getTokenAllowanceQuery(
          activeOwner,
          spender,
          assetConfig.contractAddress,
          assetConfig.decimals,
        );
        setTokenAllowance(allowance);
        return allowance;
      } catch (err) {
        console.warn("Could not fetch token allowance:", err);
        return 0;
      }
    },
    [userAddress],
  );

  // Approve token allowance on-chain (gated to supported connectors Freighter, Albedo, xBull)
  const approveTokenAllowance = useCallback(
    async (amount: number, spender?: string, assetCode: SupportedEscrowAssetCode = "XLM") => {
      if (!userAddress) throw new Error("Wallet not connected");
      const isSupportedConnector =
        connectorType === "freighter" || connectorType === "albedo" || connectorType === "xbull";
      if (!isSupportedConnector) {
        if (connectorType !== "mock") {
          throw new Error(`Allowance approval is not supported for ${connectorType} wallets.`);
        }
        setTokenAllowance(amount);
        return { success: true, txHash: "sim_allowance", allowance: amount };
      }
      const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
      const res = await approveTokenContractCall(
        userAddress,
        amount,
        spender,
        connectorType,
        assetConfig.contractAddress,
        assetConfig.decimals,
      );
      setTokenAllowance(res.allowance);
      return res;
    },
    [userAddress, connectorType],
  );

  // Sync with backend database & persistent role
  const syncUserWithBackend = useCallback(async (address: string) => {
    try {
      const savedUser = await registerUser(address);
      if (savedUser && savedUser.role) {
        setUserRole(savedUser.role);
        const curr = readStoredWalletSession();
        if (curr) {
          saveStoredWalletSession({ ...curr, userRole: savedUser.role });
        }
      }
    } catch (err) {
      console.error("Error registering user with backend:", err);
    }
  }, []);

  // Multi-Wallet Stellar Connection: Freighter, Albedo, xBull, Ledger, Passkey, Mock
  const connectWallet = async (
    type: WalletType = "freighter",
    customAddress?: string,
    derivationPath?: string,
  ) => {
    try {
      let address = "";
      if (type === "freighter") {
        const isInstalled = await checkFreighterInstalled();
        if (!isInstalled) {
          throw new Error(
            "Freighter extension is not installed. If you are on a mobile device, please select Albedo (Web Wallet) or Demo Account.",
          );
        }
        address = await connectFreighterWallet();
        const currentNet = await getCurrentNetwork();
        setNetwork(currentNet);
      } else if (type === "albedo") {
        address = await connectAlbedoWallet();
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "xbull") {
        address = await connectXbullWallet();
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "ledger") {
        const { connectLedgerDevice, DEFAULT_STELLAR_BIP_PATH } =
          await import("../lib/ledgerBridge");
        const path = derivationPath || ledgerBipPath || DEFAULT_STELLAR_BIP_PATH;
        const info = await connectLedgerDevice(path);
        address = info.address;
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "passkey") {
        const { authenticateWithPasskey, loadEncryptedPasskeyVault, registerPasskey } =
          await import("../lib/passkeySigner");
        const vault = await loadEncryptedPasskeyVault();
        if (vault.length === 0) {
          const newRecord = await registerPasskey(customAddress || "Affiliate User");
          address = newRecord.stellarAddress;
        } else {
          const authResult = await authenticateWithPasskey();
          address = authResult.record.stellarAddress;
        }
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "readonly") {
        if (!customAddress) throw new Error("Please provide a valid Stellar address.");
        address = customAddress;
        setNetwork(STELLAR_CONFIG.network);
      } else {
        // Mock fallback demo account with 10,000 XLM
        address = "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
        setNetwork("TESTNET");
        setXlmBalance("10000.00");
      }

      await assertNotSanctioned(address, `wallet-connect:${type}`);

      setUserAddress(address);
      setIsConnected(true);
      setConnectorType(type);

      saveStoredWalletSession({
        userAddress: address,
        connectorType: type,
        userRole: userRole,
        network: STELLAR_CONFIG.network,
      });

      await refreshMultiSigInfo(address);

      if (type !== "mock") {
        await refreshBalance(address);
      }
      await refreshTokenAllowance(undefined, "XLM", address);
      await syncUserWithBackend(address);
      setIsWalletModalOpen(false);
    } catch (error) {
      console.error("Wallet connection failed:", error);
      throw error;
    }
  };

  const disconnectWallet = () => {
    saveStoredWalletSession(null);
    setUserAddress(null);
    setUserRole(null);
    setIsConnected(false);
    setConnectorType(null);
    setXlmBalance("0.00");
    setAssetBalances({
      XLM: "0.00",
      USDC: "0.00",
      EURC: "0.00",
    });
    setTokenAllowance(0);
    setMultiSigInfo(null);
    setIsMultiSigModalOpen(false);
    setActiveMultiSigXdr(null);
    setActiveMultiSigDescription(null);
    setOptimisticActions([]);
    txQueueManager.clear();
    setSep10Session(null);
    clearSep10Session();
    void purgeOnLogout();
  };

  const updateUserRole = async (role: string) => {
    if (!userAddress) return;
    try {
      const updated = await registerUser(userAddress, role);
      if (updated && updated.role) {
        setUserRole(updated.role);
        const curr = readStoredWalletSession();
        if (curr) {
          saveStoredWalletSession({ ...curr, userRole: updated.role });
        }
        return;
      }
    } catch (error) {
      console.error("Failed to update role:", error);
    }
    // Web3 / offline fallback: maintain local role state if backend registration is unreachable
    setUserRole(role);
    const curr = readStoredWalletSession();
    if (curr) {
      saveStoredWalletSession({ ...curr, userRole: role });
    }
  };

  const requestFriendbotFunding = async (): Promise<boolean> => {
    if (!userAddress) return false;
    const ok = await fundTestnetAccount(userAddress);
    if (ok) {
      setTimeout(() => refreshBalance(userAddress), 2000);
    }
    return ok;
  };

  // Soroban: Create Campaign Escrow
  const createCampaignOnChain = (
    name: string,
    budgetAmount: number,
    commissionRatePercent: number,
    clearingPeriodSecs: number,
    assetCode: SupportedEscrowAssetCode = "XLM",
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");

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

        // Escrow locking interacts with corresponding Stellar Asset Contract:
        if (assetCode !== "XLM") {
          const isSupportedConnector =
            connectorType === "freighter" ||
            connectorType === "albedo" ||
            connectorType === "xbull";
          if (isSupportedConnector) {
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
        }

        if (
          connectorType === "freighter" ||
          connectorType === "albedo" ||
          connectorType === "xbull"
        ) {
          const res = await createCampaignContractCall(
            userAddress,
            commissionRatePercent,
            clearingPeriodSecs,
            budgetAmount,
            connectorType,
            assetCode,
          );
          if (res.success) {
            void dispatchWebhookEvent("campaign.created", {
              id: `campaign_${res.campaignId}`,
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
          setTimeout(() => {
            refreshBalance(userAddress);
            refreshTokenAllowance(undefined, assetCode);
          }, 1000);
          return res;
        } else {
          // Mock fallback for UI preview without extension
          const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
          const newCampaignId = Math.floor(Math.random() * 9000) + 1000;
          if (typeof window !== "undefined" && window.localStorage) {
            const stored = window.localStorage.getItem(
              `mock_allowance_${userAddress}_${STELLAR_CONFIG.contractId}`,
            );
            if (stored) {
              const updated = Math.max(0, parseFloat(stored) - budgetAmount);
              window.localStorage.setItem(
                `mock_allowance_${userAddress}_${STELLAR_CONFIG.contractId}`,
                updated.toString(),
              );
            }
          }
          return {
            success: true,
            campaignId: newCampaignId,
            txHash: mockTxHash,
            asset: assetCode,
          };
        }
      },
      `${budgetAmount} ${assetCode}`,
    );
  };

  // Soroban: Log Verified Sale
  const logSaleOnChain = async (
    campaignId: number,
    affiliateAddress: string,
    amountXlm: number,
    recruiterAddress?: string,
    commissionRatePercent?: number,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");

    return executeWithOptimismAndQueue(
      "log_sale",
      `Log sale for Campaign #${campaignId}: Affiliate=${affiliateAddress}, Amount=${amountXlm} XLM`,
      () => {
        const snapshot = {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        };
        return { previousSnapshot: snapshot };
      },
      async () => {
        console.log(
          `[Soroban] Logging sale for Campaign #${campaignId}: Affiliate=${affiliateAddress}, Amount=${amountXlm} XLM`,
        );

        if (
          connectorType === "freighter" ||
          connectorType === "albedo" ||
          connectorType === "xbull"
        ) {
          const res = await logSaleContractCall(
            userAddress,
            campaignId,
            affiliateAddress,
            amountXlm,
            connectorType,
            recruiterAddress,
            commissionRatePercent,
          );
          if (!res.success) {
            return res;
          }

          // Record two-tier referral commission split only after successful transaction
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
        } else {
          const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
          const split = recordReferralSale({
            campaignId,
            saleAmountXlm: amountXlm,
            sellingAffiliateAddress: affiliateAddress,
            totalCommissionRatePercent: commissionRatePercent ?? 10.0,
            txHash: mockTxHash,
          });
          void dispatchWebhookEvent("conversion.confirmed", {
            id: `sale_${mockTxHash}`,
            event: "conversion.confirmed",
            created_at: new Date().toISOString(),
            campaign_id: campaignId,
            affiliate_address: affiliateAddress,
            sale_amount_xlm: amountXlm,
            commission_earned_xlm: split.sellingAffiliateCommissionXlm,
            recruiter_address: split.recruiterAddress,
            recruiter_override_xlm: split.recruiterOverrideCommissionXlm,
            tx_hash: mockTxHash,
          });
          return {
            success: true,
            txHash: mockTxHash,
            split,
          };
        }
      },
      `${amountXlm} XLM`,
    );
  };

  // Soroban: Claim Affiliate Commission
  const claimPayoutOnChain = async (
    campaignId: number,
    assetCode?: SupportedEscrowAssetCode,
    payoutAmount?: number,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    if (isAffiliatePaused(userAddress)) {
      throw new Error(
        `Payout claim rejected: Affiliate address ${userAddress} is paused due to fraud risk review.`,
      );
    }
    await assertNotSanctioned(userAddress, "claim-payout");

    return executeWithOptimismAndQueue(
      "claim_payout",
      `Claim payout for Campaign #${campaignId}${assetCode ? ` in ${assetCode}` : ""}`,
      () => {
        const snapshot = {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        };
        return { previousSnapshot: snapshot };
      },
      async () => {
        console.log(
          `[Soroban] Claiming payout for Campaign #${campaignId}${assetCode ? ` in ${assetCode}` : ""} by ${userAddress}`,
        );

        if (
          connectorType === "freighter" ||
          connectorType === "albedo" ||
          connectorType === "xbull"
        ) {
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
          setTimeout(() => refreshBalance(userAddress), 1000);
          return res;
        } else {
          const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
          return {
            success: true,
            txHash: mockTxHash,
            ...(assetCode ? { asset: assetCode } : {}),
          };
        }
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

  // Soroban: Refund Unused Campaign Escrow
  const refundCampaignEscrow = async (campaignId: number) => {
    if (!userAddress) throw new Error("Wallet not connected");

    return executeWithOptimismAndQueue(
      "refund_escrow",
      `Refund unused escrow for Campaign #${campaignId}`,
      () => {
        const snapshot = {
          xlmBalance,
          assetBalances: { ...assetBalances },
          tokenAllowance,
        };
        return { previousSnapshot: snapshot };
      },
      async () => {
        console.log(
          `[Soroban] Refunding unused escrow for Campaign #${campaignId} by ${userAddress}`,
        );

        if (
          connectorType === "freighter" ||
          connectorType === "albedo" ||
          connectorType === "xbull"
        ) {
          const res = await refundCampaignEscrowContractCall(
            userAddress,
            campaignId,
            connectorType,
          );
          setTimeout(() => refreshBalance(userAddress), 1000);
          return res;
        } else {
          const mockTxHash = `tx_${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 8)}`;
          return {
            success: true,
            txHash: mockTxHash,
          };
        }
      },
    );
  };

  /**
   * Tops up a campaign's escrow balance on Soroban or mock sandbox, deducting token allowance.
   */
  const topUpCampaignEscrow = async (
    campaignId: number,
    amount: number,
    assetCode: SupportedEscrowAssetCode = "XLM",
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");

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

        if (
          connectorType === "freighter" ||
          connectorType === "albedo" ||
          connectorType === "xbull"
        ) {
          const res = await topUpCampaignEscrowContractCall(
            userAddress,
            campaignId,
            amount,
            connectorType,
            assetCode,
          );
          setTimeout(() => {
            refreshBalance(userAddress);
            refreshTokenAllowance(undefined, assetCode);
          }, 1000);
          return res;
        } else {
          if (connectorType !== "mock") {
            throw new Error(`Escrow top-up is not supported for ${connectorType} wallets.`);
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
        }
      },
      `${amount} ${assetCode}`,
    );
  };

  // Soroban: Automated Batch Commission Claim Dispatcher across Multiple Campaigns
  // (optionally routes the withdrawn total to auto-split vault destinations in the same envelope)
  const batchClaimPayoutsOnChain = async (
    campaigns: ClaimableCampaignItem[],
    splitPlan?: SplitPlan | null,
    autoSwap?: AutoSwapConfig | null,
  ) => {
    if (!userAddress) throw new Error("Wallet not connected");
    if (isAffiliatePaused(userAddress)) {
      throw new Error(
        `Payout claim rejected: Affiliate address ${userAddress} is paused due to fraud risk review.`,
      );
    }
    await assertNotSanctioned(userAddress, "batch-claim-payout");
    const { executeBatchCommissionClaim } = await import("../lib/batchClaim");
    const res = await executeBatchCommissionClaim(
      userAddress,
      campaigns,
      connectorType || "freighter",
      splitPlan,
      autoSwap,
    );
    setTimeout(() => refreshBalance(userAddress), 1000);
    return res;
  };

  // Passkey Smart Account Registration
  const registerPasskeyAccount = async (userName?: string) => {
    const { registerPasskey } = await import("../lib/passkeySigner");
    const record = await registerPasskey(userName || "Affiliate User");
    await connectWallet("passkey");
    return record;
  };

  // Compatibility facade for existing form components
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
      _payload: any,
      _advKey: any,
      _affKey: any,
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
    grantAuditAccess: async (saleId: string, auditor: string, _key: any) => {
      console.log(`[Soroban] Granted audit access for sale ${saleId} to ${auditor}`);
      return {
        wait: async () => ({ success: true }),
      };
    },
  });

  const switchToStellarNetwork = async () => {
    setNetwork("TESTNET");
    return true;
  };

  const bindEvmProvider = useCallback(async (provider: Eip1193Provider) => {
    setEvmProvider(provider);
    const chainId = await provider.request({ method: "eth_chainId" }).catch(() => null);
    setEvmChainId(typeof chainId === "string" ? chainId : null);
    const accounts = await provider.request({ method: "eth_accounts" }).catch(() => []);
    const account = Array.isArray(accounts) && typeof accounts[0] === "string" ? accounts[0] : null;
    setEvmSigner(account ? createSigner(provider, account) : null);
    if (!account) return;
    const name = await lookupPrimaryName(account, provider.request.bind(provider));
    setWalletLabel(name ?? truncateAddress(account));
  }, []);

  useEffect(() => {
    const provider = getInjectedProvider();
    if (!provider) return;
    void bindEvmProvider(provider);
    const onChainChanged = () => {
      void bindEvmProvider(provider);
    };
    const onAccountsChanged = () => {
      void bindEvmProvider(provider);
    };
    provider.on?.("chainChanged", onChainChanged);
    provider.on?.("accountsChanged", onAccountsChanged);
    return () => {
      provider.removeListener?.("chainChanged", onChainChanged);
      provider.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, [bindEvmProvider]);

  useEffect(() => {
    if (!userAddress || userAddress.startsWith("0x")) return;
    setWalletLabel(truncateAddress(userAddress));
  }, [userAddress]);

  const addBlockdagNetwork = useCallback(async () => {
    const provider = evmProvider ?? getInjectedProvider();
    if (!provider) return false;
    const chainId = await addBlockdagChain(provider);
    await bindEvmProvider(provider);
    return isBlockdagChain(chainId);
  }, [bindEvmProvider, evmProvider]);

  return (
    <Web3Context.Provider
      value={{
        userAddress,
        userRole,
        isConnected,
        isStellarNetwork: network.toUpperCase() === "TESTNET" || network.toUpperCase() === "PUBLIC",
        network,
        xlmBalance,
        assetBalances,
        connectorType,
        isWalletModalOpen,
        ledgerBipPath,
        setLedgerBipPath,
        openWalletModal,
        closeWalletModal,
        connectWallet,
        disconnectWallet,
        updateUserRole,
        requestFriendbotFunding,
        refreshBalances,
        approveAllowance,
        createCampaignOnChain,
        logSaleOnChain,
        claimPayoutOnChain,
        refundCampaignEscrow,
        topUpCampaignEscrow,
        batchClaimPayoutsOnChain,
        registerPasskeyAccount,
        tokenAllowance,
        refreshTokenAllowance,
        approveTokenAllowance,
        factoryContract,
        getCampaignContract,
        multiSigInfo,
        isMultiSigAccount,
        isMultiSigModalOpen,
        activeMultiSigXdr,
        activeMultiSigDescription,
        openMultiSigModal,
        closeMultiSigModal,
        refreshMultiSigInfo,
        optimisticActions,
        isOptimisticActive,
        txQueueStatus,
        isTxQueueBusy,
        provider: evmProvider,
        signer: evmSigner,
        evmChainId,
        isBlockdagNetwork: isBlockdagChain(evmChainId),
        walletLabel,
        addBlockdagNetwork,
        switchToStellarNetwork,
        activeRpcEndpoint,
        rpcEndpoints,
        rpcFailoverHistory,
        rpcTimeoutMs: rpcFallbackManager.getTimeoutMs(),
        isRpcModalOpen,
        openRpcModal,
        closeRpcModal,
        switchRpcEndpoint,
        simulateRpcFailover,
        checkRpcHealth,
        addCustomRpcEndpoint,
        sep10Session,
        authenticateSep10,
      }}
    >
      {children}
    </Web3Context.Provider>
  );
}

export function useWeb3(): Web3ContextType {
  const context = useContext(Web3Context);
  if (context === undefined) {
    throw new Error("useWeb3 must be used within a Web3Provider");
  }
  return context;
}
