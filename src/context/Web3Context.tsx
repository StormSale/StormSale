import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import {
  fetchXlmBalanceWithState,
  fetchAssetBalancesWithState,
  fetchXlmBalance,
  fetchAssetBalances,
  approveTokenAllowance as approveTokenAllowanceCall,
  fundTestnetAccount,
  getTokenAllowanceQuery,
  approveTokenContractCall,
  isPausedContractQuery,
  getRoleContractQuery,
  type HorizonAccountState,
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
import type {
  OptimisticAction,
  SwitchPasskeyAccountOptions,
  SwitchPasskeyAccountResult,
  Web3ContextType,
} from "../features/auth/web3/types";
import { useRpcFallbackState } from "../features/auth/web3/useRpcFallbackState";
import { useMultiSigState } from "../features/auth/web3/useMultiSigState";
import { useOptimisticTxQueue } from "../features/auth/web3/useOptimisticTxQueue";
import { useTransactionAnnouncer } from "./TransactionAnnouncementContext";
import { TransactionStatusDrawer } from "../components/shared/TransactionStatusAnnouncer";
import { useSorobanOperations } from "../features/auth/web3/useSorobanOperations";
import { setWeb3SentryContext } from "../lib/sentry";
import { setActivePasskeyAccount } from "../lib/passkeySigner";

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
export const FRIENDBOT_RECONCILE_MAX_ATTEMPTS = 3;
export const FRIENDBOT_RECONCILE_INTERVAL_MS = 500;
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
  const [horizonAccountState, setHorizonAccountState] = useState<HorizonAccountState | null>(null);
  const horizonAccountStateRef = useRef<HorizonAccountState | null>(null);
  const [isRefreshingBalance, setIsRefreshingBalance] = useState<boolean>(false);
  const [isAccountDataLoading, setIsAccountDataLoading] = useState<boolean>(false);
  const [balanceDataError, setBalanceDataError] = useState<string | null>(null);
  const [roleDataError, setRoleDataError] = useState<string | null>(null);
  // Auxiliary account queries (multi-sig info, token allowance) keep their own
  // error slots so a balance-only refresh can't clear an unresolved failure.
  const [multiSigDataError, setMultiSigDataError] = useState<string | null>(null);
  const [allowanceDataError, setAllowanceDataError] = useState<string | null>(null);
  const accountDataError =
    [balanceDataError, roleDataError, multiSigDataError, allowanceDataError]
      .filter(Boolean)
      .join(" · ") || null;
  const [sep10AuthRequired, setSep10AuthRequired] = useState<boolean>(false);
  const activeFundingRunRef = useRef<number>(0);
  // Race guards. activeSessionTokenRef invalidates in-flight balance/allowance/
  // backend work on every sign-in, switch or sign-out; activeAccountRequestIdRef
  // is the account generation used by the optimistic queue and SEP-10 flow;
  // connect/admission tokens let a newer sign-in or switch supersede an older one.
  const activeSessionTokenRef = useRef<number>(0);
  const activeAccountRequestIdRef = useRef<number>(0);
  const connectAttemptTokenRef = useRef<number>(0);
  const admissionAttemptTokenRef = useRef<number>(0);
  const committedAddressRef = useRef<string | null>(
    overrideAddress ?? initialUserAddress ?? initialPersisted?.userAddress ?? null,
  );
  const getAccountGeneration = useCallback(() => activeAccountRequestIdRef.current, []);
  const activeWalletAddressRef = useRef<string | null>(userAddress);
  const walletSessionRef = useRef<number>(0);
  const refreshSeqRef = useRef<number>(0);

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
  const txQueueState = useOptimisticTxQueue({
    userAddress,
    setXlmBalance,
    setAssetBalances,
    setTokenAllowance,
    getAccountGeneration,
  });
  const { announcement, clearAnnouncement } = useTransactionAnnouncer();

  const authenticateSep10 = useCallback(
    async (roleOverride?: string): Promise<Sep10AuthResult> => {
      if (!userAddress) throw new Error("Not signed in");
      const requestId = activeAccountRequestIdRef.current;
      const isCurrent = () => requestId === activeAccountRequestIdRef.current;
      const targetRole = roleOverride || userRole || "affiliate";
      const isMock = connectorType === "demo" || connectorType === "mock";
      const result = await authenticateWithSep10(userAddress, targetRole, isMock, undefined, {
        connectorType: connectorType ?? "passkey",
        shouldCommit: isCurrent,
      });
      if (!isCurrent()) {
        return {
          success: false,
          error: "Active account changed before SEP-10 authentication completed.",
        };
      }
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
    async (address: string, overrideConnector?: WalletType, sessionToken?: number) => {
      const activeConnector = overrideConnector ?? connectorType;
      if (
        activeConnector === "demo" ||
        activeConnector === "mock" ||
        address === "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777"
      ) {
        return;
      }
      if (activeWalletAddressRef.current !== address) {
        return;
      }
      if (sessionToken !== undefined && sessionToken !== activeSessionTokenRef.current) {
        return;
      }
      const session = walletSessionRef.current;
      const seq = ++refreshSeqRef.current;
      const isCurrent = () =>
        walletSessionRef.current === session &&
        activeWalletAddressRef.current === address &&
        refreshSeqRef.current === seq;

      setIsRefreshingBalance(true);
      try {
        const xlmResult = await fetchXlmBalanceWithState(address);
        const assetResult = await fetchAssetBalancesWithState(address);
        if (!isCurrent()) return undefined;
        const state: HorizonAccountState =
          xlmResult.state === "offline" || assetResult.state === "offline"
            ? "offline"
            : xlmResult.state === "unfunded" || assetResult.state === "unfunded"
              ? "unfunded"
              : "active";
        horizonAccountStateRef.current = state;
        setHorizonAccountState(state);
        setBalanceDataError(
          state === "offline" ? "Horizon is unreachable; balances may be stale." : null,
        );
        setXlmBalance(xlmResult.balance);
        setAssetBalances(assetResult.balances);
        if (state === "active" && hasPositiveXlmBalance(xlmResult.balance)) {
          setFundingError(null);
        }
        return xlmResult.balance;
      } catch (err) {
        if (!isCurrent()) return undefined;
        console.warn("Could not fetch balance:", err);
        horizonAccountStateRef.current = "offline";
        setHorizonAccountState("offline");
        setBalanceDataError(
          err instanceof Error ? err.message : "Failed to fetch Horizon balances.",
        );
        return undefined;
      } finally {
        if (isCurrent()) {
          setIsRefreshingBalance(false);
        }
      }
    },
    [connectorType],
  );

  const refreshBalances = useCallback(async () => {
    if (userAddress) {
      await refreshBalance(userAddress, undefined, activeSessionTokenRef.current);
    }
  }, [userAddress, refreshBalance]);

  const approveAllowance = useCallback(
    async (tokenAddress: string, spenderAddress: string, amount: number) => {
      if (!userAddress) throw new Error("Not signed in");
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
      sessionToken?: number,
      options?: { throwOnError?: boolean },
    ) => {
      const token = sessionToken ?? activeSessionTokenRef.current;
      if (token !== activeSessionTokenRef.current) return 0;
      const activeOwner = ownerAddress || userAddress;
      if (!activeOwner) {
        if (committedAddressRef.current === null) {
          setTokenAllowance(0);
        }
        return 0;
      }
      if (committedAddressRef.current !== activeOwner) return 0;
      try {
        const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
        const allowance = await getTokenAllowanceQuery(
          activeOwner,
          spender,
          assetConfig.contractAddress,
          assetConfig.decimals,
          options,
        );
        if (
          token !== activeSessionTokenRef.current ||
          committedAddressRef.current !== activeOwner
        ) {
          return 0;
        }
        setTokenAllowance(allowance);
        setAllowanceDataError(null);
        return allowance;
      } catch (err) {
        console.warn("Could not fetch token allowance:", err);
        if (options?.throwOnError) {
          throw err instanceof Error ? err : new Error("Could not fetch token allowance.");
        }
        return 0;
      }
    },
    [userAddress],
  );

  const approveTokenAllowance = useCallback(
    async (amount: number, spender?: string, assetCode: SupportedEscrowAssetCode = "XLM") => {
      if (!userAddress) throw new Error("Not signed in");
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

  const syncUserWithBackend = useCallback(async (address: string, sessionToken?: number) => {
    const token = sessionToken ?? activeSessionTokenRef.current;
    if (token !== activeSessionTokenRef.current || committedAddressRef.current !== address) return;
    try {
      const savedUser = await registerUser(address);
      if (token !== activeSessionTokenRef.current || committedAddressRef.current !== address)
        return;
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
      options?: { maxAttempts?: number; intervalMs?: number; stopOnOffline?: boolean },
    ): Promise<boolean> => {
      const maxAttempts = options?.maxAttempts ?? FRIENDBOT_POLL_MAX_ATTEMPTS;
      const intervalMs = options?.intervalMs ?? FRIENDBOT_POLL_INTERVAL_MS;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (runId !== undefined && activeFundingRunRef.current !== runId) {
          return false;
        }
        const bal = await refreshBalance(address, overrideConnector);
        if (runId !== undefined && activeFundingRunRef.current !== runId) {
          return false;
        }
        if (hasPositiveXlmBalance(bal)) {
          return true;
        }
        if (options?.stopOnOffline && horizonAccountStateRef.current === "offline") {
          return false;
        }
        if (attempt < maxAttempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, intervalMs));
        }
      }
      return false;
    },
    [refreshBalance],
  );

  const runFriendbotFunding = useCallback(
    async (
      address: string,
      overrideConnector?: WalletType,
      sessionToken?: number,
    ): Promise<boolean> => {
      const token = sessionToken ?? activeSessionTokenRef.current;
      const runId = ++activeFundingRunRef.current;
      setIsFundingTestnet(true);
      setFundingError(null);
      try {
        let timedOut = false;
        const funded = await fundTestnetAccount(address, {
          onTimeout: () => {
            timedOut = true;
          },
        });
        if (activeFundingRunRef.current !== runId) return false;
        if (!funded) {
          const reconciled = await pollHorizonUntilFunded(address, overrideConnector, runId, {
            maxAttempts: timedOut ? FRIENDBOT_RECONCILE_MAX_ATTEMPTS : 1,
            intervalMs: FRIENDBOT_RECONCILE_INTERVAL_MS,
            stopOnOffline: true,
          });
          if (activeFundingRunRef.current !== runId) return false;
          if (reconciled) {
            setFundingError(null);
            return true;
          }
          setFundingError(
            "Friendbot funding failed or was rate-limited. Click Retry to try again.",
          );
          return false;
        }
        const confirmed = await pollHorizonUntilFunded(address, overrideConnector, runId);
        if (activeFundingRunRef.current !== runId || token !== activeSessionTokenRef.current) {
          return false;
        }
        if (!confirmed) {
          setFundingError(
            "Timed out waiting for Horizon to confirm XLM balance. Click Retry to fund or check again.",
          );
          return false;
        }
        setFundingError(null);
        return true;
      } catch (err) {
        if (activeFundingRunRef.current === runId && token === activeSessionTokenRef.current) {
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
    const hydrateSession = walletSessionRef.current;
    const hydrationToken = activeSessionTokenRef.current;
    const isHydrationCurrent = () =>
      !cancelled &&
      walletSessionRef.current === hydrateSession &&
      activeWalletAddressRef.current === persisted.userAddress;

    const hydratePersistedSession = async () => {
      if (persisted.connectorType === "passkey") {
        try {
          const { loadPassphraseFromVault, unlockPassphraseSession } =
            await import("../lib/passphraseVault");
          const entry = await loadPassphraseFromVault(persisted.userAddress);
          if (isHydrationCurrent() && entry) {
            await unlockPassphraseSession(entry.passphrase, entry.backupVerified);
          }
        } catch {
          // Non-blocking: passkey encrypted-seed signing remains available
        }
      }

      if (!isHydrationCurrent()) return;
      await multiSigState.refreshMultiSigInfo(persisted.userAddress, isHydrationCurrent);
      if (!isHydrationCurrent()) return;
      if (persisted.connectorType !== "demo" && persisted.connectorType !== "mock") {
        await refreshBalance(persisted.userAddress, persisted.connectorType, hydrationToken);
      }
      if (!isHydrationCurrent()) return;
      await refreshTokenAllowance(undefined, "XLM", persisted.userAddress);
      if (!isHydrationCurrent()) return;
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
    const attemptToken = ++connectAttemptTokenRef.current;
    const isAttemptCurrent = () => attemptToken === connectAttemptTokenRef.current;
    const isAdmissionCurrent = isAttemptCurrent;
    try {
      let address = "";
      let resolvedNetwork: string = STELLAR_CONFIG.network;
      if (type === "passkey") {
        const { authenticateWithPasskey, base64UrlToBuffer, loadEncryptedPasskeyVault } =
          await import("../lib/passkeySigner");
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
          const backend = await import("../lib/backendSession");
          const vault = await loadEncryptedPasskeyVault();
          if (!isAttemptCurrent()) return;
          if (vault.length === 0) {
            const passphrase = generatePassphrase();
            const keypair = await deriveKeypairFromPassphrase(passphrase);
            address = keypair.publicKey();
            const userName = customAddressOrPassphrase || "StormSale User";
            // One biometric prompt creates the passkey and, when the backend is
            // available, links it there too (falls back to local-only). The
            // recovery phrase is backed up in the encrypted vault.
            await backend.createAndLinkPasskey(keypair, userName, "Primary Device Passkey", {
              recoveryPassphrase: passphrase,
            });
            await savePassphraseToVault(passphrase, address, false, {
              isCurrent: isAdmissionCurrent,
            });
          } else {
            // Answer a backend-issued challenge with the same passkey prompt so
            // the user is signed in to the API with no extra step.
            let serverChallenge: Uint8Array | undefined;
            if (backend.isBackendConfigured()) {
              try {
                const { options } = await backend.startBackendPasskeyLogin();
                serverChallenge = base64UrlToBuffer(options.challenge);
              } catch (err) {
                console.warn("[backend] sign-in unavailable, continuing offline:", err);
              }
            }
            const authResult = await authenticateWithPasskey(serverChallenge);
            address = authResult.record.stellarAddress;
            if (serverChallenge && authResult.assertion) {
              try {
                const session = await backend.finishBackendPasskeyLogin(authResult.assertion);
                address = session.address; // the backend's record of this passkey is authoritative
              } catch (err) {
                // PASSKEY_NOT_REGISTERED: created before backend linking; the
                // user can link it later (e.g. from the Admin or Settings screens).
                console.warn("[backend] passkey sign-in not completed:", err);
              }
            }
          }
        }
        if (!isAttemptCurrent()) return;
        // Unlock the passphrase signing session when a matching vault entry
        // exists so passkey-bound accounts can actually sign.
        try {
          const entry = await loadPassphraseFromVault(address);
          if (isAttemptCurrent() && entry) {
            await unlockPassphraseSession(entry.passphrase, entry.backupVerified);
          }
        } catch {
          // Non-blocking: passkey encrypted-seed signing may still work.
        }
        resolvedNetwork = STELLAR_CONFIG.network;
      } else if (type === "passphrase") {
        const { loadPassphraseFromVault, unlockPassphraseSession, loadPassphraseVaultRecord } =
          await import("../lib/passphraseVault");
        if (customAddressOrPassphrase && customAddressOrPassphrase.trim().length > 0) {
          const unlocked = await unlockPassphraseSession(customAddressOrPassphrase, true, {
            isCurrent: isAdmissionCurrent,
          });
          address = unlocked.stellarAddress;
        } else {
          const existing = loadPassphraseVaultRecord();
          const entry = existing ? await loadPassphraseFromVault(existing.stellarAddress) : null;
          if (!existing || !entry) {
            throw new Error("Please enter your 12-word recovery passphrase to unlock.");
          }
          const unlocked = await unlockPassphraseSession(entry.passphrase, entry.backupVerified, {
            isCurrent: isAdmissionCurrent,
          });
          address = unlocked.stellarAddress;
        }
        resolvedNetwork = STELLAR_CONFIG.network;
      } else if (type === "readonly") {
        const { StrKey } = await import("@stellar/stellar-sdk");
        if (
          !customAddressOrPassphrase ||
          !StrKey.isValidEd25519PublicKey(customAddressOrPassphrase)
        ) {
          throw new Error("A valid Stellar G... address is required for read-only mode.");
        }
        address = customAddressOrPassphrase;
        resolvedNetwork = STELLAR_CONFIG.network;
      } else if (type === "demo" || type === "mock") {
        const { StrKey } = await import("@stellar/stellar-sdk");
        address =
          customAddressOrPassphrase && StrKey.isValidEd25519PublicKey(customAddressOrPassphrase)
            ? customAddressOrPassphrase
            : "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
        resolvedNetwork = "TESTNET";
      } else {
        throw new Error(
          `Sign-in method "${type}" isn't available. Sign in with your passkey or recovery passphrase.`,
        );
      }

      if (!isAttemptCurrent()) return;
      await assertNotSanctioned(address, `sign-in:${type}`);
      if (!isAttemptCurrent()) return;

      const isSandboxType = type === "demo" || type === "mock";
      const isIdentityChange = address !== userAddress || type !== connectorType;
      const committedSessionToken = ++activeSessionTokenRef.current;
      const isCommittedSessionCurrent = () =>
        committedSessionToken === activeSessionTokenRef.current;
      activeAccountRequestIdRef.current += 1;
      committedAddressRef.current = address;
      walletSessionRef.current += 1;
      const connectSession = walletSessionRef.current;
      activeWalletAddressRef.current = address;
      activeFundingRunRef.current += 1;
      setActivePasskeyAccount(type === "passkey" ? address : null);
      setIsAccountDataLoading(false);
      setBalanceDataError(null);
      setRoleDataError(null);
      setMultiSigDataError(null);
      setAllowanceDataError(null);

      setIsFundingTestnet(false);
      setUserAddress(address);
      setIsConnected(true);
      setConnectorType(type);
      setNetwork(resolvedNetwork);
      setIsFundingTestnet(false);
      setFundingError(null);
      setHorizonAccountState(null);
      horizonAccountStateRef.current = null;
      setIsRefreshingBalance(false);
      setSep10AuthRequired(false);

      if (isIdentityChange) {
        setUserRole(null);
        setTokenAllowance(0);
        multiSigState.resetMultiSig();
        setSep10Session(null);
        clearSep10Session();
      }

      if (isSandboxType) {
        setXlmBalance("10000.00");
        setAssetBalances({
          XLM: "10000.00",
          USDC: "0.00",
          EURC: "0.00",
        });
      } else {
        setXlmBalance(LOADING_BALANCE_PLACEHOLDER);
        setAssetBalances({
          XLM: LOADING_BALANCE_PLACEHOLDER,
          USDC: LOADING_BALANCE_PLACEHOLDER,
          EURC: LOADING_BALANCE_PLACEHOLDER,
        });
      }

      savePersistedWalletSession({
        connectorType: type,
        userAddress: address,
        network: resolvedNetwork,
        // A different account or sign-in method must not inherit the
        // previous identity's role; the backend sync below restores it.
        userRole: isIdentityChange ? null : userRole,
        persistedAt: Date.now(),
      });

      await multiSigState.refreshMultiSigInfo(address, isCommittedSessionCurrent);
      if (
        walletSessionRef.current !== connectSession ||
        activeWalletAddressRef.current !== address
      ) {
        return;
      }

      if (!isSandboxType) {
        const balance = await refreshBalance(address, type, committedSessionToken);
        if (!isCommittedSessionCurrent()) return;
        if (
          walletSessionRef.current !== connectSession ||
          activeWalletAddressRef.current !== address
        ) {
          return;
        }
        if (
          (type === "passkey" || type === "passphrase") &&
          STELLAR_CONFIG.network === "TESTNET" &&
          horizonAccountStateRef.current !== "offline" &&
          !hasPositiveXlmBalance(balance)
        ) {
          void runFriendbotFunding(address, type, committedSessionToken);
        }
      }
      await refreshTokenAllowance(undefined, "XLM", address);
      if (
        walletSessionRef.current !== connectSession ||
        activeWalletAddressRef.current !== address
      ) {
        return;
      }
      await syncUserWithBackend(address);
    } catch (error) {
      console.error("Wallet connection failed:", error);
      throw error;
    }
  };

  const switchPasskeyAccount = useCallback(
    async (
      stellarAddress: string,
      options?: SwitchPasskeyAccountOptions,
    ): Promise<SwitchPasskeyAccountResult> => {
      const { StrKey } = await import("@stellar/stellar-sdk");
      if (!StrKey.isValidEd25519PublicKey(stellarAddress)) {
        throw new Error("A valid Stellar G... address is required to switch Passkey accounts.");
      }

      // Allocate an admission token before async checks so ordering is preserved without
      // invalidating in-flight loads for the currently displayed account if admission rejects.
      const admissionToken = ++admissionAttemptTokenRef.current;
      const isAdmissionCurrent = () => admissionToken === admissionAttemptTokenRef.current;

      await assertNotSanctioned(stellarAddress, "account-switch:passkey");

      if (!isAdmissionCurrent()) {
        return { refreshed: false, superseded: true, error: null };
      }

      const requestId = ++activeAccountRequestIdRef.current;
      const sessionToken = ++activeSessionTokenRef.current;
      committedAddressRef.current = stellarAddress;
      walletSessionRef.current += 1;
      activeWalletAddressRef.current = stellarAddress;
      refreshSeqRef.current += 1;
      activeFundingRunRef.current += 1;
      const isCurrent = () => requestId === activeAccountRequestIdRef.current;

      // Immediately clear previous account state to a loading state so stale balances/roles
      // are never displayed under the newly selected address.
      setUserAddress(stellarAddress);
      setIsConnected(true);
      setConnectorType("passkey");
      setActivePasskeyAccount(stellarAddress);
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
      setBalanceDataError(null);
      setRoleDataError(null);
      setMultiSigDataError(null);
      setAllowanceDataError(null);
      setIsAccountDataLoading(true);

      savePersistedWalletSession({
        connectorType: "passkey",
        userAddress: stellarAddress,
        network: STELLAR_CONFIG.network,
        userRole: null,
        persistedAt: Date.now(),
      });

      let combinedError: string | null;
      let shouldAutoFund = false;

      try {
        try {
          const { loadPassphraseFromVault, unlockPassphraseSession } =
            await import("../lib/passphraseVault");
          const entry = await loadPassphraseFromVault(stellarAddress);
          if (isCurrent() && entry) {
            await unlockPassphraseSession(entry.passphrase, entry.backupVerified, {
              isCurrent,
              persist: false,
            });
          }
        } catch {
          // Non-blocking: encrypted-seed passkey signing remains available.
        }

        if (!isCurrent()) {
          return { refreshed: false, superseded: true, error: null };
        }

        const [xlmResult, assetsResult, roleResult] = await Promise.allSettled([
          fetchXlmBalance(stellarAddress, { throwOnError: true }),
          fetchAssetBalances(stellarAddress, { throwOnError: true }),
          getRoleContractQuery(stellarAddress, { throwOnError: true }),
        ]);

        // Discard stale responses if the user switched again while this request was in flight.
        if (!isCurrent()) {
          return { refreshed: false, superseded: true, error: null };
        }

        const balanceErrors: string[] = [];
        let nextRoleError: string | null = null;

        if (xlmResult.status === "fulfilled") {
          setXlmBalance(xlmResult.value);
          shouldAutoFund =
            Boolean(options?.autoFundIfUnfunded) &&
            STELLAR_CONFIG.network === "TESTNET" &&
            !hasPositiveXlmBalance(xlmResult.value);
        } else {
          balanceErrors.push(
            xlmResult.reason instanceof Error
              ? xlmResult.reason.message
              : "Failed to fetch Horizon XLM balance.",
          );
        }

        if (assetsResult.status === "fulfilled") {
          setAssetBalances(assetsResult.value);
        } else {
          balanceErrors.push(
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
          nextRoleError =
            roleResult.reason instanceof Error
              ? roleResult.reason.message
              : "Failed to fetch on-chain role.";
        }

        const nextBalanceError = balanceErrors.length > 0 ? balanceErrors.join(" · ") : null;
        setBalanceDataError(nextBalanceError);
        setRoleDataError(nextRoleError);
        combinedError = [nextBalanceError, nextRoleError].filter(Boolean).join(" · ") || null;

        if (resolvedRole) {
          savePersistedWalletSession({
            connectorType: "passkey",
            userAddress: stellarAddress,
            network: STELLAR_CONFIG.network,
            userRole: resolvedRole,
            persistedAt: Date.now(),
          });
        }
      } finally {
        if (isCurrent()) {
          setIsAccountDataLoading(false);
        }
      }

      if (!isCurrent()) {
        return { refreshed: false, superseded: true, error: null };
      }

      if (shouldAutoFund) {
        void runFriendbotFunding(stellarAddress, "passkey", sessionToken);
      }

      let multiSigError: string | null = null;
      try {
        await multiSigState.refreshMultiSigInfo(stellarAddress, isCurrent, {
          throwOnError: true,
        });
      } catch (auxErr) {
        multiSigError =
          auxErr instanceof Error ? auxErr.message : "Failed to inspect multi-sig account info.";
      }
      if (!isCurrent()) {
        return { refreshed: false, superseded: true, error: null };
      }
      setMultiSigDataError(multiSigError);

      let allowanceError: string | null = null;
      try {
        await refreshTokenAllowance(undefined, "XLM", stellarAddress, sessionToken, {
          throwOnError: true,
        });
      } catch (auxErr) {
        allowanceError =
          auxErr instanceof Error ? auxErr.message : "Failed to query token allowance.";
      }
      if (!isCurrent()) {
        return { refreshed: false, superseded: true, error: null };
      }
      setAllowanceDataError(allowanceError);

      combinedError =
        [combinedError, multiSigError, allowanceError].filter(Boolean).join(" · ") || null;

      return {
        refreshed: combinedError === null,
        error: combinedError,
      };
    },
    [multiSigState, refreshTokenAllowance, runFriendbotFunding],
  );

  const disconnectWallet = () => {
    activeSessionTokenRef.current += 1;
    activeAccountRequestIdRef.current += 1;
    connectAttemptTokenRef.current += 1;
    admissionAttemptTokenRef.current += 1;
    committedAddressRef.current = null;
    walletSessionRef.current += 1;
    activeWalletAddressRef.current = null;
    refreshSeqRef.current += 1;
    activeFundingRunRef.current += 1;
    setUserAddress(null);
    setUserRole(null);
    setIsConnected(false);
    setConnectorType(null);
    setActivePasskeyAccount(null);
    setIsFundingTestnet(false);
    setFundingError(null);
    setHorizonAccountState(null);
    horizonAccountStateRef.current = null;
    setIsRefreshingBalance(false);
    setSep10AuthRequired(false);
    setIsAccountDataLoading(false);
    setBalanceDataError(null);
    setRoleDataError(null);
    setMultiSigDataError(null);
    setAllowanceDataError(null);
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
    void import("../lib/backendSession").then((m) => m.clearBackendSession());
    clearPersistedWalletSession();
    void import("../lib/passphraseVault").then((m) => m.clearActivePassphraseSession());
    void purgeOnLogout();
  };

  const updateUserRole = async (role: string) => {
    if (!userAddress) return;
    const sessionToken = activeSessionTokenRef.current;
    const targetAddress = userAddress;
    const targetConnector = connectorType;
    const targetNetwork = network;
    let resolvedRole = role;
    try {
      const updated = await registerUser(targetAddress, role);
      if (updated && updated.role) {
        resolvedRole = updated.role;
      }
    } catch (error) {
      console.error("Failed to update role:", error);
    }
    if (sessionToken !== activeSessionTokenRef.current) return;
    setUserRole(resolvedRole);
    if (targetConnector) {
      savePersistedWalletSession({
        connectorType: targetConnector,
        userAddress: targetAddress,
        network: targetNetwork,
        userRole: resolvedRole,
        persistedAt: Date.now(),
      });
    }
  };

  const requestFriendbotFunding = async (): Promise<boolean> => {
    if (!userAddress) return false;
    if (connectorType === "demo" || connectorType === "mock") return false;
    if (network.toUpperCase() !== "TESTNET") return false;
    return runFriendbotFunding(userAddress, connectorType ?? undefined);
  };

  const registerPasskeyAccount = async (userName?: string) => {
    const { registerPasskey } = await import("../lib/passkeySigner");
    const { savePassphraseToVault } = await import("../lib/passphraseVault");
    const record = await registerPasskey(userName || "Affiliate User");
    if (record.recoveryPassphrase) {
      await savePassphraseToVault(record.recoveryPassphrase, record.stellarAddress, false);
    }
    await switchPasskeyAccount(record.stellarAddress, { autoFundIfUnfunded: true });
    return record;
  };

  const switchToStellarNetwork = async () => {
    setNetwork("TESTNET");
    return true;
  };

  useEffect(() => {
    setActivePasskeyAccount(connectorType === "passkey" ? userAddress : null);
    return () => {
      setActivePasskeyAccount(null);
    };
  }, [connectorType, userAddress]);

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
    getAccountGeneration,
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
        horizonAccountState,
        isRefreshingBalance,
        assetBalances,
        connectorType,
        connectWallet,
        disconnectWallet,
        isWalletModalOpen,
        openWalletModal: () => setIsWalletModalOpen(true),
        closeWalletModal: () => setIsWalletModalOpen(false),
        isContractPaused,
        refreshContractPaused,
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
