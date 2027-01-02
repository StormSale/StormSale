/**
 * Dynamic Stellar base-fee estimation and fee-bump helpers for surge pricing.
 *
 * During congested ledgers Horizon's `/fee_stats` reports a higher accepted fee. These pure
 * helpers estimate a safe fee, offer 1.5x / 2x / custom bump choices for transactions that stay
 * unconfirmed, and format fee warnings in both stroops and XLM.
 */

export const STROOPS_PER_XLM = 10_000_000;
export const MIN_BASE_FEE_STROOPS = 100;
/** Hard ceiling for a user-chosen fee so a typo cannot drain an account. */
export const MAX_FEE_STROOPS = 10_000_000;
/** Ledger capacity usage at or above which the network is treated as surging. */
export const SURGE_CAPACITY_THRESHOLD = 0.8;
/** How long a submitted transaction may stay unconfirmed before a fee bump is offered. */
export const FEE_BUMP_PROMPT_AFTER_MS = 30_000;

export interface FeeStats {
  baseFeeStroops: number;
  p50Stroops: number;
  p90Stroops: number;
  p99Stroops: number;
  ledgerCapacityUsage: number;
}

export interface FeeEstimate extends FeeStats {
  recommendedFeeStroops: number;
  isSurging: boolean;
}

export type FeeBumpChoiceId = "1.5x" | "2x" | "custom";

export interface FeeBumpOption {
  id: FeeBumpChoiceId;
  label: string;
  feeStroops: number;
}

function toNumber(value: unknown, fallback: number): number {
  const n = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Fetches `GET {horizonUrl}/fee_stats` and normalises it to numeric stroop values. */
export async function fetchFeeStats(
  horizonUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<FeeStats> {
  const res = await fetchFn(`${horizonUrl.replace(/\/+$/, "")}/fee_stats`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch fee stats (HTTP ${res.status})`);
  }
  const body = (await res.json()) as Record<string, any>;
  const base = toNumber(body.last_ledger_base_fee, MIN_BASE_FEE_STROOPS);
  const charged = body.fee_charged ?? {};
  return {
    baseFeeStroops: base,
    p50Stroops: toNumber(charged.p50, base),
    p90Stroops: toNumber(charged.p90, base),
    p99Stroops: toNumber(charged.p99, base),
    ledgerCapacityUsage: toNumber(body.ledger_capacity_usage, 0),
  };
}

/** Turns raw fee stats into a recommended per-operation fee and a surge flag. */
export function estimateFee(stats: FeeStats): FeeEstimate {
  const isSurging =
    stats.ledgerCapacityUsage >= SURGE_CAPACITY_THRESHOLD ||
    stats.p90Stroops > stats.baseFeeStroops;
  const recommended = isSurging
    ? Math.max(stats.baseFeeStroops, stats.p90Stroops)
    : stats.baseFeeStroops;
  return { ...stats, recommendedFeeStroops: Math.min(recommended, MAX_FEE_STROOPS), isSurging };
}

/** Whether an unconfirmed transaction has waited long enough to prompt for a fee bump. */
export function shouldPromptFeeBump(
  submittedAtMs: number,
  confirmed: boolean,
  nowMs: number = Date.now(),
  afterMs: number = FEE_BUMP_PROMPT_AFTER_MS,
): boolean {
  return !confirmed && nowMs - submittedAtMs >= afterMs;
}

/** The 1.5x and 2x choices offered to the user (custom is entered separately). */
export function getFeeBumpOptions(currentFeeStroops: number): FeeBumpOption[] {
  const clamp = (n: number) => Math.min(Math.ceil(n), MAX_FEE_STROOPS);
  return [
    { id: "1.5x", label: "1.5x", feeStroops: clamp(currentFeeStroops * 1.5) },
    { id: "2x", label: "2x", feeStroops: clamp(currentFeeStroops * 2) },
  ];
}

/** Validates a user-entered custom fee; it must be a whole number above the current fee. */
export function resolveCustomFeeBump(
  currentFeeStroops: number,
  customStroops: number,
): { ok: true; feeStroops: number } | { ok: false; error: string } {
  if (!Number.isInteger(customStroops)) {
    return { ok: false, error: "Fee must be a whole number of stroops." };
  }
  if (customStroops <= currentFeeStroops) {
    return {
      ok: false,
      error: `Fee must be higher than the current ${currentFeeStroops} stroops.`,
    };
  }
  if (customStroops > MAX_FEE_STROOPS) {
    return { ok: false, error: `Fee cannot exceed ${MAX_FEE_STROOPS} stroops.` };
  }
  return { ok: true, feeStroops: customStroops };
}

/** Exact stroops -> XLM string (7 dp, trailing zeros trimmed) without float rounding. */
export function stroopsToXlmString(stroops: number): string {
  const whole = Math.floor(stroops / STROOPS_PER_XLM);
  const frac = String(stroops % STROOPS_PER_XLM)
    .padStart(7, "0")
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

/** Formats a fee in both units, e.g. `1,500 stroops (0.00015 XLM)`. */
export function formatFee(stroops: number): string {
  return `${stroops.toLocaleString("en-US")} stroops (${stroopsToXlmString(stroops)} XLM)`;
}

/** User-facing warning shown while the network is surging. */
export function formatFeeWarning(estimate: FeeEstimate): string {
  return `Network fees are elevated: ${formatFee(estimate.recommendedFeeStroops)} per operation (base ${formatFee(estimate.baseFeeStroops)}).`;
}
