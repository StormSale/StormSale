/**
 * Live advertiser campaigns (#691, #693, #700).
 *
 * Campaign ids come from the backend index (`GET /api/campaigns`, which
 * records each campaign's `onChainId`). Every campaign is then hydrated from
 * the escrow contract with `get_campaign(id)`, so budget, commission rate,
 * clearing period and active status are on-chain values, never index copies.
 * A campaign is kept when the connected wallet is its on-chain `advertiser`
 * or an approved operator (`is_operator(id, wallet)`).
 *
 * Nothing here falls back to fixtures: an unreachable index or RPC throws,
 * and callers show an error or an empty state instead of fabricated rows.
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
import { API_URL } from "../utils/api";
import type { Campaign } from "../features/b2b/campaigns/types";
import { formatClearingPeriod } from "./clearingPeriods";

/** Token amounts in the contract use 7 decimals (stroops for XLM). */
export const TOKEN_DECIMALS = 7;
/** Escrow is "low" once it falls below this share of the initial budget (#700). */
export const LOW_ESCROW_RATIO = 0.2;

const READ_ONLY_SOURCE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

/** The fields of the contract's `Campaign` struct, normalized. */
export interface OnChainCampaignState {
  campaignId: number;
  advertiser: string;
  /** Basis points: 500 = 5%. */
  commissionRateBps: number;
  clearingPeriodSecs: number;
  /** Remaining escrow budget in whole token units. */
  budget: number;
  active: boolean;
}

/** One row of the backend campaign index. */
export interface IndexedCampaign {
  onChainId: number;
  title?: string;
  createdAt?: string;
  /** Budget the campaign was registered with, used as the initial escrow. */
  budget?: number;
}

export interface AdvertiserCampaignDeps {
  listIndexedCampaigns: () => Promise<IndexedCampaign[]>;
  getCampaign: (campaignId: number) => Promise<unknown>;
  isOperator: (campaignId: number, address: string) => Promise<boolean>;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const toNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
};

/** Converts a raw i128 token amount (7 decimals) to whole units. */
export function fromTokenUnits(raw: unknown): number {
  if (typeof raw === "bigint") {
    const scale = 10n ** BigInt(TOKEN_DECIMALS);
    return Number(raw / scale) + Number(raw % scale) / Number(scale);
  }
  const value = toNumber(raw);
  return value === undefined ? 0 : value / 10 ** TOKEN_DECIMALS;
}

/**
 * Normalizes a decoded `get_campaign` value. Returns null when the value is
 * not a campaign record (the contract returned an error or nothing).
 */
export function parseOnChainCampaignState(
  raw: unknown,
  campaignId: number,
): OnChainCampaignState | null {
  const record = asRecord(raw);
  if (!record) return null;
  const advertiser = record.advertiser;
  const commission = toNumber(record.commission_rate);
  const clearing = toNumber(record.clearing_period);
  if (typeof advertiser !== "string" || commission === undefined || clearing === undefined) {
    return null;
  }
  return {
    campaignId: toNumber(record.id) ?? campaignId,
    advertiser,
    commissionRateBps: commission,
    clearingPeriodSecs: clearing,
    budget: fromTokenUnits(record.budget),
    active: record.active === true,
  };
}

/** Maps chain state plus index metadata to the dashboard's campaign row. */
export function toDashboardCampaign(
  state: OnChainCampaignState,
  meta: IndexedCampaign | undefined,
): Campaign {
  const initial = Math.max(meta?.budget ?? 0, state.budget);
  return {
    id: String(state.campaignId),
    onChainId: state.campaignId,
    name: meta?.title?.trim() || `Campaign #${state.campaignId}`,
    status: state.active ? "Active" : "Completed",
    commissionRate: state.commissionRateBps / 100,
    clearingPeriod: formatClearingPeriod(state.clearingPeriodSecs),
    totalSales: 0,
    totalRevenue: "—",
    totalCommissions: "—",
    affiliates: 0,
    createdAt: meta?.createdAt ? meta.createdAt.slice(0, 10) : "—",
    contractAddress: STELLAR_CONFIG.contractId,
    escrowInitial: initial,
    escrowBalance: state.budget,
    isRefunded: !state.active && state.budget === 0,
    initialBudgetXlm: initial,
    currentBalanceXlm: state.budget,
  };
}

/** Whether a campaign's remaining escrow is below {@link LOW_ESCROW_RATIO} of its initial budget. */
export function isLowEscrow(current: number, initial: number, ratio = LOW_ESCROW_RATIO): boolean {
  if (!(initial > 0)) return false;
  return current / initial < ratio;
}

/** Stellar Expert link for a confirmed transaction. */
export function explorerTxUrl(txHash: string): string {
  return `${STELLAR_CONFIG.explorerUrl}/tx/${txHash}`;
}

/** A Soroban transaction hash: 64 hex characters. */
export function isOnChainTxHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
}

/** Parses the backend `GET /campaigns` payload into on-chain ids. */
export function parseCampaignIndex(payload: unknown): IndexedCampaign[] {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(asRecord(payload)?.campaigns)
      ? (asRecord(payload)!.campaigns as unknown[])
      : null;
  if (!rows) throw new Error("Campaign index returned an unexpected payload.");
  const seen = new Set<number>();
  const result: IndexedCampaign[] = [];
  for (const row of rows) {
    const record = asRecord(row);
    const id = toNumber(record?.onChainId);
    if (!record || id === undefined || !Number.isInteger(id) || id < 0 || seen.has(id)) continue;
    seen.add(id);
    result.push({
      onChainId: id,
      title: typeof record.title === "string" ? record.title : undefined,
      createdAt: typeof record.createdAt === "string" ? record.createdAt : undefined,
      budget: toNumber(record.budget),
    });
  }
  return result;
}

async function simulateRead(method: string, args: xdr.ScVal[]): Promise<unknown> {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const contract = new Contract(STELLAR_CONFIG.contractId);
    const tx = new TransactionBuilder(new Account(READ_ONLY_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
      return scValToNative(sim.result.retval) as unknown;
    }
    throw new Error(`${method} simulation failed on Soroban RPC.`);
  });
}

export const defaultAdvertiserCampaignDeps: AdvertiserCampaignDeps = {
  listIndexedCampaigns: async () => {
    const res = await fetch(`${API_URL}/campaigns`);
    if (!res.ok) throw new Error(`Campaign index request failed (HTTP ${res.status}).`);
    return parseCampaignIndex(await res.json());
  },
  getCampaign: (campaignId) =>
    simulateRead("get_campaign", [nativeToScVal(campaignId, { type: "u32" })]),
  isOperator: async (campaignId, address) =>
    (await simulateRead("is_operator", [
      nativeToScVal(campaignId, { type: "u32" }),
      new Address(address).toScVal(),
    ])) === true,
};

/** Reads one campaign's live state; throws when the contract has no such campaign. */
export async function fetchOnChainCampaignState(
  campaignId: number,
  deps: Pick<AdvertiserCampaignDeps, "getCampaign"> = defaultAdvertiserCampaignDeps,
): Promise<OnChainCampaignState> {
  const state = parseOnChainCampaignState(await deps.getCampaign(campaignId), campaignId);
  if (!state) throw new Error(`Campaign #${campaignId} was not found on-chain.`);
  return state;
}

/**
 * Loads every indexed campaign the wallet owns or operates, hydrated from the
 * contract. Campaigns the index lists but the contract does not know are
 * skipped; an index or RPC outage throws.
 */
export async function fetchAdvertiserCampaigns(
  address: string,
  deps: Partial<AdvertiserCampaignDeps> = {},
): Promise<Campaign[]> {
  const resolved: AdvertiserCampaignDeps = { ...defaultAdvertiserCampaignDeps, ...deps };
  const index = await resolved.listIndexedCampaigns();
  const rows = await Promise.all(
    index.map(async (meta) => {
      let raw: unknown;
      try {
        raw = await resolved.getCampaign(meta.onChainId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // A failed simulation is how an unknown id surfaces; anything else is an outage.
        if (/simulation failed/i.test(message)) return null;
        throw error;
      }
      const state = parseOnChainCampaignState(raw, meta.onChainId);
      if (!state) return null;
      const owns =
        state.advertiser === address || (await resolved.isOperator(meta.onChainId, address));
      return owns ? toDashboardCampaign(state, meta) : null;
    }),
  );
  return rows
    .filter((row): row is Campaign => row !== null)
    .sort((a, b) => (b.onChainId ?? 0) - (a.onChainId ?? 0));
}
