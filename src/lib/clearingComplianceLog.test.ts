import { describe, it, expect } from "vitest";
import { evaluateClearingCompliance } from "./clearingComplianceLog";

describe("clearingComplianceLog", () => {
  it("flags SLA breaches and computes on-time rate and average settlement velocity", () => {
    const scorecard = evaluateClearingCompliance([
      {
        campaignId: "c1",
        campaignName: "Spring Launch",
        promisedSlaHours: 24,
        actualSettlementHours: 18,
        settledAtIso: "2026-04-01T10:00:00Z",
      },
      {
        campaignId: "c2",
        campaignName: "Flash Promo",
        promisedSlaHours: 24,
        actualSettlementHours: 30.5,
        settledAtIso: "2026-04-02T10:00:00Z",
      },
      {
        campaignId: "c3",
        campaignName: "Partner Drop",
        promisedSlaHours: 48,
        actualSettlementHours: 48,
        settledAtIso: "2026-04-03T10:00:00Z",
      },
    ]);

    expect(scorecard.breachedCount).toBe(1);
    expect(scorecard.entries[1].slaBreached).toBe(true);
    expect(scorecard.entries[1].deviationHours).toBe(6.5);
    expect(scorecard.onTimeRatePct).toBe(66.67);
    expect(scorecard.averageSettlementHours).toBe(32.17);
  });

  it("handles empty settlement logs cleanly", () => {
    const scorecard = evaluateClearingCompliance([]);
    expect(scorecard.onTimeRatePct).toBe(100);
    expect(scorecard.averageSettlementHours).toBe(0);
  });
});
