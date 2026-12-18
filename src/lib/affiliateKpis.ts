/**
 * Live affiliate KPIs for the AffiliateOverview dashboard (issue #710).
 *
 * Source of truth is the chain, never local fixtures:
 *  - `log_sale` / `claim_payout` contract events are read from Soroban RPC
 *    `getEvents` (the indexed event stream for the escrow contract), and
 *  - each discovered sale is re-read with a simulated `get_sale` contract
 *    query (falling back to the live event payload itself when the contract
 *    exposes no sale id / the read fails), with `get_campaign` supplying the
 *    clearing period / commission rate when a sale record omits them.
 *
 * Bucketing:
 *  - Pending Commission: unclaimed sales that are unaudited (or audit state
 *    unknown) or still inside their clearing period.
 *  - Ready to Claim: unclaimed sales that are audited AND matured.
 *  - Total Claimed: sum of indexed `claim_payout` events for the affiliate;
 *    when no claim events are indexed, the sum of sales flagged claimed
 *    (never both, so a claimed sale is not double-counted).
 *
 * There are no mock fallbacks: an unknown/new affiliate yields clean zeros
 * and a chain/config failure throws so the UI can show 0.00 XLM + an error.
 */
import {
  Account,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import { rpcFallbackManager } from "./rpcFallback";

/** Window event dispatched after a successful local `claim_payout`. */
export const CLAIM_PAYOUT_EVENT = "stormsale:claim-payout";

export function dispatchClaimPayoutEvent(detail?: Record<string, unknown>): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CLAIM_PAYOUT_EVENT, { detail }));
  }
}

export interface AffiliateSaleRecord {
  id?: string;
  campaignId?: number;
  affiliate: string;
  /** Commission owed to the affiliate, in XLM (not stroops). */
  commissionXlm: number;
  /** Sale time, unix seconds. */
  timestampSecs?: number;
  clearingPeriodSecs?: number;
  /** true = auditor-approved; false/undefined = not (yet) approved. */
  audited?: boolean;
  claimed?: boolean;
}

export interface AffiliateClaimEvent {
  id?: string;
  campaignId?: number;
  affiliate: string;
  amountXlm: number;
  timestampSecs?: number;
  txHash?: string;
}

export interface AffiliateKpis {
  pendingXlm: number;
  readyToClaimXlm: number;
  totalClaimedXlm: number;
  salesCount: number;
  claimCount: number;
  /** True when the affiliate has no sales and no claims on chain. */
  isEmpty: boolean;
  recentClaims: AffiliateClaimEvent[];
}

export const EMPTY_AFFILIATE_KPIS: AffiliateKpis = {
  pendingXlm: 0,
  readyToClaimXlm: 0,
  totalClaimedXlm: 0,
  salesCount: 0,
  claimCount: 0,
  isEmpty: true,
  recentClaims: [],
};

export function formatXlm(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${safe.toFixed(2)} XLM`;
}

const round7 = (n: number) => Math.round(n * 1e7) / 1e7;
const isValidAmount = (n: number) => Number.isFinite(n) && n > 0;

/**
 * Pure KPI bucketing. Sales/claims belonging to another affiliate, invalid
 * amounts, and duplicate ids are ignored.
 */
export function computeAffiliateKpis(input: {
  affiliateAddress: string;
  sales: AffiliateSaleRecord[];
  claimEvents?: AffiliateClaimEvent[];
  nowSecs?: number;
}): AffiliateKpis {
  const affiliate = input.affiliateAddress.trim().toLowerCase();
  const nowSecs = input.nowSecs ?? Math.floor(Date.now() / 1000);
  if (!affiliate) return { ...EMPTY_AFFILIATE_KPIS, recentClaims: [] };

  const seenSales = new Set<string>();
  let pending = 0;
  let ready = 0;
  let claimedFromSales = 0;
  let salesCount = 0;

  for (const sale of input.sales ?? []) {
    if (!sale || sale.affiliate?.trim().toLowerCase() !== affiliate) continue;
    if (!isValidAmount(sale.commissionXlm)) continue;
    if (sale.id) {
      if (seenSales.has(sale.id)) continue;
      seenSales.add(sale.id);
    }
    salesCount += 1;
    if (sale.claimed) {
      claimedFromSales += sale.commissionXlm;
      continue;
    }
    const matured =
      sale.timestampSecs === undefined ||
      sale.clearingPeriodSecs === undefined ||
      nowSecs >= sale.timestampSecs + sale.clearingPeriodSecs;
    if (sale.audited === true && matured) ready += sale.commissionXlm;
    else pending += sale.commissionXlm;
  }

  const seenClaims = new Set<string>();
  const claims: AffiliateClaimEvent[] = [];
  for (const claim of input.claimEvents ?? []) {
    if (!claim || claim.affiliate?.trim().toLowerCase() !== affiliate) continue;
    if (!isValidAmount(claim.amountXlm)) continue;
    const key =
      claim.id ??
      (claim.txHash ? `${claim.txHash}:${claim.campaignId ?? ""}:${claim.amountXlm}` : undefined);
    if (key) {
      if (seenClaims.has(key)) continue;
      seenClaims.add(key);
    }
    claims.push(claim);
  }
  const claimedFromEvents = claims.reduce((acc, c) => acc + c.amountXlm, 0);
  const totalClaimed = claimedFromEvents > 0 ? claimedFromEvents : claimedFromSales;

  return {
    pendingXlm: round7(pending),
    readyToClaimXlm: round7(ready),
    totalClaimedXlm: round7(totalClaimed),
    salesCount,
    claimCount: claims.length,
    isEmpty: salesCount === 0 && claims.length === 0,
    recentClaims: [...claims]
      .sort((a, b) => (b.timestampSecs ?? 0) - (a.timestampSecs ?? 0))
      .slice(0, 3),
  };
}

/* ------------------------------------------------------------------ */
/* Normalizing raw contract / event payloads                           */
/* ------------------------------------------------------------------ */

type RawRecord = Record<string, unknown>;

function asRecord(value: unknown): RawRecord | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as RawRecord;
  }
  return null;
}

function pick(record: RawRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

/**
 * XLM amount from a raw field. Bigints are stroops (i128 on chain); plain
 * numbers are already XLM (indexer shape); integer strings from i128 fields
 * are stroops when they exceed any plausible XLM commission (> 1e9).
 */
export function toXlmAmount(value: unknown): number | undefined {
  if (typeof value === "bigint") return Number(value) / 1e7;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (!Number.isFinite(n)) return undefined;
    return Number.isInteger(n) && Math.abs(n) > 1e9 ? n / 1e7 : n;
  }
  return undefined;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function toBool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (/^(true|yes|approved|audited|claimed)$/i.test(value)) return true;
    if (/^(false|no|pending|unclaimed)$/i.test(value)) return false;
  }
  return undefined;
}

function toTimestampSecs(value: unknown): number | undefined {
  const n = toNumber(value);
  if (n === undefined || n <= 0) return undefined;
  return n > 1e11 ? Math.floor(n / 1000) : Math.floor(n);
}

const AUDITED_STATUSES = new Set(["cleared", "unlocked", "ready", "matured", "approved"]);
const CLAIMED_STATUSES = new Set(["claimed", "paid", "settled", "completed"]);

/**
 * Normalize a raw `get_sale` result / `log_sale` event payload / indexer sale
 * into an {@link AffiliateSaleRecord}. Returns null when the payload cannot
 * be attributed to an affiliate or carries no commission.
 *
 * `fallback` supplies fields known from context (event topic/time, campaign
 * clearing period + commission rate) for payloads that omit them.
 */
export function normalizeSaleRecord(
  raw: unknown,
  fallback: Partial<AffiliateSaleRecord> & { commissionRatePercent?: number } = {},
): AffiliateSaleRecord | null {
  // Positional tuple payloads, e.g. (campaign_id, affiliate, amount).
  let record = asRecord(raw);
  if (!record && Array.isArray(raw)) {
    record = {};
    for (const item of raw) {
      const nested = asRecord(item);
      if (nested) Object.assign(record, nested);
      else if (typeof item === "string" && /^[GC][A-Z2-7]{55}$/.test(item)) {
        record.affiliate ??= item;
      } else if (typeof item === "bigint") record.amount ??= item;
      else if (typeof item === "number" && record.campaign_id === undefined) {
        record.campaign_id = item;
      }
    }
  }
  if (!record) return null;

  const affiliateRaw = pick(record, ["affiliate", "affiliate_address", "affiliateAddress"]);
  const affiliate =
    (typeof affiliateRaw === "string" ? affiliateRaw : undefined) ?? fallback.affiliate;
  if (!affiliate) return null;

  let commissionXlm = toXlmAmount(
    pick(record, [
      "commission",
      "commission_amount",
      "commissionAmount",
      "commissionEarnedXlm",
      "commission_xlm",
      "payout",
      "payout_amount",
    ]),
  );
  if (commissionXlm === undefined) {
    const saleAmount = toXlmAmount(
      pick(record, ["amount", "sale_amount", "saleAmount", "amountXlm", "gross_amount"]),
    );
    const rate =
      toNumber(pick(record, ["commission_rate", "commissionRate", "rate"])) ??
      fallback.commissionRatePercent;
    if (saleAmount !== undefined && rate !== undefined) {
      // Rates arrive as percent (10 = 10%) or basis points (1000 = 10%).
      commissionXlm = saleAmount * (rate > 100 ? rate / 10_000 : rate / 100);
    } else if (saleAmount !== undefined && fallback.commissionXlm !== undefined) {
      commissionXlm = fallback.commissionXlm;
    }
  }
  if (commissionXlm === undefined || !isValidAmount(commissionXlm)) return null;

  const statusRaw = pick(record, ["status", "state"]);
  const status = typeof statusRaw === "string" ? statusRaw.toLowerCase() : undefined;

  const idRaw = pick(record, ["id", "sale_id", "saleId"]);
  const campaignId =
    toNumber(pick(record, ["campaign_id", "campaignId", "campaign"])) ?? fallback.campaignId;

  return {
    id: idRaw !== undefined ? String(idRaw) : fallback.id,
    campaignId: campaignId !== undefined ? Math.trunc(campaignId) : undefined,
    affiliate,
    commissionXlm,
    timestampSecs:
      toTimestampSecs(pick(record, ["timestamp", "created_at", "createdAt", "time"])) ??
      fallback.timestampSecs,
    clearingPeriodSecs:
      toNumber(
        pick(record, ["clearing_period", "clearingPeriod", "clearingPeriodSecs", "clearing"]),
      ) ?? fallback.clearingPeriodSecs,
    audited:
      toBool(
        pick(record, ["audited", "is_audited", "approved", "is_approved", "audit_approved"]),
      ) ?? (status && AUDITED_STATUSES.has(status) ? true : fallback.audited),
    claimed:
      toBool(pick(record, ["claimed", "is_claimed", "paid", "is_paid"])) ??
      (status && CLAIMED_STATUSES.has(status) ? true : fallback.claimed),
  };
}

/** Normalize a raw `claim_payout` event payload / indexer claim. */
export function normalizeClaimEvent(
  raw: unknown,
  fallback: Partial<AffiliateClaimEvent> = {},
): AffiliateClaimEvent | null {
  let record = asRecord(raw);
  if (!record && Array.isArray(raw)) {
    record = {};
    for (const item of raw) {
      const nested = asRecord(item);
      if (nested) Object.assign(record, nested);
      else if (typeof item === "string" && /^[GC][A-Z2-7]{55}$/.test(item)) {
        record.affiliate ??= item;
      } else if (typeof item === "bigint") record.amount ??= item;
      else if (typeof item === "number" && record.campaign_id === undefined) {
        record.campaign_id = item;
      }
    }
  }
  if (!record) return null;

  const affiliateRaw = pick(record, ["affiliate", "affiliate_address", "affiliateAddress"]);
  const affiliate =
    (typeof affiliateRaw === "string" ? affiliateRaw : undefined) ?? fallback.affiliate;
  const amountXlm =
    toXlmAmount(
      pick(record, [
        "amount",
        "amountXlm",
        "payout",
        "payout_amount",
        "claimed_amount",
        "commission",
      ]),
    ) ?? fallback.amountXlm;
  if (!affiliate || amountXlm === undefined || !isValidAmount(amountXlm)) return null;

  const idRaw = pick(record, ["id", "claim_id"]);
  const campaignId =
    toNumber(pick(record, ["campaign_id", "campaignId", "campaign"])) ?? fallback.campaignId;
  return {
    id: idRaw !== undefined ? String(idRaw) : fallback.id,
    campaignId: campaignId !== undefined ? Math.trunc(campaignId) : undefined,
    affiliate,
    amountXlm,
    timestampSecs:
      toTimestampSecs(pick(record, ["timestamp", "created_at", "createdAt", "time"])) ??
      fallback.timestampSecs,
    txHash: fallback.txHash,
  };
}

/* ------------------------------------------------------------------ */
/* Live chain reads (injectable at the chain boundary for tests)       */
/* ------------------------------------------------------------------ */

export interface RawContractEvent {
  id: string;
  topicName: string;
  /** Decoded event value (scValToNative), plus any topic payload fields. */
  value: unknown;
  ledgerClosedAt?: string;
  txHash?: string;
}

export interface AffiliateKpiDeps {
  fetchEvents: (contractId: string) => Promise<RawContractEvent[]>;
  getSale: (saleId: string) => Promise<unknown>;
  getCampaign: (campaignId: number) => Promise<unknown>;
  contractId?: string;
  nowSecs?: number;
}

const PLACEHOLDER_CONTRACT_ID = /^CAAA+$/;
const EVENT_LOOKBACK_LEDGERS = 100_000;
const EVENT_PAGE_LIMIT = 1000;
const MAX_EVENT_PAGES = 20;
const READ_ONLY_SOURCE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export function isPlausibleStellarAddress(address: string | null | undefined): boolean {
  return typeof address === "string" && /^[GC][A-Z2-7]{55}$/.test(address.trim());
}

async function simulateRead(method: string, args: ReturnType<typeof nativeToScVal>[]) {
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

const defaultDeps: AffiliateKpiDeps = {
  fetchEvents: async (contractId) => {
    const topic = (name: string) => nativeToScVal(name, { type: "symbol" }).toXDR("base64");
    const filters = [
      {
        type: "contract" as const,
        contractIds: [contractId],
        topics: [[topic("log_sale")], [topic("claim_payout")]],
      },
    ];
    return rpcFallbackManager.executeWithFallback(async (server) => {
      const latest = await server.getLatestLedger();
      const startLedger = Math.max(1, latest.sequence - EVENT_LOOKBACK_LEDGERS);
      const events: RawContractEvent[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
        const res = cursor
          ? await server.getEvents({ filters, cursor, limit: EVENT_PAGE_LIMIT })
          : await server.getEvents({ filters, startLedger, limit: EVENT_PAGE_LIMIT });
        for (const event of res.events) {
          const topicName = String(scValToNative(event.topic[0]) ?? "");
          // Extra topics often carry indexed fields (affiliate, campaign…);
          // merge decoded topic values under the event value when possible.
          const extraTopics = event.topic.slice(1).map((t) => scValToNative(t) as unknown);
          const value = scValToNative(event.value) as unknown;
          events.push({
            id: event.id,
            topicName,
            value: extraTopics.length > 0 ? [value, ...extraTopics] : value,
            ledgerClosedAt: event.ledgerClosedAt,
            txHash: event.txHash,
          });
        }
        if (res.events.length < EVENT_PAGE_LIMIT || !res.cursor || res.cursor === cursor) break;
        cursor = res.cursor;
      }
      return events;
    });
  },
  getSale: (saleId) => {
    const numeric = Number(saleId);
    const arg = Number.isSafeInteger(numeric)
      ? nativeToScVal(numeric, { type: "u64" })
      : nativeToScVal(saleId, { type: "string" });
    return simulateRead("get_sale", [arg]);
  },
  getCampaign: (campaignId) =>
    simulateRead("get_campaign", [nativeToScVal(campaignId, { type: "u32" })]),
};

/** Best-effort id/affiliate/campaign extraction from a sale payload. */
function looseSaleFields(raw: unknown): {
  saleId?: string;
  affiliate?: string;
  campaignId?: number;
} {
  const records: RawRecord[] = [];
  const collect = (value: unknown) => {
    const record = asRecord(value);
    if (record) records.push(record);
    else if (Array.isArray(value)) value.forEach(collect);
  };
  collect(raw);
  const merged: RawRecord = Object.assign({}, ...records);
  const affiliateRaw = pick(merged, ["affiliate", "affiliate_address", "affiliateAddress"]);
  const idRaw = pick(merged, ["id", "sale_id", "saleId"]);
  const campaignId = toNumber(pick(merged, ["campaign_id", "campaignId", "campaign"]));
  return {
    saleId: idRaw !== undefined ? String(idRaw) : undefined,
    affiliate: typeof affiliateRaw === "string" ? affiliateRaw : undefined,
    campaignId: campaignId !== undefined ? Math.trunc(campaignId) : undefined,
  };
}

/**
 * Fetch live KPIs for an affiliate. No wallet / implausible address returns
 * clean zeros without touching the network (brand-new affiliate state).
 * Chain or configuration failures throw — callers show 0.00 XLM + an error,
 * never a fabricated balance.
 */
export async function fetchAffiliateKpis(
  affiliateAddress: string | null | undefined,
  deps: Partial<AffiliateKpiDeps> = {},
): Promise<AffiliateKpis> {
  const address = affiliateAddress?.trim() ?? "";
  if (!isPlausibleStellarAddress(address)) {
    return { ...EMPTY_AFFILIATE_KPIS, recentClaims: [] };
  }
  const contractId = deps.contractId ?? STELLAR_CONFIG.contractId;
  if (!contractId || PLACEHOLDER_CONTRACT_ID.test(contractId)) {
    throw new Error(
      "StormSale escrow contract is not configured (VITE_STORMSALE_CONTRACT_ID), so live KPIs are unavailable.",
    );
  }
  const fetchEvents = deps.fetchEvents ?? defaultDeps.fetchEvents;
  const getSale = deps.getSale ?? defaultDeps.getSale;
  const getCampaign = deps.getCampaign ?? defaultDeps.getCampaign;

  const events = await fetchEvents(contractId);

  const campaignCache = new Map<number, Promise<RawRecord | null>>();
  const campaignFields = (campaignId?: number) => {
    if (campaignId === undefined) return Promise.resolve(null);
    if (!campaignCache.has(campaignId)) {
      campaignCache.set(
        campaignId,
        getCampaign(campaignId)
          .then((raw) => asRecord(raw))
          .catch(() => null),
      );
    }
    return campaignCache.get(campaignId)!;
  };

  const sales: AffiliateSaleRecord[] = [];
  const claimEvents: AffiliateClaimEvent[] = [];

  for (const event of events) {
    const eventSecs = event.ledgerClosedAt
      ? Math.floor(Date.parse(event.ledgerClosedAt) / 1000) || undefined
      : undefined;
    if (event.topicName === "claim_payout") {
      const claim = normalizeClaimEvent(event.value, {
        id: event.id,
        timestampSecs: eventSecs,
        txHash: event.txHash,
      });
      if (claim && claim.affiliate.toLowerCase() === address.toLowerCase()) {
        claimEvents.push(claim);
      }
      continue;
    }
    if (event.topicName !== "log_sale") continue;

    const loose = looseSaleFields(event.value);
    // Skip other affiliates' sales before spending a get_sale read on them,
    // unless the event payload does not name the affiliate at all.
    if (loose.affiliate && loose.affiliate.toLowerCase() !== address.toLowerCase()) continue;

    let sale = normalizeSaleRecord(event.value, { timestampSecs: eventSecs });
    // Only read the campaign when the sale payload cannot stand alone
    // (no commission derivable, or clearing period unknown).
    let campaignFallback: {
      timestampSecs?: number;
      clearingPeriodSecs?: number;
      commissionRatePercent?: number;
    } = { timestampSecs: eventSecs };
    if (!sale || sale.clearingPeriodSecs === undefined) {
      const campaign = await campaignFields(loose.campaignId);
      if (campaign) {
        campaignFallback = {
          timestampSecs: eventSecs,
          clearingPeriodSecs: toNumber(
            pick(campaign, ["clearing_period", "clearingPeriod", "clearingPeriodSecs"]),
          ),
          commissionRatePercent: toNumber(
            pick(campaign, ["commission_rate", "commissionRate", "rate"]),
          ),
        };
        sale =
          normalizeSaleRecord(event.value, campaignFallback) ??
          (sale ? { ...sale, clearingPeriodSecs: campaignFallback.clearingPeriodSecs } : null);
      }
    }

    if (loose.saleId !== undefined) {
      try {
        const onChain = normalizeSaleRecord(await getSale(loose.saleId), {
          ...campaignFallback,
          id: loose.saleId,
          affiliate: address,
          campaignId: loose.campaignId,
        });
        if (onChain) sale = onChain;
      } catch {
        // Keep the live event payload; a failed re-read must not invent data
        // or drop a sale the chain already indexed.
      }
    }
    if (sale) sales.push(sale);
  }

  return computeAffiliateKpis({
    affiliateAddress: address,
    sales,
    claimEvents,
    nowSecs: deps.nowSecs,
  });
}
