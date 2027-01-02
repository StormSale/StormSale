// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  COMMISSION_TIERS_KEY_PREFIX,
  COMMISSION_TIERS_STORAGE_KEY,
  PENDING_COMMISSION_TIERS_KEY_PREFIX,
  buildCommissionTierMetadata,
  clearPendingCommissionTiers,
  getAllPendingCommissionTiers,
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
    // No fixed-precision pre-rounding: just below the half-bp boundary
    // stays below it (toFixed(10) used to round this up to 1235).
    expect(percentToBasisPoints(12.34499999999)).toBe(1234);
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

  it("isolates attempts: a second submit never overwrites an unresolved first schedule", () => {
    const first = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
      createdAt: 1,
    });
    // Earlier escrow committed but its tier save was interrupted; a later
    // submit (which may never create a campaign) must not replace it.
    const second = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 12,
      tiers: [{ minSales: 50, ratePercent: 18 }],
      scope: { kind: "mock" },
      createdAt: 2,
    });
    expect(second.attemptId).not.toBe(first.attemptId);
    const all = getAllPendingCommissionTiers("GADVERTISER");
    expect(all.map((r) => r.attemptId)).toEqual([first.attemptId, second.attemptId]);
    expect(all[0].tiers).toEqual(TIERS);
    expect(getPendingCommissionTiers("GADVERTISER")?.attemptId).toBe(first.attemptId);

    // Binding the second attempt updates only its own record.
    savePendingCommissionTiers({ ...second, campaignId: "9", creationTxHash: "ABC123" });
    const after = getAllPendingCommissionTiers("GADVERTISER");
    expect(after[0].campaignId).toBeNull();
    expect(after[1]).toMatchObject({ campaignId: "9", creationTxHash: "abc123" });
  });

  it("clearing one attempt leaves other attempts untouched (stale tab)", () => {
    const stale = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
      createdAt: 1,
    });
    const newer = savePendingCommissionTiers({
      campaignId: "9",
      advertiser: "GADVERTISER",
      baseRatePercent: 12,
      tiers: [{ minSales: 50, ratePercent: 18 }],
      scope: { kind: "mock" },
      createdAt: 2,
    });
    // A stale tab discarding/restoring its own attempt must not clear the
    // newer attempt's slot.
    clearPendingCommissionTiers("GADVERTISER", { kind: "mock" }, stale.attemptId);
    expect(getAllPendingCommissionTiers("GADVERTISER").map((r) => r.attemptId)).toEqual([
      newer.attemptId,
    ]);
    restorePendingCommissionTiers(newer, 9);
    expect(getAllPendingCommissionTiers("GADVERTISER")).toEqual([]);
  });

  it("migrates the legacy single-slot record and never overwrites it", () => {
    localStorage.setItem(
      `${PENDING_COMMISSION_TIERS_KEY_PREFIX}:mock:GADVERTISER`,
      JSON.stringify({
        campaignId: "7",
        advertiser: "GADVERTISER",
        baseRatePercent: 10,
        tiers: TIERS,
        scope: { kind: "mock" },
        createdAt: 5,
      }),
    );
    const fresh = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 12,
      tiers: [{ minSales: 50, ratePercent: 18 }],
      scope: { kind: "mock" },
      createdAt: 6,
    });
    const all = getAllPendingCommissionTiers("GADVERTISER");
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ attemptId: "legacy-5", campaignId: "7", tiers: TIERS });
    expect(all[1].attemptId).toBe(fresh.attemptId);
    // Migrated: legacy key gone, record still recoverable against its id.
    expect(
      localStorage.getItem(`${PENDING_COMMISSION_TIERS_KEY_PREFIX}:mock:GADVERTISER`),
    ).toBeNull();
    restorePendingCommissionTiers(all[0], 7);
    expect(getAllPendingCommissionTiers("GADVERTISER").map((r) => r.attemptId)).toEqual([
      fresh.attemptId,
    ]);
  });

  it("refuses manual recovery with wrong or missing creation-hash evidence", () => {
    const pending = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
      creationTxHash: "deadbeef",
    });
    // Wrong campaign (even the same advertiser's) / wrong hash: refused,
    // nothing written, record retained.
    expect(() => restorePendingCommissionTiers(pending, 8, "cafef00d")).toThrow(/does not match/);
    expect(() => restorePendingCommissionTiers(pending, 8)).toThrow(/creation transaction hash/);
    expect(getCampaignCommissionTiers(8)).toBeNull();
    expect(getAllPendingCommissionTiers("GADVERTISER")).toHaveLength(1);
    // Correct evidence (case-insensitive) restores and clears only itself.
    const record = restorePendingCommissionTiers(pending, 8, "DEADBEEF");
    expect(record.campaignId).toBe("8");
    expect(getAllPendingCommissionTiers("GADVERTISER")).toEqual([]);
  });

  it("refuses unverifiable records and bound-id mismatches, retaining them", () => {
    const unverifiable = savePendingCommissionTiers({
      campaignId: null,
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
      createdAt: 1,
    });
    expect(() => restorePendingCommissionTiers(unverifiable, 7, "anything")).toThrow(
      /cannot be verified/,
    );
    const bound = savePendingCommissionTiers({
      campaignId: "7",
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
      createdAt: 2,
    });
    expect(() => restorePendingCommissionTiers(bound, 8)).toThrow(/different campaign/);
    expect(getCampaignCommissionTiers(8)).toBeNull();
    expect(getAllPendingCommissionTiers("GADVERTISER")).toHaveLength(2);
  });
});

describe("buildCommissionTierMetadata", () => {
  it("carries percent table plus contract-unit mapping for backend persistence", () => {
    expect(buildCommissionTierMetadata(10, TIERS)).toEqual({
      baseRatePercent: 10,
      tiers: TIERS,
      onChainMapping: [
        { minSales: 0, rateBasisPoints: 1000 },
        { minSales: 100, rateBasisPoints: 1500 },
        { minSales: 500, rateBasisPoints: 2000 },
      ],
    });
    expect(() => buildCommissionTierMetadata(10, [{ minSales: 100, ratePercent: 5 }])).toThrow();
  });
});

describe("legacy pending migration race", () => {
  it("rechecks the legacy slot and retains the newer record, not the stale snapshot", () => {
    localStorage.clear();
    const key = `${PENDING_COMMISSION_TIERS_KEY_PREFIX}:mock:GADVERTISER`;
    const stale = JSON.stringify({
      campaignId: "7",
      advertiser: "GADVERTISER",
      baseRatePercent: 10,
      tiers: TIERS,
      scope: { kind: "mock" },
      createdAt: 5,
    });
    const newer = JSON.stringify({
      campaignId: "9",
      advertiser: "GADVERTISER",
      baseRatePercent: 12,
      tiers: [{ minSales: 50, ratePercent: 18 }],
      scope: { kind: "mock" },
      createdAt: 6,
    });
    localStorage.setItem(key, stale);
    const realGet = localStorage.getItem.bind(localStorage);
    let legacyReads = 0;
    const spy = vi.spyOn(localStorage, "getItem").mockImplementation((k: string) => {
      if (k === key) {
        legacyReads += 1;
        // First read sees the stale record; a concurrent tab rewrites the
        // slot before the recheck.
        if (legacyReads === 1) return stale;
        localStorage.setItem(key, newer);
        return newer;
      }
      return realGet(k);
    });
    try {
      const all = getAllPendingCommissionTiers("GADVERTISER");
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ campaignId: "9", baseRatePercent: 12 });
    } finally {
      spy.mockRestore();
    }
    // The newer record was migrated, not clobbered by the stale snapshot.
    expect(getAllPendingCommissionTiers("GADVERTISER")[0]).toMatchObject({ campaignId: "9" });
  });
});

describe("legacy pending clear guard", () => {
  it("deletes the legacy slot only when it still holds the cleared attempt", () => {
    localStorage.clear();
    const key = `${PENDING_COMMISSION_TIERS_KEY_PREFIX}:mock:GADVERTISER`;
    const newer = JSON.stringify({
      campaignId: "9",
      advertiser: "GADVERTISER",
      baseRatePercent: 12,
      tiers: TIERS,
      scope: { kind: "mock" },
      createdAt: 6,
    });
    localStorage.setItem(key, newer);
    // Clearing the older attempt must not delete the newer record.
    clearPendingCommissionTiers("GADVERTISER", { kind: "mock" }, "legacy-5");
    expect(localStorage.getItem(key)).toBe(newer);
    clearPendingCommissionTiers("GADVERTISER", { kind: "mock" }, "legacy-6");
    expect(localStorage.getItem(key)).toBeNull();
  });
});
