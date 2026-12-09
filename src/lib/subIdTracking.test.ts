import { describe, it, expect } from "vitest";
import {
  aggregateBySubId,
  buildTrackedReferralUrl,
  extractTrackingParams,
} from "./subIdTracking";

describe("subIdTracking", () => {
  it("encodes Sub-ID 1, Sub-ID 2, UTM Source, and UTM Medium cleanly", () => {
    const tracked = buildTrackedReferralUrl("https://stormsale.io/r/cmp1?ref=alice", {
      subid1: "tiktok",
      subid2: "adgroup A",
      utmSource: "tiktok_ads",
      utmMedium: "cpc",
    });
    expect(tracked).toContain("ref=alice");
    expect(tracked).toContain("subid1=tiktok");
    expect(tracked).toContain("subid2=adgroup+A");
    expect(tracked).toContain("utm_source=tiktok_ads");
    expect(tracked).toContain("utm_medium=cpc");

    const parsed = extractTrackingParams(tracked);
    expect(parsed.subid1).toBe("tiktok");
    expect(parsed.subid2).toBe("adgroup A");
    expect(parsed.utmSource).toBe("tiktok_ads");
    expect(parsed.utmMedium).toBe("cpc");
  });

  it("strips unsafe characters from tracking parameters", () => {
    const tracked = buildTrackedReferralUrl("https://stormsale.io/r/cmp1", {
      subid1: "<script>alert(1)</script>",
      subid2: "valid_group-2",
    });
    expect(tracked).not.toContain("subid1=");
    expect(tracked).toContain("subid2=valid_group-2");
  });

  it("aggregates and filters conversion breakdown by Sub-ID", () => {
    const rows = aggregateBySubId([
      { id: "1", subid1: "tiktok", subid2: "adA", amountUsd: 120.5 },
      { id: "2", subid1: "tiktok", subid2: "adA", amountUsd: 79.5 },
      { id: "3", subid1: "google", subid2: "search", amountUsd: 50 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ subid1: "tiktok", subid2: "adA", conversions: 2, totalRevenueUsd: 200 });

    const onlyGoogle = aggregateBySubId(
      [
        { id: "1", subid1: "tiktok", subid2: "adA", amountUsd: 120.5 },
        { id: "3", subid1: "google", subid2: "search", amountUsd: 50 },
      ],
      "google",
    );
    expect(onlyGoogle).toHaveLength(1);
    expect(onlyGoogle[0].subid1).toBe("google");
  });
});
