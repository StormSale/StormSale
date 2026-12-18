// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from "vitest";
import {
  COMMISSION_TIERS_STORAGE_KEY,
  getCampaignCommissionTiers,
  resolveCommissionRatePercent,
  saveCampaignCommissionTiers,
  toOnChainTierMapping,
  validateCommissionTiers,
} from "../lib/commissionTiers";

const TIERS = [
  { minSales: 100, ratePercent: 15 },
  { minSales: 500, ratePercent: 20 },
];

describe("validateCommissionTiers", () => {
  it("accepts an increasing table above the base rate", () => {
    expect(validateCommissionTiers(10, TIERS)).toEqual([]);
    expect(validateCommissionTiers(10, [])).toEqual([]);
  });

  it("rejects non-increasing and duplicate thresholds", () => {
    const errors = validateCommissionTiers(10, [
      { minSales: 100, ratePercent: 15 },
      { minSales: 100, ratePercent: 20 },
    ]);
    expect(errors.join(" ")).toMatch(/greater than the previous tier/);
  });

  it("rejects fractional, zero and negative thresholds", () => {
    for (const minSales of [0, -5, 10.5, NaN]) {
      const errors = validateCommissionTiers(10, [{ minSales, ratePercent: 15 }]);
      expect(errors.join(" ")).toMatch(/positive whole number/);
    }
  });

  it("rejects rates outside 1–50% and rates below the previous level", () => {
    expect(validateCommissionTiers(10, [{ minSales: 100, ratePercent: 51 }]).join(" ")).toMatch(
      /between 1% and 50%/,
    );
    expect(validateCommissionTiers(10, [{ minSales: 100, ratePercent: 5 }]).join(" ")).toMatch(
      /below the previous level/,
    );
    expect(
      validateCommissionTiers(10, [
        { minSales: 100, ratePercent: 20 },
        { minSales: 500, ratePercent: 15 },
      ]).join(" "),
    ).toMatch(/below the previous level/);
  });

  it("rejects more tiers than the cap and an invalid base rate", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({
      minSales: (i + 1) * 100,
      ratePercent: 10 + i,
    }));
    expect(validateCommissionTiers(10, many).join(" ")).toMatch(/At most 5/);
    expect(validateCommissionTiers(0, TIERS).join(" ")).toMatch(/Base commission rate/);
  });
});

describe("resolveCommissionRatePercent", () => {
  it("pays the base rate below the first threshold", () => {
    expect(resolveCommissionRatePercent(10, TIERS, 0)).toBe(10);
    expect(resolveCommissionRatePercent(10, TIERS, 99)).toBe(10);
  });

  it("steps up exactly at each threshold", () => {
    expect(resolveCommissionRatePercent(10, TIERS, 100)).toBe(15);
    expect(resolveCommissionRatePercent(10, TIERS, 499)).toBe(15);
    expect(resolveCommissionRatePercent(10, TIERS, 500)).toBe(20);
    expect(resolveCommissionRatePercent(10, TIERS, 10_000)).toBe(20);
  });

  it("resolves by threshold, not array order, and tolerates bad counts", () => {
    expect(resolveCommissionRatePercent(10, [...TIERS].reverse(), 600)).toBe(20);
    expect(resolveCommissionRatePercent(10, TIERS, NaN)).toBe(10);
    expect(resolveCommissionRatePercent(10, TIERS, -3)).toBe(10);
  });
});

describe("toOnChainTierMapping", () => {
  it("encodes base first at threshold 0 with basis-point rates, sorted", () => {
    expect(toOnChainTierMapping(10, [...TIERS].reverse())).toEqual([
      { minSales: 0, rateBasisPoints: 1000 },
      { minSales: 100, rateBasisPoints: 1500 },
      { minSales: 500, rateBasisPoints: 2000 },
    ]);
    expect(toOnChainTierMapping(12.5, [])).toEqual([{ minSales: 0, rateBasisPoints: 1250 }]);
  });
});

describe("campaign tier persistence", () => {
  beforeEach(() => {
    localStorage.removeItem(COMMISSION_TIERS_STORAGE_KEY);
  });

  it("round-trips a saved table keyed by campaign id", () => {
    saveCampaignCommissionTiers(7, "GADVERTISER", 10, TIERS);
    const record = getCampaignCommissionTiers(7);
    expect(record?.baseRatePercent).toBe(10);
    expect(record?.tiers).toEqual(TIERS);
    expect(getCampaignCommissionTiers(8)).toBeNull();
  });

  it("refuses to save an invalid table", () => {
    expect(() =>
      saveCampaignCommissionTiers(7, "GADVERTISER", 10, [{ minSales: 100, ratePercent: 5 }]),
    ).toThrow(/below the previous level/);
    expect(getCampaignCommissionTiers(7)).toBeNull();
  });

  it("ignores corrupt stored data instead of applying it", () => {
    localStorage.setItem(COMMISSION_TIERS_STORAGE_KEY, "{not json");
    expect(getCampaignCommissionTiers(7)).toBeNull();
    localStorage.setItem(
      COMMISSION_TIERS_STORAGE_KEY,
      JSON.stringify({
        "7": {
          campaignId: "7",
          advertiser: "GADVERTISER",
          baseRatePercent: 10,
          tiers: [{ minSales: 100, ratePercent: 99 }],
          updatedAt: 1,
        },
      }),
    );
    expect(getCampaignCommissionTiers(7)).toBeNull();
  });
});
