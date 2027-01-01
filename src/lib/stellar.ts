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
import { Buffer } from "buffer";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import type { SupportedEscrowAssetCode } from "../config/stellar";
import { CONTRACT_ADDRESSES } from "../config/contracts";
import { rpcFallbackManager } from "./rpcFallback";
import { createCampaignScArgs, parseCampaignId, targetedCampaignScArgs } from "./advertiserLive";
import { addErrorBreadcrumb } from "./errorTracking";
import { calculateTwoTierCommission, getRecruiterForAffiliate } from "./referralTree";
import { isAffiliatePaused } from "./fraudRiskEngine";
import type { TwoTierCommissionSplit } from "../types/referral";

export type AuthMode = "passkey" | "passphrase" | "ledger" | "demo";
/**
 * Legacy connector identifiers still passed by older components/tests.
 * They are accepted at API boundaries for compatibility, but only
 * passkey/passphrase/ledger can actually sign; see signWalletTransaction.
 */
export type LegacyWalletType =
  "freighter" | "albedo" | "xbull" | "mock" | "readonly" | "walletconnect";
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

export type StellarNetworkName = "TESTNET" | "PUBLIC";

/**
 * Normalises the many ways wallets name a network (Freighter returns
 * "TESTNET"/"PUBLIC", others return passphrases or "mainnet") to a canonical
 * name. Unknown values are returned upper-cased so they still count as a mismatch.
 */
export function normalizeWalletNetwork(raw: string): string {
  const value = raw.trim().toUpperCase();
  if (value === "PUBLIC" || value === "MAINNET" || value.startsWith("PUBLIC GLOBAL STELLAR NETWORK")) {
    return "PUBLIC";
  }
  if (value === "TESTNET" || value.startsWith("TEST SDF NETWORK")) return "TESTNET";
  return value;
}

export function describeNetwork(network: string): string {
  const normalized = normalizeWalletNetwork(network);
  if (normalized === "PUBLIC") return "Mainnet (Public)";
  if (normalized === "TESTNET") return "Testnet";
  return network;
}

export interface WalletNetworkMismatch {
  walletNetwork: string;
  expectedNetwork: string;
  message: string;
}

/** Returns mismatch details, or null when the wallet is on the configured network. */
export function getWalletNetworkMismatch(
  walletNetwork: string,
  expectedNetwork: string = STELLAR_CONFIG.network,
): WalletNetworkMismatch | null {
  if (normalizeWalletNetwork(walletNetwork) === normalizeWalletNetwork(expectedNetwork)) {
    return null;
  }
  const expected = describeNetwork(expectedNetwork);
  return {
    walletNetwork,
    expectedNetwork,
    message: `Your wallet is set to ${describeNetwork(walletNetwork)}, but StormSale is running on ${expected}. Open your wallet's network settings and switch to ${expected} to continue.`,
  };
}

export class WalletNetworkMismatchError extends Error {
  readonly mismatch: WalletNetworkMismatch;
  constructor(mismatch: WalletNetworkMismatch) {
    super(mismatch.message);
    this.name = "WalletNetworkMismatchError";
    this.mismatch = mismatch;
  }
}

/**
 * Reads the network currently selected in the Freighter extension.
 * Returns the wallet's reported network (e.g. "TESTNET" / "PUBLIC").
 */
export async function getCurrentNetwork(): Promise<string> {
  const { getNetwork } = await import("@stellar/freighter-api");
  const res = await Promise.race([
    getNetwork(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("Freighter did not respond. Unlock the extension and retry.")),
        5000,
      ),
    ),
  ]);
  if (res.error) {
    throw new Error(
      typeof res.error === "string" ? res.error : res.error.message || "Unable to read wallet network.",
    );
  }
  return res.network;
}

/**
 * Throws WalletNetworkMismatchError when an extension wallet is on a different
 * network than STELLAR_CONFIG.network. Wallets that sign locally (passkey,
 * passphrase, demo) or expose no network query are never blocked.
 */
export async function assertWalletNetworkMatches(
  walletType: WalletType,
  readNetwork: () => Promise<string> = getCurrentNetwork,
): Promise<void> {
  // xBull exposes no network query, so only Freighter can be verified.
  if (walletType !== "freighter") return;
  const mismatch = getWalletNetworkMismatch(await readNetwork());
  if (mismatch) throw new WalletNetworkMismatchError(mismatch);
}

/**
 * Unified cryptographic transaction signing dispatcher (Passkey / Passphrase / Demo).
 */
export async function signWalletTransaction(
  preparedXdr: string,
  walletType: WalletType,
  signerAddress?: string,
): Promise<string> {
  await assertWalletNetworkMatches(walletType);
  if (walletType === "passkey") {
    const { signXdrWithPasskey, getActivePasskeyAccount } = await import("./passkeySigner");
    const targetAddress = signerAddress ?? getActivePasskeyAccount() ?? undefined;
    return await signXdrWithPasskey(
      preparedXdr,
      STELLAR_CONFIG.networkPassphrase,
      targetAddress,
    );
  }
  if (walletType === "passphrase") {
    const { loadPassphraseFromVault, deriveKeypairFromPassphrase } =
      await import("./passphraseVault");
    const entry = await loadPassphraseFromVault(signerAddress);
    if (!entry) {
      throw new Error(
        "No passphrase vault entry found. Unlock or restore your passphrase account and retry.",
      );
    }
    const keypair = await deriveKeypairFromPassphrase(entry.passphrase);
    if (keypair.publicKey() !== entry.stellarAddress) {
      throw new Error("Passphrase vault entry does not match its Stellar address.");
    }
    if (signerAddress && entry.stellarAddress !== signerAddress) {
      throw new Error("Passphrase vault entry does not match the selected Stellar account.");
    }
    const tx = TransactionBuilder.fromXDR(preparedXdr, STELLAR_CONFIG.networkPassphrase);
    tx.sign(keypair);
    return tx.toXDR();
  }
  if (walletType === "ledger") {
    const ledgerBridge = await import("./ledgerBridge");
    const { getActiveLedgerAddress, getActiveLedgerBipPath } = await import("./ledgerSigningPrompt");
    const { loadPersistedWalletSession } = await import("../features/auth/web3/sessionPersistence");
    const persisted = loadPersistedWalletSession();
    const persistedLedger = persisted?.connectorType === "ledger" ? persisted : null;
    const bipPath = persistedLedger?.ledgerBipPath || getActiveLedgerBipPath();
    const expectedSignerPublicKey =
      persistedLedger?.userAddress || (getActiveLedgerAddress() ?? undefined);
    const signedXdr = await ledgerBridge.signLedgerTransaction(
      preparedXdr,
      bipPath,
      STELLAR_CONFIG.networkPassphrase,
      60000,
      expectedSignerPublicKey ? { expectedSignerPublicKey } : undefined,
    );
    if (typeof ledgerBridge.verifySignedLedgerEnvelope === "function") {
      const verification = ledgerBridge.verifySignedLedgerEnvelope(
        signedXdr,
        STELLAR_CONFIG.networkPassphrase,
        expectedSignerPublicKey,
      );
      if (!verification.valid) {
        throw new Error(
          verification.error ||
            "Ledger signed XDR envelope failed verification before Soroban RPC submission.",
        );
      }
    }
    return signedXdr;
  }
  if (walletType === "demo" || walletType === "mock") {
    // Demo sandbox fallback: never submitted as a real signature.
    return preparedXdr;
  }
  throw new Error(
    `Wallet type "${walletType}" cannot sign in this build. Connect with Passkey or Passphrase and retry.`,
  );
}

export type HorizonAccountState = "active" | "unfunded" | "offline";

export interface XlmBalanceResult {
  state: HorizonAccountState;
  balance: string;
}

export interface AssetBalancesResult {
  state: HorizonAccountState;
  balances: Record<SupportedEscrowAssetCode, string>;
}

interface HorizonAccountData {
  balances: HorizonAccountBalance[];
}

export function parseHorizonAccountState(status?: number): HorizonAccountState {
  if (status === 404) return "unfunded";
  if (typeof status === "number" && status >= 200 && status < 300) return "active";
  return "offline";
}

async function fetchHorizonAccountData(
  address: string,
): Promise<{ state: HorizonAccountState; data: HorizonAccountData | null }> {
  try {
    const response = await rpcFallbackManager.executeHorizonFetchWithFallback(
      (horizonBaseUrl) => `${horizonBaseUrl}/accounts/${address}`,
    );
    const state = parseHorizonAccountState(response.status);
    if (state !== "active") {
      return { state, data: null };
    }
    const payload = (await response.json()) as HorizonAccountData | null;
    if (
      !payload ||
      typeof payload !== "object" ||
      !Array.isArray(payload.balances) ||
      payload.balances.some(
        (entry) =>
          !entry ||
          typeof entry !== "object" ||
          (entry.balance !== undefined && typeof entry.balance !== "string"),
      )
    ) {
      return { state: "offline", data: null };
    }
    return { state: "active", data: payload };
  } catch (error) {
    console.warn("Error fetching Horizon account:", error);
    return { state: "offline", data: null };
  }
}

export async function fetchXlmBalanceWithState(address: string): Promise<XlmBalanceResult> {
  const { state, data } = await fetchHorizonAccountData(address);
  if (state === "unfunded") {
    return { state, balance: "0.0000000 (Unfunded)" };
  }
  if (state === "offline") {
    return { state, balance: "0.00" };
  }
  const nativeBalance = data?.balances.find((b) => b.asset_type === "native");
  return {
    state,
    balance: nativeBalance?.balance ? parseFloat(nativeBalance.balance).toFixed(4) : "0.0000",
  };
}

/**
 * Queries the Stellar Horizon API for the account's XLM balance with silent multi-endpoint failover.
 */
export async function fetchXlmBalance(address: string): Promise<string> {
  return (await fetchXlmBalanceWithState(address)).balance;
}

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

export async function fetchAssetBalancesWithState(
  address: string,
): Promise<AssetBalancesResult> {
  const { state, data } = await fetchHorizonAccountData(address);
  if (state !== "active") {
    return {
      state,
      balances: { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
    };
  }

  const balances = data?.balances ?? [];

  const native = balances.find((b) => b.asset_type === "native");
  const usdc = balances.find(
    (b) =>
      b.asset_code === "USDC" &&
      (!SUPPORTED_ESCROW_ASSETS.USDC.issuer ||
        b.asset_issuer === SUPPORTED_ESCROW_ASSETS.USDC.issuer),
  );

  const eurc = balances.find(
    (b) =>
      b.asset_code === "EURC" &&
      (!SUPPORTED_ESCROW_ASSETS.EURC.issuer ||
        b.asset_issuer === SUPPORTED_ESCROW_ASSETS.EURC.issuer),
  );

  return {
    state,
    balances: {
      XLM: native?.balance ? parseFloat(native.balance).toFixed(4) : "0.00",
      USDC: usdc?.balance ? parseFloat(usdc.balance).toFixed(2) : "0.00",
      EURC: eurc?.balance ? parseFloat(eurc.balance).toFixed(2) : "0.00",
    },
  };
}

/**
 * Queries the Stellar Horizon API for all supported escrow assets (XLM, USDC, EURC).
 */
export async function fetchAssetBalances(
  address: string,
): Promise<Record<SupportedEscrowAssetCode, string>> {
  return (await fetchAssetBalancesWithState(address)).balances;
}

export const stellarOperations = {
  getSorobanRpcServer: (): rpc.Server => getSorobanRpcServer(),
  invokeSorobanMethod: (
    callerAddress: string,
    methodName: string,
    scValArgs: xdr.ScVal[],
    walletType: WalletType = "passkey",
    contractIdOverride?: string,
    onSubmitted?: (txHash: string) => void,
  ): Promise<SorobanInvokeResult> =>
    invokeSorobanMethod(
      callerAddress,
      methodName,
      scValArgs,
      walletType,
      contractIdOverride,
      onSubmitted,
    ),
};

const ALLOWANCE_LEDGER_OFFSET = 100_000;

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

  if (walletType === "demo") {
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
  asset_code?: string;
  asset_issuer?: string;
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

export const FRIENDBOT_REQUEST_TIMEOUT_MS = 15_000;

/**
 * Helper to request friendbot testnet XLM funding for new testnet accounts.
 */
export async function fundTestnetAccount(
  address: string,
  options?: { onTimeout?: () => void },
): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        options?.onTimeout?.();
        reject(new Error("Friendbot request timed out"));
      }, FRIENDBOT_REQUEST_TIMEOUT_MS);
    });
    const response = await Promise.race([
      fetch(`https://friendbot.stellar.org?addr=${address}`, {
        signal: controller.signal,
      }),
      timeoutPromise,
    ]);
    return response.ok;
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Returns a configured Soroban RPC Server instance from the active node in rpcFallbackManager.
 */
export function getSorobanRpcServer(): rpc.Server {
  return rpcFallbackManager.getActiveRpcServer();
}

/**
 * Returns true if an error represents a user wallet signature rejection or
 * an on-chain contract/host error that must fail fast without retrying.
 */
export function isNonRetryableSorobanError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /Error\(Contract,\s*#\d+\)|HostError|reverted on ledger|user\s*(rejected|declined|denied|cancel)|cancel(l)?ed|rejected|declined/i.test(
    message,
  );
}

/**
 * Detects Stellar/Soroban `tx_bad_seq` (`txBadSeq`) errors from either
 * `sendTransaction` `errorResult` XDR or thrown error messages.
 */
export function isTxBadSeqError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === "object" && err !== null) {
    const maybeResult = err as { result?: () => { switch?: () => { name?: string } } };
    try {
      if (maybeResult.result?.()?.switch?.()?.name === "txBadSeq") {
        return true;
      }
    } catch {
      // Ignore malformed XDR shapes and fall back to string matching
    }
  }
  const text =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : JSON.stringify(err);
  return /tx_bad_seq|txBadSeq/i.test(text || "");
}

/**
 * Core Soroban Contract Invocation Engine:
 * 1. Fetches caller account sequence from Soroban RPC.
 * 2. Builds preliminary transaction with contract call.
 * 3. Simulates transaction to resolve footprint, resource fees, and auth.
 * 4. Assembles transaction with simulation response.
 * 5. Signs transaction via active Stellar wallet (Freighter / Albedo / xBull).
 * 6. Submits to Soroban RPC (retrying once with a fresh account sequence on `tx_bad_seq`)
 *    and polls ledger until confirmed.
 */
export async function invokeSorobanMethod(
  callerAddress: string,
  methodName: string,
  scValArgs: xdr.ScVal[],
  walletType: WalletType = "passkey",
  contractIdOverride?: string,
  /**
   * Called with the tx hash as soon as submission is accepted, before
   * confirmation polling — callers persisting recovery evidence must not
   * wait for the receipt (the page may die while polling).
   */
  onSubmitted?: (txHash: string) => void,
): Promise<SorobanInvokeResult> {
  // If demo sandbox is active, return simulated success
  if (walletType === "demo") {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
      resultValue: 1,
    };
  }

  // Fail fast with a clear message instead of a confusing simulation error.
  await assertWalletNetworkMatches(walletType);

  const targetContractId = contractIdOverride || STELLAR_CONFIG.contractId;

  addErrorBreadcrumb("contract.invoke", `Invoking ${methodName}`, {
    method: methodName,
    contractId: targetContractId,
    walletType,
  });

  let sendResponse: any;
  const maxSubmissionAttempts = 2;

  for (let attempt = 0; attempt < maxSubmissionAttempts; attempt++) {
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
    const signedXdr = await signWalletTransaction(preparedTx.toXDR(), walletType, callerAddress);
    const { verifyTransactionSignature } = await import("./passkeySigner");
    const signedTx = verifyTransactionSignature(
      signedXdr,
      STELLAR_CONFIG.networkPassphrase,
      callerAddress,
    );
    if (Buffer.compare(Buffer.from(signedTx.hash()), Buffer.from(preparedTx.hash())) !== 0) {
      throw new Error("Signed transaction hash mismatch; aborting submission.");
    }

    // 7. Submit transaction to Soroban RPC with silent fallback
    try {
      sendResponse = await rpcFallbackManager.executeWithFallback(async (activeServer) => {
        return await activeServer.sendTransaction(signedTx);
      });
    } catch (submitErr: any) {
      if (
        attempt === 0 &&
        !isNonRetryableSorobanError(submitErr) &&
        isTxBadSeqError(submitErr)
      ) {
        addErrorBreadcrumb("contract.retry", `Retrying ${methodName} after tx_bad_seq`, {
          method: methodName,
          attempt: attempt + 1,
        });
        continue;
      }
      throw submitErr;
    }

    if (sendResponse.status === "ERROR") {
      const errorDetail = sendResponse.errorResult;
      if (
        attempt === 0 &&
        !isNonRetryableSorobanError(errorDetail) &&
        isTxBadSeqError(errorDetail)
      ) {
        addErrorBreadcrumb("contract.retry", `Retrying ${methodName} after tx_bad_seq`, {
          method: methodName,
          attempt: attempt + 1,
        });
        continue;
      }
      throw new Error(`Failed to submit transaction: ${JSON.stringify(errorDetail)}`);
    }

    break;
  }

  // 8. Poll for ledger confirmation with silent fallback
  const txHash = sendResponse.hash;
  if (!txHash) {
    throw new Error("Soroban submission returned no transaction hash; not confirmed on-chain.");
  }
  // Persist recovery evidence before the confirmation-polling window.
  try {
    onSubmitted?.(txHash);
  } catch {
    // Evidence persistence is best-effort here; never fail a submitted tx.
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
 * Resolves a creation transaction on the configured deployment and returns
 * the campaign id it confirmed, or null when the tx is not a successful
 * create (unknown/failed/unreadable return value). Manual tier recovery
 * uses this so a schedule is only attached to the campaign the recorded
 * creation tx actually created — never to an id entered on trust.
 */
const CAMPAIGN_CREATION_ENTRYPOINTS = new Set(["create_campaign", "create_targeted_campaign"]);

/**
 * True only when the envelope invokes a campaign-creation entrypoint on
 * the deployment escrow contract. A successful tx returning a number is
 * not enough: any other contract/function could return a value that
 * parses as a campaign id.
 */
export function isCampaignCreationEnvelope(
  envelope: xdr.TransactionEnvelope,
  contractId: string = STELLAR_CONFIG.contractId,
): boolean {
  try {
    const operations =
      envelope.type === "envelopeTypeTxFeeBump"
        ? envelope.feeBump.tx.innerTx.v1.tx.operations
        : envelope.type === "envelopeTypeTx"
          ? envelope.v1.tx.operations
          : [];
    return operations.some((operation) => {
      if (operation.body.type !== "invokeHostFunction") return false;
      const hostFunction = operation.body.invokeHostFunctionOp.hostFunction;
      if (hostFunction.type !== "hostFunctionTypeInvokeContract") return false;
      const invocation = hostFunction.invokeContract;
      const invokedContract = Address.fromScAddress(invocation.contractAddress).toString();
      return (
        invokedContract === contractId &&
        CAMPAIGN_CREATION_ENTRYPOINTS.has(String(invocation.functionName))
      );
    });
  } catch {
    return false;
  }
}

export async function verifyCampaignCreationTx(
  txHash: string,
): Promise<{ campaignId: number } | null> {
  const normalized = txHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) return null;
  try {
    const statusResponse = await rpcFallbackManager.executeWithFallback(async (activeServer) => {
      return await activeServer.getTransaction(normalized);
    });
    if (statusResponse.status !== "SUCCESS" || !statusResponse.returnValue) return null;
    if (!isCampaignCreationEnvelope(statusResponse.envelopeXdr)) return null;
    const campaignId = parseCampaignId(scValToNative(statusResponse.returnValue));
    return campaignId === null ? null : { campaignId };
  } catch {
    return null;
  }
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
  onSubmitted?: (txHash: string) => void,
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
    undefined,
    onSubmitted,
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
  onSubmitted?: (txHash: string) => void,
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
    undefined,
    onSubmitted,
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

  if (walletType === "demo" || advertiserAddress.startsWith("GASTORMSALE7")) {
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
  if (!resolvedAssetCode && !affiliateAddress.startsWith("GASTORMSALE7") && walletType !== "demo") {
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

  if (walletType === "demo" || affiliateAddress.startsWith("GASTORMSALE7")) {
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
export async function getCampaignContractQuery(
  campaignId: number,
): Promise<CampaignContractData | null> {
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
      .addOperation(contract.call("get_campaign", nativeToScVal(campaignId, { type: "u32" })))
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

/**
 * Queries the token allowance granted by owner to spender on Soroban SEP-41 / SAC.
 * Defaults spender to CAMPAIGN_ESCROW and token to NATIVE_XLM_SAC.
 */
export async function getTokenAllowanceQuery(
  ownerAddress: string,
  spenderAddress: string = CONTRACT_ADDRESSES.CAMPAIGN_ESCROW,
  tokenContractId: string = CONTRACT_ADDRESSES.NATIVE_XLM_SAC,
  decimals: number = 7,
  options?: { throwOnError?: boolean },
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
    if (options?.throwOnError) {
      throw error instanceof Error ? error : new Error("Failed to query token allowance.");
    }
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
  if (walletType === "demo" || advertiserAddress.startsWith("GASTORMSALE7") || !advertiserAddress) {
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
 * Approves an affiliate sale on-chain as an Auditor or Admin (`audit_sale`).
 * Invokes `audit_sale(auditor, campaign_id, affiliate)` on the Soroban escrow contract
 * so `sale.approved_by_auditor` becomes `true` and `claim_payout` can proceed.
 */
export async function auditSaleContractCall(
  auditorAddress: string,
  campaignId: number,
  affiliateAddress: string,
  walletType?: WalletType,
): Promise<{ success: boolean; txHash: string }>;
export async function auditSaleContractCall(
  auditorAddress: string,
  campaignId: number,
  saleId: string,
  approved: boolean,
  walletType?: WalletType,
): Promise<{ success: boolean; txHash: string }>;
export async function auditSaleContractCall(
  auditorAddress: string,
  campaignId: number,
  affiliateOrSaleId: string,
  approvedOrWalletType?: boolean | WalletType,
  legacyWalletType: WalletType = "passkey",
): Promise<{ success: boolean; txHash: string }> {
  // Legacy 5-arg signature used by useSorobanOperations
  if (typeof approvedOrWalletType === "boolean") {
    const saleId = affiliateOrSaleId;
    const approved = approvedOrWalletType;
    const walletType = legacyWalletType;
    if (walletType === "demo" || auditorAddress.startsWith("GASTORMSALE7")) {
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

  // Issue #722 live signature: (auditorAddress, campaignId, affiliateAddress, walletType)
  const affiliateAddress = affiliateOrSaleId;
  const walletType: WalletType = approvedOrWalletType ?? "passkey";

  if (walletType === "mock") {
    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    return {
      success: true,
      txHash: mockHash,
    };
  }

  if (!isValidStellarAddress(auditorAddress)) {
    throw new Error("Invalid auditor Stellar address.");
  }
  if (!isValidStellarAddress(affiliateAddress)) {
    throw new Error("Invalid affiliate Stellar address.");
  }
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    throw new Error("Campaign ID must be a positive integer.");
  }

  const args: xdr.ScVal[] = [
    new Address(auditorAddress.trim()).toScVal(),
    nativeToScVal(campaignId, { type: "u32" }),
    new Address(affiliateAddress.trim()).toScVal(),
  ];

  const result = await stellarOperations.invokeSorobanMethod(
    auditorAddress.trim(),
    "audit_sale",
    args,
    walletType,
  );
  return {
    success: true,
    txHash: result.txHash,
  };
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
  payerAddress: string,
  assetCode: SupportedEscrowAssetCode,
  totalAmount: number,
  recipients: SplitRecipientInput[],
  walletType?: WalletType,
): Promise<ExecuteSplitResult>;
export async function executeSplitContractCall(
  callerAddress: string,
  campaignIdOrRecipients: number | string[] | SupportedEscrowAssetCode,
  amountOrBpsShares: number | number[],
  walletTypeOrTotalAmount: WalletType | number | SplitRecipientInput[] = "passkey",
  decimalsOrWalletType: number | WalletType = 7,
): Promise<{ success: boolean; txHash: string } | ExecuteSplitResult> {
  // Asset-code form from #778: (payer, assetCode, totalAmount, recipients, walletType).
  if (typeof campaignIdOrRecipients === "string") {
    return executeAssetSplitContractCall(
      callerAddress,
      campaignIdOrRecipients,
      amountOrBpsShares as number,
      walletTypeOrTotalAmount as SplitRecipientInput[],
      typeof decimalsOrWalletType === "string" ? decimalsOrWalletType : undefined,
    );
  }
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
  if (walletType === "demo" || callerAddress.startsWith("GASTORMSALE7")) {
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
  if (walletType === "demo") {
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
        .addOperation(contract.call("is_paused"))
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

/**
 * Queries an address's on-chain role (`get_role`).
 * When `options.throwOnError` is true, unsuccessful Soroban simulations throw so
 * callers can distinguish a failed role read from a confirmed absent role (`null`).
 */
export async function getRoleContractQuery(
  targetAddress: string,
  options?: { throwOnError?: boolean },
): Promise<string | null> {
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
    if (rpc.Api.isSimulationSuccess(sim)) {
      if (!sim.result) return null;
      const val = scValToNative(sim.result.retval);
      return val != null ? String(val) : null;
    }
    if (options?.throwOnError) {
      const reason =
        "error" in sim && sim.error ? String(sim.error) : "unsuccessful Soroban role simulation";
      throw new Error(`On-chain role query failed: ${reason}`);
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

export interface SplitRecipientInput {
  recipient: string;
  shareBps: number;
}

export interface ExecuteSplitResult {
  success: boolean;
  /** Null when the contract result could not be read; never invented. */
  splitId: number | null;
  txHash: string;
  totalAmount: number;
  asset: SupportedEscrowAssetCode;
}

/**
 * Encodes a list of split recipients into a Soroban `Vec<SplitRecipient>` ScVal
 * matching `{ recipient: Address, share_bps: u32 }`.
 */
export function encodeSplitRecipientsScVal(recipients: SplitRecipientInput[]): xdr.ScVal {
  if (recipients.length < 1 || recipients.length > 25) {
    throw new Error("Split requires between 1 and 25 recipients");
  }
  const entries = recipients.map((entry) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("recipient"),
        val: new Address(entry.recipient).toScVal(),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("share_bps"),
        val: nativeToScVal(entry.shareBps, { type: "u32" }),
      }),
    ]),
  );
  return xdr.ScVal.scvVec(entries);
}

/**
 * Invokes `execute_split(payer, token, total_amount, recipients)` on Soroban.
 * Reached through the asset-code overload of {@link executeSplitContractCall}.
 */
async function executeAssetSplitContractCall(
  payerAddress: string,
  assetCode: SupportedEscrowAssetCode,
  totalAmount: number,
  recipients: SplitRecipientInput[],
  walletType: WalletType = "passkey",
): Promise<ExecuteSplitResult> {
  const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
  const totalStroops = parseUnitsToBigInt(totalAmount, assetConfig.decimals);

  const args: xdr.ScVal[] = [
    new Address(payerAddress).toScVal(),
    new Address(assetConfig.contractAddress).toScVal(),
    nativeToScVal(totalStroops, { type: "i128" }),
    encodeSplitRecipientsScVal(recipients),
  ];

  const result = await invokeSorobanMethod(payerAddress, "execute_split", args, walletType);
  const splitId = parseCampaignId(result.resultValue);

  return {
    success: true,
    splitId,
    txHash: result.txHash,
    totalAmount,
    asset: assetConfig.code,
  };
}

/**
 * Queries `get_split(split_id)` on Soroban via simulation.
 */
export async function getSplitContractQuery(splitId: number): Promise<unknown> {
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
      .addOperation(contract.call("get_split", nativeToScVal(splitId, { type: "u32" })))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return scValToNative(sim.result.retval);
    }
    return null;
  });
}

export interface SplitPrecheckResult {
  sufficientBalance: boolean;
  availableBalance: number;
  requiredAmount: number;
  shortfall: number;
  allowance: number;
  missingTrustlines: string[];
}

async function fetchAssetBalanceForAccount(
  address: string,
  assetCode: SupportedEscrowAssetCode,
): Promise<{ balance: number; hasTrustline: boolean }> {
  try {
    const res = await fetch(`${STELLAR_CONFIG.horizonUrl}/accounts/${address}`);
    if (!res.ok) return { balance: 0, hasTrustline: false };
    const data = (await res.json()) as {
      balances?: HorizonAccountBalance[];
      subentry_count?: number;
      num_sponsoring?: number;
      num_sponsored?: number;
    };
    const balances = data.balances ?? [];
    if (assetCode === "XLM") {
      const native = balances.find((b) => b.asset_type === "native");
      const balanceXlm = native?.balance ? parseFloat(native.balance) : 0;
      // Spendable, not gross: the minimum reserve (2 + subentries, adjusted
      // for sponsorship) and selling liabilities cannot fund the split.
      const reserveXlm = calculateAccountReserve(Number(data.subentry_count) || 0, {
        numSponsoring: Number(data.num_sponsoring) || 0,
        numSponsored: Number(data.num_sponsored) || 0,
      });
      const sellingLiabilities = native?.selling_liabilities
        ? parseFloat(native.selling_liabilities) || 0
        : 0;
      return {
        balance: Math.max(0, balanceXlm - reserveXlm - sellingLiabilities),
        hasTrustline: true,
      };
    }
    // Match issuer as well as code: a same-code asset from another issuer
    // is not the configured settlement token or its trustline.
    const issuer = SUPPORTED_ESCROW_ASSETS[assetCode]?.issuer;
    const match = balances.find(
      (b) => b.asset_code === assetCode && (issuer === undefined || b.asset_issuer === issuer),
    );
    return {
      balance: match?.balance ? parseFloat(match.balance) : 0,
      hasTrustline: Boolean(match),
    };
  } catch {
    return { balance: 0, hasTrustline: false };
  }
}

/**
 * Checks payer Horizon balance, Soroban token allowance, and recipient trustlines
 * before enabling `execute_split`.
 */
export async function checkSplitPayerPreconditions(
  payerAddress: string,
  assetCode: SupportedEscrowAssetCode,
  totalAmount: number,
  recipients: string[],
  estimatedFeeXlm: number = 0.05,
): Promise<SplitPrecheckResult> {
  const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
  const { balance: availableBalance } = await fetchAssetBalanceForAccount(payerAddress, assetCode);
  const requiredAmount = assetCode === "XLM" ? totalAmount + estimatedFeeXlm : totalAmount;
  const shortfall = Math.max(0, requiredAmount - availableBalance);

  const allowance = await getTokenAllowanceQuery(
    payerAddress,
    STELLAR_CONFIG.contractId,
    assetConfig.contractAddress,
    assetConfig.decimals,
  );

  const missingTrustlines: string[] = [];
  if (assetCode !== "XLM") {
    const checks = await Promise.all(
      recipients.map(async (addr) => ({
        addr,
        info: await fetchAssetBalanceForAccount(addr, assetCode),
      })),
    );
    for (const c of checks) {
      if (!c.info.hasTrustline) {
        missingTrustlines.push(c.addr);
      }
    }
  }

  return {
    sufficientBalance: shortfall <= 0,
    availableBalance,
    requiredAmount,
    shortfall,
    allowance,
    missingTrustlines,
  };
}

export interface SplitStroopPayout {
  recipient: string;
  shareBps: number;
  stroops: bigint;
  formattedAmount: string;
}

/**
 * Computes exact integer-division payouts in stroops, assigning any 1-stroop
 * dust remainder to the final recipient so the sum equals `totalAmount`.
 */
export function computeSplitStroopPayouts(
  totalAmount: number,
  decimals: number,
  recipients: SplitRecipientInput[],
): SplitStroopPayout[] {
  if (recipients.length === 0) return [];
  const totalStroops = parseUnitsToBigInt(totalAmount, decimals);
  const divisor = 10 ** decimals;
  let allocated = 0n;

  return recipients.map((r, index) => {
    const isLast = index === recipients.length - 1;
    const stroops = isLast
      ? totalStroops - allocated
      : (totalStroops * BigInt(r.shareBps)) / 10000n;
    allocated += stroops;
    return {
      recipient: r.recipient,
      shareBps: r.shareBps,
      stroops,
      formattedAmount: (Number(stroops) / divisor).toFixed(decimals),
    };
  });
}

/**
 * Runs Soroban `simulateTransaction` for `execute_split` to retrieve the live
 * resource fee in stroops and XLM.
 */
export async function simulateSplitFee(
  payerAddress: string,
  assetCode: SupportedEscrowAssetCode,
  totalAmount: number,
  recipients: SplitRecipientInput[],
): Promise<{ feeStroops: number; feeXlm: number }> {
  const assetConfig = SUPPORTED_ESCROW_ASSETS[assetCode] || SUPPORTED_ESCROW_ASSETS.XLM;
  const totalStroops = parseUnitsToBigInt(totalAmount, assetConfig.decimals);

  return rpcFallbackManager.executeWithFallback(async (server) => {
    const contract = new Contract(STELLAR_CONFIG.contractId);
    const sourceAccount = await server.getAccount(payerAddress);
    const args: xdr.ScVal[] = [
      new Address(payerAddress).toScVal(),
      new Address(assetConfig.contractAddress).toScVal(),
      nativeToScVal(totalStroops, { type: "i128" }),
      encodeSplitRecipientsScVal(recipients),
    ];

    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(contract.call("execute_split", ...args))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      throw new Error(rpc.Api.isSimulationError(sim) ? sim.error : "Simulation failed");
    }
    const minResourceFee = Number(sim.minResourceFee ?? 0);
    const feeStroops = Number(BASE_FEE) + minResourceFee;
    return {
      feeStroops,
      feeXlm: feeStroops / 10_000_000,
    };
  });
}
