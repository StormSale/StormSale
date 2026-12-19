/**
 * Live clearing state for affiliate sales (#719).
 *
 * The escrow contract lets a sale be claimed once
 * `ledger_timestamp >= sale.timestamp + campaign.clearing_period`, so the
 * countdown is measured against **ledger time**, not the browser clock:
 * {@link fetchLedgerClockOffset} reads the latest closed ledger from Horizon
 * and returns how far the browser clock is from it. The sale's timestamp and
 * claimed flag come from `get_sale(campaign_id, affiliate)` and the clearing
 * period from `get_campaign(campaign_id)`.
 */

import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  type xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import { rpcFallbackManager } from "./rpcFallback";

const STROOPS = 10_000_000;
const READ_ONLY_SOURCE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export interface OnChainSaleState {
  campaignId: number;
  /** Ledger timestamp (seconds) at which the sale was logged. */
  timestamp: number;
  /** The campaign's clearing period in seconds; 0 means claimable at once. */
  clearingPeriod: number;
  claimed: boolean;
  /** Sale amount and commission, whole token units. */
  amount: number;
  commission: number;
}

export interface SaleClearingDeps {
  getSale: (campaignId: number, affiliate: string) => Promise<unknown>;
  getCampaign: (campaignId: number) => Promise<unknown>;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const toInt = (value: unknown): number | null => {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
};

async function simulateRead(method: string, args: xdr.ScVal[]): Promise<unknown> {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const tx = new TransactionBuilder(new Account(READ_ONLY_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(new Contract(STELLAR_CONFIG.contractId).call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return scValToNative(sim.result.retval) as unknown;
    }
    throw new Error(`${method} simulation failed on Soroban RPC.`);
  });
}

export const defaultSaleClearingDeps: SaleClearingDeps = {
  getSale: (campaignId, affiliate) =>
    simulateRead("get_sale", [
      nativeToScVal(campaignId, { type: "u32" }),
      new Address(affiliate).toScVal(),
    ]),
  getCampaign: (campaignId) =>
    simulateRead("get_campaign", [nativeToScVal(campaignId, { type: "u32" })]),
};

/**
 * Reads a sale and its campaign's clearing period from the contract.
 * Throws when either is missing or malformed — never fills in defaults.
 */
export async function fetchOnChainSaleState(
  campaignId: number,
  affiliate: string,
  deps: SaleClearingDeps = defaultSaleClearingDeps,
): Promise<OnChainSaleState> {
  const [rawSale, rawCampaign] = await Promise.all([
    deps.getSale(campaignId, affiliate),
    deps.getCampaign(campaignId),
  ]);
  const sale = asRecord(rawSale);
  const campaign = asRecord(rawCampaign);
  const timestamp = toInt(sale?.timestamp);
  const amount = toInt(sale?.amount);
  const commission = toInt(sale?.commission);
  if (!sale || timestamp === null || amount === null || commission === null) {
    throw new Error(`No sale for this wallet was found on campaign #${campaignId}.`);
  }
  const clearingPeriod = toInt(campaign?.clearing_period);
  if (clearingPeriod === null) {
    throw new Error(`Campaign #${campaignId} could not be read on-chain.`);
  }
  return {
    campaignId,
    timestamp,
    clearingPeriod,
    claimed: sale.claimed === true,
    amount: amount / STROOPS,
    commission: commission / STROOPS,
  };
}

/**
 * Seconds to add to the browser clock to get ledger time, from the latest
 * closed ledger on Horizon. Throws on a failed or malformed response.
 */
export async function fetchLedgerClockOffset(
  fetchFn: typeof fetch = (...args) => fetch(...args),
  horizonUrl: string = STELLAR_CONFIG.horizonUrl,
  nowMs: () => number = Date.now,
): Promise<number> {
  const res = await fetchFn(`${horizonUrl.replace(/\/$/, "")}/ledgers?order=desc&limit=1`);
  if (!res.ok) throw new Error(`Horizon ledger request failed (HTTP ${res.status}).`);
  const body = asRecord(await res.json());
  const records = asRecord(body?._embedded)?.records;
  const closedAt = Array.isArray(records) ? asRecord(records[0])?.closed_at : undefined;
  const ledgerMs = typeof closedAt === "string" ? Date.parse(closedAt) : NaN;
  if (Number.isNaN(ledgerMs)) throw new Error("Horizon returned no ledger close time.");
  return Math.round((ledgerMs - nowMs()) / 1000);
}
