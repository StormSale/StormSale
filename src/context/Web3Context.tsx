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
  getTokenAllowanceQuery,
  approveTokenContractCall,
  isPausedContractQuery,
  type WalletType,
} from "../lib/stellar";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import type { SupportedEscrowAssetCode } from "../config/stellar";
import { registerUser } from "../utils/api";
import { pingBackendHealth, type BackendStatus } from "../lib/api";
import { assertNotSanctioned } from "../lib/sanctions";
import { purgeOnLogout } from "../lib/storage";
import {
  authenticateWithSep10,
  getActiveSep10Session,
  clearSep10Session,
  type Sep10AuthSession,
  type Sep10AuthResult,
} from "../lib/sep10Auth";
import type { OptimisticAction, Web3ContextType } from "../features/auth/web3/types";
import { useRpcFallbackState } from "../features/auth/web3/useRpcFallbackState";
import { useMultiSigState } from "../features/auth/web3/useMultiSigState";
import { useOptimisticTxQueue } from "../features/auth/web3/useOptimisticTxQueue";
import { useTransactionAnnouncer } from "./TransactionAnnouncementContext";
import { TransactionStatusDrawer } from "../components/shared/TransactionStatusAnnouncer";
import { useEvmProvider } from "../features/auth/web3/useEvmProvider";
import { useSorobanOperations } from "../features/auth/web3/useSorobanOperations";
import { useProtocolPauseState } from "../features/auth/web3/useProtocolPauseState";
import { setWeb3SentryContext } from "../lib/sentry";

export type { OptimisticAction, Web3ContextType };

export const Web3Context = createContext<Web3ContextType | undefined>(undefined);

export function useSafeWeb3(): Web3ContextType | undefined {
  return useContext(Web3Context);
}

declare global {
  interface Window {
    __SIMULATE_LOW_GAS__?: boolean;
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
  const [userAddress, setUserAddress] = useState<string | null>(
    overrideAddress ?? initialUserAddress ?? null,
  );
  const [userRole, setUserRole] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(Boolean(overrideAddress ?? initialUserAddress));
  const [network, setNetwork] = useState<string>(STELLAR_CONFIG.network);
  const [xlmBalance, setXlmBalance] = useState<string>("0.00");
  const [assetBalances, setAssetBalances] = useState<Record<SupportedEscrowAssetCode, string>>({
    XLM: "0.00",
    USDC: "0.00",
    EURC: "0.00",
  });
  const [tokenAllowance, setTokenAllowance] = useState<number>(0);
  const [connectorType, setConnectorType] = useState<WalletType | null>(null);
  const [isContractPaused, setIsContractPaused] = useState<boolean>(false);

  const refreshContractPaused = useCallback(async () => {
    if (connectorType === "demo" || connectorType === "mock") return;
    try {
      const paused = await isPausedContractQuery();
      setIsContractPaused(Boolean(paused));
    } catch {
      // Keep current paused state if RPC is unreachable
    }
  }, [connectorType]);

  useEffect(() => {
    void refreshContractPaused();
  }, [refreshContractPaused]);

  const [ledgerBipPath, setLedgerBipPath] = useState<string>("44'/148'/0'");
  const [isWalletModalOpen, setIsWalletModalOpen] = useState(false);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("unconfigured");

  useEffect(() => {
    let cancelled = false;
    pingBackendHealth()
      .then((status) => {
        if (!cancelled) setBackendStatus(status);
      })
      .catch(() => {
        if (!cancelled) setBackendStatus("offline");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [sep10Session, setSep10Session] = useState<Sep10AuthSession | null>(() =>
    getActiveSep10Session(),
  );

  const rpcState = useRpcFallbackState();
  const multiSigState = useMultiSigState(userAddress);
  const evmState = useEvmProvider(userAddress);
  const txQueueState = useOptimisticTxQueue({
    userAddress,
    setXlmBalance,
    setAssetBalances,
    setTokenAllowance,
  });
  const { announcement, clearAnnouncement } = useTransactionAnnouncer();

  const authenticateSep10 = useCallback(
    async (roleOverride?: string): Promise<Sep10AuthResult> => {
      if (!userAddress) throw new Error("Wallet not connected");
      const targetRole = roleOverride || userRole || "affiliate";
      const isMock = connectorType === "demo" || connectorType === "mock";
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

  const refreshBalance = useCallback(
    async (address: string, overrideConnector?: WalletType) => {
      const activeConnector = overrideConnector ?? connectorType;
      if (
        activeConnector === "demo" ||
        activeConnector === "mock" ||
        address === "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777"
      ) {
        return;
      }
      try {
        const bal = await fetchXlmBalance(address);
        setXlmBalance(bal);
        const multi = await fetchAssetBalances(address);
        setAssetBalances(multi);
        return bal;
      } catch (err) {
        console.warn("Could not fetch balance:", err);
        return undefined;
      }
    },
    [connectorType],
  );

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
        connectorType || "passkey",
      );
    },
    [userAddress, connectorType],
  );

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

  const approveTokenAllowance = useCallback(
    async (amount: number, spender?: string, assetCode: SupportedEscrowAssetCode = "XLM") => {
      if (!userAddress) throw new Error("Wallet not connected");
      const isSupportedConnector =
        connectorType === "freighter" ||
        connectorType === "albedo" ||
        connectorType === "xbull" ||
        connectorType === "passkey" ||
        connectorType === "passphrase";
      if (!isSupportedConnector) {
        if (connectorType !== "demo" && connectorType !== "mock") {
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

  const syncUserWithBackend = useCallback(async (address: string) => {
    try {
      const savedUser = await registerUser(address);
      if (savedUser && savedUser.role) {
        setUserRole(savedUser.role);
      }
    } catch (err) {
      console.error("Error registering user with backend:", err);
    }
  }, []);

  const connectWallet = async (
    type: WalletType = "freighter",
    customAddressOrPassphrase?: string,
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
        const {
          authenticateWithPasskey,
          bindPasskeyToAddress,
          loadEncryptedPasskeyVault,
        } = await import("../lib/passkeySigner");
        const {
          deriveKeypairFromPassphrase,
          generatePassphrase,
          savePassphraseToVault,
        } = await import("../lib/passphraseVault");
        const { StrKey } = await import("@stellar/stellar-sdk");

        if (customAddressOrPassphrase && StrKey.isValidEd25519PublicKey(customAddressOrPassphrase)) {
          // Passphrase recovery or explicit restored G... address
          address = customAddressOrPassphrase;
        } else {
          const vault = await loadEncryptedPasskeyVault();
          if (vault.length === 0) {
            const passphrase = generatePassphrase();
            const keypair = await deriveKeypairFromPassphrase(passphrase);
            address = keypair.publicKey();
            const userName = customAddressOrPassphrase || "StormSale User";
            await bindPasskeyToAddress(address, userName, "Primary Device Passkey");
            await savePassphraseToVault(passphrase, address, false);
          } else {
            const authResult = await authenticateWithPasskey();
            address = authResult.record.stellarAddress;
          }
        }
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "passphrase") {
        const { unlockPassphraseSession, loadPassphraseVaultRecord } =
          await import("../lib/passphraseVault");
        if (customAddressOrPassphrase && customAddressOrPassphrase.trim().length > 0) {
          const unlocked = await unlockPassphraseSession(customAddressOrPassphrase);
          address = unlocked.stellarAddress;
        } else {
          const existing = loadPassphraseVaultRecord();
          if (!existing) {
            throw new Error("Please enter your 12-word recovery passphrase to unlock.");
          }
          address = existing.stellarAddress;
        }
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "readonly") {
        if (!customAddressOrPassphrase) throw new Error("Please provide a valid Stellar address.");
        address = customAddressOrPassphrase;
        setNetwork(STELLAR_CONFIG.network);
      } else {
        address = "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
        setNetwork("TESTNET");
        setXlmBalance("10000.00");
      }

      await assertNotSanctioned(address, `wallet-connect:${type}`);

      setUserAddress(address);
      setIsConnected(true);
      setConnectorType(type);

      await multiSigState.refreshMultiSigInfo(address);

      if (type !== "demo" && type !== "mock") {
        const balance = await refreshBalance(address, type);
        if (
          (type === "passkey" || type === "passphrase") &&
          STELLAR_CONFIG.network === "TESTNET" &&
          (!balance || balance === "0.00" || balance.includes("Unfunded"))
        ) {
          try {
            const funded = await fundTestnetAccount(address);
            if (funded) {
              await refreshBalance(address, type);
            }
          } catch {
            // Non-blocking: account can still be funded later via Friendbot
          }
        }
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
    multiSigState.resetMultiSig();
    txQueueState.clearQueueState();
    setSep10Session(null);
    clearSep10Session();
    void import("../lib/passphraseVault").then((m) => m.clearActivePassphraseSession());
    void purgeOnLogout();
  };

  const updateUserRole = async (role: string) => {
    if (!userAddress) return;
    try {
      const updated = await registerUser(userAddress, role);
      if (updated && updated.role) {
        setUserRole(updated.role);
        return;
      }
    } catch (error) {
      console.error("Failed to update role:", error);
    }
    setUserRole(role);
  };

  const requestFriendbotFunding = async (): Promise<boolean> => {
    if (!userAddress) return false;
    const ok = await fundTestnetAccount(userAddress);
    if (ok) {
      setTimeout(() => refreshBalance(userAddress), 2000);
    }
    return ok;
  };

  const registerPasskeyAccount = async (userName?: string) => {
    const { registerPasskey } = await import("../lib/passkeySigner");
    const record = await registerPasskey(userName || "Affiliate User");
    await connectWallet("passkey");
    return record;
  };

  const switchToStellarNetwork = async () => {
    setNetwork("TESTNET");
    return true;
  };

  useEffect(() => {
    setWeb3SentryContext({
      stellarNetwork: network,
      connectorType: connectorType ?? "disconnected",
      contractId: STELLAR_CONFIG.contractId || "unset",
    });
  }, [network, connectorType]);

  const sorobanOps = useSorobanOperations({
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
    executeWithOptimismAndQueue: txQueueState.executeWithOptimismAndQueue,
  });

  const protocolPauseState = useProtocolPauseState(connectorType);

  return (
    <Web3Context.Provider
      value={{
        ...protocolPauseState,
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
        registerPasskeyAccount,
        ...sorobanOps,
        tokenAllowance,
        refreshTokenAllowance,
        approveTokenAllowance,
        ...multiSigState,
        optimisticActions: txQueueState.optimisticActions,
        isOptimisticActive: txQueueState.isOptimisticActive,
        txQueueStatus: txQueueState.txQueueStatus,
        isTxQueueBusy: txQueueState.isTxQueueBusy,
        ...evmState,
        switchToStellarNetwork,
        ...rpcState,
        backendStatus,
        sep10Session,
        authenticateSep10,
        isContractPaused,
        refreshContractPaused,
      }}
    >
      {children}
      <TransactionStatusDrawer
        announcement={announcement}
        pendingCount={txQueueState.txQueueStatus.pendingCount}
        isProcessing={txQueueState.txQueueStatus.isProcessing}
        network={network}
        onDismiss={clearAnnouncement}
      />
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
