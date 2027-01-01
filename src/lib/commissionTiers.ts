/**
 * Tiered multi-level commission structure (Issue #102).
 *
 * An advertiser sets a base commission rate plus performance tiers: once an
 * affiliate's credited sales for the campaign reach a tier's threshold, that
 * tier's rate applies to their subsequent sales (e.g. base 10%, >100 sales
 * earns 15%, >500 sales earns 20%).
 *
 * ## On-chain mapping — deferred
 *
 * The deployed campaign escrow contract exposes no tier entrypoint
 * (`create_campaign`, `log_sale`, `claim_payout`, `get_campaign`,
 * `refund_escrow`), and `create_campaign` takes a single
 * `commission_rate: u32` in basis points. So the base rate is what goes
 * on-chain at creation, and the full tier table is kept as campaign
 * **metadata** — the same pattern as private-campaign visibility in
 * {@link ./campaignAccess}. Tiers are configuration only today: no shipped
 * sale/payout workflow applies the schedule, so payouts remain at the base
 * rate until sale processing is wired to it. {@link toOnChainTierMapping}
 * encodes the table in the contract's units (sales threshold `u32`, rate
 * basis points `u32`, base tier first at threshold 0) so it can be passed
 * verbatim once the contract grows a tier entrypoint, and
 * {@link resolveCommissionRatePercent} is the single function sale logging
 * should consult for an affiliate's current rate. Moving resolution into
 * `log_sale` is the trustless follow-up. Until then the full mapping is
 * also sent to the backend in the campaign-metadata payload
 * ({@link buildCommissionTierMetadata}, posted by the create form keyed by
 * campaign id + creation tx hash) so affiliates/other devices can read the
 * schedule; that is backend persistence, not an on-chain write, and the UI
 * discloses that payouts stay at the base rate.
 *
 * ## Storage, scoping and recovery
 *
 * Each campaign's table lives under its own storage key, scoped to the
 * deployment (`live:<network>:<contractId>`) or to `mock`, so concurrent
 * saves for different campaigns never rewrite a shared map and mock records
 * can never collide with live ones. A save must carry a verified campaign
 * id (live: decoded from the create receipt, never a synthetic fallback).
 *
 * Because the escrow commits before the metadata write, the form persists a
 * **pending** schedule before creating the campaign and binds it to the
 * confirmed campaign id afterwards. If the save fails or the page is
 * interrupted, the pending record survives and can be restored against the
 * existing campaign with a save-only retry — never by creating (and funding)
 * the campaign again.
 *
 * Each creation attempt gets its **own** pending record (keyed by attempt
 * id), so a later submit can never overwrite an earlier attempt's unresolved
 * schedule, and acknowledging/discarding one attempt clears only that
 * attempt's record — a stale tab cannot clear a newer attempt's slot. The
 * attempt also records the creation transaction hash once known; save-only
 * recovery against a manually entered campaign id must present that same
 * hash, so a schedule cannot be attached to the wrong campaign. A pending
 * record with neither a bound campaign id nor a creation hash (e.g. the
 * page died before the receipt returned) cannot be verified against any
 * campaign and is refused rather than attached on trust.
 */

import { getLocalStorage } from "./storage";

export interface CommissionTier {
  /** Credited sales at which this tier starts applying. */
  minSales: number;
  /** Commission rate in percent, 1–50, matching the base-rate bounds. */
  ratePercent: number;
}

/**
 * Where a tier record belongs. Live records are scoped to their deployment
 * so the same campaign id on another network/contract is a different record;
 * mock/demo records are kept entirely separate.
 */
export type CommissionTierScope =
  { kind: "live"; network: string; contractId: string } | { kind: "mock" };

export const MOCK_TIER_SCOPE: CommissionTierScope = { kind: "mock" };

export interface CampaignCommissionTiers {
  campaignId: string;
  advertiser: string;
  baseRatePercent: number;
  tiers: CommissionTier[];
  scope: CommissionTierScope;
  updatedAt: number;
}

/**
 * A tier schedule that has not (yet) been saved against its campaign.
 * `campaignId` is null until the create receipt confirms it; the record is
 * written before creation so an interruption cannot lose the schedule.
 */
export interface PendingCommissionTiers {
  /**
   * Unique id for this creation attempt. Pending records are stored per
   * attempt, so attempts never overwrite or clear each other.
   */
  attemptId: string;
  campaignId: string | null;
  /**
   * Hash of the transaction that created the campaign, recorded as soon as
   * the receipt returns one. Save-only recovery against a manually entered
   * campaign id must present this hash as evidence the id belongs to this
   * attempt. Null until creation reports a hash.
   */
  creationTxHash: string | null;
  /** Campaign name for backend metadata retries; null for legacy records. */
  campaignName?: string | null;
  advertiser: string;
  baseRatePercent: number;
  tiers: CommissionTier[];
  scope: CommissionTierScope;
  createdAt: number;
}

/** One row of the tier table in contract units. */
export interface OnChainTierMappingEntry {
  /** Sales threshold as a Soroban `u32`. */
  minSales: number;
  /** Rate in basis points as a Soroban `u32` (15% = 1500). */
  rateBasisPoints: number;
}

export const MIN_COMMISSION_RATE_PERCENT = 1;
export const MAX_COMMISSION_RATE_PERCENT = 50;
/** Additional tiers beyond the base rate. */
export const MAX_COMMISSION_TIERS = 5;
/** Largest sales threshold the contract's `u32` can hold. */
export const MAX_TIER_MIN_SALES = 4_294_967_295;
/** Legacy whole-map store (v1); read-only fallback, never written. */
export const COMMISSION_TIERS_STORAGE_KEY = "stormsale_campaign_commission_tiers_v1";
export const COMMISSION_TIERS_KEY_PREFIX = "stormsale_campaign_commission_tiers_v2";
/** Legacy single-slot pending store (v1); migrated on read, never written. */
export const PENDING_COMMISSION_TIERS_KEY_PREFIX = "stormsale_pending_commission_tiers_v1";
/** Per-attempt pending store (v2): one key per creation attempt. */
export const PENDING_COMMISSION_TIERS_V2_KEY_PREFIX = "stormsale_pending_commission_tiers_v2";

function scopeKey(scope: CommissionTierScope): string {
  return scope.kind === "mock" ? "mock" : `live:${scope.network}:${scope.contractId}`;
}

function campaignKey(scope: CommissionTierScope, campaignId: string): string {
  return `${COMMISSION_TIERS_KEY_PREFIX}:${scopeKey(scope)}:${campaignId}`;
}

function legacyPendingKey(scope: CommissionTierScope, advertiser: string): string {
  return `${PENDING_COMMISSION_TIERS_KEY_PREFIX}:${scopeKey(scope)}:${advertiser}`;
}

function pendingAttemptPrefix(scope: CommissionTierScope, advertiser: string): string {
  return `${PENDING_COMMISSION_TIERS_V2_KEY_PREFIX}:${scopeKey(scope)}:${advertiser}:`;
}

function pendingAttemptKey(
  scope: CommissionTierScope,
  advertiser: string,
  attemptId: string,
): string {
  return `${pendingAttemptPrefix(scope, advertiser)}${attemptId}`;
}

function newAttemptId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  return `attempt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeTxHash(txHash: string | null | undefined): string | null {
  if (typeof txHash !== "string") return null;
  const trimmed = txHash.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

function isValidRate(ratePercent: number): boolean {
  return (
    Number.isFinite(ratePercent) &&
    ratePercent >= MIN_COMMISSION_RATE_PERCENT &&
    ratePercent <= MAX_COMMISSION_RATE_PERCENT
  );
}

/**
 * Validates a tier table against the base rate. Returns human-readable
 * errors; an empty array means the table is usable. Thresholds must be
 * positive whole sales counts within the contract's `u32` range, in strictly
 * increasing order, and each tier must pay at least the previous level — a
 * performance tier that pays less than the level below it is a configuration
 * mistake, not a feature.
 */
export function validateCommissionTiers(
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
): string[] {
  const errors: string[] = [];

  if (!isValidRate(baseRatePercent)) {
    errors.push(
      `Base commission rate must be between ${MIN_COMMISSION_RATE_PERCENT}% and ${MAX_COMMISSION_RATE_PERCENT}%.`,
    );
  }
  if (tiers.length > MAX_COMMISSION_TIERS) {
    errors.push(`At most ${MAX_COMMISSION_TIERS} commission tiers are supported.`);
  }

  let previousThreshold = 0;
  let previousRate = baseRatePercent;
  tiers.forEach((tier, index) => {
    const label = `Tier ${index + 1}`;
    if (!Number.isInteger(tier.minSales) || tier.minSales <= 0) {
      errors.push(`${label}: sales threshold must be a positive whole number.`);
    } else if (tier.minSales > MAX_TIER_MIN_SALES) {
      errors.push(
        `${label}: sales threshold must not exceed ${MAX_TIER_MIN_SALES} (the contract's u32 maximum).`,
      );
    } else if (tier.minSales <= previousThreshold) {
      errors.push(
        `${label}: sales threshold must be greater than the previous tier's (${previousThreshold}).`,
      );
    } else {
      previousThreshold = tier.minSales;
    }

    if (!isValidRate(tier.ratePercent)) {
      errors.push(
        `${label}: rate must be between ${MIN_COMMISSION_RATE_PERCENT}% and ${MAX_COMMISSION_RATE_PERCENT}%.`,
      );
    } else if (Number.isFinite(previousRate) && tier.ratePercent < previousRate) {
      errors.push(
        `${label}: rate ${tier.ratePercent}% is below the previous level's ${previousRate}%.`,
      );
    } else {
      previousRate = tier.ratePercent;
    }
  });

  return errors;
}

/**
 * The rate an affiliate with `creditedSales` sales on this campaign earns
 * right now: the highest tier whose threshold they have reached, else the
 * base rate. Assumes a table that passed {@link validateCommissionTiers};
 * unsorted input is still resolved by threshold, not array order.
 */
export function resolveCommissionRatePercent(
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
  creditedSales: number,
): number {
  const sales = Number.isFinite(creditedSales) && creditedSales > 0 ? creditedSales : 0;
  let rate = baseRatePercent;
  let bestThreshold = 0;
  for (const tier of tiers) {
    if (sales >= tier.minSales && tier.minSales > bestThreshold) {
      bestThreshold = tier.minSales;
      rate = tier.ratePercent;
    }
  }
  return rate;
}

/**
 * Converts a percent rate to basis points without floating-point flooring:
 * 12.34% is exactly 1234 bps even though `12.34 * 100` is 1233.999… in
 * binary floating point. Precision policy: rates are rounded half-up to the
 * nearest basis point (two decimal places of percent), applied identically
 * to the base rate sent to `create_campaign` and to every tier rate.
 */
export function percentToBasisPoints(ratePercent: number): number {
  if (!Number.isFinite(ratePercent)) return 0;
  const sign = ratePercent < 0 ? -1 : 1;
  // Use the shortest round-trip decimal (String), never a fixed-precision
  // render: toFixed(10) would round 12.34499999999 up to 12.3450000000 and
  // convert to 1235 bps instead of 1234. Scale in BigInt arithmetic,
  // rounding half-up only at basis-point precision.
  const rendered = String(Math.abs(ratePercent));
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(rendered);
  if (!match) return 0;
  const digits = BigInt(match[1] + (match[2] ?? ""));
  // bps = rate * 100; exponent shifts the decimal point accordingly.
  const shift = Number(match[3] ?? 0) - (match[2]?.length ?? 0) + 2;
  let scaled: bigint;
  if (shift >= 0) {
    scaled = digits * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    scaled = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }
  return sign * Number(scaled);
}

/**
 * Encodes the tier table in contract units: base tier first at threshold 0,
 * then tiers in ascending threshold order, rates as basis points — the same
 * conversion `create_campaign` applies to the base rate. Throws on a table
 * that fails validation (including thresholds outside the `u32` range) so a
 * mapping that could never be submitted is never produced.
 */
export function toOnChainTierMapping(
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
): OnChainTierMappingEntry[] {
  const errors = validateCommissionTiers(baseRatePercent, tiers);
  if (errors.length > 0) {
    throw new Error(errors[0]);
  }
  return [
    { minSales: 0, rateBasisPoints: percentToBasisPoints(baseRatePercent) },
    ...[...tiers]
      .sort((a, b) => a.minSales - b.minSales)
      .map((tier) => ({
        minSales: tier.minSales,
        rateBasisPoints: percentToBasisPoints(tier.ratePercent),
      })),
  ];
}

/** A campaign id is only usable once verified: a positive `u32` integer. */
/** Backend-persisted tier schedule: percent table + contract-unit mapping. */
export interface CommissionTierMetadata {
  baseRatePercent: number;
  tiers: CommissionTier[];
  /** Base tier first at threshold 0, rates in basis points (contract units). */
  onChainMapping: OnChainTierMappingEntry[];
}

/**
 * The fullest honest tier payload for campaign-metadata persistence: the
 * advertiser's percent table plus its contract-unit encoding, ready to be
 * applied verbatim once the escrow contract exposes a tier entrypoint.
 * Throws on an invalid table (via {@link toOnChainTierMapping}).
 */
export function buildCommissionTierMetadata(
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
): CommissionTierMetadata {
  return {
    baseRatePercent,
    tiers: [...tiers].sort((a, b) => a.minSales - b.minSales),
    onChainMapping: toOnChainTierMapping(baseRatePercent, tiers),
  };
}

export function isVerifiedCampaignId(campaignId: number | string | null | undefined): boolean {
  if (campaignId === null || campaignId === undefined || campaignId === "") return false;
  const numeric = typeof campaignId === "number" ? campaignId : Number(campaignId);
  return Number.isInteger(numeric) && numeric > 0 && numeric <= MAX_TIER_MIN_SALES;
}

function parseStoredTiers(value: unknown): CommissionTier[] | null {
  if (!Array.isArray(value)) return null;
  const tiers: CommissionTier[] = [];
  for (const element of value) {
    if (!element || typeof element !== "object" || Array.isArray(element)) return null;
    const { minSales, ratePercent } = element as Record<string, unknown>;
    if (typeof minSales !== "number" || typeof ratePercent !== "number") return null;
    tiers.push({ minSales, ratePercent });
  }
  return tiers;
}

function parseStoredRecord(
  value: unknown,
  expectedCampaignId: string,
  scope: CommissionTierScope,
): CampaignCommissionTiers | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.advertiser !== "string" || typeof record.baseRatePercent !== "number") {
    return null;
  }
  const tiers = parseStoredTiers(record.tiers);
  if (!tiers) return null;
  if (validateCommissionTiers(record.baseRatePercent, tiers).length > 0) return null;
  return {
    campaignId: expectedCampaignId,
    advertiser: record.advertiser,
    baseRatePercent: record.baseRatePercent,
    tiers,
    scope,
    updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
  };
}

/**
 * Reads one campaign's record from its own key. Distinguishes "no record"
 * (`null` with no error) from an unreadable store: corrupt JSON throws so a
 * save never silently treats existing state as empty and overwrites it.
 */
function readCampaignRecord(
  scope: CommissionTierScope,
  campaignId: string,
): CampaignCommissionTiers | null {
  const raw = getLocalStorage().getItem(campaignKey(scope, campaignId));
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `Stored commission tiers for campaign ${campaignId} are unreadable; refusing to overwrite them.`,
    );
  }
  const record = parseStoredRecord(parsed, campaignId, scope);
  if (!record) {
    throw new Error(
      `Stored commission tiers for campaign ${campaignId} are malformed; refusing to overwrite them.`,
    );
  }
  return record;
}

/**
 * Persists a campaign's tier table under its own scoped key. Throws on an
 * invalid table, an unverified campaign id, an unreadable existing record,
 * or an attempt to replace another advertiser's schedule — a broken or
 * misattributed configuration is never stored. Callers creating a campaign
 * should keep the pending record (see {@link savePendingCommissionTiers})
 * until this succeeds, and treat a failure as non-blocking for the escrow.
 */
export function saveCampaignCommissionTiers(
  campaignId: number | string,
  advertiser: string,
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
  scope: CommissionTierScope = MOCK_TIER_SCOPE,
): CampaignCommissionTiers {
  if (!isVerifiedCampaignId(campaignId)) {
    throw new Error(
      "Commission tiers need a verified campaign id from the create receipt; refusing to save against an unverified id.",
    );
  }
  const errors = validateCommissionTiers(baseRatePercent, tiers);
  if (errors.length > 0) {
    throw new Error(errors[0]);
  }
  const id = String(Number(campaignId));
  const existing = readCampaignRecord(scope, id);
  if (existing && existing.advertiser !== advertiser) {
    throw new Error(
      `Campaign ${id} already has a tier schedule from a different advertiser; refusing to replace it.`,
    );
  }
  const record: CampaignCommissionTiers = {
    campaignId: id,
    advertiser,
    baseRatePercent,
    tiers: [...tiers].sort((a, b) => a.minSales - b.minSales),
    scope,
    updatedAt: Date.now(),
  };
  getLocalStorage().setItem(campaignKey(scope, id), JSON.stringify(record));
  return record;
}

/**
 * Reads a campaign's tier table, or `null` when this browser holds none or
 * the stored record no longer validates (corrupt/legacy data must not
 * silently set rates). Falls back to the legacy v1 whole-map store for
 * records written before per-campaign keys, validated the same way.
 */
export function getCampaignCommissionTiers(
  campaignId: number | string,
  scope: CommissionTierScope = MOCK_TIER_SCOPE,
): CampaignCommissionTiers | null {
  if (!isVerifiedCampaignId(campaignId)) return null;
  const id = String(Number(campaignId));
  try {
    const record = readCampaignRecord(scope, id);
    if (record) return record;
  } catch {
    return null;
  }
  // Legacy v1 fallback (pre-scoping records; mock scope only, since v1 had
  // no deployment separation and live records must not be guessed at).
  if (scope.kind !== "mock") return null;
  try {
    const raw = getLocalStorage().getItem(COMMISSION_TIERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parseStoredRecord((parsed as Record<string, unknown>)[id], id, scope);
  } catch {
    return null;
  }
}

function parsePendingRecord(
  value: unknown,
  advertiser: string,
  scope: CommissionTierScope,
  fallbackAttemptId: string,
): PendingCommissionTiers | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.baseRatePercent !== "number") return null;
  const tiers = parseStoredTiers(record.tiers);
  if (!tiers || validateCommissionTiers(record.baseRatePercent, tiers).length > 0) return null;
  const campaignId =
    record.campaignId === null || record.campaignId === undefined
      ? null
      : String(record.campaignId);
  if (campaignId !== null && !isVerifiedCampaignId(campaignId)) return null;
  return {
    attemptId:
      typeof record.attemptId === "string" && record.attemptId !== ""
        ? record.attemptId
        : fallbackAttemptId,
    campaignId,
    creationTxHash: normalizeTxHash(
      typeof record.creationTxHash === "string" ? record.creationTxHash : null,
    ),
    campaignName: typeof record.campaignName === "string" ? record.campaignName : null,
    advertiser,
    baseRatePercent: record.baseRatePercent,
    tiers,
    scope,
    createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
  };
}

/**
 * Retains a tier schedule that still needs saving against its campaign.
 * Written before campaign creation (campaignId null) and re-written with the
 * confirmed id / creation hash afterwards, so any interruption leaves a
 * recoverable record.
 *
 * Without an `attemptId` this starts a **new** attempt under its own key —
 * it never overwrites another attempt's unresolved schedule. Pass the
 * existing record's `attemptId` (e.g. by spreading the record) to update
 * that same attempt when binding the campaign id / creation hash.
 */
export function savePendingCommissionTiers(
  pending: Omit<PendingCommissionTiers, "createdAt" | "attemptId" | "creationTxHash"> & {
    createdAt?: number;
    attemptId?: string;
    creationTxHash?: string | null;
  },
): PendingCommissionTiers {
  const errors = validateCommissionTiers(pending.baseRatePercent, pending.tiers);
  if (errors.length > 0) {
    throw new Error(errors[0]);
  }
  if (pending.campaignId !== null && !isVerifiedCampaignId(pending.campaignId)) {
    throw new Error("Pending commission tiers carry an unverified campaign id.");
  }
  const record: PendingCommissionTiers = {
    ...pending,
    attemptId: pending.attemptId ?? newAttemptId(),
    campaignId: pending.campaignId === null ? null : String(Number(pending.campaignId)),
    creationTxHash: normalizeTxHash(pending.creationTxHash),
    tiers: [...pending.tiers].sort((a, b) => a.minSales - b.minSales),
    createdAt: pending.createdAt ?? Date.now(),
  };
  getLocalStorage().setItem(
    pendingAttemptKey(record.scope, record.advertiser, record.attemptId),
    JSON.stringify(record),
  );
  return record;
}

/**
 * Every unresolved pending schedule for this advertiser + deployment,
 * oldest attempt first. Includes the legacy single-slot (v1) record when
 * present: it is migrated to its own per-attempt key, and if that write
 * fails the record is still returned so recovery is not lost.
 *
 * Malformed individual records are skipped, but a storage **access**
 * failure throws — callers holding an in-memory record must keep showing
 * it rather than treating the failure as "nothing pending".
 */
export function getAllPendingCommissionTiers(
  advertiser: string,
  scope: CommissionTierScope = MOCK_TIER_SCOPE,
): PendingCommissionTiers[] {
  const storage = getLocalStorage();
  const prefix = pendingAttemptPrefix(scope, advertiser);
  const byAttempt = new Map<string, PendingCommissionTiers>();

  // Storage access errors propagate (see docstring); only malformed
  // record contents are skipped.
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const record = parsePendingRecord(parsed, advertiser, scope, key.slice(prefix.length));
    if (record) byAttempt.set(record.attemptId, record);
  }

  // Legacy single-slot record: another tab may rewrite it while we read,
  // so recheck the raw value before retaining/migrating — never migrate a
  // stale snapshot over a newer record, and never remove a legacy slot
  // whose contents changed under us.
  let legacyRaw = storage.getItem(legacyPendingKey(scope, advertiser));
  for (let attempt = 0; legacyRaw !== null && attempt < 3; attempt += 1) {
    let legacy: PendingCommissionTiers | null;
    try {
      const parsed: unknown = JSON.parse(legacyRaw);
      const createdAt =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>).createdAt
          : undefined;
      legacy = parsePendingRecord(
        parsed,
        advertiser,
        scope,
        `legacy-${typeof createdAt === "number" ? createdAt : 0}`,
      );
    } catch {
      legacy = null;
    }
    if (!legacy) break;
    const rechecked = storage.getItem(legacyPendingKey(scope, advertiser));
    if (rechecked !== legacyRaw) {
      // Slot changed during the read: discard the stale snapshot and
      // re-read the current record instead of retaining the old one.
      legacyRaw = rechecked;
      continue;
    }
    if (!byAttempt.has(legacy.attemptId)) {
      byAttempt.set(legacy.attemptId, legacy);
      try {
        storage.setItem(
          pendingAttemptKey(scope, advertiser, legacy.attemptId),
          JSON.stringify(legacy),
        );
        // Only remove the legacy slot if it still holds the record we
        // migrated; a newer write there must survive for the next read.
        if (storage.getItem(legacyPendingKey(scope, advertiser)) === legacyRaw) {
          storage.removeItem(legacyPendingKey(scope, advertiser));
        }
      } catch {
        // Migration is best-effort: the in-memory record above still
        // drives recovery, and the legacy key remains for the next read.
      }
    }
    break;
  }

  return [...byAttempt.values()].sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * The oldest unresolved pending schedule, or `null`. Prefer
 * {@link getAllPendingCommissionTiers} when every attempt matters.
 * Storage access failures read as `null` here for legacy callers; the
 * form uses the throwing list read so it can keep in-memory records.
 */
export function getPendingCommissionTiers(
  advertiser: string,
  scope: CommissionTierScope = MOCK_TIER_SCOPE,
): PendingCommissionTiers | null {
  try {
    return getAllPendingCommissionTiers(advertiser, scope)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Clears pending schedule(s). With an `attemptId`, only that attempt's
 * record is removed — a stale tab acknowledging or discarding its own
 * attempt can never clear a newer attempt's slot. Without one, every
 * pending record for the advertiser + deployment is removed.
 */
export function clearPendingCommissionTiers(
  advertiser: string,
  scope: CommissionTierScope = MOCK_TIER_SCOPE,
  attemptId?: string,
): void {
  const storage = getLocalStorage();
  if (attemptId !== undefined) {
    storage.removeItem(pendingAttemptKey(scope, advertiser, attemptId));
    if (attemptId.startsWith("legacy-")) {
      // Delete the legacy slot only if it still holds the cleared attempt:
      // another tab may have written a newer record there since our read.
      const raw = storage.getItem(legacyPendingKey(scope, advertiser));
      if (raw !== null) {
        let holdsClearedAttempt = false;
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const record = parsed as Record<string, unknown>;
            const slotAttemptId =
              typeof record.attemptId === "string" && record.attemptId !== ""
                ? record.attemptId
                : `legacy-${typeof record.createdAt === "number" ? record.createdAt : 0}`;
            holdsClearedAttempt = slotAttemptId === attemptId;
          }
        } catch {
          holdsClearedAttempt = false;
        }
        if (holdsClearedAttempt) storage.removeItem(legacyPendingKey(scope, advertiser));
      }
    }
    return;
  }
  const prefix = pendingAttemptPrefix(scope, advertiser);
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
  storage.removeItem(legacyPendingKey(scope, advertiser));
}

/**
 * Save-only recovery: writes a pending schedule against its confirmed
 * campaign and clears **that attempt's** pending record. Never creates a
 * campaign, so it can be retried safely after a storage failure or
 * interruption.
 *
 * The target must be verified as this attempt's campaign before anything
 * is written or cleared:
 * - a record already bound to a campaign id only restores against that id;
 * - an unbound record requires `evidenceTxHash` matching the creation
 *   transaction hash recorded for the attempt — a manually entered id on
 *   its own proves nothing, even for the same advertiser;
 * - a record with neither a bound id nor a creation hash cannot be
 *   verified against any campaign and is refused (and retained).
 */
export function restorePendingCommissionTiers(
  pending: PendingCommissionTiers,
  campaignId: number | string,
  evidenceTxHash?: string | null,
): CampaignCommissionTiers {
  if (!isVerifiedCampaignId(campaignId)) {
    throw new Error(
      "Commission tiers need a verified campaign id from the create receipt; refusing to save against an unverified id. The pending record was kept.",
    );
  }
  if (pending.campaignId !== null && String(Number(campaignId)) !== pending.campaignId) {
    throw new Error(
      `This tier schedule belongs to campaign #${pending.campaignId}, not #${campaignId}; refusing to attach it to a different campaign. The pending record was kept.`,
    );
  }
  const evidence = normalizeTxHash(evidenceTxHash);
  if (pending.creationTxHash !== null && evidence !== null && evidence !== pending.creationTxHash) {
    throw new Error(
      "The creation transaction hash does not match this tier schedule's creation attempt; refusing to attach it to that campaign. The pending record was kept.",
    );
  }
  if (pending.campaignId === null) {
    if (pending.creationTxHash === null) {
      throw new Error(
        "This tier schedule has no confirmed campaign id or creation transaction hash on record, so it cannot be verified against a manually entered campaign. It was kept pending; discard it if no campaign was created for it.",
      );
    }
    if (evidence === null) {
      throw new Error(
        "Enter the creation transaction hash for this campaign so the tier schedule can be verified against its creation attempt before saving. The pending record was kept.",
      );
    }
    if (evidence !== pending.creationTxHash) {
      throw new Error(
        "The creation transaction hash does not match this tier schedule's creation attempt; refusing to attach it to that campaign. The pending record was kept.",
      );
    }
  }
  const record = saveCampaignCommissionTiers(
    campaignId,
    pending.advertiser,
    pending.baseRatePercent,
    pending.tiers,
    pending.scope,
  );
  clearPendingCommissionTiers(pending.advertiser, pending.scope, pending.attemptId);
  return record;
}
