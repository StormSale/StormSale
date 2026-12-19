// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";

const server = vi.hoisted(() => ({ simulateTransaction: vi.fn() }));
vi.mock("../config/stellar", () => ({
  STELLAR_CONFIG: {
    contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    networkPassphrase: "Test SDF Network ; September 2015",
    horizonUrl: "https://horizon-testnet.stellar.org",
  },
}));
vi.mock("../lib/rpcFallback", () => ({
  rpcFallbackManager: {
    executeWithFallback: (fn: (s: typeof server) => Promise<unknown>) => fn(server),
  },
}));

import {
  defaultSaleClearingDeps,
  fetchLedgerClockOffset,
  fetchOnChainSaleState,
} from "../lib/saleClearing";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const XLM = 10_000_000n;

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

const success = (retval: xdr.ScVal) => ({
  transactionData: {},
  events: [],
  minResourceFee: "0",
  latestLedger: 1,
  result: { auth: [], retval },
});

describe("fetchOnChainSaleState (#719)", () => {
  it("combines get_sale and get_campaign", async () => {
    const deps = {
      getSale: vi.fn().mockResolvedValue({
        amount: 1000n * XLM,
        commission: 50n * XLM,
        timestamp: 1_700_000_000n,
        claimed: false,
      }),
      getCampaign: vi.fn().mockResolvedValue({ clearing_period: 0 }),
    };
    await expect(fetchOnChainSaleState(7, AFFILIATE, deps)).resolves.toEqual({
      campaignId: 7,
      timestamp: 1_700_000_000,
      clearingPeriod: 0,
      claimed: false,
      amount: 1000,
      commission: 50,
    });
    expect(deps.getSale).toHaveBeenCalledWith(7, AFFILIATE);
  });

  it("throws instead of defaulting when the sale or campaign is missing", async () => {
    await expect(
      fetchOnChainSaleState(7, AFFILIATE, {
        getSale: async () => null,
        getCampaign: async () => ({ clearing_period: 60 }),
      }),
    ).rejects.toThrow("No sale for this wallet");
    await expect(
      fetchOnChainSaleState(7, AFFILIATE, {
        getSale: async () => ({ amount: "1", commission: "1", timestamp: "5", claimed: true }),
        getCampaign: async () => null,
      }),
    ).rejects.toThrow("could not be read on-chain");
  });

  it("reads through Soroban simulation by default", async () => {
    server.simulateTransaction.mockResolvedValueOnce(
      success(
        nativeToScVal(
          { amount: 10n * XLM, commission: XLM, timestamp: 100n, claimed: true },
          {
            type: {
              amount: ["symbol", "i128"],
              commission: ["symbol", "i128"],
              timestamp: ["symbol", "u64"],
              claimed: ["symbol", null],
            },
          },
        ),
      ),
    );
    const sale = await defaultSaleClearingDeps.getSale(7, AFFILIATE);
    expect(sale).toMatchObject({ amount: 10n * XLM, timestamp: 100n, claimed: true });

    server.simulateTransaction.mockResolvedValueOnce(
      success(
        nativeToScVal({ clearing_period: 3600 }, { type: { clearing_period: ["symbol", "u32"] } }),
      ),
    );
    await expect(defaultSaleClearingDeps.getCampaign(7)).resolves.toEqual({
      clearing_period: 3600,
    });

    server.simulateTransaction.mockResolvedValueOnce({
      error: "HostError",
      latestLedger: 1,
      events: [],
    });
    await expect(defaultSaleClearingDeps.getCampaign(99)).rejects.toThrow(
      "get_campaign simulation failed",
    );
  });
});

describe("fetchLedgerClockOffset (#719)", () => {
  it("returns ledger time minus device time", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        json(200, { _embedded: { records: [{ closed_at: "2026-12-18T12:00:30Z" }] } }),
      );
    const offset = await fetchLedgerClockOffset(fetchFn, "https://horizon.test/", () =>
      Date.parse("2026-12-18T12:00:00Z"),
    );
    expect(offset).toBe(30);
    expect(fetchFn).toHaveBeenCalledWith("https://horizon.test/ledgers?order=desc&limit=1");
  });

  it("throws on failures", async () => {
    await expect(fetchLedgerClockOffset(vi.fn().mockResolvedValue(json(503, {})))).rejects.toThrow(
      "HTTP 503",
    );
    await expect(
      fetchLedgerClockOffset(vi.fn().mockResolvedValue(json(200, { _embedded: { records: [] } }))),
    ).rejects.toThrow("no ledger close time");
  });
});
