/**
 * Historical clearing period compliance & SLA deviation engine (Issue #186).
 *
 * Compares each campaign's configured clearing window (promised SLA) with the
 * actual timestamps at which commissions were claimed/settled, then rolls the
 * data up into per-campaign SLA scorecards and a platform settlement velocity.
 */

export interface ClearingSettlementRecord {
  id: string;
  campaignId: string;
  campaignName: string;
  merchant: string;
  /** Configured clearing period advertised to affiliates, in hours. */
  promisedClearingHours: number;
  /** Sale timestamp (ISO string or epoch ms). */
  saleAt: string | number;
  /** Actual payout settlement timestamp (ISO string or epoch ms). */
  settledAt: string | number;
  amountXlm: number;
}

export type ClearingStatus = "on-time" | "delayed" | "critical";

export interface ClearingSettlementEvaluation {
  record: ClearingSettlementRecord;
  actualHours: number;
  deviationHours: number;
  deviationPercent: number;
  onTime: boolean;
  status: ClearingStatus;
  promisedDeadline: number;
  settledAtMs: number;
  saleAtMs: number;
}

export interface ClearingCampaignScorecardRow {
  campaignId: string;
  campaignName: string;
  merchant: string;
  promisedClearingHours: number;
  averageActualHours: number;
  averageDeviationHours: number;
  maxDeviationHours: number;
  settlementCount: number;
  onTimeCount: number;
  delayedCount: number;
  onTimeRate: number;
  totalSettledXlm: number;
  slaBreached: boolean;
  status: ClearingStatus;
}

export interface ClearingComplianceSummary {
  totalSettlements: number;
  onTimeSettlements: number;
  delayedSettlements: number;
  /** Percentage (0–100) of settlements completed within the promised SLA. */
  onTimePercent: number;
  averageSettlementVelocityHours: number;
  averageDeviationHours: number;
  delayedCampaignCount: number;
  rows: ClearingCampaignScorecardRow[];
}

const HOUR_MS = 60 * 60 * 1000;
const round = (value: number, precision = 2) => {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
};

export function toEpochMs(value: string | number): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Parses campaign clearing periods such as "7 Days", "14d", "72h" or a numeric
 * hour count into hours.
 */
export function parseClearingPeriodToHours(value: string | number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, value);
  }
  if (typeof value !== "string") return 0;
  const normalized = value.trim().toLowerCase();
  const numeric = parseFloat(normalized.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(numeric)) return 0;
  if (normalized.includes("week") || /^\d+(?:\.\d+)?\s*w$/.test(normalized)) return numeric * 168;
  if (normalized.includes("day") || /^\d+(?:\.\d+)?\s*d$/.test(normalized)) return numeric * 24;
  return numeric;
}

export function formatDurationHours(hours: number): string {
  if (!Number.isFinite(hours)) return "0m";
  const totalMinutes = Math.max(0, Math.round(hours * 60));
  const days = Math.floor(totalMinutes / (24 * 60));
  const remainingHours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${remainingHours}h`;
  if (remainingHours > 0) return `${remainingHours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatPromisedSla(hours: number): string {
  if (hours % 24 === 0 && hours >= 24) {
    const days = hours / 24;
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  return `${round(hours, 1)}h`;
}

export function evaluateClearingSettlement(
  record: ClearingSettlementRecord,
): ClearingSettlementEvaluation {
  const saleAtMs = toEpochMs(record.saleAt);
  const settledAtMs = toEpochMs(record.settledAt);
  const promisedHours = Math.max(0, Number(record.promisedClearingHours) || 0);
  const actualHours = Math.max(0, (settledAtMs - saleAtMs) / HOUR_MS);
  const deviationHours = actualHours - promisedHours;
  const deviationPercent = promisedHours > 0 ? (deviationHours / promisedHours) * 100 : 0;
  const onTime = actualHours <= promisedHours;
  const status: ClearingStatus = onTime
    ? "on-time"
    : deviationHours > promisedHours * 0.5
      ? "critical"
      : "delayed";

  return {
    record,
    saleAtMs,
    settledAtMs,
    actualHours,
    deviationHours,
    deviationPercent,
    onTime,
    status,
    promisedDeadline: saleAtMs + promisedHours * HOUR_MS,
  };
}

export function buildClearingComplianceSummary(
  records: ClearingSettlementRecord[],
): ClearingComplianceSummary {
  const valid = (Array.isArray(records) ? records : []).filter(
    (record) =>
      record &&
      Number.isFinite(toEpochMs(record.saleAt)) &&
      Number.isFinite(toEpochMs(record.settledAt)) &&
      toEpochMs(record.settledAt) >= toEpochMs(record.saleAt),
  );

  const evaluations = valid.map(evaluateClearingSettlement);
  const groups = new Map<
    string,
    {
      campaignId: string;
      campaignName: string;
      merchant: string;
      promisedClearingHours: number;
      count: number;
      onTimeCount: number;
      delayedCount: number;
      totalActualHours: number;
      totalDeviationHours: number;
      maxDeviationHours: number;
      maxDeviation: number;
      totalSettledXlm: number;
    }
  >();

  for (const evaluation of evaluations) {
    const { record } = evaluation;
    const key = String(record.campaignId);
    const existing = groups.get(key) ?? {
      campaignId: key,
      campaignName: record.campaignName,
      merchant: record.merchant,
      promisedClearingHours: Number(record.promisedClearingHours) || 0,
      count: 0,
      onTimeCount: 0,
      delayedCount: 0,
      totalActualHours: 0,
      totalDeviationHours: 0,
      maxDeviationHours: -Infinity,
      maxDeviation: -Infinity,
      totalSettledXlm: 0,
    };

    existing.count += 1;
    if (evaluation.onTime) existing.onTimeCount += 1;
    else existing.delayedCount += 1;
    existing.totalActualHours += evaluation.actualHours;
    existing.totalDeviationHours += evaluation.deviationHours;
    existing.maxDeviationHours = Math.max(existing.maxDeviationHours, evaluation.deviationHours);
    existing.maxDeviation = Math.max(existing.maxDeviation, evaluation.deviationHours);
    existing.totalSettledXlm += Number(record.amountXlm) || 0;
    groups.set(key, existing);
  }

  const rows: ClearingCampaignScorecardRow[] = Array.from(groups.values())
    .map((group) => {
      const averageActualHours = group.count > 0 ? group.totalActualHours / group.count : 0;
      const averageDeviationHours =
        group.count > 0 ? group.totalDeviationHours / group.count : 0;
      const onTimeRate = group.count > 0 ? (group.onTimeCount / group.count) * 100 : 100;
      const slaBreached =
        group.delayedCount > 0 || averageActualHours > group.promisedClearingHours;
      const delayedRate = group.count > 0 ? group.delayedCount / group.count : 0;
      const status: ClearingStatus =
        group.delayedCount === 0 && !slaBreached
          ? "on-time"
          : delayedRate > 0.1 || averageActualHours > group.promisedClearingHours
            ? "critical"
            : "delayed";

      return {
        campaignId: group.campaignId,
        campaignName: group.campaignName,
        merchant: group.merchant,
        promisedClearingHours: group.promisedClearingHours,
        averageActualHours: round(averageActualHours, 1),
        averageDeviationHours: round(averageDeviationHours, 1),
        maxDeviationHours: round(
          Number.isFinite(group.maxDeviationHours) ? group.maxDeviationHours : 0,
          1,
        ),
        settlementCount: group.count,
        onTimeCount: group.onTimeCount,
        delayedCount: group.delayedCount,
        onTimeRate: round(onTimeRate, 1),
        totalSettledXlm: round(group.totalSettledXlm, 2),
        slaBreached,
        status,
      };
    })
    .sort((a, b) => {
      if (a.slaBreached !== b.slaBreached) return a.slaBreached ? -1 : 1;
      return b.delayedCount - a.delayedCount || a.campaignName.localeCompare(b.campaignName);
    });

  const totalSettlements = evaluations.length;
  const onTimeSettlements = evaluations.filter((evaluation) => evaluation.onTime).length;
  const delayedSettlements = totalSettlements - onTimeSettlements;
  const totalActualHours = evaluations.reduce(
    (sum, evaluation) => sum + evaluation.actualHours,
    0,
  );
  const totalDeviationHours = evaluations.reduce(
    (sum, evaluation) => sum + evaluation.deviationHours,
    0,
  );

  return {
    totalSettlements,
    onTimeSettlements,
    delayedSettlements,
    onTimePercent:
      totalSettlements > 0 ? round((onTimeSettlements / totalSettlements) * 100, 1) : 100,
    averageSettlementVelocityHours:
      totalSettlements > 0 ? round(totalActualHours / totalSettlements, 1) : 0,
    averageDeviationHours:
      totalSettlements > 0 ? round(totalDeviationHours / totalSettlements, 1) : 0,
    delayedCampaignCount: rows.filter((row) => row.slaBreached).length,
    rows,
  };
}

/**
 * Returns the most recent settlements with their promised vs actual SLA
 * evaluation.
 */
export function getClearingSettlementLog(
  records: ClearingSettlementRecord[],
  limit = 12,
): ClearingSettlementEvaluation[] {
  return (Array.isArray(records) ? records : [])
    .map(evaluateClearingSettlement)
    .sort((a, b) => b.settledAtMs - a.settledAtMs)
    .slice(0, limit);
}

type DefaultCampaignSeed = {
  campaignId: string;
  campaignName: string;
  merchant: string;
  promisedClearingHours: number;
  count: number;
  /** Index-esque identifiers of records in this campaign that settle late. */
  lateRecordIndexes: number[];
  lateHours: number[];
};

const DEFAULT_CAMPAIGN_SEEDS: DefaultCampaignSeed[] = [
  {
    campaignId: "101",
    campaignName: "Apex Alpha Performance Tech",
    merchant: "Apex Labs",
    promisedClearingHours: 168,
    count: 180,
    lateRecordIndexes: [],
    lateHours: [],
  },
  {
    campaignId: "204",
    campaignName: "Nova Quantum Cloud Services",
    merchant: "Nova Quantum",
    promisedClearingHours: 336,
    count: 160,
    lateRecordIndexes: [11],
    lateHours: [36],
  },
  {
    campaignId: "309",
    campaignName: "Stellar Horizon SaaS Hub",
    merchant: "Horizon SaaS",
    promisedClearingHours: 72,
    count: 150,
    lateRecordIndexes: [],
    lateHours: [],
  },
  {
    campaignId: "410",
    campaignName: "EURC Cross-Border Remittance",
    merchant: "EuroPay Stellar Rail",
    promisedClearingHours: 72,
    count: 140,
    lateRecordIndexes: [],
    lateHours: [],
  },
  {
    campaignId: "512",
    campaignName: "Web3 Security Audit Pass",
    merchant: "CertiK & Soroban Guild",
    promisedClearingHours: 240,
    count: 120,
    lateRecordIndexes: [23],
    lateHours: [18],
  },
  {
    campaignId: "615",
    campaignName: "StormSale Genesis Community Booster",
    merchant: "StormSale Foundation",
    promisedClearingHours: 336,
    count: 100,
    lateRecordIndexes: [],
    lateHours: [],
  },
  {
    campaignId: "718",
    campaignName: "DeFi Yield Vault",
    merchant: "Stellar Lumens DeFi Alliance",
    promisedClearingHours: 24,
    count: 80,
    lateRecordIndexes: [],
    lateHours: [],
  },
  {
    campaignId: "829",
    campaignName: "Merchant Checkout Pro",
    merchant: "StormSale Commerce",
    promisedClearingHours: 48,
    count: 70,
    lateRecordIndexes: [],
    lateHours: [],
  },
];

/**
 * Builds the deterministic historical dataset used by the compliance log:
 * 1,000 settlements across 8 campaigns with exactly 2 late settlements, which
 * yields a platform-wide 99.8% on-time settlement score.
 */
export function generateDefaultClearingRecords(nowMs: number = Date.now()): ClearingSettlementRecord[] {
  const records: ClearingSettlementRecord[] = [];
  const sixHoursMs = 6 * HOUR_MS;

  for (const seed of DEFAULT_CAMPAIGN_SEEDS) {
    for (let index = 0; index < seed.count; index += 1) {
      // Keep sales far enough in the past that even a 14-day clearing window settles.
      const saleAtMs = nowMs - 45 * 24 * HOUR_MS - index * sixHoursMs;
      const latePosition = seed.lateRecordIndexes.indexOf(index);
      const isLate = latePosition !== -1;
      const onTimeRatio = 0.25 + ((index * 37) % 60) / 100; // 25%–84% of promised SLA
      const actualHours = isLate
        ? seed.promisedClearingHours + seed.lateHours[latePosition]
        : Math.max(1, seed.promisedClearingHours * onTimeRatio);
      const settledAtMs = saleAtMs + actualHours * HOUR_MS;
      const amountXlm = round(25 + ((index * 17) % 180) + (index % 7) * 0.5, 2);

      records.push({
        id: `settlement-${seed.campaignId}-${index + 1}`,
        campaignId: seed.campaignId,
        campaignName: seed.campaignName,
        merchant: seed.merchant,
        promisedClearingHours: seed.promisedClearingHours,
        saleAt: new Date(saleAtMs).toISOString(),
        settledAt: new Date(settledAtMs).toISOString(),
        amountXlm,
      });
    }
  }

  return records;
}
