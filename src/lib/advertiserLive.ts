/**
 * Live Stellar Testnet reads for the advertiser flows (#694, #697, #698, #699).
 *
 * Every function here talks to Soroban RPC through injectable dependencies so
 * the parsing and arithmetic are tested without a network, and so nothing in
 * the live path silently substitutes demo data.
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
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import { rpcFallbackManager } from "./rpcFallback";
import { percentToBasisPoints } from "./commissionTiers";

/** Mirrors the contract's `RoleType` enum (storage.rs in Storm-Contract). */
export type OnChainRole = "Admin" | "Advertiser" | "Affiliate" | "Auditor";

const ROLES: OnChainRole[] = ["Admin", "Advertiser", "Affiliate", "Auditor"];

/** `create_campaign` calls `check_role(.., Advertiser)`, which also admits Admin. */
export function canCreateCampaigns(role: OnChainRole): boolean {
  return role === "Advertiser" || role === "Admin";
}

/** `audit_sale` calls `check_role(.., Auditor)`, which also admits Admin. */
export function canAuditSales(role: OnChainRole): boolean {
  return role === "Auditor" || role === "Admin";
}

const READ_ONLY_SOURCE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const STROOPS_PER_XLM = 10_000_000;

export const stroopsToXlm = (stroops: bigint | number): number => Number(stroops) / STROOPS_PER_XLM;

// ---------------------------------------------------------------------------
// Contract instance storage (role and campaign count)
// ---------------------------------------------------------------------------

/** One decoded entry of the contract's instance storage map. */
export interface InstanceEntry {
  key: unknown;
  value: unknown;
}

/**
 * Reads the contract's instance storage, where `DataKey::Role(address)` and
 * `DataKey::CampaignCount` live. The contract exposes no `get_role` function,
 * so the role is read from the same entry `check_role` reads.
 */
export async function readInstanceStorage(
  contractId: string = STELLAR_CONFIG.contractId,
): Promise<InstanceEntry[]> {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const entry = await server.getContractData(
      contractId,
      xdr.ScVal.scvLedgerKeyContractInstance(),
      rpc.Durability.Persistent,
    );
    return decodeInstanceStorage(entry.val);
  });
}

/** Decodes a contract-instance ledger entry into native key/value pairs. */
export function decodeInstanceStorage(val: xdr.LedgerEntryData): InstanceEntry[] {
  if (val.type !== "contractData") return [];
  const stored = val.contractData.val;
  if (stored.type !== "scvContractInstance") return [];
  return (stored.instance.storage ?? []).map((item) => ({
    key: scValToNative(item.key),
    value: scValToNative(item.val),
  }));
}

/** A unit enum variant decodes as `["Name"]`; accept a bare string too. */
function variantName(value: unknown): string | null {
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return typeof value === "string" ? value : null;
}

/**
 * The role `check_role` would see for `address`: the stored `Role(address)`,
 * or `Affiliate` when none is stored (the contract's default).
 */
export function roleFromInstance(entries: InstanceEntry[], address: string): OnChainRole {
  for (const { key, value } of entries) {
    if (Array.isArray(key) && key[0] === "Role" && String(key[1]) === address) {
      const name = variantName(value);
      if (name && (ROLES as string[]).includes(name)) return name as OnChainRole;
    }
  }
  return "Affiliate";
}

/** `DataKey::CampaignCount`, the id of the newest campaign (ids start at 1). */
export function campaignCountFromInstance(entries: InstanceEntry[]): number {
  for (const { key, value } of entries) {
    if (variantName(key) === "CampaignCount") {
      const count = Number(value);
      return Number.isSafeInteger(count) && count > 0 ? count : 0;
    }
  }
  return 0;
}

export interface RoleDeps {
  readInstance: () => Promise<InstanceEntry[]>;
}

export async function fetchOnChainRole(
  address: string,
  deps: RoleDeps = { readInstance: () => readInstanceStorage() },
): Promise<OnChainRole> {
  return roleFromInstance(await deps.readInstance(), address);
}

// ---------------------------------------------------------------------------
// Pre-flight fee estimate (#697)
// ---------------------------------------------------------------------------

export interface CreateCampaignArgs {
  advertiser: string;
  commissionRatePercent: number;
  clearingPeriodSecs: number;
  budgetStroops: bigint;
  /** B2B campaigns are created through `create_targeted_campaign`. */
  audience?: "B2C" | "B2B";
}

/** The exact arguments `createCampaignContractCall` sends. */
export function createCampaignScArgs(args: CreateCampaignArgs): xdr.ScVal[] {
  return [
    new Address(args.advertiser).toScVal(),
    // Decimal-safe conversion (12.34% -> 1234 bps, not 1233 via float flooring);
    // same policy as the tier mapping in lib/commissionTiers.
    nativeToScVal(percentToBasisPoints(args.commissionRatePercent), { type: "u32" }),
    nativeToScVal(args.clearingPeriodSecs, { type: "u32" }),
    nativeToScVal(args.budgetStroops, { type: "i128" }),
  ];
}

/** The exact arguments `createTargetedCampaignContractCall` sends. */
export function targetedCampaignScArgs(args: CreateCampaignArgs): xdr.ScVal[] {
  return [
    ...createCampaignScArgs(args),
    nativeToScVal(args.audience === "B2B" ? 1 : 0, { type: "u32" }),
  ];
}

/** The fee a signed transaction pays: base inclusion fee plus the resource fee. */
export function totalFeeStroops(minResourceFee: string | number): bigint {
  return BigInt(BASE_FEE) + BigInt(minResourceFee);
}

/**
 * Dry-runs the create call the form will sign (`create_campaign`, or
 * `create_targeted_campaign` for B2B) with the advertiser's real account and
 * returns the estimated network fee in stroops. A failed simulation throws
 * with the RPC's reason; it is never replaced by a guessed fee.
 */
export async function simulateCreateCampaignFee(args: CreateCampaignArgs): Promise<bigint> {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const source = await server.getAccount(args.advertiser);
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(
        args.audience === "B2B"
          ? new Contract(STELLAR_CONFIG.contractId).call(
              "create_targeted_campaign",
              ...targetedCampaignScArgs(args),
            )
          : new Contract(STELLAR_CONFIG.contractId).call(
              "create_campaign",
              ...createCampaignScArgs(args),
            ),
      )
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      const method = args.audience === "B2B" ? "create_targeted_campaign" : "create_campaign";
      throw new Error(`${method} simulation failed: ${sim.error}`);
    }
    return totalFeeStroops(sim.minResourceFee);
  });
}

export interface FundingBreakdown {
  budgetXlm: number;
  feeXlm: number;
  /** Budget + fee, in XLM. For a non-XLM budget only the fee is paid in XLM. */
  totalXlm: number;
  /** True when spendable XLM covers what this transaction draws in XLM. */
  sufficient: boolean;
  shortfallXlm: number;
}

/**
 * Budget + estimated fee against spendable XLM (balance minus the minimum
 * reserve). Integer stroops throughout so a one-stroop shortfall is caught.
 */
export function fundingBreakdown(input: {
  budgetStroops: bigint;
  feeStroops: bigint;
  spendableXlm: number;
  budgetIsXlm: boolean;
}): FundingBreakdown {
  const spendable = BigInt(Math.floor(input.spendableXlm * STROOPS_PER_XLM));
  const drawnXlm = (input.budgetIsXlm ? input.budgetStroops : 0n) + input.feeStroops;
  const shortfall = drawnXlm > spendable ? drawnXlm - spendable : 0n;
  return {
    budgetXlm: stroopsToXlm(input.budgetStroops),
    feeXlm: stroopsToXlm(input.feeStroops),
    totalXlm: stroopsToXlm(input.budgetStroops + input.feeStroops),
    sufficient: shortfall === 0n,
    shortfallXlm: stroopsToXlm(shortfall),
  };
}

// ---------------------------------------------------------------------------
// Receipt (#698)
// ---------------------------------------------------------------------------

/** A Stellar transaction hash: 64 hex characters, no `0x` prefix. */
export function isStellarTxHash(hash: string | null | undefined): hash is string {
  return typeof hash === "string" && /^[0-9a-f]{64}$/i.test(hash);
}

export function explorerTxUrl(hash: string): string {
  return `${STELLAR_CONFIG.explorerUrl}/tx/${hash}`;
}

/** The campaign's shareable link, carrying the on-chain campaign id. */
export function campaignShareLink(
  campaignId: number,
  advertiser: string | null | undefined,
  origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string {
  const url = new URL(`/c/${campaignId}`, origin || "http://localhost");
  if (advertiser) url.searchParams.set("ref", advertiser);
  return url.toString();
}

/** `create_campaign` returns the new id as a u32; anything else is unknown. */
export function parseCampaignId(value: unknown): number | null {
  const id =
    typeof value === "number"
      ? value
      : typeof value === "bigint"
        ? Number(value)
        : typeof value === "string" && /^\d+$/.test(value)
          ? Number(value)
          : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// ---------------------------------------------------------------------------
// Overview KPIs (#699)
// ---------------------------------------------------------------------------

export interface LiveCampaign {
  id: number;
  advertiser: string;
  budgetStroops: bigint;
  active: boolean;
}

/** Normalizes a `get_campaign` result (the contract's `Campaign` struct). */
export function parseCampaign(raw: unknown): LiveCampaign | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = parseCampaignId(record.id);
  if (id === null || typeof record.advertiser !== "string") return null;
  let budget: bigint;
  try {
    budget = BigInt(record.budget as bigint | number | string);
  } catch {
    return null;
  }
  return {
    id,
    advertiser: record.advertiser,
    budgetStroops: budget,
    active: record.active === true,
  };
}

/** A decoded contract event: its topic symbols and its data tuple. */
export interface ContractEvent {
  topics: string[];
  value: unknown;
  txHash?: string;
  ledgerClosedAt?: string;
}

export interface AdvertiserKpis {
  activeCampaigns: number;
  totalCampaigns: number;
  totalLockedEscrowXlm: number;
  verifiedSales: number;
  paidCommissionsXlm: number;
  /** Escrow per active campaign, newest first, for the overview chart. */
  escrowByCampaign: { id: number; lockedXlm: number }[];
  /** The advertiser's recent contract events, newest first. */
  recentEvents: ContractEvent[];
}

export interface KpiDeps {
  readInstance: () => Promise<InstanceEntry[]>;
  getCampaign: (id: number) => Promise<unknown>;
  fetchEvents: () => Promise<ContractEvent[]>;
}

/** The newest campaigns scanned for the overview. */
export const MAX_CAMPAIGNS_SCANNED = 200;
const READ_BATCH = 10;

function campaignIdOf(value: unknown): number | null {
  return Array.isArray(value) ? parseCampaignId(value[0]) : null;
}

/**
 * Aggregates the advertiser's KPIs from live contract state: campaigns from
 * `get_campaign` (owned by `address`), verified sales from `sale/logged`
 * events, paid commissions from `payout/claimed` events on those campaigns.
 */
export async function fetchAdvertiserKpis(
  address: string,
  deps: KpiDeps = defaultKpiDeps,
): Promise<AdvertiserKpis> {
  const count = campaignCountFromInstance(await deps.readInstance());
  const ids: number[] = [];
  for (let id = count; id >= 1 && ids.length < MAX_CAMPAIGNS_SCANNED; id -= 1) ids.push(id);

  const mine: LiveCampaign[] = [];
  for (let i = 0; i < ids.length; i += READ_BATCH) {
    const batch = await Promise.all(ids.slice(i, i + READ_BATCH).map((id) => deps.getCampaign(id)));
    for (const raw of batch) {
      const campaign = parseCampaign(raw);
      if (campaign && campaign.advertiser === address) mine.push(campaign);
    }
  }
  const active = mine.filter((campaign) => campaign.active);
  const mineIds = new Set(mine.map((campaign) => campaign.id));

  const events = mineIds.size ? await deps.fetchEvents() : [];
  const relevant = events.filter((event) => {
    const id = campaignIdOf(event.value);
    return id !== null && mineIds.has(id);
  });

  let verifiedSales = 0;
  let paidStroops = 0n;
  for (const event of relevant) {
    const [kind, action] = event.topics;
    if (kind === "sale" && action === "logged") verifiedSales += 1;
    if (kind === "payout" && action === "claimed") {
      const commission = (event.value as unknown[])[2];
      try {
        paidStroops += BigInt(commission as bigint | number | string);
      } catch {
        // A malformed amount is not counted rather than guessed.
      }
    }
  }

  return {
    activeCampaigns: active.length,
    totalCampaigns: mine.length,
    totalLockedEscrowXlm: stroopsToXlm(active.reduce((sum, c) => sum + c.budgetStroops, 0n)),
    verifiedSales,
    paidCommissionsXlm: stroopsToXlm(paidStroops),
    escrowByCampaign: active.map((c) => ({ id: c.id, lockedXlm: stroopsToXlm(c.budgetStroops) })),
    recentEvents: [...relevant].reverse().slice(0, 5),
  };
}

const EVENT_LOOKBACK_LEDGERS = 100_000;

/** The oldest ledger to scan: the lookback, clamped to what the RPC retains. */
export function eventStartLedger(latestLedger: number, oldestLedger: number): number {
  return Math.max(oldestLedger, latestLedger - EVENT_LOOKBACK_LEDGERS, 1);
}

async function simulateGetCampaign(id: number): Promise<unknown> {
  return rpcFallbackManager.executeWithFallback(async (server) => {
    const tx = new TransactionBuilder(new Account(READ_ONLY_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(
        new Contract(STELLAR_CONFIG.contractId).call(
          "get_campaign",
          nativeToScVal(id, { type: "u32" }),
        ),
      )
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    return rpc.Api.isSimulationSuccess(sim) && sim.result ? scValToNative(sim.result.retval) : null;
  });
}

async function fetchContractEvents(): Promise<ContractEvent[]> {
  const topic = (name: string) => xdr.ScVal.scvSymbol(name).toXDR("base64");
  return rpcFallbackManager.executeWithFallback(async (server) => {
    // getEvents rejects a start ledger older than the RPC's retention window.
    const health = await server.getHealth();
    const res = await server.getEvents({
      startLedger: eventStartLedger(health.latestLedger, health.oldestLedger),
      filters: [
        {
          type: "contract",
          contractIds: [STELLAR_CONFIG.contractId],
          topics: [
            [topic("sale"), "*"],
            [topic("payout"), "*"],
            // camp/topup and camp/refund have two topics, camp/created three.
            [topic("camp"), "*"],
            [topic("camp"), "*", "*"],
          ],
        },
      ],
      limit: 1000,
    });
    return res.events.map((event) => ({
      topics: event.topic.map((t) => String(scValToNative(t))),
      value: scValToNative(event.value),
      txHash: event.txHash,
      ledgerClosedAt: event.ledgerClosedAt,
    }));
  });
}

const defaultKpiDeps: KpiDeps = {
  readInstance: () => readInstanceStorage(),
  getCampaign: simulateGetCampaign,
  fetchEvents: fetchContractEvents,
};

/** Dispatched after a campaign is created, topped up or refunded. */
export const CAMPAIGNS_CHANGED_EVENT = "stormsale:campaigns:changed";

export function announceCampaignsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CAMPAIGNS_CHANGED_EVENT));
}
