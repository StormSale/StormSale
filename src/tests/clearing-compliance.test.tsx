// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildClearingComplianceSummary,
  evaluateClearingSettlement,
  formatDurationHours,
  generateDefaultClearingRecords,
  getClearingSettlementLog,
  parseClearingPeriodToHours,
  type ClearingSettlementRecord,
} from "../lib/clearingCompliance";
import { ClearingComplianceLog } from "../components/auditor/ClearingComplianceLog";

const HOUR = 60 * 60 * 1000;

const makeRecord = (
  overrides: Partial<ClearingSettlementRecord> = {},
): ClearingSettlementRecord => {
  const saleAt = Date.parse("2026-01-01T00:00:00.000Z");
  return {
    id: "s-1",
    campaignId: "c-1",
    campaignName: "Alpha Campaign",
    merchant: "Alpha Merchant",
    promisedClearingHours: 48,
    saleAt: new Date(saleAt).toISOString(),
    settledAt: new Date(saleAt + 24 * HOUR).toISOString(),
    amountXlm: 100,
    ...overrides,
  };
};

describe("Clearing compliance engine (#186)", () => {
  it("parses clearing periods expressed in days, weeks, and hours", () => {
    expect(parseClearingPeriodToHours("7 Days")).toBe(168);
    expect(parseClearingPeriodToHours("14d")).toBe(336);
    expect(parseClearingPeriodToHours("72h")).toBe(72);
    expect(parseClearingPeriodToHours(36)).toBe(36);
    expect(parseClearingPeriodToHours("1 week")).toBe(168);
  });

  it("evaluates on-time and delayed settlement deviations", () => {
    const onTime = evaluateClearingSettlement(
      makeRecord({ settledAt: new Date(Date.parse("2026-01-01T00:00:00.000Z") + 24 * HOUR).toISOString() }),
    );
    expect(onTime.onTime).toBe(true);
    expect(onTime.status).toBe("on-time");
    expect(onTime.actualHours).toBe(24);
    expect(onTime.deviationHours).toBe(-24);

    const delayed = evaluateClearingSettlement(
      makeRecord({ settledAt: new Date(Date.parse("2026-01-01T00:00:00.000Z") + 60 * HOUR).toISOString() }),
    );
    expect(delayed.onTime).toBe(false);
    expect(delayed.deviationHours).toBe(12);
    expect(delayed.status).toBe("delayed");

    const critical = evaluateClearingSettlement(
      makeRecord({ settledAt: new Date(Date.parse("2026-01-01T00:00:00.000Z") + 80 * HOUR).toISOString() }),
    );
    expect(critical.status).toBe("critical");
  });

  it("rolls up campaign scorecards, SLA breaches, and platform velocity", () => {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    const records: ClearingSettlementRecord[] = [
      makeRecord({ id: "1", settledAt: new Date(base + 10 * HOUR).toISOString() }),
      makeRecord({ id: "2", settledAt: new Date(base + 20 * HOUR).toISOString() }),
      makeRecord({
        id: "3",
        campaignId: "c-2",
        campaignName: "Beta Campaign",
        settledAt: new Date(base + 60 * HOUR).toISOString(),
      }),
      makeRecord({
        id: "4",
        campaignId: "c-3",
        campaignName: "Gamma Campaign",
        settledAt: new Date(base + 30 * HOUR).toISOString(),
      }),
    ];

    const summary = buildClearingComplianceSummary(records);
    expect(summary.totalSettlements).toBe(4);
    expect(summary.onTimeSettlements).toBe(3);
    expect(summary.delayedSettlements).toBe(1);
    expect(summary.onTimePercent).toBe(75);
    expect(summary.averageSettlementVelocityHours).toBe(30);
    expect(summary.delayedCampaignCount).toBe(1);
    // Delayed campaigns are sorted first.
    expect(summary.rows[0].slaBreached).toBe(true);
    expect(summary.rows.filter((row) => row.slaBreached)).toHaveLength(1);
  });

  it("generates a deterministic 1,000-settlement fixture with 99.8% on-time rate", () => {
    const records = generateDefaultClearingRecords(Date.parse("2026-06-01T00:00:00.000Z"));
    expect(records).toHaveLength(1000);

    const summary = buildClearingComplianceSummary(records);
    expect(summary.onTimeSettlements).toBe(998);
    expect(summary.delayedSettlements).toBe(2);
    expect(summary.onTimePercent).toBe(99.8);
    expect(summary.delayedCampaignCount).toBe(2);
    expect(summary.averageSettlementVelocityHours).toBeGreaterThan(0);

    const log = getClearingSettlementLog(records, 5);
    expect(log).toHaveLength(5);
    expect(log.every((entry) => entry.settledAtMs >= entry.saleAtMs)).toBe(true);
  });

  it("formats durations in days, hours, and minutes", () => {
    expect(formatDurationHours(30)).toBe("1d 6h");
    expect(formatDurationHours(5.5)).toBe("5h 30m");
    expect(formatDurationHours(0.75)).toBe("45m");
  });
});

describe("ClearingComplianceLog UI (#186)", () => {
  afterEach(cleanup);

  it("displays the platform 99.8% score, velocity, SLA table headers, and breach warnings", () => {
    render(<ClearingComplianceLog />);

    expect(screen.getByTestId("platform-on-time-score").textContent).toBe("99.8%");
    expect(screen.getByTestId("platform-avg-velocity").textContent).toBeTruthy();
    expect(screen.getByTestId("clearing-compliance-log")).toBeTruthy();
    expect(screen.getByTestId("sla-deviation-alert").textContent).toMatch(/SLA deviation alert/i);

    expect(screen.getAllByText("Promised Clearing SLA").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Actual Settlement Time").length).toBeGreaterThan(0);

    const delayedRows = screen.getAllByLabelText("Exceeded SLA");
    expect(delayedRows.length).toBeGreaterThanOrEqual(2);
  });

  it("filters the scorecard to only SLA-breaching campaigns", () => {
    render(<ClearingComplianceLog />);
    fireEvent.click(screen.getByRole("button", { name: /SLA deviations \(2\)/i }));
    expect(screen.getByTestId("clearing-row-204")).toBeTruthy();
    expect(screen.getByTestId("clearing-row-512")).toBeTruthy();
    expect(screen.queryByTestId("clearing-row-101")).toBeNull();
  });

  it("renders flagged settlements from custom records including warning icons", () => {
    const base = Date.parse("2026-02-01T00:00:00.000Z");
    const records = [
      makeRecord({
        id: "late-1",
        campaignId: "late",
        campaignName: "Late Payout Campaign",
        merchant: "Slow Merchant",
        promisedClearingHours: 24,
        saleAt: new Date(base).toISOString(),
        settledAt: new Date(base + 60 * HOUR).toISOString(),
      }),
    ];
    render(<ClearingComplianceLog records={records} />);
    expect(screen.getAllByText("Late Payout Campaign").length).toBeGreaterThan(0);
    expect(screen.getByTestId("platform-on-time-score").textContent).toBe("0.0%");
    expect(screen.getAllByText(/SLA breached|Critical delay/).length).toBeGreaterThan(0);
  });
});
