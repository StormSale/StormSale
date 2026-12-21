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
  getRoleContractQuery,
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
  isSep10SessionExpired,
  SEP10_EXPIRED_EVENT,
  type Sep10AuthSession,
  type Sep10AuthResult,
} from "../lib/sep10Auth";
import {
  clearPersistedWalletSession,
  loadPersistedWalletSession,
  savePersistedWalletSession,
} from "../features/auth/web3/sessionPersistence";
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

function hasPositiveXlmBalance(balance?: string | null): boolean {
  if (!balance || balance.includes("Unfunded")) return false;
  const parsed = Number.parseFloat(balance);
  return Number.isFinite(parsed) && parsed > 0;
}

const FRIENDBOT_POLL_MAX_ATTEMPTS = 6;
const FRIENDBOT_POLL_INTERVAL_MS = 1500;
const LOADING_BALANCE_PLACEHOLDER = "—";

export function Web3Provider({
  children,
  overrideAddress,
  initialUserAddress,
}: {
  children: ReactNode;
  overrideAddress?: string | null;
  initialUserAddress?: string | null;
}) {
  const [initialPersisted] = useState(() =>
    overrideAddress || initialUserAddress ? null : loadPersistedWalletSession(),
  );

  const [userAddress, setUserAddress] = useState<string | null>(
    overrideAddress ?? initialUserAddress ?? initialPersisted?.userAddress ?? null,
  );
  const [userRole, setUserRole] = useState<string | null>(initialPersisted?.userRole ?? null);
  const [isConnected, setIsConnected] = useState(
    Boolean(overrideAddress ?? initialUserAddress ?? initialPersisted?.userAddress),
  );
  const [network, setNetwork] = useState<string>(
    initialPersisted?.network ?? STELLAR_CONFIG.network,
  );
  const [xlmBalance, setXlmBalance] = useState<string>(
    initialPersisted?.connectorType === "demo" || initialPersisted?.connectorType === "mock"
      ? "10000.00"
      : "0.00",
  );
  const [assetBalances, setAssetBalances] = useState<Record<SupportedEscrowAssetCode, string>>({
    XLM: "0.00",
    USDC: "0.00",
    EURC: "0.00",
  });
  const [tokenAllowance, setTokenAllowance] = useState<number>(0);
  const [connectorType, setConnectorType] = useState<WalletType | null>(
    initialPersisted?.connectorType ?? null,
  );
  const [isContractPaused, setIsContractPaused] = useState<boolean>(false);
  const [isFundingTestnet, setIsFundingTestnet] = useState<boolean>(false);
  const [fundingError, setFundingError] = useState<string | null>(null);
  const [isAccountDataLoading, setIsAccountDataLoading] = useState<boolean>(false);
  const [accountDataError, setAccountDataError] = useState<string | null>(null);
  const [sep10AuthRequired, setSep10AuthRequired] = useState<boolean>(false);
  const activeFundingRunRef = useRef<number>(0);
  const activeAccountRequestIdRef = useRef<number>(0);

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
      const result = await authenticateWithSep10(userAddress, targetRole, isMock, undefined, {
        connectorType: connectorType ?? "passkey",
      });
      if (result.success && result.session) {
        setSep10Session(result.session);
        setSep10AuthRequired(false);
        if (result.session.role) {
          setUserRole(result.session.role);
        }
      }
      return result;
    },
    [userAddress, userRole, connectorType],
  );

  // React to expired SEP-10 tokens (401 event or elapsed expiry): attempt silent
  // re-authentication where possible or surface a clean sign-in prompt state.
  useEffect(() => {
    const handleExpired = () => {
      setSep10Session(null);
      if (!userAddress) return;
      if (connectorType === "demo" || connectorType === "mock" || connectorType === "passphrase") {
        void authenticateSep10().then((res) => {
          if (!res.success) {
            setSep10AuthRequired(true);
          }
        });
      } else {
        setSep10AuthRequired(true);
      }
    };

    if (sep10Session && isSep10SessionExpired(sep10Session)) {
      clearSep10Session();
      handleExpired();
    }

    if (typeof window !== "undefined") {
      window.addEventListener(SEP10_EXPIRED_EVENT, handleExpired);
      return () => window.removeEventListener(SEP10_EXPIRED_EVENT, handleExpired);
    }
    return undefined;
  }, [sep10Session, userAddress, connectorType, authenticateSep10]);

  const refreshBalance = useCallback(
    async (address: string, overrideConnector?: WalletType, requestId?: number) => {
      const activeConnector = overrideConnector ?? connectorType;
      if (
        activeConnector === "demo" ||
        activeConnector === "mock" ||
        address === "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777"
      ) {
        return;
      }
      const reqId = requestId ?? activeAccountRequestIdRef.current;
      try {
        const [bal, multi] = await Promise.all([
          fetchXlmBalance(address),
          fetchAssetBalances(address),
        ]);
        if (reqId !== activeAccountRequestIdRef.current) {
          return undefined;
        }
        setXlmBalance(bal);
        setAssetBalances(multi);
        setAccountDataError(null);
        return bal;
      } catch (err) {
        if (reqId !== activeAccountRequestIdRef.current) {
          return undefined;
        }
        setAccountDataError(
          err instanceof Error ? err.message : "Failed to fetch Horizon balances.",
        );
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

  const syncUserWithBackend = useCallback(async (address: string, requestId?: number) => {
    const reqId = requestId ?? activeAccountRequestIdRef.current;
    try {
      const savedUser = await registerUser(address);
      if (reqId !== activeAccountRequestIdRef.current) return;
      if (savedUser && savedUser.role) {
        setUserRole(savedUser.role);
        const existing = loadPersistedWalletSession();
        if (existing && existing.userAddress === address) {
          savePersistedWalletSession({
            ...existing,
            userRole: savedUser.role,
            persistedAt: Date.now(),
          });
        }
      }
    } catch (err) {
      console.error("Error registering user with backend:", err);
    }
  }, []);

  const pollHorizonUntilFunded = useCallback(
    async (
      address: string,
      overrideConnector?: WalletType,
      runId?: number,
    ): Promise<boolean> => {
      for (let attempt = 0; attempt < FRIENDBOT_POLL_MAX_ATTEMPTS; attempt++) {
        if (runId !== undefined && activeFundingRunRef.current !== runId) {
          return false;
        }
        const bal = await refreshBalance(address, overrideConnector);
        if (hasPositiveXlmBalance(bal)) {
          return true;
        }
        if (attempt < FRIENDBOT_POLL_MAX_ATTEMPTS - 1) {
          await new Promise((resolve) => setTimeout(resolve, FRIENDBOT_POLL_INTERVAL_MS));
        }
      }
      return false;
    },
    [refreshBalance],
  );

  const runFriendbotFunding = useCallback(
    async (address: string, overrideConnector?: WalletType): Promise<boolean> => {
      const runId = ++activeFundingRunRef.current;
      setIsFundingTestnet(true);
      setFundingError(null);
      try {
        const funded = await fundTestnetAccount(address);
        if (activeFundingRunRef.current !== runId) return false;
        if (!funded) {
          setFundingError("Friendbot funding failed or was rate-limited. Click Retry to try again.");
          return false;
        }
        const confirmed = await pollHorizonUntilFunded(address, overrideConnector, runId);
        if (activeFundingRunRef.current !== runId) return false;
        if (!confirmed) {
          setFundingError(
            "Timed out waiting for Horizon to confirm XLM balance. Click Retry to fund or check again.",
          );
          return false;
        }
        setFundingError(null);
        return true;
      } catch (err) {
        if (activeFundingRunRef.current === runId) {
          setFundingError(
            err instanceof Error
              ? err.message
              : "Friendbot funding failed. Click Retry to try again.",
          );
        }
        return false;
      } finally {
        if (activeFundingRunRef.current === runId) {
          setIsFundingTestnet(false);
        }
      }
    },
    [pollHorizonUntilFunded],
  );

  // Hydrate live Horizon balances, allowance, multisig, and backend role when
  // restoring a persisted Passkey / wallet session across page reloads (#650).
  useEffect(() => {
    const persisted = initialPersisted;
    if (!persisted) return;
    let cancelled = false;

    const hydratePersistedSession = async () => {
      if (persisted.connectorType === "passkey") {
        try {
          const { loadPassphraseFromVault, unlockPassphraseSession } =
            await import("../lib/passphraseVault");
          const entry = await loadPassphraseFromVault(persisted.userAddress);
          if (!cancelled && entry) {
            await unlockPassphraseSession(entry.passphrase, entry.backupVerified);
          }
        } catch {
          // Non-blocking: passkey encrypted-seed signing remains available
        }
      }

      if (cancelled) return;
      await multiSigState.refreshMultiSigInfo(persisted.userAddress);
      if (persisted.connectorType !== "demo" && persisted.connectorType !== "mock") {
        await refreshBalance(persisted.userAddress, persisted.connectorType);
      }
      if (cancelled) return;
      await refreshTokenAllowance(undefined, "XLM", persisted.userAddress);
      if (cancelled) return;
      await syncUserWithBackend(persisted.userAddress);
    };

    void hydratePersistedSession();
    return () => {
      cancelled = true;
    };
    // Run once on mount for the persisted session snapshot
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

      const requestId = ++activeAccountRequestIdRef.current;
      activeFundingRunRef.current += 1;

      setUserAddress(address);
      setIsConnected(true);
      setConnectorType(type);
      setFundingError(null);
      setAccountDataError(null);
      setSep10AuthRequired(false);

      savePersistedWalletSession({
        connectorType: type,
        userAddress: address,
        network: type === "demo" || type === "mock" ? "TESTNET" : STELLAR_CONFIG.network,
        userRole,
        persistedAt: Date.now(),
      });

      await multiSigState.refreshMultiSigInfo(address);
      if (requestId !== activeAccountRequestIdRef.current) return;

      if (type !== "demo" && type !== "mock") {
        const balance = await refreshBalance(address, type, requestId);
        if (requestId !== activeAccountRequestIdRef.current) return;
        if (
          (type === "passkey" || type === "passphrase") &&
          STELLAR_CONFIG.network === "TESTNET" &&
          !hasPositiveXlmBalance(balance)
        ) {
          void runFriendbotFunding(address, type);
        }
      }
      if (requestId !== activeAccountRequestIdRef.current) return;
      await refreshTokenAllowance(undefined, "XLM", address);
      if (requestId !== activeAccountRequestIdRef.current) return;
      await syncUserWithBackend(address, requestId);
    } catch (error) {
      console.error("Wallet connection failed:", error);
      throw error;
    }
  };

  const switchPasskeyAccount = useCallback(
    async (stellarAddress: string) => {
      const { StrKey } = await import("@stellar/stellar-sdk");
      if (!StrKey.isValidEd25519PublicKey(stellarAddress)) {
        throw new Error("A valid Stellar G... address is required to switch Passkey accounts.");
      }

      const requestId = ++activeAccountRequestIdRef.current;
      activeFundingRunRef.current += 1;

      await assertNotSanctioned(stellarAddress, "wallet-switch:passkey");
      if (requestId !== activeAccountRequestIdRef.current) return;

      // Immediately clear previous account state to a loading state so stale balances/roles
      // are never displayed under the newly selected address.
      setUserAddress(stellarAddress);
      setIsConnected(true);
      setConnectorType("passkey");
      setNetwork(STELLAR_CONFIG.network);
      setXlmBalance(LOADING_BALANCE_PLACEHOLDER);
      setAssetBalances({
        XLM: LOADING_BALANCE_PLACEHOLDER,
        USDC: LOADING_BALANCE_PLACEHOLDER,
        EURC: LOADING_BALANCE_PLACEHOLDER,
      });
      setUserRole(null);
      setTokenAllowance(0);
      setIsFundingTestnet(false);
      setFundingError(null);
      setSep10Session(null);
      clearSep10Session();
      setSep10AuthRequired(false);
      setAccountDataError(null);
      setIsAccountDataLoading(true);

      savePersistedWalletSession({
        connectorType: "passkey",
        userAddress: stellarAddress,
        network: STELLAR_CONFIG.network,
        userRole: null,
        persistedAt: Date.now(),
      });

      try {
        const { loadPassphraseFromVault, unlockPassphraseSession } =
          await import("../lib/passphraseVault");
        const entry = await loadPassphraseFromVault(stellarAddress);
        if (requestId === activeAccountRequestIdRef.current && entry) {
          await unlockPassphraseSession(entry.passphrase, entry.backupVerified);
        }
      } catch {
        // Non-blocking: encrypted-seed passkey signing remains available.
      }

      if (requestId !== activeAccountRequestIdRef.current) return;

      const [xlmResult, assetsResult, roleResult] = await Promise.allSettled([
        fetchXlmBalance(stellarAddress),
        fetchAssetBalances(stellarAddress),
        getRoleContractQuery(stellarAddress),
      ]);

      // Discard stale responses if the user switched again while this request was in flight.
      if (requestId !== activeAccountRequestIdRef.current) return;

      const errors: string[] = [];

      if (xlmResult.status === "fulfilled") {
        setXlmBalance(xlmResult.value);
      } else {
        errors.push(
          xlmResult.reason instanceof Error
            ? xlmResult.reason.message
            : "Failed to fetch Horizon XLM balance.",
        );
      }

      if (assetsResult.status === "fulfilled") {
        setAssetBalances(assetsResult.value);
      } else {
        errors.push(
          assetsResult.reason instanceof Error
            ? assetsResult.reason.message
            : "Failed to fetch Horizon asset balances.",
        );
      }

      let resolvedRole: string | null = null;
      if (roleResult.status === "fulfilled") {
        resolvedRole = roleResult.value;
        setUserRole(resolvedRole);
      } else {
        errors.push(
          roleResult.reason instanceof Error
            ? roleResult.reason.message
            : "Failed to fetch on-chain role.",
        );
      }

      setAccountDataError(errors.length > 0 ? errors.join(" · ") : null);
      setIsAccountDataLoading(false);

      if (resolvedRole) {
        savePersistedWalletSession({
          connectorType: "passkey",
          userAddress: stellarAddress,
          network: STELLAR_CONFIG.network,
          userRole: resolvedRole,
          persistedAt: Date.now(),
        });
      }

      await multiSigState.refreshMultiSigInfo(stellarAddress);
      if (requestId !== activeAccountRequestIdRef.current) return;
      await refreshTokenAllowance(undefined, "XLM", stellarAddress);
    },
    [multiSigState, refreshTokenAllowance],
  );

  const disconnectWallet = () => {
    activeAccountRequestIdRef.current += 1;
    activeFundingRunRef.current += 1;
    setUserAddress(null);
    setUserRole(null);
    setIsConnected(false);
    setConnectorType(null);
    setIsFundingTestnet(false);
    setFundingError(null);
    setIsAccountDataLoading(false);
    setAccountDataError(null);
    setSep10AuthRequired(false);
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
    clearPersistedWalletSession();
    void import("../lib/passphraseVault").then((m) => m.clearActivePassphraseSession());
    void purgeOnLogout();
  };

  const updateUserRole = async (role: string) => {
    if (!userAddress) return;
    let resolvedRole = role;
    try {
      const updated = await registerUser(userAddress, role);
      if (updated && updated.role) {
        resolvedRole = updated.role;
      }
    } catch (error) {
      console.error("Failed to update role:", error);
    }
    setUserRole(resolvedRole);
    if (connectorType) {
      savePersistedWalletSession({
        connectorType,
        userAddress,
        network,
        userRole: resolvedRole,
        persistedAt: Date.now(),
      });
    }
  };

  const requestFriendbotFunding = async (): Promise<boolean> => {
    if (!userAddress) return false;
    return runFriendbotFunding(userAddress, connectorType ?? undefined);
  };

  const registerPasskeyAccount = async (userName?: string) => {
    const { registerPasskey } = await import("../lib/passkeySigner");
    const record = await registerPasskey(userName || "Affiliate User");
    await switchPasskeyAccount(record.stellarAddress);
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
        isFundingTestnet,
        fundingError,
        refreshBalances,
        approveAllowance,
        registerPasskeyAccount,
        switchPasskeyAccount,
        isAccountDataLoading,
        accountDataError,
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
        sep10AuthRequired,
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
