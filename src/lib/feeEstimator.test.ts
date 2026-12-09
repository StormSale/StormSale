import { describe, it, expect } from "vitest";
import { estimateTransactionFees, stroopsToXlm } from "./feeEstimator";

describe("feeEstimator", () => {
  it("computes low, standard, fast, and surge stroop tiers from Horizon /fee-stats", () => {
    const est = estimateTransactionFees(
      {
        fee_charged: { min: "100", mode: "500", p50: "1000", p90: "5000", p99: "25000" },
      },
      "fast",
    );
    expect(est.lowStroops).toBe(100);
    expect(est.standardStroops).toBe(1000);
    expect(est.fastStroops).toBe(5000);
    expect(est.surgeStroops).toBe(25000);
    expect(est.selectedStroops).toBe(5000);
    expect(est.selectedXlm).toBe(0.0005);
    expect(est.surgeWarning).toBe(false);
  });

  it("triggers surge warning when fee spikes above 0.05 XLM", () => {
    const est = estimateTransactionFees(
      {
        fee_charged: { min: "100", mode: "600000", p50: "600000", p90: "800000" },
      },
      "standard",
    );
    expect(est.surgeWarning).toBe(true);
    expect(est.selectedXlm).toBe(0.06);
    expect(est.warningMessage).toContain("0.05 XLM");
  });

  it("respects custom user stroop override and converts stroops accurately", () => {
    const est = estimateTransactionFees(
      { fee_charged: { min: "100", mode: "500" } },
      "standard",
      12_500,
    );
    expect(est.selectedStroops).toBe(12_500);
    expect(stroopsToXlm(10_000_000)).toBe(1);
  });
});
