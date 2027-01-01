// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAffiliateConversions } from "../utils/api";
import {
  buildConversionSeries,
  computeAggregateConversionAnalytics,
} from "../lib/conversionAnalytics";
import { ConversionTrendChart } from "../components/affiliate/ConversionTrendChart";
import type { CustomerConversion } from "../lib/cohortAnalysis";
import type { CustomShortLink } from "../types/affiliateLink";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

const conversion = (id: string, timestamp: string, amount = 10): CustomerConversion => ({
  id,
  customerRef: `cust-${id}`,
  affiliateAddress: AFFILIATE,
  affiliateName: "Affiliate",
  campaignId: "7",
  campaignName: "Campaign 7",
  amount,
  timestamp,
});

const response = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

afterEach(cleanup);

describe("fetchAffiliateConversions (#720)", () => {
  it("requests only the connected affiliate's conversions", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(response(200, [conversion("a", "2026-12-17T10:00:00Z")]));
    const rows = await fetchAffiliateConversions(AFFILIATE, fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0][0])).toMatch(
      new RegExp(`/conversions\\?affiliate=${AFFILIATE}$`),
    );
    expect(rows).toHaveLength(1);
  });

  it("returns a real empty list as-is", async () => {
    await expect(
      fetchAffiliateConversions(AFFILIATE, vi.fn().mockResolvedValue(response(200, []))),
    ).resolves.toEqual([]);
  });

  it("throws on HTTP errors and malformed payloads instead of returning zeros", async () => {
    await expect(
      fetchAffiliateConversions(AFFILIATE, vi.fn().mockResolvedValue(response(503, {}))),
    ).rejects.toThrow("HTTP 503");
    await expect(
      fetchAffiliateConversions(
        AFFILIATE,
        vi.fn().mockResolvedValue(response(200, { conversions: "nope" })),
      ),
    ).rejects.toThrow("unexpected response");
    await expect(fetchAffiliateConversions("not-an-address", vi.fn())).rejects.toThrow(
      "valid Stellar affiliate address",
    );
  });
});

describe("buildConversionSeries (#720)", () => {
  it("buckets conversions per UTC day with real zeros and skips bad timestamps", () => {
    const series = buildConversionSeries(
      [
        conversion("a", "2026-12-18T01:00:00Z", 5),
        conversion("b", "2026-12-18T23:00:00Z", 7),
        conversion("c", "2026-12-16T12:00:00Z", 1),
        conversion("d", "not-a-date"),
        conversion("e", "2026-11-01T00:00:00Z"),
      ],
      { days: 3, now: new Date("2026-12-18T12:00:00Z") },
    );
    expect(series).toEqual([
      { date: "2026-12-16", conversions: 1, volume: 1 },
      { date: "2026-12-17", conversions: 0, volume: 0 },
      { date: "2026-12-18", conversions: 2, volume: 12 },
    ]);
  });
});

describe("conversion trend baseline (#720)", () => {
  const links = [
    { id: "l1", slug: "promo", campaignId: "7", clicks: 100 },
  ] as unknown as CustomShortLink[];

  it("does not invent a baseline when none exists", () => {
    const analytics = computeAggregateConversionAnalytics(links, []);
    expect(analytics.hasBaseline).toBe(false);
    expect(analytics.overallTrend.direction).toBe("neutral");
    expect(analytics.overallTrend.delta).toBe(0);
  });

  it("compares against a supplied previous-period CVR", () => {
    const analytics = computeAggregateConversionAnalytics(links, [], 1.5);
    expect(analytics.hasBaseline).toBe(true);
    expect(analytics.overallTrend.delta).toBe(-1.5);
  });
});

describe("ConversionTrendChart (#720)", () => {
  it("shows an honest empty state when there are no conversions", () => {
    render(
      <ConversionTrendChart
        state={{ status: "ready", series: buildConversionSeries([]) }}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText("No conversions recorded yet")).toBeTruthy();
    expect(screen.queryByLabelText("Conversions per day")).toBeNull();
  });

  it("draws one bar per day from backend records", () => {
    const series = buildConversionSeries(
      [conversion("a", "2026-12-18T01:00:00Z"), conversion("b", "2026-12-18T02:00:00Z")],
      { days: 2, now: new Date("2026-12-18T12:00:00Z") },
    );
    render(<ConversionTrendChart state={{ status: "ready", series }} onRetry={vi.fn()} />);
    expect(screen.getByTestId("conversion-bar-2026-12-18").getAttribute("data-count")).toBe("2");
    expect(screen.getByTestId("conversion-bar-2026-12-17").getAttribute("data-count")).toBe("0");
  });

  it("reports a failed load with a retry instead of fallback numbers", () => {
    const onRetry = vi.fn();
    render(
      <ConversionTrendChart state={{ status: "error", message: "HTTP 503" }} onRetry={onRetry} />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/HTTP 503/);
    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    expect(onRetry).toHaveBeenCalled();
  });
});
