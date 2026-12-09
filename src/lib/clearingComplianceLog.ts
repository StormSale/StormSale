export interface SettlementRecord {
  campaignId: string;
  campaignName: string;
  promisedSlaHours: number;
  actualSettlementHours: number;
  settledAtIso: string;
}

export interface ComplianceEntry extends SettlementRecord {
  deviationHours: number;
  slaBreached: boolean;
}

export interface ComplianceScorecard {
  entries: ComplianceEntry[];
  breachedCount: number;
  onTimeRatePct: number;
  averageSettlementHours: number;
}

export function evaluateClearingCompliance(
  records: SettlementRecord[],
): ComplianceScorecard {
  const entries: ComplianceEntry[] = records.map((r) => {
    const deviationHours = Number((r.actualSettlementHours - r.promisedSlaHours).toFixed(2));
    return {
      ...r,
      deviationHours,
      slaBreached: deviationHours > 0,
    };
  });

  const breachedCount = entries.filter((e) => e.slaBreached).length;
  const onTimeRatePct =
    entries.length === 0
      ? 100
      : Number((((entries.length - breachedCount) / entries.length) * 100).toFixed(2));
  const averageSettlementHours =
    entries.length === 0
      ? 0
      : Number(
          (
            entries.reduce((acc, e) => acc + e.actualSettlementHours, 0) / entries.length
          ).toFixed(2),
        );

  return {
    entries,
    breachedCount,
    onTimeRatePct,
    averageSettlementHours,
  };
}
