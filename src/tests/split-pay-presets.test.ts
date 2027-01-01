import { describe, expect, it } from "vitest";
import {
  SPLIT_PRESETS,
  TOTAL_BPS,
  applyEqualSplit,
  applySplitPreset,
  calculateTokenPayouts,
  computeEqualSplitBps,
  type SplitRecipient,
} from "../pages/SplitPay";

describe("SplitPay presets and basis-point math", () => {
  it("computes Equal Split for 3, 6, and 7 teammates summing to exactly 10,000 bps", () => {
    for (const count of [3, 6, 7]) {
      const bps = computeEqualSplitBps(count);
      expect(bps).toHaveLength(count);
      expect(bps.reduce((sum, v) => sum + v, 0)).toBe(TOTAL_BPS);
    }

    expect(computeEqualSplitBps(3)).toEqual([3333, 3333, 3334]);
    expect(computeEqualSplitBps(6)).toEqual([1666, 1666, 1666, 1666, 1666, 1670]);
    expect(computeEqualSplitBps(7)).toEqual([1428, 1428, 1428, 1428, 1428, 1428, 1432]);
  });

  it("applies Equal Split to recipients while preserving addresses", () => {
    const initial: SplitRecipient[] = [
      { id: "1", address: "GAAA", label: "Alice", bps: 1000 },
      { id: "2", address: "GBBB", label: "Bob", bps: 2000 },
      { id: "3", address: "GCCC", label: "Charlie", bps: 7000 },
    ];

    const updated = applyEqualSplit(initial);
    expect(updated.map((r) => r.bps)).toEqual([3333, 3333, 3334]);
    expect(updated.map((r) => r.address)).toEqual(["GAAA", "GBBB", "GCCC"]);
  });

  it("applies Hackathon Top 3 (50/30/20) and Lead + Contributors (40/30/30) presets", () => {
    const initial: SplitRecipient[] = [
      { id: "1", address: "GAAA", label: "", bps: 10000 },
    ];

    const top3 = applySplitPreset(initial, SPLIT_PRESETS["hackathon-top-3"]);
    expect(top3.map((r) => r.bps)).toEqual([5000, 3000, 2000]);
    expect(top3.reduce((sum, r) => sum + r.bps, 0)).toBe(TOTAL_BPS);
    expect(top3[0].address).toBe("GAAA");

    const lead = applySplitPreset(top3, SPLIT_PRESETS["lead-contributors"]);
    expect(lead.map((r) => r.bps)).toEqual([4000, 3000, 3000]);
    expect(lead.reduce((sum, r) => sum + r.bps, 0)).toBe(TOTAL_BPS);
  });

  it("recalculates token payouts accurately and assigns rounding dust to the last recipient", () => {
    const recipients = applyEqualSplit([
      { id: "1", address: "GAAA", label: "A", bps: 0 },
      { id: "2", address: "GBBB", label: "B", bps: 0 },
      { id: "3", address: "GCCC", label: "C", bps: 0 },
    ]);

    const payouts = calculateTokenPayouts(recipients, 100, 2);
    expect(payouts).toEqual([33.33, 33.33, 33.34]);
    expect(payouts.reduce((sum, p) => sum + p, 0)).toBeCloseTo(100, 2);
  });
});
