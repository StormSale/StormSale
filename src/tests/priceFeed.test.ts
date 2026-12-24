import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { fetchLiveRates } from "../lib/priceFeed";
import { useLiveRates } from "../hooks/useLiveRates";

describe("Price Feed Utility & Hook", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("fetches live rates successfully from Pyth Hermes", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        parsed: [
          {
            id: "db9a4ee7589d1466070a7df8448ec8df804791e809ff09ae3f6311b51e70e28f",
            price: { price: "130000000", expo: -9 },
          },
          {
            id: "b673bb2f69febe8b7b75f826359f518e100f2452077e682255bc27d14c2c5c99",
            price: { price: "1000000000", expo: -9 },
          },
        ],
      }),
    });

    const rates = await fetchLiveRates();
    expect(rates.xlmUsd).toBeCloseTo(0.13);
    expect(rates.eurcUsd).toBeCloseTo(1.0);
    expect(rates.isStale).toBe(false);
  });

  it("falls back to CoinGecko when Pyth Hermes fails", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("hermes.pyth.network")) {
        return { ok: false };
      }
      if (url.includes("api.coingecko.com")) {
        return {
          ok: true,
          json: async () => ({
            stellar: { usd: 0.14 },
            "euro-coin": { usd: 1.01 },
          }),
        };
      }
      return { ok: false };
    });

    const rates = await fetchLiveRates();
    expect(rates.xlmUsd).toBe(0.14);
    expect(rates.eurcUsd).toBe(1.01);
    expect(rates.isStale).toBe(false);
  });

  it("falls back gracefully to cached/default rates and marks as stale when both APIs fail", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Network offline"));

    const rates = await fetchLiveRates();
    expect(rates.xlmUsd).not.toBeNaN();
    expect(rates.eurcUsd).not.toBeNaN();
    expect(rates.isStale).toBe(true);
  });

  it("useLiveRates hook provides rates and refresh function", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        parsed: [
          {
            id: "db9a4ee7589d1466070a7df8448ec8df804791e809ff09ae3f6311b51e70e28f",
            price: { price: "125000000", expo: -9 },
          },
          {
            id: "b673bb2f69febe8b7b75f826359f518e100f2452077e682255bc27d14c2c5c99",
            price: { price: "1000000000", expo: -9 },
          },
        ],
      }),
    });

    const { result } = renderHook(() => useLiveRates());

    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.xlmUsd).toBeCloseTo(0.125);
    expect(typeof result.current.refresh).toBe("function");
  });
});
