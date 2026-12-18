/**
 * Live matured claims for ClaimPayouts (#721).
 *
 * For every campaign in the backend index (`GET ${API_URL}/campaigns`), the
 * connected affiliate's sale is read with `get_sale(campaign_id, affiliate)`
 * and the clearing period with `get_campaign(campaign_id)`. The contract keys
 * one sale per (campaign, affiliate), and `claim_payout` does not require the
 * campaign to be active, so closed campaigns are queried too.
 *
 * Status comes only from on-chain fields, mirroring `claim_payout`:
 *   claimed        sale.claimed
 *   pending_audit  !sale.approved_by_auditor
 *   matured        approved && now >= sale.timestamp + clearing_period
 *   in_clearing    otherwise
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
import { STELLAR_CONFIG, type SupportedEscrowAssetCode } from "../config/stellar";
import { API_URL } from "../utils/api";
import { rpcFallbackManager } from "./rpcFallback";

const STROOPS = 10_000_000;
const READ_ONLY_SOURCE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
/** Contract error #6, `SaleNotFound`: this wallet has no sale on the campaign. */
const SALE_NOT_FOUND = /Error\(Contract, #6\)/;

export type OnChainClaimStatus = "claimed" | "matured" | "pending_audit" | "in_clearing";

export interface LiveClaimItem {
  campaignId: number;
  campaignName: string;
  advertiserAddress: string;
  maturedSalesCount: number;
  claimableXlm: number;
  clearingPeriodDays: number;
  lastSaleDate: string;
  status: OnChainClaimStatus;
  assetCode?: SupportedEscrowAssetCode;
}

export interface IndexedCampaign {
  id: number;
  title: string;
  currency?: string;
}

export interface LiveClaimDeps {
  listCampaigns: () => Promise<IndexedCampaign[]>;
  getCampaign: (campaignId: number) => Promise<unknown>;
  /** Resolves null when the wallet has no sale on the campaign. */
  getSale: (campaignId: number, affiliate: string) => Promise<unknown | null>;
  /** Current ledger-comparable time in seconds. */
  nowSeconds: () => number;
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

/** Derives a claim status strictly from the sale and campaign stored on-chain. */
export function deriveClaimStatus(
  sale: { claimed: boolean; approved_by_auditor: boolean; timestamp: number },
  clearingPeriod: number,
  nowSeconds: number,
): OnChainClaimStatus {
  if (sale.claimed) return "claimed";
  if (!sale.approved_by_auditor) return "pending_audit";
  if (nowSeconds >= sale.timestamp + clearingPeriod) return "matured";
  return "in_clearing";
}

/** Parses `GET /campaigns` into on-chain ids; rows without a numeric onChainId are skipped. */
export function parseIndexedCampaigns(body: unknown): IndexedCampaign[] {
  const rows = Array.isArray(body) ? body : asRecord(body)?.campaigns;
  if (!Array.isArray(rows)) throw new Error("Campaign index returned an unexpected response.");
  return rows
    .map(asRecord)
    .filter((r): r is Record<string, unknown> => r !== null)
    .filter((r) => /^\d+$/.test(String(r.onChainId ?? "")))
    .map((r) => ({
      id: Number(r.onChainId),
      title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : "",
      currency: typeof r.currency === "string" ? r.currency.toUpperCase() : undefined,
    }));
}

async function simulate(method: string, args: xdr.ScVal[]) {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const tx = new TransactionBuilder(new Account(READ_ONLY_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(new Contract(STELLAR_CONFIG.contractId).call(method, ...args))
      .setTimeout(30)
      .build();
    return server.simulateTransaction(tx);
  });
}

export const defaultLiveClaimDeps: LiveClaimDeps = {
  listCampaigns: async () => {
    const res = await fetch(`${API_URL}/campaigns`);
    if (!res.ok) throw new Error(`Campaign index request failed (HTTP ${res.status}).`);
    return parseIndexedCampaigns(await res.json());
  },
  getCampaign: async (campaignId) => {
    const sim = await simulate("get_campaign", [nativeToScVal(campaignId, { type: "u32" })]);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) return scValToNative(sim.result.retval);
    throw new Error(`get_campaign(${campaignId}) failed on Soroban RPC.`);
  },
  getSale: async (campaignId, affiliate) => {
    const sim = await simulate("get_sale", [
      nativeToScVal(campaignId, { type: "u32" }),
      new Address(affiliate).toScVal(),
    ]);
    if (rpc.Api.isSimulationSuccess(sim) && sim.result) return scValToNative(sim.result.retval);
    if (rpc.Api.isSimulationError(sim) && SALE_NOT_FOUND.test(sim.error)) return null;
    throw new Error(`get_sale(${campaignId}) failed on Soroban RPC.`);
  },
  nowSeconds: () => Math.floor(Date.now() / 1000),
};

/**
 * The connected affiliate's on-chain sales across every indexed campaign.
 * Throws when the index or an RPC read fails, so the UI can show an error
 * instead of an incomplete list.
 */
export async function fetchLiveMaturedClaims(
  affiliate: string,
  deps: LiveClaimDeps = defaultLiveClaimDeps,
): Promise<LiveClaimItem[]> {
  const campaigns = await deps.listCampaigns();
  const now = deps.nowSeconds();
  const items = await Promise.all(
    campaigns.map(async (indexed): Promise<LiveClaimItem | null> => {
      const sale = asRecord(await deps.getSale(indexed.id, affiliate));
      if (!sale) return null;
      const campaign = asRecord(await deps.getCampaign(indexed.id));
      const timestamp = toInt(sale.timestamp);
      const commission = toInt(sale.commission);
      const clearingPeriod = toInt(campaign?.clearing_period);
      if (timestamp === null || commission === null || clearingPeriod === null) {
        throw new Error(`Campaign #${indexed.id} returned an unreadable sale.`);
      }
      const asset = indexed.currency;
      return {
        campaignId: indexed.id,
        campaignName: indexed.title || `Campaign #${indexed.id}`,
        advertiserAddress: typeof campaign?.advertiser === "string" ? campaign.advertiser : "",
        maturedSalesCount: 1,
        claimableXlm: commission / STROOPS,
        clearingPeriodDays: Math.round((clearingPeriod / 86400) * 100) / 100,
        lastSaleDate: new Date(timestamp * 1000).toISOString().slice(0, 10),
        status: deriveClaimStatus(
          {
            claimed: sale.claimed === true,
            approved_by_auditor: sale.approved_by_auditor === true,
            timestamp,
          },
          clearingPeriod,
          now,
        ),
        assetCode:
          asset === "XLM" || asset === "USDC" || asset === "EURC"
            ? (asset as SupportedEscrowAssetCode)
            : undefined,
      };
    }),
  );
  return items.filter((item): item is LiveClaimItem => item !== null);
}
