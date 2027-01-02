import { describe, it, expect, vi } from "vitest";
import {
  FEE_BUMP_PROMPT_AFTER_MS,
  MAX_FEE_STROOPS,
  estimateFee,
  fetchFeeStats,
  formatFee,
  formatFeeWarning,
  getFeeBumpOptions,
  resolveCustomFeeBump,
  shouldPromptFeeBump,
  stroopsToXlmString,
} from "../lib/feeSurge";

const HORIZON = "https://horizon-testnet.stellar.org/";

const feeStatsBody = (overrides: Record<string, unknown> = {}) => ({
  last_ledger_base_fee: "100",
  ledger_capacity_usage: "0.12",
  fee_charged: { p50: "100", p90: "100", p99: "120" },
  ...overrides,
});

const okFetch = (body: unknown) =>
  vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

describe("Transaction fee surge pricing and dynamic base fee adjustment (#426)", () => {
  describe("dynamic fee estimation from ledger fee stats", () => {
    it("fetches /fee_stats and normalises string values to numbers", async () => {
      const fetchFn = okFetch(feeStatsBody());
      const stats = await fetchFeeStats(HORIZON, fetchFn as unknown as typeof fetch);

      expect(fetchFn.mock.calls[0][0]).toBe("https://horizon-testnet.stellar.org/fee_stats");
      expect(stats).toEqual({
        baseFeeStroops: 100,
        p50Stroops: 100,
        p90Stroops: 100,
        p99Stroops: 120,
        ledgerCapacityUsage: 0.12,
      });
    });

    it("throws a descriptive error when Horizon is unavailable", async () => {
      const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
      await expect(fetchFeeStats(HORIZON, fetchFn as unknown as typeof fetch)).rejects.toThrow(
        "HTTP 503",
      );
    });

    it("recommends the base fee when the network is quiet", async () => {
      const stats = await fetchFeeStats(
        HORIZON,
        okFetch(feeStatsBody()) as unknown as typeof fetch,
      );
      const estimate = estimateFee(stats);
      expect(estimate.isSurging).toBe(false);
      expect(estimate.recommendedFeeStroops).toBe(100);
    });

    it("recommends the p90 fee during a surge", async () => {
      const body = feeStatsBody({
        ledger_capacity_usage: "0.97",
        fee_charged: { p50: "400", p90: "1500", p99: "5000" },
      });
      const estimate = estimateFee(
        await fetchFeeStats(HORIZON, okFetch(body) as unknown as typeof fetch),
      );
      expect(estimate.isSurging).toBe(true);
      expect(estimate.recommendedFeeStroops).toBe(1500);
    });

    it("treats a full ledger as surging even if the p90 fee has not risen yet", () => {
      const estimate = estimateFee({
        baseFeeStroops: 100,
        p50Stroops: 100,
        p90Stroops: 100,
        p99Stroops: 100,
        ledgerCapacityUsage: 0.9,
      });
      expect(estimate.isSurging).toBe(true);
      expect(estimate.recommendedFeeStroops).toBe(100);
    });

    it("never recommends a fee above the safety ceiling", () => {
      const estimate = estimateFee({
        baseFeeStroops: 100,
        p50Stroops: 100,
        p90Stroops: MAX_FEE_STROOPS * 10,
        p99Stroops: MAX_FEE_STROOPS * 10,
        ledgerCapacityUsage: 1,
      });
      expect(estimate.recommendedFeeStroops).toBe(MAX_FEE_STROOPS);
    });
  });

  describe("fee bump prompt for unconfirmed transactions", () => {
    it("prompts only after the wait threshold and only while unconfirmed", () => {
      const submittedAt = 1_000_000;
      expect(
        shouldPromptFeeBump(submittedAt, false, submittedAt + FEE_BUMP_PROMPT_AFTER_MS - 1),
      ).toBe(false);
      expect(shouldPromptFeeBump(submittedAt, false, submittedAt + FEE_BUMP_PROMPT_AFTER_MS)).toBe(
        true,
      );
      expect(
        shouldPromptFeeBump(submittedAt, true, submittedAt + FEE_BUMP_PROMPT_AFTER_MS * 5),
      ).toBe(false);
    });

    it("offers 1.5x and 2x choices, rounding up to whole stroops", () => {
      expect(getFeeBumpOptions(1000)).toEqual([
        { id: "1.5x", label: "1.5x", feeStroops: 1500 },
        { id: "2x", label: "2x", feeStroops: 2000 },
      ]);
      expect(getFeeBumpOptions(101).map((o) => o.feeStroops)).toEqual([152, 202]);
    });

    it("caps preset choices at the safety ceiling", () => {
      const options = getFeeBumpOptions(MAX_FEE_STROOPS);
      expect(options.every((o) => o.feeStroops === MAX_FEE_STROOPS)).toBe(true);
    });

    it("accepts a custom fee above the current one", () => {
      expect(resolveCustomFeeBump(1000, 2500)).toEqual({ ok: true, feeStroops: 2500 });
    });

    it.each([
      [1000, 1000, /higher than the current 1000/],
      [1000, 900, /higher than the current 1000/],
      [1000, 1500.5, /whole number/],
      [1000, MAX_FEE_STROOPS + 1, /cannot exceed/],
    ])("rejects invalid custom fee (current %i, custom %d)", (current, custom, message) => {
      const result = resolveCustomFeeBump(current, custom);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(message);
    });
  });

  describe("fee warning formatting in stroops and XLM", () => {
    it("converts stroops to XLM exactly", () => {
      expect(stroopsToXlmString(100)).toBe("0.00001");
      expect(stroopsToXlmString(1500)).toBe("0.00015");
      expect(stroopsToXlmString(10_000_000)).toBe("1");
      expect(stroopsToXlmString(12_345_678)).toBe("1.2345678");
      expect(stroopsToXlmString(1)).toBe("0.0000001");
    });

    it("formats a fee in both units with thousands separators", () => {
      expect(formatFee(1500)).toBe("1,500 stroops (0.00015 XLM)");
      expect(formatFee(25_000_000)).toBe("25,000,000 stroops (2.5 XLM)");
    });

    it("builds a surge warning that shows both units for the fee and the base", () => {
      const warning = formatFeeWarning(
        estimateFee({
          baseFeeStroops: 100,
          p50Stroops: 400,
          p90Stroops: 1500,
          p99Stroops: 5000,
          ledgerCapacityUsage: 0.95,
        }),
      );
      expect(warning).toBe(
        "Network fees are elevated: 1,500 stroops (0.00015 XLM) per operation (base 100 stroops (0.00001 XLM)).",
      );
    });
  });
});
