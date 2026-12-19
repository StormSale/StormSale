// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from "vitest";
import {
  COMMISSION_TIERS_KEY_PREFIX,
  COMMISSION_TIERS_STORAGE_KEY,
  clearPendingCommissionTiers,
  getCampaignCommissionTiers,
  getPendingCommissionTiers,
  percentToBasisPoints,
  resolveCommissionRatePercent,
  restorePendingCommissionTiers,
  saveCampaignCommissionTiers,
  savePendingCommissionTiers,
  toOnChainTierMapping,
  validateCommissionTiers,
  type CommissionTierScope,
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

  it("rejects thresholds outside the u32 range", () => {
    expect(validateCommissionTiers(10, [{ minSales: 4_294_967_295, ratePercent: 15 }])).toEqual([]);
    expect(
      validateCommissionTiers(10, [{ minSales: 4_294_967_296, ratePercent: 15 }]).join(" "),
    ).toMatch(/u32 maximum/);
    expect(() => toOnChainTierMapping(10, [{ minSales: 4_294_967_296, ratePercent: 15 }])).toThrow(
      /u32 maximum/,
    );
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
    // Mapping validates first, so input must already be a valid table.
    expect(toOnChainTierMapping(10, TIERS)).toEqual([
      { minSales: 0, rateBasisPoints: 1000 },
      { minSales: 100, rateBasisPoints: 1500 },
      { minSales: 500, rateBasisPoints: 2000 },
    ]);
    expect(toOnChainTierMapping(12.5, [])).toEqual([{ minSales: 0, rateBasisPoints: 1250 }]);
  });

  it("preserves decimal rates in basis points instead of float-flooring", () => {
    // 12.34 * 100 is 1233.999… in binary floating point; Math.floor lost a bp.
    expect(percentToBasisPoints(12.34)).toBe(1234);
    expect(percentToBasisPoints(10.1)).toBe(1010);
    expect(percentToBasisPoints(12.345)).toBe(1235); // round half-up policy
    expect(toOnChainTierMapping(12.34, [{ minSales: 100, ratePercent: 15.67 }])).toEqual([
      { minSales: 0, rateBasisPoints: 1234 },
      { minSales: 100, rateBasisPoints: 1567 },
    ]);
  });
});

describe("campaign tier persistence", () => {
  beforeEach(() => {
    localStorage.clear();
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

describe("scoped, isolated tier storage", () => {
  const LIVE: CommissionTierScope = { kind: "live", network: "TESTNET", contractId: "CABC" };
  const OTHER_LIVE: CommissionTierScope = { kind: "live", network: "PUBLIC", contractId: "CXYZ" };

  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps campaigns, deployments and mock records in separate keys", () => {
    saveCampaignCommissionTiers(7, "GADVERTISER", 10, TIERS, LIVE);
    saveCampaignCommissionTiers(8, "GADVERTISER", 10, TIERS, LIVE);
    // Saving campaign 8 must not rewrite/erase campaign 7 (no shared map).
    expect(getCampaignCommissionTiers(7, LIVE)?.tiers).toEqual(TIERS);
    expect(getCampaignCommissionTiers(8, LIVE)?.tiers).toEqual(TIERS);
    // Same id elsewhere is a different record.
    expect(getCampaignCommissionTiers(7, OTHER_LIVE)).toBeNull();
    expect(getCampaignCommissionTiers(7)).toBeNull(); // mock scope
    saveCampaignCommissionTiers(7, "GADVERTISER", 10, TIERS); // mock
    expect(getCampaignCommissionTiers(7, LIVE)?.scope).toEqual(LIVE);
  });

  it("refuses unverified ids and replacing another advertiser's schedule", () => {
    for (const bad of [0, -1, 1.5, NaN, "", null, undefined]) {
      expect(() =>
        saveCampaignCommissionTiers(bad as number, "GADVERTISER", 10, TIERS, LIVE),
      ).toThrow(/verified campaign id/);
    }
    saveCampaignCommissionTiers(7, "GADVERTISER", 10, TIERS, LIVE);
    expect(() => saveCampaignCommissionTiers(7, "GOTHER", 10, TIERS, LIVE)).toThrow(
      /different advertiser/,
    );
    expect(getCampaignCommissionTiers(7, LIVE)?.advertiser).toBe("GADVERTISER");
  });

  it("does not treat an unreadable record as empty on save", () => {
    localStorage.setItem(`${COMMISSION_TIERS_KEY_PREFIX}:live:TESTNET:CABC:7`, "{not json");
    expect(() => saveCampaignCommissionTiers(7, "GADVERTISER", 10, TIERS, LIVE)).toThrow(
      /unreadable/,
    );
    expect(getCampaignCommissionTiers(7, LIVE)).toBeNull();
  });

  it("rejects malformed stored tier elements instead of dereferencing them", () => {
    for (const tiers of [[null], ["x"], [{ minSales: "100", ratePercent: 15 }], [{}]]) {
      localStorage.setItem(
        `${COMMISSION_TIERS_KEY_PREFIX}:mock:7`,
        JSON.stringify({
          campaignId: "7",
          advertiser: "GADVERTISER",
          baseRatePercent: 10,
          tiers,
          updatedAt: 1,
        }),
      );
      expect(getCampaignCommissionTiers(7)).toBeNull();
    }
  });
});

describe("pending tier recovery", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("retains the schedule before creation and restores it save-only", () => {
    const pending = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
    });
    expect(getPendingCommissionTiers("GADVERTISER")?.tiers).toEqual(TIERS);
    const bound = savePendingCommissionTiers({ ...pending, campaignId: "7" });
    const record = restorePendingCommissionTiers(bound, 7);
    expect(record.tiers).toEqual(TIERS);
    expect(getCampaignCommissionTiers(7)?.tiers).toEqual(TIERS);
    expect(getPendingCommissionTiers("GADVERTISER")).toBeNull();
  });

  it("keeps the pending record when restore fails, and can discard it", () => {
    const pending = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
    });
    expect(() => restorePendingCommissionTiers(pending, 0)).toThrow(/verified campaign id/);
    expect(getPendingCommissionTiers("GADVERTISER")).not.toBeNull();
    clearPendingCommissionTiers("GADVERTISER");
    expect(getPendingCommissionTiers("GADVERTISER")).toBeNull();
  });
});
