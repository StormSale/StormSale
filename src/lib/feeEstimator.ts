export type FeePriority = "standard" | "fast" | "surge";

export interface HorizonFeeStats {
  fee_charged: {
    min: string;
    mode: string;
    p50?: string;
    p90?: string;
    p99?: string;
  };
  max_fee?: {
    p90?: string;
  };
}

export interface FeeEstimate {
  lowStroops: number;
  standardStroops: number;
  fastStroops: number;
  surgeStroops: number;
  selectedStroops: number;
  selectedXlm: number;
  surgeWarning: boolean;
  warningMessage?: string;
}

export const STROOPS_PER_XLM = 10_000_000;
export const SURGE_WARNING_THRESHOLD_XLM = 0.05;
export const SURGE_WARNING_THRESHOLD_STROOPS = 500_000;

function parseStroops(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function stroopsToXlm(stroops: number): number {
  return Number((stroops / STROOPS_PER_XLM).toFixed(7));
}

export function estimateTransactionFees(
  stats: HorizonFeeStats,
  priority: FeePriority = "standard",
  overrideStroops?: number,
): FeeEstimate {
  const lowStroops = parseStroops(stats.fee_charged.min, 100);
  const standardStroops = Math.max(
    lowStroops,
    parseStroops(stats.fee_charged.p50 ?? stats.fee_charged.mode, 1_000),
  );
  const fastStroops = Math.max(
    standardStroops,
    parseStroops(stats.fee_charged.p90, standardStroops * 2),
  );
  const surgeStroops = Math.max(
    fastStroops,
    parseStroops(stats.fee_charged.p99 ?? stats.max_fee?.p90, fastStroops * 2),
  );

  const suggested =
    priority === "fast"
      ? fastStroops
      : priority === "surge"
        ? surgeStroops
        : standardStroops;

  const selectedStroops =
    typeof overrideStroops === "number" && Number.isFinite(overrideStroops) && overrideStroops >= 100
      ? Math.round(overrideStroops)
      : suggested;

  const selectedXlm = stroopsToXlm(selectedStroops);
  const surgeWarning = selectedStroops > SURGE_WARNING_THRESHOLD_STROOPS;

  return {
    lowStroops,
    standardStroops,
    fastStroops,
    surgeStroops,
    selectedStroops,
    selectedXlm,
    surgeWarning,
    warningMessage: surgeWarning
      ? `Network fee (${selectedXlm} XLM) exceeds ${SURGE_WARNING_THRESHOLD_XLM} XLM surge threshold.`
      : undefined,
  };
}
