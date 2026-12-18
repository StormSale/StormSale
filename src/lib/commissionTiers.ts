/**
 * Tiered multi-level commission structure (Issue #102).
 *
 * An advertiser sets a base commission rate plus performance tiers: once an
 * affiliate's credited sales for the campaign reach a tier's threshold, that
 * tier's rate applies to their subsequent sales (e.g. base 10%, >100 sales
 * earns 15%, >500 sales earns 20%).
 *
 * ## On-chain mapping
 *
 * The deployed campaign escrow contract exposes no tier entrypoint
 * (`create_campaign`, `log_sale`, `claim_payout`, `get_campaign`,
 * `refund_escrow`), and `create_campaign` takes a single
 * `commission_rate: u32` in basis points. So the base rate is what goes
 * on-chain at creation, and the full tier table is kept as campaign
 * **metadata** keyed by campaign id — the same pattern as private-campaign
 * visibility in {@link ./campaignAccess}. {@link toOnChainTierMapping}
 * encodes the table in the contract's units (sales threshold `u32`, rate
 * basis points `u32`, base tier first at threshold 0) so it can be passed
 * verbatim once the contract grows a tier entrypoint, and
 * {@link resolveCommissionRatePercent} is the single function sale logging
 * should consult for an affiliate's current rate. Until the contract
 * enforces tiers itself, a caller bypassing this app is not stopped by
 * metadata — moving resolution into `log_sale` is the trustless follow-up.
 */

import { getLocalStorage } from "./storage";

export interface CommissionTier {
  /** Credited sales at which this tier starts applying (exclusive lower bound is threshold - 1). */
  minSales: number;
  /** Commission rate in percent, 1–50, matching the base-rate bounds. */
  ratePercent: number;
}

export interface CampaignCommissionTiers {
  campaignId: string;
  advertiser: string;
  baseRatePercent: number;
  tiers: CommissionTier[];
  updatedAt: number;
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
export const COMMISSION_TIERS_STORAGE_KEY = "stormsale_campaign_commission_tiers_v1";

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
 * positive whole sales counts in strictly increasing order, and each tier
 * must pay at least the previous level — a performance tier that pays less
 * than the level below it is a configuration mistake, not a feature.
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
 * Encodes the tier table in contract units: base tier first at threshold 0,
 * then tiers in ascending threshold order, rates as basis points — the same
 * conversion `create_campaign` applies to the base rate.
 */
export function toOnChainTierMapping(
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
): OnChainTierMappingEntry[] {
  const toBps = (ratePercent: number) => Math.floor(ratePercent * 100);
  return [
    { minSales: 0, rateBasisPoints: toBps(baseRatePercent) },
    ...[...tiers]
      .sort((a, b) => a.minSales - b.minSales)
      .map((tier) => ({ minSales: tier.minSales, rateBasisPoints: toBps(tier.ratePercent) })),
  ];
}

function loadAll(): Record<string, CampaignCommissionTiers> {
  try {
    const raw = getLocalStorage().getItem(COMMISSION_TIERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, CampaignCommissionTiers>;
  } catch {
    return {};
  }
}

/**
 * Persists a campaign's tier table. Throws on an invalid table so a broken
 * configuration is never stored; callers creating a campaign should treat a
 * storage failure as non-blocking (the escrow already exists on-chain).
 */
export function saveCampaignCommissionTiers(
  campaignId: number | string,
  advertiser: string,
  baseRatePercent: number,
  tiers: readonly CommissionTier[],
): CampaignCommissionTiers {
  const errors = validateCommissionTiers(baseRatePercent, tiers);
  if (errors.length > 0) {
    throw new Error(errors[0]);
  }
  const record: CampaignCommissionTiers = {
    campaignId: String(campaignId),
    advertiser,
    baseRatePercent,
    tiers: [...tiers].sort((a, b) => a.minSales - b.minSales),
    updatedAt: Date.now(),
  };
  const all = loadAll();
  all[record.campaignId] = record;
  getLocalStorage().setItem(COMMISSION_TIERS_STORAGE_KEY, JSON.stringify(all));
  return record;
}

/**
 * Reads a campaign's tier table, or `null` when this browser holds none or
 * the stored record no longer validates (corrupt/legacy data must not
 * silently set rates).
 */
export function getCampaignCommissionTiers(
  campaignId: number | string,
): CampaignCommissionTiers | null {
  const record = loadAll()[String(campaignId)];
  if (!record || !Array.isArray(record.tiers)) return null;
  if (validateCommissionTiers(record.baseRatePercent, record.tiers).length > 0) return null;
  return record;
}
