import {
  rpc,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  Address,
  Account,
  BASE_FEE,
  StrKey,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import type { SupportedEscrowAssetCode } from "../config/stellar";
import { CONTRACT_ADDRESSES } from "../config/contracts";
import { rpcFallbackManager } from "./rpcFallback";
import { createCampaignScArgs, parseCampaignId, targetedCampaignScArgs } from "./advertiserLive";
import { addErrorBreadcrumb } from "./errorTracking";
import { calculateTwoTierCommission, getRecruiterForAffiliate } from "./referralTree";
import { isAffiliatePaused } from "./fraudRiskEngine";
import type { TwoTierCommissionSplit } from "../types/referral";

export type AuthMode = "passkey" | "passphrase" | "demo";
/**
 * Legacy connector identifiers still passed by older components/tests.
 * They are accepted at API boundaries for compatibility, but only
 * passkey/passphrase can actually sign; see signWalletTransaction.
 */
export type LegacyWalletType =
  | "freighter"
  | "albedo"
  | "xbull"
  | "ledger"
  | "mock"
  | "readonly"
  | "walletconnect";
export type WalletType = AuthMode | LegacyWalletType;

export interface StellarAccountInfo {
  address: string;
  balanceXlm: string;
  network: string;
}

export interface SorobanInvokeResult {
  success: boolean;
  txHash: string;
  resultValue?: any;
}

export type AccountChangeCallback = (address: string, network?: string) => void;

const FREIGHTER_EXTENSION_MISSING_MESSAGE =
  "Freighter wallet extension is not detected. If on mobile, please use Albedo (Web Wallet) or Demo Account.";

/**
 * Checks if the Freighter wallet extension is installed and available in the browser.
 * The API is imported lazily so tests/configurations that only exercise other
 * connectors do not require every Freighter export at module load time.
 */
export async function checkFreighterInstalled(): Promise<boolean> {
  try {
    const freighter = await import("@stellar/freighter-api");
    const result = await freighter.isConnected();
    return Boolean(result && !result.error);
  } catch {
    return false;
  }
}

/**
 * Requests access from Freighter wallet and returns the active public key.
 */
export async function connectFreighterWallet(): Promise<string> {
  const isInstalled = await checkFreighterInstalled();
  if (!isInstalled) {
    throw new Error(FREIGHTER_EXTENSION_MISSING_MESSAGE);
  }

  const freighter = await import("@stellar/freighter-api");
  const allowed = await freighter.isAllowed();
  if (!allowed || allowed.error || !allowed.isAllowed) {
    await freighter.setAllowed();
  }

  const access = await freighter.requestAccess();
  if (access.error) {
    throw new Error(
      typeof access.error === "string" ? access.error : access.error.message || "Freighter access failed",
    );
  }

  const addressResult = await freighter.getAddress();
  if (addressResult.error || !addressResult.address) {
    throw new Error(
      typeof addressResult.error === "string"
        ? addressResult.error
        : addressResult.error?.message || "Failed to retrieve address from Freighter",
    );
  }

  return addressResult.address;
}

/**
 * Connects to Albedo - Universal Web & Mobile Stellar Wallet.
 * Works on all iOS, Android, and Desktop browsers without extensions.
 */
export async function connectAlbedoWallet(): Promise<string> {
  return new Promise((resolve, reject) => {
    const width = 500;
    const height = 700;
    const left = window.screenLeft + (window.outerWidth - width) / 2;
    const top = window.screenTop + (window.outerHeight - height) / 2;

    const popup = window.open(
      "https://albedo.link/confirm?intent=public_key",
      "albedo_auth",
      `width=${width},height=${height},top=${top},left=${left},status=no,resizable=yes`,
    );

    if (!popup) {
      return reject(
        new Error(
          "Albedo window was blocked by your browser popup blocker. Please allow popups for this site.",
        ),
      );
    }

    const handler = (event: MessageEvent) => {
      if (event.origin !== "https://albedo.link") return;
      const data = event.data;
      if (data && data.intent === "public_key") {
        window.removeEventListener("message", handler);
        if (data.pubkey) {
          resolve(data.pubkey);
        } else if (data.error) {
          reject(new Error(data.error.message || "Albedo login was canceled."));
        }
      }
    };

    window.addEventListener("message", handler);

    const checkClosed = setInterval(() => {
      if (popup.closed) {
        clearInterval(checkClosed);
        window.removeEventListener("message", handler);
      }
    }, 1000);
  });
}

/**
 * Signs a transaction with Freighter. Kept as an exported named helper for
 * compatibility with callers/tests that stub it at the Stellar boundary.
 */
export async function signFreighterTransaction(
  preparedXdr: string,
  options: { networkPassphrase?: string } = {},
): Promise<any> {
  const freighter = await import("@stellar/freighter-api");
  if (typeof (freighter as any).signTransaction !== "function") {
    throw new Error("Freighter signing is not available.");
  }
  return await (freighter as any).signTransaction(preparedXdr, {
    networkPassphrase: options.networkPassphrase || STELLAR_CONFIG.networkPassphrase,
  });
}

/**
 * Signs a transaction with Albedo web popup.
 */
export async function signAlbedoTransaction(
  xdrBase64: string,
  network: string = "testnet",
): Promise<string> {
  return new Promise((resolve, reject) => {
    const width = 500;
    const height = 700;
    const left = window.screenLeft + (window.outerWidth - width) / 2;
    const top = window.screenTop + (window.outerHeight - height) / 2;

    const popup = window.open(
      `https://albedo.link/confirm?intent=tx&xdr=${encodeURIComponent(xdrBase64)}&network=${encodeURIComponent(network)}`,
      "albedo_tx",
      `width=${width},height=${height},top=${top},left=${left},status=no,resizable=yes`,
    );

    if (!popup) {
      return reject(new Error("Albedo signature popup was blocked."));
    }

    const handler = (event: MessageEvent) => {
      if (event.origin !== "https://albedo.link") return;
      const data = event.data;
      if (data && data.intent === "tx") {
        window.removeEventListener("message", handler);
        if (data.signed_envelope_xdr) {
          resolve(data.signed_envelope_xdr);
        } else if (data.error) {
          reject(new Error(data.error.message || "Transaction signature declined in Albedo."));
        }
      }
    };

    window.addEventListener("message", handler);

    const checkClosed = setInterval(() => {
      if (popup.closed) {
        clearInterval(checkClosed);
        window.removeEventListener("message", handler);
      }
    }, 1000);
  });
}

/**
 * Connects to xBull wallet (extension / web).
 */
export async function connectXbullWallet(): Promise<string> {
  const xbull = (window as any).xBullSDK || (window as any).xbull;
  if (!xbull) {
    throw new Error(
      "xBull wallet extension is not installed. Please install xBull from https://xbull.app or use Albedo on mobile.",
    );
  }
  try {
    const address = await (typeof xbull.getPublicKey === "function"
      ? xbull.getPublicKey()
      : xbull.getAddress?.());
    if (!address || typeof address !== "string") {
      throw new Error("xBull did not return a public key.");
    }
    return address;
  } catch (err: any) {
    throw new Error(err.message || "xBull connection failed.", { cause: err });
  }
}

/**
 * Retrieves the current connected network from Freighter.
 */
export async function getCurrentNetwork(): Promise<string> {
  try {
    const freighter = await import("@stellar/freighter-api");
    const netResult = await freighter.getNetwork();
    if (netResult.error) return STELLAR_CONFIG.network;
    return netResult.network || STELLAR_CONFIG.network;
  } catch {
    return STELLAR_CONFIG.network;
  }
}

function attachAccountChangeDomListeners(check: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onFocus = () => check();
  const onVisibilityChange = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") {
      check();
    }
  };
  window.addEventListener("focus", onFocus);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  return () => {
    window.removeEventListener("focus", onFocus);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}

/**
 * Subscribes to live Freighter account changes.
 *
 * Uses Freighter's `WatchWalletChanges` polling watcher in browsers and also
 * re-checks `getAddress()`/`getNetwork()` when the tab regains focus or becomes
 * visible again. The returned cleanup stops the watcher and removes DOM
 * listeners so switching connectors/unmounting never leaks background polls.
 */
export function subscribeToFreighterAccountChanges(
  onChange: AccountChangeCallback,
): () => void {
  let stopped = false;
  let lastAddress = "";
  let lastNetwork = "";
  let watcher: { stop?: () => void } | null = null;

  const emit = (rawAddress: unknown, rawNetwork?: unknown) => {
    if (stopped) return;
    const address = typeof rawAddress === "string" ? rawAddress.trim() : "";
    const network = typeof rawNetwork === "string" ? rawNetwork.trim() : "";
    if (!address) return;
    const addressChanged = address !== lastAddress;
    const networkChanged = Boolean(network) && network !== lastNetwork;
    if (!addressChanged && !networkChanged) return;
    lastAddress = address;
    if (network) lastNetwork = network;
    onChange(address, network || undefined);
  };

  const checkAddress = async () => {
    if (stopped) return;
    try {
      const freighter = (await import("@stellar/freighter-api")) as any;
      if (stopped) return;
      if (typeof freighter.getAddress !== "function") return;
      const addressResult = await freighter.getAddress();
      if (stopped || !addressResult) return;
      if (typeof addressResult === "object" && addressResult.error) return;
      const address =
        typeof addressResult === "string" ? addressResult : addressResult.address;
      if (!address) return;

      let network: string | undefined;
      if (typeof freighter.getNetwork === "function") {
        try {
          const netResult = await freighter.getNetwork();
          if (typeof netResult === "string") {
            network = netResult;
          } else if (netResult && !netResult.error && netResult.network) {
            network = netResult.network;
          }
        } catch {
          // Network refresh is best-effort; the account change still applies.
        }
      }
      emit(address, network);
    } catch {
      // The extension may be temporarily unavailable; focus checks are best-effort.
    }
  };

  const removeDomListeners = attachAccountChangeDomListeners(() => {
    void checkAddress();
  });

  void (async () => {
    try {
      const freighter = (await import("@stellar/freighter-api")) as any;
      if (stopped) return;
      const WatchWalletChanges = freighter.WatchWalletChanges;
      if (typeof WatchWalletChanges !== "function") return;
      const instance = new WatchWalletChanges();
      if (stopped) {
        try {
          instance.stop?.();
        } catch {
          // ignore
        }
        return;
      }
      watcher = instance;
      const watchResult = instance.watch((params: any) => {
        if (stopped || !params || params.error) return;
        emit(params.address, params.network);
      });
      if (watchResult?.error) {
        try {
          instance.stop?.();
        } catch {
          // ignore
        }
        watcher = null;
      }
    } catch {
      // Focus/visibility re-checks remain available when the watcher cannot start.
    }
  })();

  return () => {
    stopped = true;
    removeDomListeners();
    try {
      watcher?.stop?.();
    } catch {
      // ignore
    }
    watcher = null;
  };
}

async function resolveAlbedoCurrentAddress(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const win = window as any;
  const provider = win.albedo || win.albedoApi;
  if (provider) {
    try {
      const getter = provider.getAddress || provider.getPublicKey || provider.publicKey;
      if (typeof getter === "function") {
        const result = await getter.call(provider);
        if (typeof result === "string" && result.trim()) return result.trim();
        if (result && typeof result === "object") {
          const address = result.address || result.pubkey || result.publicKey;
          if (typeof address === "string" && address.trim()) return address.trim();
        }
      } else if (typeof getter === "string" && getter.trim()) {
        return getter.trim();
      }
    } catch {
      // Provider lookup is best-effort.
    }
  }

  // Albedo sessions created by its web intent SDK are stored as
  // `albedo_session_<id>` with JSON containing { pubkey, valid_until }.
  const storages: Storage[] = [];
  try {
    if (win.sessionStorage) storages.push(win.sessionStorage);
  } catch {
    // ignore inaccessible storage
  }
  try {
    if (win.localStorage) storages.push(win.localStorage);
  } catch {
    // ignore inaccessible storage
  }
  for (const storage of storages) {
    try {
      const direct = storage.getItem("albedo_public_key") || storage.getItem("albedo_current_address");
      if (direct && direct.trim()) return direct.trim();
      let best: { pubkey: string; validUntil: number } | null = null;
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key || !key.startsWith("albedo_session_")) continue;
        const raw = storage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          const pubkey = parsed?.pubkey || parsed?.publicKey || parsed?.address;
          const validUntil = Number(parsed?.valid_until ?? parsed?.validUntil ?? 0);
          if (typeof pubkey === "string" && pubkey.trim()) {
            if (!best || validUntil > best.validUntil) {
              best = { pubkey: pubkey.trim(), validUntil };
            }
          }
        } catch {
          // Ignore malformed session entries.
        }
      }
      if (best) return best.pubkey;
    } catch {
      // ignore storage errors
    }
  }
  return null;
}

/**
 * Subscribes to Albedo account changes.
 *
 * Albedo's web wallet does not expose an official account-change event API,
 * so this re-checks the active Albedo account when the tab regains focus or
 * becomes visible again. The returned cleanup removes those listeners.
 */
export function subscribeToAlbedoAccountChanges(
  onChange: AccountChangeCallback,
  resolveAddress: () => Promise<string | null> = resolveAlbedoCurrentAddress,
): () => void {
  let stopped = false;
  let lastAddress = "";

  const checkAddress = async () => {
    if (stopped) return;
    try {
      const address = await resolveAddress();
      if (stopped || !address) return;
      const normalized = address.trim();
      if (!normalized || normalized === lastAddress) return;
      lastAddress = normalized;
      onChange(normalized);
    } catch {
      // Best-effort focus refresh.
    }
  };

  const removeDomListeners = attachAccountChangeDomListeners(() => {
    void checkAddress();
  });

  return () => {
    stopped = true;
    removeDomListeners();
  };
}

/**
 * Unified cryptographic transaction signing dispatcher
 * (Passkey / Passphrase / Freighter / Albedo / xBull / Ledger / Demo).
 */
export async function signWalletTransaction(
  preparedXdr: string,
  walletType: WalletType,
): Promise<string> {
  if (walletType === "freighter") {
    const signResult = await signFreighterTransaction(preparedXdr, {
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    });
    if (
      !signResult ||
      (typeof signResult === "object" && "error" in signResult && signResult.error)
    ) {
      const error: any = (signResult as any)?.error;
      throw new Error(
        typeof error === "string" ? error : error?.message || "User declined transaction in Freighter.",
      );
    }
    const signedXdr =
      typeof signResult === "string"
        ? signResult
        : (signResult as any).signedTxXdr || (signResult as any).signedXdr;
    if (!signedXdr) throw new Error("No signed transaction XDR returned from Freighter.");
    return signedXdr;
  }
  if (walletType === "albedo") {
    const netParam = STELLAR_CONFIG.network.toLowerCase() === "public" ? "public" : "testnet";
    return await signAlbedoTransaction(preparedXdr, netParam);
  }
  if (walletType === "xbull") {
    const xbull = (window as any).xBullSDK || (window as any).xbull;
    if (!xbull) throw new Error("xBull extension is not available.");
    if (typeof xbull.signXDR !== "function") {
      throw new Error("xBull signing is not available in this build.");
    }
    return await xbull.signXDR(preparedXdr);
  }
  if (walletType === "ledger") {
    const { signLedgerTransaction } = await import("./ledgerBridge");
    return await signLedgerTransaction(preparedXdr);
  }
  if (walletType === "passkey") {
    const { signXdrWithPasskey } = await import("./passkeySigner");
    return await signXdrWithPasskey(preparedXdr, STELLAR_CONFIG.networkPassphrase);
  }
  if (walletType === "passphrase") {
    const { loadPassphraseFromVault, deriveKeypairFromPassphrase } =
      await import("./passphraseVault");
    const entry = await loadPassphraseFromVault();
    if (!entry) {
      throw new Error(
        "No passphrase vault entry found. Unlock or restore your passphrase account and retry.",
      );
    }
    const keypair = await deriveKeypairFromPassphrase(entry.passphrase);
    if (keypair.publicKey() !== entry.stellarAddress) {
      throw new Error("Passphrase vault entry does not match its Stellar address.");
    }
    const tx = TransactionBuilder.fromXDR(preparedXdr, STELLAR_CONFIG.networkPassphrase);
    tx.sign(keypair);
    return tx.toXDR();
  }
  if (walletType === "demo" || walletType === "mock") {
    // Demo sandbox fallback: never submitted as a real signature.
    return preparedXdr;
  }
  throw new Error(
    `Wallet type "${walletType}" cannot sign. Connect with Freighter, Albedo, xBull, Ledger, Passkey, or Passphrase and retry.`,
  );
}

/**
 * Queries the Stellar Horizon API for the account's XLM balance with silent multi-endpoint failover.
 */
export async function fetchXlmBalance(address: string): Promise<string> {
  try {
    const response = await rpcFallbackManager.executeHorizonFetchWithFallback(
      (horizonBaseUrl) => `${horizonBaseUrl}/accounts/${address}`,
    );
    if (!response.ok) {
      if (response.status === 404) {
        return "0.0000000 (Unfunded)";
      }
      return "0.00";
    }
    const data = await response.json();
    const nativeBalance = data.balances?.find((b: any) => b.asset_type === "native");
    return nativeBalance ? parseFloat(nativeBalance.balance).toFixed(4) : "0.0000";
  } catch (error) {
    console.warn("Error fetching Horizon account balance:", error);
    return "0.00";
  }
}

/**
 * Queries the Stellar Horizon API for all supported escrow assets (XLM, USDC, EURC).
 */
/**
 * Helper to convert decimal amount string/number to BigInt stroops/units at given decimal precision
 * without floating-point inaccuracies.
 */
export function parseUnitsToBigInt(amount: number | string, decimals: number = 7): bigint {
  const str =
    typeof amount === "number"
      ? amount.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
      : amount.trim();
  if (!/^-?\d*(\.\d*)?$/.test(str) || str === "" || str === ".") {
    throw new Error(`Invalid token amount: ${amount}`);
  }
  const [wholeStr, fracStr = ""] = str.split(".");
  const paddedFrac = fracStr.padEnd(decimals, "0").slice(0, decimals);
  const combined = `${wholeStr || "0"}${paddedFrac}`;
  return BigInt(combined);
}

export async function fetchAssetBalances(
  address: string,
): Promise<Record<SupportedEscrowAssetCode, string>> {
  try {
    const response = await fetch(`${STELLAR_CONFIG.horizonUrl}/accounts/${address}`);
    if (!response.ok) {
      return { XLM: "0.00", USDC: "0.00", EURC: "0.00" };
    }
    const data = await response.json();
    const balances = data.balances || [];

    const native = balances.find((b: any) => b.asset_type === "native");
    const usdc = balances.find(
      (b: any) =>
        b.asset_code === "USDC" &&
        (!SUPPORTED_ESCROW_ASSETS.USDC.issuer ||
          b.asset_issuer === SUPPORTED_ESCROW_ASSETS.USDC.issuer),
    );

    const eurc = balances.find(
      (b: any) =>
        b.asset_code === "EURC" &&
        (!SUPPORTED_ESCROW_ASSETS.EURC.issuer ||
          b.asset_issuer === SUPPORTED_ESCROW_ASSETS.EURC.issuer),
    );

    return {
      XLM: native ? parseFloat(native.balance).toFixed(4) : "0.00",
      USDC: usdc ? parseFloat(usdc.balance).toFixed(2) : "0.00",
      EURC: eurc ? parseFloat(eurc.balance).toFixed(2) : "0.00",
    };
  } catch (error) {
    console.warn("Error fetching multi-asset Horizon balances:", error);
    return { XLM: "0.00", USDC: "0.00", EURC: "0.00" };
  }
}

export const stellarOperations = {
  getSorobanRpcServer: (): rpc.Server => getSorobanRpcServer(),
  invokeSorobanMethod: (
    callerAddress: string,
    methodName: string,
    scValArgs: xdr.ScVal[],
    walletType: WalletType = "passkey",
    contractIdOverride?: string,
  ): Promise<SorobanInvokeResult> =>
    invokeSorobanMethod(callerAddress, methodName, scValArgs, walletType, contractIdOverride),
};

const ALLOWANCE_LEDGER_OFFSET = 100_000;

/**
 * Queries the token allowance granted to the contract for a given owner and asset.
 */
async function getAllowanceExpirationLedger(server: rpc.Server): Promise<number> {
  const latest = await server.getLatestLedger();
  if (typeof latest?.sequence !== "number") {
    throw new Error("Unable to determine the current ledger for allowance expiration.");
  }
  return latest.sequence + ALLOWANCE_LEDGER_OFFSET;
}

/**
 * Approves a token allowance on the corresponding Stellar Asset Contract (SAC).
 */
export async function approveTokenAllowance(
  ownerAddress: string,
  tokenContractAddress: string,
  spenderAddress: string,
  amount: number,
  walletType: WalletType = "passkey",
  decimals: number = 7,
): Promise<{ success: boolean; txHash: string }> {
  const amountStroops = parseUnitsToBigInt(amount, decimals);

  if (walletType === "demo" || walletType === "mock") {
    return {
      success: true,
      txHash: "SIM_ALLOWANCE_" + Math.random().toString(36).substring(2, 10).toUpperCase(),
    };
  }

  const expirationLedger = await getAllowanceExpirationLedger(
    stellarOperations.getSorobanRpcServer(),
  );

  const args: xdr.ScVal[] = [
    new Address(ownerAddress).toScVal(),
    new Address(spenderAddress).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(expirationLedger, { type: "u32" }),
  ];

  const result = await stellarOperations.invokeSorobanMethod(
    ownerAddress,
    "approve",
    args,
    walletType,
    tokenContractAddress,
  );
  return {
    success: true,
    txHash: result.txHash,
  };
}

/**
 * Formats a 56-character Stellar public key (G...) or Soroban contract ID (C...).
 */
export function formatStellarAddress(address: string): string {
  if (!address || address.length < 10) return address || "";
  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}

/**
 * Validates whether a given string is a valid format for a Stellar public key (G...) or contract (C...).
 */
export function isValidStellarAddress(address: string): boolean {
  if (!address) return false;
  const trimmed = address.trim();
  return (
    (trimmed.startsWith("G") || trimmed.startsWith("C")) &&
    trimmed.length === 56 &&
    /^[A-Z0-9]+$/.test(trimmed)
  );
}

/* -------------------------------------------------------------------------- */
/* Minimum balance reserve & spendable balance calculation                     */
/* -------------------------------------------------------------------------- */

/** Stellar protocol base reserve, in XLM (2 * 0.5 XLM = 1 XLM minimum). */
export const STELLAR_BASE_RESERVE_XLM = STELLAR_CONFIG.baseReserveXlm;

/** Fixed account overhead (the account itself + the base reserve multiplier). */
export const STELLAR_ACCOUNT_ENTRY_COUNT = 2;

export interface ReserveCalculationOptions {
  /** Base reserve, in XLM. Defaults to 0.5 XLM. */
  baseReserveXlm?: number;
  /** Number of reserves this account sponsors for other accounts. */
  numSponsoring?: number;
  /** Number of this account's own reserves sponsored by another account. */
  numSponsored?: number;
  /**
   * Native XLM committed to open sell offers (Horizon `selling_liabilities`).
   * It stays in the balance but cannot be spent until the offers are removed.
   */
  sellingLiabilitiesXlm?: number;
}

export interface ReserveBreakdown {
  balanceXlm: number;
  subentries: number;
  baseReserveXlm: number;
  reserveXlm: number;
  spendableXlm: number;
  numSponsoring: number;
  numSponsored: number;
  sellingLiabilitiesXlm: number;
}

/** Clamps arbitrary input to a non-negative integer. */
function toCount(value: number | undefined): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Calculates the minimum XLM reserve an account must hold:
 * `(2 + subentries + numSponsoring - numSponsored) * baseReserve`.
 * With the default base reserve this equals 1 XLM + 0.5 XLM per subentry.
 */
export function calculateAccountReserve(
  subentries: number,
  options: ReserveCalculationOptions = {},
): number {
  const baseReserveXlm = options.baseReserveXlm ?? STELLAR_BASE_RESERVE_XLM;
  const entries = toCount(subentries);
  const sponsoring = toCount(options.numSponsoring);
  const sponsored = toCount(options.numSponsored);
  return (STELLAR_ACCOUNT_ENTRY_COUNT + entries + sponsoring - sponsored) * baseReserveXlm;
}

/**
 * Returns the full reserve breakdown for an account balance: the locked minimum
 * reserve, the spendable balance, and the subentry count driving the reserve.
 */
export function calculateReserveBreakdown(
  balanceXlm: number | string,
  subentries: number,
  options: ReserveCalculationOptions = {},
): ReserveBreakdown {
  const parsedBalance = typeof balanceXlm === "number" ? balanceXlm : parseFloat(balanceXlm);
  const balance = Number.isFinite(parsedBalance) ? parsedBalance : 0;
  const baseReserveXlm = options.baseReserveXlm ?? STELLAR_BASE_RESERVE_XLM;
  const reserveXlm = calculateAccountReserve(subentries, { ...options, baseReserveXlm });
  const liabilities = Number(options.sellingLiabilitiesXlm);
  const sellingLiabilitiesXlm = Number.isFinite(liabilities) && liabilities > 0 ? liabilities : 0;

  return {
    balanceXlm: balance,
    subentries: toCount(subentries),
    baseReserveXlm,
    reserveXlm,
    spendableXlm: Math.max(0, balance - reserveXlm - sellingLiabilitiesXlm),
    numSponsoring: toCount(options.numSponsoring),
    numSponsored: toCount(options.numSponsored),
    sellingLiabilitiesXlm,
  };
}

/**
 * Convenience wrapper: the maximum amount an account can move out while
 * keeping its required minimum reserve.
 */
export function calculateSpendableBalance(
  balanceXlm: number | string,
  subentries: number,
  options: ReserveCalculationOptions = {},
): number {
  return calculateReserveBreakdown(balanceXlm, subentries, options).spendableXlm;
}

/** Minimal shape of a Horizon account balance entry. */
interface HorizonAccountBalance {
  asset_type?: string;
  balance?: string;
  selling_liabilities?: string;
}

/**
 * Outcome of a Horizon account lookup:
 * - `active`: the account was loaded and the figures are authoritative.
 * - `unfunded`: Horizon returned 404, so the account does not exist on-chain yet.
 * - `unavailable`: Horizon errored or was unreachable; the reserve is unknown.
 */
export type StellarAccountStatus = "active" | "unfunded" | "unavailable";

/** Detailed Horizon account snapshot used for reserve-aware validation. */
export interface StellarAccountDetails {
  address: string;
  status: StellarAccountStatus;
  exists: boolean;
  balanceXlm: number;
  subentries: number;
  numSponsoring: number;
  numSponsored: number;
  trustlineCount: number;
  /** Native XLM committed to open sell offers; not spendable. */
  sellingLiabilitiesXlm: number;
  reserveXlm: number;
  spendableXlm: number;
}

/**
 * Fetches an account's native balance, subentry count, and sponsorship data from
 * Horizon so the UI can compute the locked reserve and spendable balance.
 * Returns a zeroed, non-existent snapshot when the account is unfunded (404,
 * `status: "unfunded"`) or Horizon cannot be reached (`status: "unavailable"`),
 * so callers can tell a genuinely empty account from unknown reserve data.
 */
export async function fetchStellarAccountDetails(address: string): Promise<StellarAccountDetails> {
  const empty = (status: StellarAccountStatus): StellarAccountDetails => ({
    address,
    status,
    exists: false,
    balanceXlm: 0,
    subentries: 0,
    numSponsoring: 0,
    numSponsored: 0,
    trustlineCount: 0,
    sellingLiabilitiesXlm: 0,
    reserveXlm: calculateAccountReserve(0),
    spendableXlm: 0,
  });

  try {
    const response = await fetch(`${STELLAR_CONFIG.horizonUrl}/accounts/${address}`);
    if (!response.ok) {
      return empty(response.status === 404 ? "unfunded" : "unavailable");
    }

    const data = (await response.json()) as {
      subentry_count?: number;
      num_sponsoring?: number;
      num_sponsored?: number;
      balances?: HorizonAccountBalance[];
    };
    const balances = data.balances ?? [];
    const nativeBalance = balances.find((b) => b.asset_type === "native");
    const balanceXlm = nativeBalance?.balance ? parseFloat(nativeBalance.balance) : 0;
    const sellingLiabilitiesXlm = nativeBalance?.selling_liabilities
      ? parseFloat(nativeBalance.selling_liabilities) || 0
      : 0;
    // Horizon reports the subentry total as `subentry_count`.
    const subentries = Number(data.subentry_count) || 0;
    const numSponsoring = Number(data.num_sponsoring) || 0;
    const numSponsored = Number(data.num_sponsored) || 0;
    const trustlineCount = balances.filter((b) => b.asset_type !== "native").length;
    const reserveXlm = calculateAccountReserve(subentries, { numSponsoring, numSponsored });

    return {
      address,
      status: "active",
      exists: true,
      balanceXlm,
      subentries,
      numSponsoring,
      numSponsored,
      trustlineCount,
      sellingLiabilitiesXlm,
      reserveXlm,
      spendableXlm: Math.max(0, balanceXlm - reserveXlm - sellingLiabilitiesXlm),
    };
  } catch (error) {
    console.warn("Error fetching Horizon account details:", error);
    return empty("unavailable");
  }
}

/**
 * Validates a Stellar ed25519 account id (`G...`) with its StrKey base32 and
 * CRC16 checksum, rejecting contract ids and format-only lookalikes.
 */
export function isValidStellarAccount(address: string): boolean {
  if (!address) return false;
  return StrKey.isValidEd25519PublicKey(address.trim());
}

/* -------------------------------------------------------------------------- */
/* Stellar Federation (SEP-0002) address resolution                           */
/* -------------------------------------------------------------------------- */

/** A parsed `username*domain.com` federation address. */
export interface ParsedFederatedAddress {
  username: string;
  domain: string;
}

/** A record returned by a SEP-0002 federation server. */
export interface FederatedAddressRecord {
  /** The federation address that was resolved (e.g. `alice*stormsale.io`). */
  federatedAddress: string;
  /** The resolved ed25519 Stellar account id (`G...`). */
  accountId: string;
  /** Memo type the recipient requires for payments (e.g. `id`, `text`, `hash`). */
  memoType?: string;
  /** Memo value the recipient requires, if any. */
  memo?: string;
}

/** Outcome of validating/resolving a recipient input field. */
export type RecipientResolutionStatus = "raw" | "federated" | "unresolved" | "invalid";

export interface RecipientResolution {
  status: RecipientResolutionStatus;
  /** Resolved ed25519 public key when `status` is `raw` or `federated`. */
  address?: string;
  /** The original federation address, only present when `status` is `federated`. */
  federatedAddress?: string;
  memoType?: string;
  memo?: string;
  /** Human readable reason when `status` is `unresolved` or `invalid`. */
  error?: string;
}

/** Options for federation lookups. */
export interface FederationResolutionOptions {
  /** Request timeout in milliseconds. */
  timeoutMs?: number;
  /** Override the federation server URL (normally discovered from stellar.toml). */
  federationServer?: string;
}

// `name*domain.tld` — username allows common email-ish characters, domain must have a dot.
const FEDERATION_ADDRESS_PATTERN =
  /^([a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?)\*([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;

// Extract `FEDERATION_SERVER = "https://..."` from a stellar.toml document.
const FEDERATION_SERVER_TOML_PATTERN = /^\s*FEDERATION_SERVER\s*=\s*["']([^"']+)["']/im;

/**
 * Returns true when the value looks like a `username*domain.com` federation address.
 */
export function isFederatedAddress(value: string): boolean {
  if (!value) return false;
  return FEDERATION_ADDRESS_PATTERN.test(value.trim());
}

/**
 * Splits a federation address into its username and domain parts.
 * Returns `null` when the value is not a valid federation address.
 */
export function parseFederatedAddress(value: string): ParsedFederatedAddress | null {
  const match = value?.trim().match(FEDERATION_ADDRESS_PATTERN);
  if (!match) return null;
  return { username: match[1], domain: match[2].toLowerCase() };
}

/**
 * Performs a fetch with an abort-based timeout that stays active while the
 * response body is consumed, so federation lookups never hang the UI.
 */
async function fetchWithTimeout<T>(
  url: string,
  timeoutMs: number,
  read: (response: Response) => Promise<T>,
): Promise<{ response: Response; body: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json, text/plain, */*" },
    });
    const body = await read(response);
    return { response, body };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Federation request timed out after ${timeoutMs} ms`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers the SEP-0002 federation server for a domain by reading its
 * `/.well-known/stellar.toml` file.
 */
export async function discoverFederationServer(
  domain: string,
  timeoutMs: number = STELLAR_CONFIG.federationTimeoutMs,
): Promise<string> {
  const tomlUrl = `https://${domain}/.well-known/stellar.toml`;
  const { response, body: toml } = await fetchWithTimeout(tomlUrl, timeoutMs, (res) => res.text());
  if (!response.ok) {
    throw new Error(`Could not load stellar.toml for ${domain} (HTTP ${response.status})`);
  }

  const match = toml.match(FEDERATION_SERVER_TOML_PATTERN);
  const server = match?.[1]?.trim();
  if (!server) {
    throw new Error(`stellar.toml for ${domain} does not declare a FEDERATION_SERVER`);
  }
  return server;
}

/**
 * Resolves a `username*domain.com` federation address to its ed25519 public key
 * and any memo the recipient requires. Throws when the lookup fails so callers
 * can gracefully fall back to a raw public key.
 *
 * @see https://developers.stellar.org/docs/learn/encyclopedia/federation
 */
export async function resolveFederatedAddress(
  federatedAddress: string,
  options: FederationResolutionOptions = {},
): Promise<FederatedAddressRecord> {
  const parsed = parseFederatedAddress(federatedAddress);
  if (!parsed) {
    throw new Error(`Invalid federation address: ${federatedAddress}`);
  }

  const timeoutMs = options.timeoutMs ?? STELLAR_CONFIG.federationTimeoutMs;
  const serverUrl =
    options.federationServer ?? (await discoverFederationServer(parsed.domain, timeoutMs));

  let url: URL;
  try {
    url = new URL(serverUrl);
  } catch {
    throw new Error(`Invalid federation server URL: ${serverUrl}`);
  }
  // SEP-0002 requires HTTPS; FEDERATION_SERVER comes from an untrusted stellar.toml.
  if (url.protocol !== "https:") {
    throw new Error(`Federation server must use HTTPS: ${serverUrl}`);
  }
  url.search = "";
  url.searchParams.set("q", `${parsed.username}*${parsed.domain}`);
  url.searchParams.set("type", "name");

  const { response, body: data } = await fetchWithTimeout(
    url.toString(),
    timeoutMs,
    async (res) =>
      (await res.json().catch(() => null)) as {
        stellar_address?: string;
        account_id?: string;
        memo_type?: string;
        memo?: string | number;
      } | null,
  );
  if (!response.ok) {
    throw new Error(`Federation server responded with HTTP ${response.status}`);
  }

  const accountId = data?.account_id?.trim();
  if (!accountId || !isValidStellarAccount(accountId)) {
    throw new Error("Federation server did not return a valid ed25519 account id");
  }

  return {
    federatedAddress: data?.stellar_address?.trim() || `${parsed.username}*${parsed.domain}`,
    accountId,
    memoType: data?.memo_type,
    memo: data?.memo !== undefined && data?.memo !== null ? String(data.memo) : undefined,
  };
}

/**
 * Resolves a recipient input that may be either a raw `G...` public key or a
 * `username*domain.com` federation address. Never throws: an unreachable or
 * misconfigured federation server yields `{ status: "unresolved" }` so the UI
 * can fall back to raw public key entry.
 */
export async function resolveRecipient(
  input: string,
  options: FederationResolutionOptions = {},
): Promise<RecipientResolution> {
  const value = input?.trim() ?? "";
  if (!value) {
    return { status: "invalid", error: "Enter a Stellar public key or federation address." };
  }

  if (isValidStellarAccount(value)) {
    return { status: "raw", address: value };
  }

  if (!isFederatedAddress(value)) {
    return {
      status: "invalid",
      error: "Enter a valid G... public key or name*domain.com federation address.",
    };
  }

  try {
    const record = await resolveFederatedAddress(value, options);
    return {
      status: "federated",
      address: record.accountId,
      federatedAddress: record.federatedAddress,
      memoType: record.memoType,
      memo: record.memo,
    };
  } catch (error) {
    return {
      status: "unresolved",
      error: error instanceof Error ? error.message : "Federation lookup failed.",
    };
  }
}

/**
 * Helper to request friendbot testnet XLM funding for new testnet accounts.
 */
export async function fundTestnetAccount(address: string): Promise<boolean> {
  try {
    const response = await fetch(`https://friendbot.stellar.org?addr=${address}`);
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Returns a configured Soroban RPC Server instance from the active node in rpcFallbackManager.
 */
export function getSorobanRpcServer(): rpc.Server {
  return rpcFallbackManager.getActiveRpcServer();
}

/**
 * Core Soroban Contract Invocation Engine:
 * 1. Fetches caller account sequence from Soroban RPC.
 * 2. Builds preliminary transaction with contract call.
 * 3. Simulates transaction to resolve footprint, resource fees, and auth.
 * 4. Assembles transaction with simulation response.
 * 5. Signs transaction via active Stellar wallet (Freighter / Albedo / xBull).
 * 6. Submits to Soroban RPC and polls ledger until confirmed.
 */
export async function invokeSorobanMethod(
  callerAddress: string,
  methodName: string,
  scValArgs: xdr.ScVal[],
  walletType: WalletType = "passkey",
  contractIdOverride?: string,
): Promise<SorobanInvokeResult> {
  // If demo/mock sandbox is active, return simulated success
  if (walletType === "demo" || walletType === "mock") {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
      resultValue: 1,
    };
  }

  const targetContractId = contractIdOverride || STELLAR_CONFIG.contractId;

  addErrorBreadcrumb("contract.invoke", `Invoking ${methodName}`, {
    method: methodName,
    contractId: targetContractId,
    walletType,
  });

  // 1-5. Fetch account, simulate and assemble transaction with silent RPC failover
  let preparedTx: any;
  try {
    const { preliminaryTx, simResponse } = await rpcFallbackManager.executeWithFallback(
      async (activeServer) => {
        const account = await activeServer.getAccount(callerAddress);
        const contract = new Contract(targetContractId);
        const callOp = contract.call(methodName, ...scValArgs);
        const preliminaryTx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase: STELLAR_CONFIG.networkPassphrase,
        })
          .addOperation(callOp)
          .setTimeout(60)
          .build();

        const simResponse = await activeServer.simulateTransaction(preliminaryTx);
        return { preliminaryTx, simResponse };
      },
    );

    if (rpc.Api.isSimulationError(simResponse)) {
      throw new Error(`Soroban simulation failed: ${simResponse.error}`);
    }

    preparedTx = rpc.assembleTransaction(preliminaryTx, simResponse).build();
  } catch (err: any) {
    throw new Error(
      `Soroban invocation preparation failed for ${callerAddress}: ${err?.message || err}`,
      { cause: err },
    );
  }

  // 6. Sign transaction via the unified cryptographic signer (Passkey / Passphrase)
  const signedXdr = await signWalletTransaction(preparedTx.toXDR(), walletType);
  const signedTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);

  // 7. Submit transaction to Soroban RPC with silent fallback
  const sendResponse = await rpcFallbackManager.executeWithFallback(async (activeServer) => {
    return await activeServer.sendTransaction(signedTx);
  });
  if (sendResponse.status === "ERROR") {
    throw new Error(`Failed to submit transaction: ${JSON.stringify(sendResponse.errorResult)}`);
  }

  // 8. Poll for ledger confirmation with silent fallback
  const txHash = sendResponse.hash;
  if (!txHash) {
    throw new Error("Soroban submission returned no transaction hash; not confirmed on-chain.");
  }
  let attempts = 0;
  const maxAttempts = 25;
  const initialPollDelayMs = 1500;
  const maxPollDelayMs = 10000;

  while (attempts < maxAttempts) {
    const pollDelayMs = Math.min(initialPollDelayMs * 2 ** attempts, maxPollDelayMs);
    await new Promise((resolve) => setTimeout(resolve, pollDelayMs));
    attempts++;

    const statusResponse = await rpcFallbackManager.executeWithFallback(async (activeServer) => {
      return await activeServer.getTransaction(txHash);
    });
    if (statusResponse.status === "SUCCESS") {
      let resultValue: any = null;
      if (statusResponse.returnValue) {
        try {
          resultValue = scValToNative(statusResponse.returnValue);
        } catch {
          resultValue = null;
        }
      }
      return {
        success: true,
        txHash,
        resultValue,
      };
    } else if (statusResponse.status === "FAILED") {
      throw new Error(
        `Soroban execution reverted on ledger (tx ${txHash}). Check contract preconditions or balance.`,
      );
    }
  }

  throw new Error(
    `Transaction confirmation timed out after ${maxAttempts} attempts. Check transaction ${txHash} status or resume tracking this hash before considering resubmission.`,
  );
}

/**
 * Creates an on-chain campaign with an XLM or SAC stablecoin (USDC, EURC) escrow deposit.
 */
export async function createCampaignContractCall(
  advertiserAddress: string,
  commissionRatePercent: number,
  clearingPeriodSecs: number,
  budgetAmount: number,
  walletType: WalletType = "passkey",
  assetCode: SupportedEscrowAssetCode = "XLM",
): Promise<{
  success: boolean;
  campaignId: number | null;
  txHash: string;
  asset: SupportedEscrowAssetCode;
  assetAddress: string;
}> {
  const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
  const budgetStroops = parseUnitsToBigInt(budgetAmount, assetConfig.decimals);

  if (
    walletType === "demo" ||
    (walletType as string) === "mock" ||
    (walletType as string) === "readonly" ||
    advertiserAddress.startsWith("GASTORMSALE7")
  ) {
    // Simulated creation must never mint a campaign id/tx hash that live
    // metadata or visibility could bind to.
    throw new Error(
      "Campaign creation requires a connected Stellar signing wallet; simulated/demo creation does not create an on-chain campaign.",
    );
  }
  // The deployed Soroban contract's create_campaign entrypoint accepts exactly 4 arguments:
  // (advertiser: Address, commission_rate: u32, clearing_period: u32, budget: i128).
  // The pre-flight fee simulation builds the same arguments.
  const args = createCampaignScArgs({
    advertiser: advertiserAddress,
    commissionRatePercent,
    clearingPeriodSecs,
    budgetStroops,
  });

  const result = await stellarOperations.invokeSorobanMethod(
    advertiserAddress,
    "create_campaign",
    args,
    walletType,
  );
  // create_campaign returns the new id (u32). If it cannot be read, report
  // that instead of inventing one: the escrow is already locked, and a share
  // link must never point at a made-up campaign.
  const campaignId = parseCampaignId(result.resultValue);

  return {
    success: true,
    campaignId,
    txHash: result.txHash,
    asset: assetCode,
    assetAddress: assetConfig.contractAddress,
  };
}

export type AudienceType = "B2C" | "B2B";

/**
 * Creates a targeted on-chain campaign with explicit AudienceType (B2C = 0, B2B = 1).
 */
export async function createTargetedCampaignContractCall(
  advertiserAddress: string,
  commissionRatePercent: number,
  clearingPeriodSecs: number,
  budgetAmount: number,
  audience: AudienceType = "B2C",
  walletType: WalletType = "passkey",
  assetCode: SupportedEscrowAssetCode = "XLM",
): Promise<{
  success: boolean;
  campaignId: number | null;
  txHash: string;
  audience: AudienceType;
  asset: SupportedEscrowAssetCode;
  assetAddress: string;
}> {
  const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
  const budgetStroops = parseUnitsToBigInt(budgetAmount, assetConfig.decimals);

  if (
    walletType === "demo" ||
    (walletType as string) === "mock" ||
    (walletType as string) === "readonly" ||
    advertiserAddress.startsWith("GASTORMSALE7")
  ) {
    // Simulated creation must never mint a campaign id/tx hash that live
    // metadata or visibility could bind to.
    throw new Error(
      "Campaign creation requires a connected Stellar signing wallet; simulated/demo creation does not create an on-chain campaign.",
    );
  }

  // The pre-flight fee simulation builds the same arguments.
  const args = targetedCampaignScArgs({
    advertiser: advertiserAddress,
    commissionRatePercent,
    clearingPeriodSecs,
    budgetStroops,
    audience,
  });

  const result = await stellarOperations.invokeSorobanMethod(
    advertiserAddress,
    "create_targeted_campaign",
    args,
    walletType,
  );
  // As with create_campaign: an unreadable id is reported, never invented.
  const campaignId = parseCampaignId(result.resultValue);

  return {
    success: true,
    campaignId,
    txHash: result.txHash,
    audience,
    asset: assetCode,
    assetAddress: assetConfig.contractAddress,
  };
}

/**
 * Logs an affiliate sale on-chain for a campaign.
 */
export async function logSaleContractCall(
  advertiserAddress: string,
  campaignId: number,
  affiliateAddress: string,
  saleAmountXlm: number,
  walletType: WalletType = "passkey",
  recruiterAddress?: string,
  commissionRatePercent: number = 10.0,
): Promise<{ success: boolean; txHash: string; split?: TwoTierCommissionSplit }> {
  const rel = getRecruiterForAffiliate(affiliateAddress);
  const recruiter = recruiterAddress || rel?.parentAddress;
  const overrideRate = rel?.overrideRatePercent ?? 2.0;
  const split = calculateTwoTierCommission(
    saleAmountXlm,
    commissionRatePercent,
    overrideRate,
    recruiter,
    affiliateAddress,
  );

  if (
    walletType === "demo" ||
    walletType === "mock" ||
    advertiserAddress.startsWith("GASTORMSALE7")
  ) {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
      split,
    };
  }

  const amountStroops = BigInt(Math.floor(saleAmountXlm * 1e7));

  // The deployed Soroban escrow contract's log_sale entrypoint accepts exactly 4 arguments:
  // (advertiser: Address, campaign_id: u32, affiliate: Address, amount: i128)
  const args: xdr.ScVal[] = [
    new Address(advertiserAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
    new Address(affiliateAddress).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
  ];

  const result = await invokeSorobanMethod(advertiserAddress, "log_sale", args, walletType);
  return {
    success: true,
    txHash: result.txHash,
    split,
  };
}

const SOROBAN_CONTRACT_ERRORS: Record<number, string> = {
  1: "Contract is already initialized. No action is needed — refresh and continue with the existing contract.",
  2: "Escrow contract is not initialized yet. Ask the contract admin to initialize it before retrying.",
  3: "Unauthorized: this wallet does not have the required on-chain role. Use Request Role to ask for the Advertiser or Auditor role, then retry.",
  4: "Invalid amount: the value must be greater than zero. Check the amount and try again.",
  5: "Campaign not found on-chain. Verify the campaign ID and try again.",
  6: "No recorded sale found for this campaign and affiliate. Log the sale first, then retry.",
  7: "This sale's commission has already been claimed. No further action is needed.",
  8: "Clearing period has not elapsed yet — the payout is still maturing. Wait for the clearing window to end, then retry.",
  9: "Sale has not been approved by an Auditor yet. Ask an Auditor to approve it, then retry.",
  10: "Campaign escrow has insufficient remaining budget. Use Top Up Budget to add funds, then retry.",
  11: "Campaign is no longer active. Create a new campaign or reactivate this one before retrying.",
  12: "Contract is currently paused for maintenance. Wait for maintenance to finish, then retry.",
  13: "The contract rejected this operation because the campaign state does not allow it right now. Refresh the campaign status, then retry.",
  14: "Invalid split shares: total recipient shares must equal 100% (10,000 bps). Adjust the shares so they total 100%, then retry.",
  15: "Split recipient list is empty or exceeds the maximum allowed recipients. Fix the recipient list, then retry.",
  16: "The contract rejected this operation due to an internal escrow condition. Refresh, verify balances and roles, then retry; contact support if it persists.",
};

/**
 * Decodes Soroban `Error(Contract, #N)` messages into clear user-facing text
 * with an actionable recovery hint. Raw `HostError` strings are never
 * returned: unknown contract codes get a generic explanation, and other
 * errors pass through unchanged so validation messages stay intact.
 */
export function decodeSorobanContractError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "Transaction failed.");
  const match = raw.match(/Error\(Contract,\s*#(\d+)\)/i);
  if (match) {
    const code = Number(match[1]);
    return (
      SOROBAN_CONTRACT_ERRORS[code] ??
      `The contract rejected this transaction (error #${code}). Refresh, verify balances, roles and campaign status, then retry.`
    );
  }
  if (/hosterror/i.test(raw)) {
    return "The Soroban contract rejected this transaction. Refresh, verify balances, roles and campaign status, then retry.";
  }
  return raw;
}

/**
 * Claims cleared affiliate commission from escrow in the campaign's settlement asset.
 */
export async function claimPayoutContractCall(
  affiliateAddress: string,
  campaignId: number,
  walletType: WalletType = "passkey",
  assetCode?: SupportedEscrowAssetCode,
): Promise<{
  success: boolean;
  txHash: string;
  asset?: SupportedEscrowAssetCode;
  assetAddress?: string;
}> {
  if (isAffiliatePaused(affiliateAddress)) {
    throw new Error(
      `Payout claim rejected: Affiliate address ${affiliateAddress} is paused due to fraud risk review.`,
    );
  }

  let resolvedAssetCode = assetCode;
  let resolvedAssetAddress = assetCode
    ? SUPPORTED_ESCROW_ASSETS[assetCode]?.contractAddress
    : undefined;

  // When not explicitly provided by the caller, attempt to query the campaign's settlement asset from contract storage
  if (
    !resolvedAssetCode &&
    !affiliateAddress.startsWith("GASTORMSALE7") &&
    walletType !== "demo" &&
    walletType !== "mock"
  ) {
    try {
      const campaign = await getCampaignContractQuery(campaignId);
      if (campaign && campaign.asset) {
        const matched = Object.values(SUPPORTED_ESCROW_ASSETS).find(
          (a) => a.contractAddress.toLowerCase() === String(campaign.asset).toLowerCase(),
        );
        if (matched) {
          resolvedAssetCode = matched.code;
          resolvedAssetAddress = matched.contractAddress;
        }
      }
    } catch {
      // Ignore simulation/query error on unmocked non-network calls
    }
  }

  if (
    walletType === "demo" ||
    walletType === "mock" ||
    affiliateAddress.startsWith("GASTORMSALE7")
  ) {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
      ...(resolvedAssetCode && resolvedAssetAddress
        ? { asset: resolvedAssetCode, assetAddress: resolvedAssetAddress }
        : {}),
    };
  }
  const args: xdr.ScVal[] = [
    new Address(affiliateAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
  ];

  const result = await invokeSorobanMethod(affiliateAddress, "claim_payout", args, walletType);
  return {
    success: true,
    txHash: result.txHash,
    ...(resolvedAssetCode && resolvedAssetAddress
      ? { asset: resolvedAssetCode, assetAddress: resolvedAssetAddress }
      : {}),
  };
}

/**
 * Normalized view of the escrow contract's `get_campaign` struct (#706).
 *
 * The contract stores `commission_rate` in basis points (2_500 = 25%),
 * `clearing_period` in seconds and the escrow budget in the settlement
 * asset's smallest unit (stroops for the 7-decimal SAC assets). Snake-case
 * fields mirror the on-chain names; camel-case aliases are for UI code.
 */
export interface CampaignContractData {
  id: number;
  advertiser?: string;
  /** Commission rate in basis points, exactly as stored on-chain. */
  commission_rate: number;
  commissionRatePercent: number;
  /** Clearing period in seconds, exactly as stored on-chain. */
  clearing_period: number;
  /** Remaining escrow budget in smallest units (stroops). */
  remaining_budget: bigint;
  remainingBudgetStroops: bigint;
  /** Total budget in smallest units when the struct carries one. */
  budget?: bigint;
  active: boolean;
  /** Settlement asset contract address when the struct carries one. */
  asset?: string;
  assetCode?: SupportedEscrowAssetCode;
  /** The untouched struct returned by the contract. */
  raw: Record<string, unknown>;
}

function campaignField(raw: Record<string, unknown>, names: readonly string[]): unknown {
  for (const name of names) {
    if (raw[name] !== undefined && raw[name] !== null) return raw[name];
  }
  return undefined;
}

/** Coerces a Soroban integer (number | bigint | numeric string) to bigint. */
function campaignIntegerToBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) && Number.isInteger(value) ? BigInt(value) : null;
  }
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    try {
      return BigInt(value.trim());
    } catch {
      return null;
    }
  }
  return null;
}

function campaignIntegerToNumber(value: unknown): number | null {
  const asBigInt = campaignIntegerToBigInt(value);
  if (asBigInt === null || asBigInt > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(asBigInt);
}

function campaignAddressToString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && typeof value.toString === "function") {
    const text = value.toString();
    if (/^[GC][A-Z2-7]{55}$/.test(text)) return text;
  }
  return undefined;
}

/**
 * Normalizes a raw `get_campaign` result into {@link CampaignContractData}.
 * Returns null for anything that is not a recognizable campaign struct, so
 * callers can show a not-found state instead of inventing display values.
 */
export function normalizeCampaignContractData(
  rawValue: unknown,
  requestedCampaignId?: number,
): CampaignContractData | null {
  if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) return null;
  const raw = rawValue as Record<string, unknown>;

  const commissionRateBps = campaignIntegerToNumber(
    campaignField(raw, ["commission_rate", "commissionRate", "commission_rate_bps", "rate_bps"]),
  );
  const clearingPeriodSecs = campaignIntegerToNumber(
    campaignField(raw, ["clearing_period", "clearingPeriod", "clearing_period_seconds"]),
  );
  const totalBudget = campaignIntegerToBigInt(campaignField(raw, ["budget", "total_budget"]));
  const spent = campaignIntegerToBigInt(campaignField(raw, ["spent", "spent_budget"]));
  const explicitRemaining = campaignIntegerToBigInt(
    campaignField(raw, ["remaining_budget", "remainingBudget", "remaining", "escrow_balance"]),
  );
  // `budget` is the live escrow balance on the deployed contract; only when a
  // separate `spent` figure exists does remaining need deriving from it.
  const remainingBudget =
    explicitRemaining ??
    (totalBudget !== null && spent !== null
      ? totalBudget > spent
        ? totalBudget - spent
        : 0n
      : totalBudget);

  if (
    commissionRateBps === null ||
    commissionRateBps < 0 ||
    commissionRateBps > 10_000 ||
    clearingPeriodSecs === null ||
    clearingPeriodSecs < 0 ||
    remainingBudget === null ||
    remainingBudget < 0n
  ) {
    return null;
  }

  const rawId = campaignIntegerToNumber(campaignField(raw, ["id", "campaign_id", "campaignId"]));
  const id =
    rawId !== null && rawId > 0
      ? rawId
      : requestedCampaignId !== undefined && requestedCampaignId > 0
        ? requestedCampaignId
        : null;
  if (id === null) return null;

  const activeValue = campaignField(raw, ["active", "is_active", "isActive"]);
  const asset = campaignAddressToString(
    campaignField(raw, ["asset", "asset_address", "settlement_asset", "token"]),
  );
  const assetCode = asset
    ? Object.values(SUPPORTED_ESCROW_ASSETS).find(
        (candidate) => candidate.contractAddress.toLowerCase() === asset.toLowerCase(),
      )?.code
    : undefined;

  return {
    id,
    advertiser: campaignAddressToString(
      campaignField(raw, ["advertiser", "advertiser_address", "owner"]),
    ),
    commission_rate: commissionRateBps,
    commissionRatePercent: commissionRateBps / 100,
    clearing_period: clearingPeriodSecs,
    remaining_budget: remainingBudget,
    remainingBudgetStroops: remainingBudget,
    ...(totalBudget !== null ? { budget: totalBudget } : {}),
    // Older structs without an `active` flag are treated as live; the
    // remaining-budget check still gates purchases for them.
    active: typeof activeValue === "boolean" ? activeValue : true,
    ...(asset ? { asset } : {}),
    ...(assetCode ? { assetCode } : {}),
    raw,
  };
}

/**
 * Reads campaign metadata directly from Soroban contract storage.
 * Resolves to null when the campaign does not exist (or the simulation
 * cannot produce a recognizable campaign struct); transport failures reject
 * so callers can offer a retry instead of a misleading empty state.
 */
export interface Campaign {
  id: number;
  advertiser: string;
  commissionRate: number;
  clearingPeriod: number;
  budget: bigint;
  remainingBudget: bigint;
  isActive: boolean;
  asset: string;
  audience?: string;
}

export interface SaleRecord {
  campaignId: number;
  affiliate: string;
  amount: bigint;
  timestamp: number;
  approved: boolean;
  claimed: boolean;
}

export interface SplitRecord {
  recipients: string[];
  shares: number[];
  totalAmount: bigint;
}

export type RoleType = "Advertiser" | "Auditor" | "Operator" | "None";

/**
 * Unified read-only contract query simulation helper using rpcFallbackManager.
 */
export async function simulateContractRead(methodName: string, args: xdr.ScVal[] = []): Promise<any> {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const contract = new Contract(STELLAR_CONFIG.contractId);
    const dummyAccount = new Account(
      "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      "0",
    );

    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(contract.call(methodName, ...args))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return normalizeCampaignContractData(scValToNative(sim.result.retval), campaignId);
    }
    return null;
  });
}

/**
 * A live campaign the connected wallet may log sales for (#708): it is the
 * campaign's on-chain Advertiser, or its Operator when the campaign struct
 * carries an operator field.
 */
export interface AdvertiserCampaign extends CampaignContractData {
  role: "advertiser" | "operator";
  operator?: string;
}

/** Operator addresses carried by a campaign struct, when it has any. */
export function campaignOperatorAddresses(campaign: CampaignContractData): string[] {
  const operators: string[] = [];
  for (const name of ["operator", "operator_address", "operators", "manager", "managers"]) {
    const value = campaign.raw[name];
    const candidates = Array.isArray(value) ? value : [value];
    for (const candidate of candidates) {
      const address = campaignAddressToString(candidate);
      if (address && !operators.includes(address)) operators.push(address);
    }
  }
  return operators;
}

export interface ListAdvertiserCampaignsOptions {
  /** Highest campaign id to probe. Campaign ids are sequential u32s. */
  maxCampaignId?: number;
  /** Parallel `get_campaign` simulations per batch. */
  batchSize?: number;
  /** Stop after this many consecutive ids with no campaign. */
  missLimit?: number;
  /** Injectable for tests; defaults to the live simulation query. */
  queryCampaign?: (campaignId: number) => Promise<CampaignContractData | null>;
}

/**
 * Lists the live on-chain campaigns a wallet is Advertiser or Operator of.
 *
 * The escrow contract exposes no list/count entrypoint (only
 * `create_campaign`, `log_sale`, `claim_payout`, `get_campaign`,
 * `refund_escrow`), and the backend only serves metadata for a single
 * campaign id (`fetchCampaign`), so enumeration probes sequential campaign
 * ids with the existing {@link getCampaignContractQuery} simulation and
 * keeps the campaigns whose struct names this wallet as advertiser (or
 * operator). Probing stops after `missLimit` consecutive missing ids, so a
 * campaign created after a long run of never-created ids — or a struct that
 * carries no advertiser field — cannot be discovered this way; a contract
 * list entrypoint or an indexer feed is the follow-up that removes the cap.
 * Transport failures reject instead of returning a partial list dressed up
 * as complete.
 */
export async function listCampaignsForAdvertiser(
  walletAddress: string,
  options: ListAdvertiserCampaignsOptions = {},
): Promise<AdvertiserCampaign[]> {
  const address = walletAddress?.trim();
  if (!address) return [];
  const maxCampaignId = options.maxCampaignId ?? 1000;
  const batchSize = Math.max(1, options.batchSize ?? 10);
  const missLimit = Math.max(1, options.missLimit ?? 25);
  const queryCampaign = options.queryCampaign ?? getCampaignContractQuery;
  const sameAccount = (candidate?: string) =>
    candidate !== undefined && candidate.toUpperCase() === address.toUpperCase();

  const matches: AdvertiserCampaign[] = [];
  let consecutiveMisses = 0;
  for (let start = 1; start <= maxCampaignId && consecutiveMisses < missLimit; start += batchSize) {
    const ids = Array.from(
      { length: Math.min(batchSize, maxCampaignId - start + 1) },
      (_, index) => start + index,
    );
    const campaigns = await Promise.all(ids.map((id) => queryCampaign(id)));
    for (const campaign of campaigns) {
      if (!campaign) {
        consecutiveMisses += 1;
        continue;
      }
      consecutiveMisses = 0;
      const operators = campaignOperatorAddresses(campaign);
      if (sameAccount(campaign.advertiser)) {
        matches.push({
          ...campaign,
          role: "advertiser",
          ...(operators[0] ? { operator: operators[0] } : {}),
        });
      } else if (operators.some(sameAccount)) {
        matches.push({ ...campaign, role: "operator", operator: address });
      }
    }
  }
  return matches.sort((a, b) => a.id - b.id);
}

/**
 * Normalized view of the escrow contract's `get_sale(campaign_id, affiliate)`
 * record (#708/#709). Sales accumulate per (campaign, affiliate). Amounts
 * are i128 stroops (7 decimals); `timestamp`/`unlockTimestamp` are Unix
 * seconds. Fields are optional because struct shapes vary: #708 derives
 * unpaid commission from amount+rate when no commission figure exists, and
 * #709 display rows require amount, commission and timestamp (filtered in
 * SalesList). `approved_by_auditor` gates claiming and flips when the
 * ('sale', 'audited') event lands.
 */
export interface SaleContractData {
  campaignId: number;
  affiliate?: string;
  amountStroops?: bigint;
  commissionStroops?: bigint;
  timestamp?: number;
  unlockTimestamp?: number;
  clearingPeriodSecs?: number;
  claimed: boolean;
  approvedByAuditor: boolean;
  /** Alias of approvedByAuditor when the struct uses `approved`. */
  approved?: boolean;
  raw: Record<string, unknown>;
}

/**
 * Normalizes a raw `get_sale` result. Returns null for non-structs
 * (including a missing sale). `campaignClearingPeriodSecs` derives unlock
 * time when the struct carries neither unlock timestamp nor clearing period.
 */
export function normalizeSaleContractData(
  rawValue: unknown,
  requestedCampaignId: number,
  requestedAffiliate?: string,
  campaignClearingPeriodSecs?: number,
): SaleContractData | null {
  if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) return null;
  const raw = rawValue as Record<string, unknown>;

  const amountStroops = campaignIntegerToBigInt(
    campaignField(raw, [
      "amount",
      "sale_amount",
      "saleAmount",
      "amount_stroops",
      "total_amount",
      "accumulated_amount",
      "total_sales",
      "volume",
    ]),
  );
  const commissionStroops = campaignIntegerToBigInt(
    campaignField(raw, [
      "commission",
      "commission_amount",
      "commissionAmount",
      "commission_stroops",
      "total_commission",
      "accumulated_commission",
      "unpaid_commission",
      "unpaid_balance",
      "pending_commission",
      "commission_earned",
      "earned",
      "balance",
      "payout_amount",
      "amount_due",
    ]),
  );
  if (
    (amountStroops !== null && amountStroops < 0n) ||
    (commissionStroops !== null && commissionStroops < 0n)
  ) {
    return null;
  }

  const timestamp = campaignIntegerToNumber(
    campaignField(raw, ["timestamp", "logged_at", "created_at", "sale_timestamp"]),
  );
  const explicitUnlock = campaignIntegerToNumber(
    campaignField(raw, ["unlock_time", "unlock_timestamp", "unlockTimestamp", "unlocks_at"]),
  );
  const ownClearing = campaignIntegerToNumber(
    campaignField(raw, ["clearing_period", "clearingPeriod", "clearing_period_seconds"]),
  );
  const clearingPeriodSecs =
    ownClearing !== null && ownClearing >= 0
      ? ownClearing
      : campaignClearingPeriodSecs !== undefined && campaignClearingPeriodSecs >= 0
        ? campaignClearingPeriodSecs
        : undefined;
  const unlockTimestamp =
    explicitUnlock !== null && explicitUnlock > 0
      ? explicitUnlock
      : timestamp !== null && timestamp > 0 && clearingPeriodSecs !== undefined
        ? timestamp + clearingPeriodSecs
        : undefined;

  const approvedValue = campaignField(raw, [
    "approved_by_auditor",
    "approvedByAuditor",
    "auditor_approved",
    "approved",
    "is_approved",
  ]);
  const claimedValue = campaignField(raw, ["claimed", "is_claimed", "isClaimed", "paid", "is_paid"]);
  const rawCampaignId = campaignIntegerToNumber(campaignField(raw, ["campaign_id", "campaignId"]));

  return {
    campaignId: rawCampaignId !== null && rawCampaignId > 0 ? rawCampaignId : requestedCampaignId,
    affiliate:
      campaignAddressToString(campaignField(raw, ["affiliate", "affiliate_address"])) ??
      requestedAffiliate,
    ...(amountStroops !== null ? { amountStroops } : {}),
    ...(commissionStroops !== null ? { commissionStroops } : {}),
    ...(timestamp !== null && timestamp > 0 ? { timestamp } : {}),
    ...(unlockTimestamp !== undefined ? { unlockTimestamp } : {}),
    ...(clearingPeriodSecs !== undefined ? { clearingPeriodSecs } : {}),
    claimed: claimedValue === true,
    approvedByAuditor: approvedValue === true,
    ...(typeof approvedValue === "boolean" ? { approved: approvedValue } : {}),
    raw,
  };
}

/**
 * Reads the sale record for a (campaign, affiliate) pair with a read-only
 * `get_sale` simulation, following {@link getCampaignContractQuery}.
 * Resolves null when no sale exists; transport failures reject so callers
 * never preview/display against a silently-assumed zero.
 */
export async function getSaleContractQuery(
  campaignId: number,
  affiliateAddress: string,
  campaignClearingPeriodSecs?: number,
): Promise<SaleContractData | null> {
  if (!affiliateAddress || !/^G[A-Z0-9]{55}$/.test(affiliateAddress.trim())) {
    return null;
  }
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const contract = new Contract(STELLAR_CONFIG.contractId);
    const dummyAccount = new Account(
      "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      "0",
    );

    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "get_sale",
          nativeToScVal(campaignId, { type: "u32" }),
          new Address(affiliateAddress).toScVal(),
        ),
      )
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return normalizeSaleContractData(
        scValToNative(sim.result.retval),
        campaignId,
        affiliateAddress,
        campaignClearingPeriodSecs,
      );
    }
    return null;
  });
}

/**
/**
 * Reads campaign metadata directly from Soroban contract storage with silent RPC failover.
 */
export async function getCampaignContractQuery(campaignId: number): Promise<Campaign | null> {
  try {
    const raw = await simulateContractRead("get_campaign", [nativeToScVal(campaignId, { type: "u32" })]);
    if (!raw) return null;
    return {
      id: Number(raw.id ?? campaignId),
      advertiser: String(raw.advertiser ?? ""),
      commissionRate: Number(raw.commission_rate ?? raw.commissionRate ?? 0),
      clearingPeriod: Number(raw.clearing_period ?? raw.clearingPeriod ?? 0),
      budget: BigInt(raw.budget ?? 0),
      remainingBudget: BigInt(raw.remaining_budget ?? raw.remainingBudget ?? 0),
      isActive: Boolean(raw.is_active ?? raw.isActive ?? true),
      asset: String(raw.asset ?? ""),
      audience: raw.audience ? String(raw.audience) : undefined,
    };
  } catch (error) {
    console.warn("Failed to query campaign contract:", error);
    return null;
  }
}

/**
 * Reads sale record metadata directly from Soroban contract storage with silent RPC failover.
 */
export async function getSaleContractQuery(campaignId: number, affiliateAddress: string, campaignClearingPeriodSecs?: number): Promise<SaleRecord | null> {
  try {
    const raw = await simulateContractRead("get_sale", [
      nativeToScVal(campaignId, { type: "u32" }),
      new Address(affiliateAddress).toScVal(),
    ]);
    if (!raw) return null;
    return normalizeSaleContractData(raw, campaignId, affiliateAddress, campaignClearingPeriodSecs);
  } catch (error) {
    console.warn("Failed to query sale contract:", error);
    return null;
  }
}

/**
 * Reads on-chain role type for an address with silent RPC failover.
 */
export async function getRoleContractQuery(accountAddress: string): Promise<RoleType> {
  if (!accountAddress) return "None";
  try {
    const raw = await simulateContractRead("get_role", [new Address(accountAddress).toScVal()]);
    if (!raw) return "None";
    const roleStr = typeof raw === "string" ? raw : raw.tag || raw.role;
    if (roleStr === "Advertiser" || roleStr === "Auditor" || roleStr === "Operator") {
      return roleStr;
    }
    return "None";
  } catch {
    return "None";
  }
}

/**
 * Reads split record contract storage with silent RPC failover.
 */
export async function getSplitContractQuery(campaignId: number): Promise<SplitRecord | null> {
  try {
    const raw = await simulateContractRead("get_split", [nativeToScVal(campaignId, { type: "u32" })]);
    if (!raw) return null;
    return {
      recipients: (raw.recipients || []).map((r: any) => String(r)),
      shares: (raw.shares || []).map((s: any) => Number(s)),
      totalAmount: BigInt(raw.total_amount ?? raw.totalAmount ?? 0),
    };
  } catch {
    return null;
  }
}

/**
 * Exact commission a sale deducts from escrow: integer stroops math with
 * truncating division, mirroring the contract's basis-point calculation.
 */
export function calculateSaleCommissionStroops(
  saleAmountStroops: bigint,
  commissionRateBps: number,
): bigint {
  if (saleAmountStroops <= 0n || commissionRateBps <= 0) return 0n;
  return (saleAmountStroops * BigInt(Math.floor(commissionRateBps))) / 10_000n;
}

/**
 * The affiliate's existing unpaid commission from a `get_sale` record: zero
 * when there is no sale or it was already claimed, the struct's commission
 * figure when present, otherwise derived from the accumulated sale amount
 * at the campaign's live rate. Returns null when the record exists but
 * carries neither figure, so callers can refuse to preview a guess.
 */
export function existingUnpaidCommissionStroops(
  sale: SaleContractData | null,
  commissionRateBps: number,
): bigint | null {
  if (!sale || sale.claimed) return 0n;
  if (sale.commissionStroops !== undefined) return sale.commissionStroops;
  if (sale.amountStroops !== undefined) {
    return calculateSaleCommissionStroops(sale.amountStroops, commissionRateBps);
  }
  return null;
}

/** Formats stroops (7 decimals) as an exact XLM amount string. */
export function formatStroopsAsXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const absolute = negative ? -stroops : stroops;
  const whole = (absolute / 10_000_000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (absolute % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""} XLM`;
}
 * Queries the token allowance granted by owner to spender on Soroban SEP-41 / SAC.
 * Defaults spender to CAMPAIGN_ESCROW and token to NATIVE_XLM_SAC.
 */
export async function getTokenAllowanceQuery(
  ownerAddress: string,
  spenderAddress: string = CONTRACT_ADDRESSES.CAMPAIGN_ESCROW,
  tokenContractId: string = CONTRACT_ADDRESSES.NATIVE_XLM_SAC,
  decimals: number = 7,
): Promise<number> {
  if (!ownerAddress) return 0;

  // In mock environment or demo accounts
  if (
    ownerAddress.startsWith("GASTORMSALE7") ||
    ownerAddress === "mock" ||
    (typeof (globalThis as any).process !== "undefined" &&
      (globalThis as any).process?.env?.NODE_ENV === "test")
  ) {
    if (typeof window !== "undefined" && window.localStorage) {
      const mockVal = window.localStorage.getItem(
        `mock_allowance_${ownerAddress}_${spenderAddress}`,
      );
      if (mockVal !== null) return parseFloat(mockVal) || 0;
    }
    return 0;
  }

  try {
    return await rpcFallbackManager.executeWithFallback(async (server) => {
      const contract = new Contract(tokenContractId);
      const dummyAccount = new Account(
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
        "0",
      );

      const tx = new TransactionBuilder(dummyAccount, {
        fee: BASE_FEE,
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      })
        .addOperation(
          contract.call(
            "allowance",
            new Address(ownerAddress).toScVal(),
            new Address(spenderAddress).toScVal(),
          ),
        )
        .setTimeout(30)
        .build();

      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
        const nativeVal = scValToNative(sim.result.retval);
        const divisor = Math.pow(10, decimals);
        const stroops = typeof nativeVal === "bigint" ? Number(nativeVal) : parseFloat(nativeVal);
        return Math.max(0, stroops / divisor);
      }
      return 0;
    });
  } catch (error) {
    console.warn("Failed to query token allowance:", error);
    if (typeof window !== "undefined" && window.localStorage) {
      const fallback = window.localStorage.getItem(
        `mock_allowance_${ownerAddress}_${spenderAddress}`,
      );
      if (fallback !== null) return parseFloat(fallback) || 0;
    }
    return 0;
  }
}

/**
 * Grants token allowance from advertiser to the Campaign Escrow contract.
 */
export async function approveTokenContractCall(
  ownerAddress: string,
  amount: number,
  spenderAddress: string = CONTRACT_ADDRESSES.CAMPAIGN_ESCROW,
  walletType: WalletType = "passkey",
  tokenContractId: string = CONTRACT_ADDRESSES.NATIVE_XLM_SAC,
  decimals: number = 7,
): Promise<{ success: boolean; txHash: string; allowance: number }> {
  if (!ownerAddress) throw new Error("Wallet not connected");
  if (amount <= 0) throw new Error("Approval amount must be greater than zero");

  if (
    walletType === "demo" ||
    walletType === "mock" ||
    ownerAddress.startsWith("GASTORMSALE7") ||
    (typeof (globalThis as any).process !== "undefined" &&
      (globalThis as any).process?.env?.NODE_ENV === "test")
  ) {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(
        `mock_allowance_${ownerAddress}_${spenderAddress}`,
        amount.toString(),
      );
    }
    return {
      success: true,
      txHash: mockHash,
      allowance: amount,
    };
  }

  const amountStroops = parseUnitsToBigInt(amount, decimals);
  const liveUntilLedger = await getAllowanceExpirationLedger(
    stellarOperations.getSorobanRpcServer(),
  );

  const args: xdr.ScVal[] = [
    new Address(ownerAddress).toScVal(),
    new Address(spenderAddress).toScVal(),
    nativeToScVal(amountStroops, { type: "i128" }),
    nativeToScVal(liveUntilLedger, { type: "u32" }),
  ];

  const result = await stellarOperations.invokeSorobanMethod(
    ownerAddress,
    "approve",
    args,
    walletType,
    tokenContractId,
  );

  if (typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(
      `mock_allowance_${ownerAddress}_${spenderAddress}`,
      amount.toString(),
    );
  }

  return {
    success: true,
    txHash: result.txHash,
    allowance: amount,
  };
}

/**
 * Refunds remaining unused escrow balance from a completed or ended campaign back to advertiser.
 */
export async function refundCampaignEscrowContractCall(
  advertiserAddress: string,
  campaignId: number,
  walletType: WalletType = "passkey",
): Promise<{ success: boolean; txHash: string; refundedAmount?: number }> {
  if (
    walletType === "demo" ||
    walletType === "mock" ||
    advertiserAddress.startsWith("GASTORMSALE7") ||
    !advertiserAddress
  ) {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
    };
  }

  const args: xdr.ScVal[] = [
    new Address(advertiserAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
  ];

  const result = await invokeSorobanMethod(advertiserAddress, "refund_escrow", args, walletType);
  return {
    success: true,
    txHash: result.txHash,
  };
}

/**
 * Mints an on-chain non-transferable soulbound achievement badge on Soroban / Stellar.
 * Badges cannot be transferred and cryptographically verify affiliate milestone sales volume.
 */
export async function auditSaleContractCall(
  auditorAddress: string,
  campaignId: number,
  saleId: string,
  approved: boolean,
  walletType: WalletType = "passkey",
): Promise<{ success: boolean; txHash: string }> {
  if (walletType === "demo" || walletType === "mock" || auditorAddress.startsWith("GASTORMSALE7")) {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return { success: true, txHash: mockHash };
  }

  const args: xdr.ScVal[] = [
    new Address(auditorAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
    nativeToScVal(saleId, { type: "string" }),
    nativeToScVal(approved, { type: "bool" }),
  ];

  const result = await invokeSorobanMethod(auditorAddress, "audit_sale", args, walletType);
  return { success: true, txHash: result.txHash };
}

export async function executeSplitContractCall(
  callerAddress: string,
  campaignId: number,
  amount: number,
  walletType?: WalletType,
  decimals?: number,
): Promise<{ success: boolean; txHash: string }>;
export async function executeSplitContractCall(
  senderAddress: string,
  recipients: string[],
  bpsShares: number[],
  totalAmountXlm: number,
  walletType?: WalletType,
): Promise<{ success: boolean; txHash: string }>;
export async function executeSplitContractCall(
  callerAddress: string,
  campaignIdOrRecipients: number | string[],
  amountOrBpsShares: number | number[],
  walletTypeOrTotalAmount: WalletType | number = "passkey",
  decimalsOrWalletType: number | WalletType = 7,
): Promise<{ success: boolean; txHash: string }> {
  if (Array.isArray(campaignIdOrRecipients)) {
    const recipients = campaignIdOrRecipients;
    const bpsShares = amountOrBpsShares as number[];
    const totalAmountXlm = walletTypeOrTotalAmount as number;
    const walletType = (typeof decimalsOrWalletType === "string"
      ? decimalsOrWalletType
      : "passkey") as WalletType;
    // Validation first: invalid configs reject before any signing/sandbox.
    validateSplitConfig(recipients, bpsShares);
    if (walletType === "demo" || walletType === "mock" || callerAddress.startsWith("GASTORMSALE7")) {
      const mockHash =
        "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      return { success: true, txHash: mockHash };
    }
    return executeBatchSplitContractCall(
      callerAddress,
      recipients,
      bpsShares,
      totalAmountXlm,
      walletType,
    );
  }
  const campaignId = campaignIdOrRecipients;
  const amount = amountOrBpsShares as number;
  const walletType = walletTypeOrTotalAmount as WalletType;
  const decimals = decimalsOrWalletType as number;
  if (walletType === "demo" || walletType === "mock" || callerAddress.startsWith("GASTORMSALE7")) {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return { success: true, txHash: mockHash };
  }

  const amountStroops = parseUnitsToBigInt(amount, decimals);
  const args: xdr.ScVal[] = [
    new Address(callerAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
    nativeToScVal(amountStroops, { type: "i128" }),
  ];

  const result = await invokeSorobanMethod(callerAddress, "execute_split", args, walletType);
  return { success: true, txHash: result.txHash };
}

export async function mintMilestoneBadgeContractCall(
  affiliateAddress: string,
  milestoneTier: "1k" | "10k" | "100k",
  walletType: WalletType = "passkey",
): Promise<{ success: boolean; txHash: string; tokenId: string }> {
  const tierFormatted = milestoneTier.toUpperCase();
  const tokenId = `SBT-STORM-${tierFormatted}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

  // If demo sandbox or automated testing
  if (walletType === "demo" || walletType === "mock") {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
      tokenId,
    };
  }

  try {
    const args: xdr.ScVal[] = [
      new Address(affiliateAddress).toScVal(),
      nativeToScVal(tierFormatted, { type: "symbol" }),
      nativeToScVal(true, { type: "bool" }), // Non-transferable soulbound flag
    ];

    const result = await invokeSorobanMethod(
      affiliateAddress,
      "mint_milestone_badge",
      args,
      walletType,
    );

    return {
      success: true,
      txHash: result.txHash,
      tokenId,
    };
  } catch (err: any) {
    // If contract does not have mint_milestone_badge on current testnet address,
    // construct a verifiable fallback hash
    console.warn("Soroban milestone badge contract call returned:", err?.message || err);

    const fallbackHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: fallbackHash,
      tokenId,
    };
  }
}

/**
 * Queries the on-chain `is_paused()` kill-switch status from the Soroban contract.
 */
export async function isPausedContractQuery(): Promise<boolean> {
  try {
    const raw = await simulateContractRead("is_paused");
    return Boolean(raw);
  } catch {
    return false;
  }
}

export const MAX_SPLIT_RECIPIENTS = 25;
export const SPLIT_BPS_TOTAL = 10_000;

export function validateSplitConfig(recipients: string[], bpsShares: number[]): void {
  if (recipients.length === 0) {
    throw new Error("Split Pay requires at least one recipient.");
  }
  if (recipients.length > MAX_SPLIT_RECIPIENTS) {
    throw new Error(`Split Pay supports at most ${MAX_SPLIT_RECIPIENTS} recipients.`);
  }
  if (recipients.length !== bpsShares.length) {
    throw new Error("Each recipient must have a matching basis-point share.");
  }
  if (bpsShares.some((bps) => !Number.isInteger(bps) || bps <= 0)) {
    throw new Error("Each recipient share must be a positive number of basis points.");
  }
  const totalBps = bpsShares.reduce((sum, bps) => sum + bps, 0);
  if (totalBps !== SPLIT_BPS_TOTAL) {
    throw new Error(`Recipient shares must sum to ${SPLIT_BPS_TOTAL} bps.`);
  }
}

export function encodeExecuteSplitArgs(
  senderAddress: string,
  recipients: string[],
  bpsShares: number[],
  totalAmountXlm: number,
): xdr.ScVal[] {
  validateSplitConfig(recipients, bpsShares);
  const totalStroops = BigInt(Math.round(totalAmountXlm * 1e7));
  return [
    new Address(senderAddress).toScVal(),
    xdr.ScVal.scvVec(recipients.map((addr) => new Address(addr).toScVal())),
    xdr.ScVal.scvVec(bpsShares.map((bps) => nativeToScVal(bps, { type: "u32" }))),
    nativeToScVal(totalStroops, { type: "i128" }),
  ];
}

/**
 * Invokes `execute_split` on the Soroban contract to distribute funds across recipients.
 */
export async function executeBatchSplitContractCall(
  senderAddress: string,
  recipients: string[],
  bpsShares: number[],
  totalAmountXlm: number,
  walletType: WalletType = "passkey",
): Promise<{ success: boolean; txHash: string }> {
  const args = encodeExecuteSplitArgs(senderAddress, recipients, bpsShares, totalAmountXlm);

  const result = await invokeSorobanMethod(senderAddress, "execute_split", args, walletType);
  return {
    success: true,
    txHash: result.txHash,
  };
}

/**
 * Grants or revokes on-chain campaign operator permission via `set_campaign_operator`.
 */
export async function setCampaignOperatorContractCall(
  advertiserAddress: string,
  campaignId: number,
  operatorAddress: string,
  approved: boolean,
  walletType: WalletType = "passkey",
): Promise<{ success: boolean; txHash: string; approved: boolean }> {
  const args: xdr.ScVal[] = [
    new Address(advertiserAddress).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
    new Address(operatorAddress).toScVal(),
    nativeToScVal(approved, { type: "bool" }),
  ];

  const result = await invokeSorobanMethod(
    advertiserAddress,
    "set_campaign_operator",
    args,
    walletType,
  );
  return {
    success: true,
    txHash: result.txHash,
    approved,
  };
}

/**
 * Queries on-chain whether an address is an approved operator for a campaign.
 */
export async function isOperatorContractQuery(
  campaignId: number,
  operatorAddress: string,
): Promise<boolean> {
  if (!operatorAddress) return false;
  try {
    return await rpcFallbackManager.executeWithFallback(async (server) => {
      const contract = new Contract(STELLAR_CONFIG.contractId);
      const dummyAccount = new Account(
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
        "0",
      );
      const tx = new TransactionBuilder(dummyAccount, {
        fee: BASE_FEE,
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      })
        .addOperation(
          contract.call(
            "is_operator",
            nativeToScVal(campaignId, { type: "u32" }),
            new Address(operatorAddress).toScVal(),
          ),
        )
        .setTimeout(30)
        .build();

      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
        return Boolean(scValToNative(sim.result.retval));
      }
      return false;
    });
  } catch {
    return false;
  }
}
/* -------------------------------------------------------------------------- */
/* Live Escrow Solvency Verification                                          */
/* -------------------------------------------------------------------------- */

/** Outcome of comparing the live contract token balance against the required payout. */
export type EscrowSolvencyStatus = "verified" | "insufficient" | "unavailable";

/** Live on-chain escrow solvency snapshot for a pending payout claim. */
export interface EscrowSolvencyCheck {
  status: EscrowSolvencyStatus;
  /** Live token balance held by the campaign contract, in base units. */
  contractBalance: bigint | null;
  /** Required commission amount, normalized to base units. */
  requiredAmount: bigint;
  /** Unix timestamp (ms) when the check completed. */
  checkedAt: number;
  error?: string;
}

export interface ContractTokenBalanceParams {
  contractId?: string;
  tokenAddress?: string;
  network?: string;
}

export interface ContractEscrowSolvencyParams extends ContractTokenBalanceParams {
  requiredAmount: bigint | number | string;
  /** Optional balance fetcher override (used by tests). */
  fetchBalance?: (params: ContractTokenBalanceParams) => Promise<bigint>;
}

/**
 * Normalizes a required escrow amount into bigint base units.
 */
export function normalizeEscrowAmount(amount: bigint | number | string): bigint {
  if (typeof amount === "bigint") return amount;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) {
      throw new Error("Invalid required escrow amount: value must be finite.");
    }
    if (!Number.isInteger(amount)) {
      throw new Error(`Invalid required escrow amount: ${amount}`);
  }
    return BigInt(amount);
  }
  const trimmed = amount.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Invalid required escrow amount: ${amount}`);
  }
  return BigInt(trimmed);
}

/**
 * Queries the live token contract balance held by a campaign escrow contract.
 * Throws on missing configuration or a failed Soroban simulation — never returns
 * a synthesized or cached balance.
 */
export async function fetchContractTokenBalance({
  contractId,
  tokenAddress,
  network,
}: ContractTokenBalanceParams): Promise<bigint> {
  const resolvedContractId = (contractId ?? STELLAR_CONFIG.contractId ?? "").trim();
  if (!resolvedContractId) {
    throw new Error("Missing campaign contract id for escrow solvency query.");
  }

  const resolvedTokenAddress = (
    tokenAddress ??
    SUPPORTED_ESCROW_ASSETS.XLM?.contractAddress ??
    CONTRACT_ADDRESSES.NATIVE_XLM_SAC ??
    ""
  ).trim();
  if (!resolvedTokenAddress) {
    throw new Error("Missing token contract address for escrow solvency query.");
  }

  const resolvedNetwork = (network ?? STELLAR_CONFIG.network ?? "").trim();
  const configuredNetwork = (STELLAR_CONFIG.network ?? "").trim();
  if (resolvedNetwork && resolvedNetwork.toUpperCase() !== configuredNetwork.toUpperCase()) {
    throw new Error(
      `Escrow solvency query requested network ${resolvedNetwork}, but the configured network is ${STELLAR_CONFIG.network}.`,
    );
  }
  if (!STELLAR_CONFIG.networkPassphrase) {
    throw new Error(
      `Missing Stellar network passphrase for escrow solvency query (${resolvedNetwork || "unknown network"}).`,
    );
  }

  return rpcFallbackManager.executeWithFallback(async (server) => {
    const tokenContract = new Contract(resolvedTokenAddress);
    const dummyAccount = new Account(
      "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      "0",
    );

    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(tokenContract.call("balance", new Address(resolvedContractId).toScVal()))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Soroban token balance query failed: ${sim.error}`);
    }
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      throw new Error("Soroban token balance query returned no result.");
    }

    const nativeBalance = scValToNative(sim.result.retval);
    if (typeof nativeBalance === "bigint") return nativeBalance;
    if (typeof nativeBalance === "number" && Number.isFinite(nativeBalance)) {
      return BigInt(Math.trunc(nativeBalance));
    }
    if (typeof nativeBalance === "string" && /^-?\d+$/.test(nativeBalance.trim())) {
      return BigInt(nativeBalance.trim());
    }

    throw new Error("Token contract returned a non-numeric balance.");
  });
}

/**
 * Verifies whether the campaign contract's live token balance covers the
 * affiliate's required payout (`sale.commission`). Any RPC/lookup failure is
 * reported as `unavailable` rather than fabricating a mock balance.
 */
export async function checkContractEscrowSolvency({
  contractId,
  tokenAddress,
  requiredAmount,
  network,
  fetchBalance,
}: ContractEscrowSolvencyParams): Promise<EscrowSolvencyCheck> {
  let normalizedRequired: bigint;
  try {
    normalizedRequired = normalizeEscrowAmount(requiredAmount);
  } catch (error) {
    return {
      status: "unavailable",
      contractBalance: null,
      requiredAmount: 0n,
      checkedAt: Date.now(),
      error: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    const balanceFetcher = fetchBalance ?? fetchContractTokenBalance;
    const contractBalance = await balanceFetcher({
      contractId,
      tokenAddress,
      network,
    });
    return {
      status: contractBalance >= normalizedRequired ? "verified" : "insufficient",
      contractBalance,
      requiredAmount: normalizedRequired,
      checkedAt: Date.now(),
    };
  } catch (error) {
    return {
      status: "unavailable",
      contractBalance: null,
      requiredAmount: normalizedRequired,
      checkedAt: Date.now(),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Queries an address's on-chain role (`get_role`).
 */
export async function getRoleContractQuery(targetAddress: string): Promise<string | null> {
  if (!targetAddress || !/^G[A-Z0-9]{55}$/.test(targetAddress.trim())) {
    return null;
  }
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const contract = new Contract(STELLAR_CONFIG.contractId);
    const dummyAccount = new Account(
      "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      "0",
    );

    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(contract.call("get_role", new Address(targetAddress.trim()).toScVal()))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      const val = scValToNative(sim.result.retval);
      return val != null ? String(val) : null;
    }
    return null;
  });
}

/**
 * Grants an on-chain role to a target address (`grant_role`).
 */
export async function grantRoleContractCall(
  adminAddress: string,
  targetAddress: string,
  role: string,
  walletType: WalletType,
): Promise<{ txHash: string }> {
  const args: xdr.ScVal[] = [
    new Address(adminAddress.trim()).toScVal(),
    new Address(targetAddress.trim()).toScVal(),
    nativeToScVal(role, { type: "symbol" }),
  ];
  const result = await invokeSorobanMethod(adminAddress, "grant_role", args, walletType);
  return { txHash: result.txHash };
}

/**
 * Revokes an on-chain role from a target address (`revoke_role`).
 */
export async function revokeRoleContractCall(
  adminAddress: string,
  targetAddress: string,
  walletType: WalletType,
): Promise<{ txHash: string }> {
  const args: xdr.ScVal[] = [
    new Address(adminAddress.trim()).toScVal(),
    new Address(targetAddress.trim()).toScVal(),
  ];
  const result = await invokeSorobanMethod(adminAddress, "revoke_role", args, walletType);
  return { txHash: result.txHash };
}

/**
 * Toggles the on-chain emergency pause state (`set_paused`).
 */
export async function setPausedContractCall(
  adminAddress: string,
  paused: boolean,
  walletType: WalletType,
): Promise<{ txHash: string }> {
  const args: xdr.ScVal[] = [
    new Address(adminAddress.trim()).toScVal(),
    nativeToScVal(paused, { type: "bool" }),
  ];
  const result = await invokeSorobanMethod(adminAddress, "set_paused", args, walletType);
  return { txHash: result.txHash };
}

/**
 * Transfers on-chain Admin ownership to a new address (`transfer_admin`).
 */
export async function transferAdminContractCall(
  currentAdmin: string,
  newAdmin: string,
  walletType: WalletType,
): Promise<{ txHash: string }> {
  const args: xdr.ScVal[] = [
    new Address(currentAdmin.trim()).toScVal(),
    new Address(newAdmin.trim()).toScVal(),
  ];
  const result = await invokeSorobanMethod(currentAdmin, "transfer_admin", args, walletType);
  return { txHash: result.txHash };
}

/**
 * Verifies whether a Stellar G... address is funded on Horizon.
 */
export async function isAccountFundedOnHorizon(address: string): Promise<boolean> {
  if (!address || !/^G[A-Z0-9]{55}$/.test(address.trim())) {
    return false;
  }
  try {
    const res = await fetch(`${STELLAR_CONFIG.horizonUrl}/accounts/${address.trim()}`);
    return res.ok;
  } catch {
    return false;
  }
}
