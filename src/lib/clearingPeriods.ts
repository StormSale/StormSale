/**
 * Campaign clearing periods (#701).
 *
 * The escrow contract stores `clearing_period` as a `u32` number of seconds and
 * lets an affiliate claim once `now >= sale.timestamp + clearing_period`, so
 * `0` means a payout can be claimed as soon as the sale is audited. Testnet
 * runs and instant-payout B2C programs use that preset.
 */

/** Largest value the contract's `u32` field can hold. */
export const MAX_CLEARING_PERIOD_SECS = 4_294_967_295;

export interface ClearingPeriodPreset {
  label: string;
  /** Seconds, as the string the forms keep in state. */
  value: string;
}

export const CLEARING_PERIOD_PRESETS: readonly ClearingPeriodPreset[] = [
  { label: "Instant (0s — Testnet / Fast Payout)", value: "0" },
  { label: "1 Hour", value: "3600" },
  { label: "24 Hours", value: "86400" },
  { label: "7 Days", value: "604800" },
  { label: "14 Days", value: "1209600" },
];

/**
 * Validates a clearing period entered as text. Returns an error message, or
 * null when the value is a whole number of seconds the contract can store.
 */
export function clearingPeriodError(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return "Clearing period is required";
  if (/^-\d+$/.test(value)) return "Clearing period cannot be negative";
  if (!/^\d+$/.test(value)) return "Clearing period must be a whole number of seconds";
  if (Number(value) > MAX_CLEARING_PERIOD_SECS) {
    return `Clearing period cannot exceed ${MAX_CLEARING_PERIOD_SECS} seconds`;
  }
  return null;
}

/** Short human label for a clearing period in seconds. */
export function formatClearingPeriod(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "Instant";
  const day = 86_400;
  const hour = 3_600;
  if (seconds % day === 0) {
    const days = seconds / day;
    return days === 1 ? "24 Hours" : `${days} Days`;
  }
  if (seconds % hour === 0) {
    const hours = seconds / hour;
    return hours === 1 ? "1 Hour" : `${hours} Hours`;
  }
  return `${seconds} seconds`;
}
