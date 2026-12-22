import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import {
  fetchXlmBalance,
  fetchAssetBalances,
  approveTokenAllowance as approveTokenAllowanceCall,
  fundTestnetAccount,
  getTokenAllowanceQuery,
  approveTokenContractCall,
  isPausedContractQuery,
  subscribeToFreighterAccountChanges,
  subscribeToAlbedoAccountChanges,
  type WalletType,
} from "../lib/stellar";
import { fetchOnChainRole } from "../lib/advertiserLive";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import type { SupportedEscrowAssetCode } from "../config/stellar";
import { registerUser } from "../utils/api";
import { registerUser, pingBackendHealth, type BackendStatus } from "../lib/api";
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
    if (connectorType === "demo") return;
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
      if (connectorType === "demo" || connectorType === "mock") {
        setTokenAllowance(amount);
        return { success: true, txHash: "sim_allowance", allowance: amount };
      }
      if (!connectorType || connectorType === "readonly") {
        throw new Error(`Allowance approval is not supported for ${connectorType} mode.`);
      }
      // Passkey/passphrase sign for real; legacy connectors reach the signing
      // dispatcher, which throws honestly if they cannot sign in this build.
      if (isContractPaused) {
        await refreshContractPaused();
        throw new Error("Contract is paused. Allowance approval is temporarily unavailable.");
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
    [userAddress, connectorType, isContractPaused, refreshContractPaused],
  );

  const syncUserWithBackend = useCallback(async (address: string) => {
    if (import.meta.env.PROD && !import.meta.env.VITE_API_URL) {
      return;
    }
    try {
      const savedUser = await registerUser(address);
      if (savedUser && savedUser.role) {
        setUserRole(savedUser.role);
      }
    } catch (err) {
      if (!import.meta.env.PROD || import.meta.env.VITE_API_URL) {
      console.error("Error registering user with backend:", err);
    }
    }
  }, []);

  const connectWallet = async (
    type: WalletType = "passkey",
    customAddressOrPassphrase?: string,
  ) => {
    try {
      let address = "";
      if (type === "freighter" || type === "albedo" || type === "xbull") {
        // Legacy extension/web-wallet connectors are no longer exported by
        // lib/stellar in the passkey/passphrase build; use them only if a
        // build still provides them, otherwise fail honestly (no fake connect).
        const stellar = (await import("../lib/stellar")) as unknown as {
          checkFreighterInstalled?: () => Promise<boolean>;
          connectFreighterWallet?: () => Promise<string>;
          connectAlbedoWallet?: () => Promise<string>;
          connectXbullWallet?: () => Promise<string>;
          getCurrentNetwork?: () => Promise<string>;
        };
        if (type === "freighter") {
          if (!stellar.checkFreighterInstalled || !stellar.connectFreighterWallet) {
            throw new Error(
              "Freighter connect is not available in this build. Please sign in with Passkey or your Recovery Passphrase.",
            );
          }
          const isInstalled = await stellar.checkFreighterInstalled();
          if (!isInstalled) {
            throw new Error(
              "Freighter extension is not installed. If you are on a mobile device, please select Albedo (Web Wallet) or Demo Account.",
            );
          }
          address = await stellar.connectFreighterWallet();
          setNetwork((await stellar.getCurrentNetwork?.()) ?? STELLAR_CONFIG.network);
        } else {
          const connectLegacy =
            type === "albedo" ? stellar.connectAlbedoWallet : stellar.connectXbullWallet;
          if (!connectLegacy) {
            throw new Error(
              `${type === "albedo" ? "Albedo" : "xBull"} connect is not available in this build. Please sign in with Passkey or your Recovery Passphrase.`,
            );
          }
          address = await connectLegacy();
          setNetwork(STELLAR_CONFIG.network);
        }
      } else if (type === "ledger") {
        const { connectLedgerDevice, DEFAULT_STELLAR_BIP_PATH } =
          await import("../lib/ledgerBridge");
        const path = customAddressOrPassphrase || ledgerBipPath || DEFAULT_STELLAR_BIP_PATH;
        setLedgerBipPath(path);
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
          loadPassphraseFromVault,
          savePassphraseToVault,
          unlockPassphraseSession,
        } = await import("../lib/passphraseVault");
        const { StrKey } = await import("@stellar/stellar-sdk");

        if (
          customAddressOrPassphrase &&
          StrKey.isValidEd25519PublicKey(customAddressOrPassphrase)
        ) {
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
        // Unlock the passphrase signing session when a matching vault entry
        // exists so passkey-bound accounts can actually sign.
        try {
          const entry = await loadPassphraseFromVault(address);
          if (entry) await unlockPassphraseSession(entry.passphrase, entry.backupVerified);
        } catch {
          // Non-blocking: passkey encrypted-seed signing may still work.
        }
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "passphrase") {
        const { loadPassphraseFromVault, unlockPassphraseSession, loadPassphraseVaultRecord } =
          await import("../lib/passphraseVault");
        if (customAddressOrPassphrase && customAddressOrPassphrase.trim().length > 0) {
          const unlocked = await unlockPassphraseSession(customAddressOrPassphrase);
          address = unlocked.stellarAddress;
        } else {
          const existing = loadPassphraseVaultRecord();
          const entry = existing ? await loadPassphraseFromVault(existing.stellarAddress) : null;
          if (!existing || !entry) {
            throw new Error("Please enter your 12-word recovery passphrase to unlock.");
          }
          const unlocked = await unlockPassphraseSession(entry.passphrase, entry.backupVerified);
          address = unlocked.stellarAddress;
        }
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "readonly") {
        const { StrKey } = await import("@stellar/stellar-sdk");
        if (!customAddressOrPassphrase || !StrKey.isValidEd25519PublicKey(customAddressOrPassphrase)) {
          throw new Error("A valid Stellar G... address is required for read-only mode.");
        }
        address = customAddressOrPassphrase;
        setNetwork(STELLAR_CONFIG.network);
      } else if (type === "demo" || type === "mock") {
        const { StrKey } = await import("@stellar/stellar-sdk");
        address =
          customAddressOrPassphrase && StrKey.isValidEd25519PublicKey(customAddressOrPassphrase)
            ? customAddressOrPassphrase
            : "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
        setNetwork("TESTNET");
        setXlmBalance("10000.00");
      } else {
        throw new Error(
          `Wallet type "${type}" cannot connect in this build. Connect with Passkey or Passphrase and retry.`,
        );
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
    if (import.meta.env.PROD && !import.meta.env.VITE_API_URL) {
      setUserRole(role);
      return;
    }
    try {
      const updated = await registerUser(userAddress, role);
      if (updated && updated.role) {
        setUserRole(updated.role);
        return;
      }
    } catch (error) {
      if (!import.meta.env.PROD || import.meta.env.VITE_API_URL) {
      console.error("Failed to update role:", error);
      }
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

  const userAddressRef = useRef<string | null>(userAddress);
  useEffect(() => {
    userAddressRef.current = userAddress;
  }, [userAddress]);

  useEffect(() => {
    if (!isConnected || !connectorType) return;
    if (connectorType !== "freighter" && connectorType !== "albedo") return;

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    const activeConnector = connectorType;

    const handleAccountChange = (nextAddress: string, nextNetwork?: string) => {
      const address = nextAddress.trim();
      if (!address) return;
      if (address === userAddressRef.current) {
        if (nextNetwork) setNetwork(nextNetwork);
        return;
      }

      userAddressRef.current = address;
      setUserAddress(address);
      setIsConnected(true);
      if (nextNetwork) setNetwork(nextNetwork);
      setSep10Session(null);
      clearSep10Session();
      txQueueState.clearQueueState();

      if (address.startsWith("GASTORMSALE7")) {
        return;
      }

      // Refresh account-scoped live state for the newly selected wallet.
      void multiSigState.refreshMultiSigInfo(address);
      void refreshBalance(address, activeConnector);
      void refreshTokenAllowance(undefined, "XLM", address);
      void syncUserWithBackend(address);
      void fetchOnChainRole(address)
        .then((role) => {
          if (role) setUserRole(role);
        })
        .catch((err) => {
          console.warn("Could not refresh on-chain role after account change:", err);
        });
    };

    try {
      const subscribe =
        activeConnector === "freighter"
          ? subscribeToFreighterAccountChanges
          : subscribeToAlbedoAccountChanges;
      const cleanup = subscribe(handleAccountChange);
      if (cancelled) {
        cleanup();
      } else {
        unsubscribe = cleanup;
      }
    } catch (err) {
      console.warn("Could not subscribe to wallet account changes:", err);
    }

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
    // Only reconnect the watcher when the active connector changes or the
    // wallet disconnects; handlers read the latest account via userAddressRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectorType, isConnected]);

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
        connectWallet,
        disconnectWallet,
        isWalletModalOpen,
        openWalletModal: () => setIsWalletModalOpen(true),
        closeWalletModal: () => setIsWalletModalOpen(false),
        isContractPaused,
        refreshContractPaused,
        ledgerBipPath,
        setLedgerBipPath,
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
