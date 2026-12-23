import { describe, it, expect, vi } from "vitest";
import { Account, SorobanDataBuilder } from "@stellar/stellar-sdk";
import {
  calculateTTLHealth,
  formatLedgerDuration,
  fetchContractInstanceTTL,
  extendContractInstanceTTL,
  CRITICAL_TTL_THRESHOLD_LEDGERS,
  WARNING_TTL_THRESHOLD_LEDGERS,
  DEFAULT_EXTEND_LEDGERS,
} from "../lib/contractTTL";

describe("Soroban Contract State Archival & TTL Restorer (#132)", () => {
  describe("TTL Health Calculation & Thresholds", () => {
    it("should classify 0 or negative ledgers as archived", () => {
      expect(calculateTTLHealth(0)).toBe("archived");
      expect(calculateTTLHealth(-100)).toBe("archived");
    });

    it("should classify < 10,000 ledgers as critical (action required)", () => {
      expect(calculateTTLHealth(1)).toBe("critical");
      expect(calculateTTLHealth(5000)).toBe("critical");
      expect(calculateTTLHealth(CRITICAL_TTL_THRESHOLD_LEDGERS - 1)).toBe("critical");
    });

    it("should classify between 10,000 and 50,000 ledgers as warning", () => {
      expect(calculateTTLHealth(10000)).toBe("warning");
      expect(calculateTTLHealth(25000)).toBe("warning");
      expect(calculateTTLHealth(WARNING_TTL_THRESHOLD_LEDGERS - 1)).toBe("warning");
    });

    it("should classify >= 50,000 ledgers as healthy", () => {
      expect(calculateTTLHealth(50000)).toBe("healthy");
      expect(calculateTTLHealth(500000)).toBe("healthy");
    });
  });

  describe("Ledger Duration Formatting", () => {
    it("should format remaining ledger count into human readable time (5s per ledger)", () => {
      // 10,000 ledgers * 5s = 50,000s = 13 hours 53 minutes (~13h 53m)
      expect(formatLedgerDuration(10000)).toMatch(/13h 53m/);

      // 500,000 ledgers * 5s = 2,500,000s = ~28 days 22 hours
      expect(formatLedgerDuration(500000)).toMatch(/28d 22h/);

      // 0 ledgers = Archived
      expect(formatLedgerDuration(0)).toBe("Archived / Expired");
    });
  });

  describe("Contract State TTL Fetching & Alerting", () => {
    const contractId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const caller = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

    const fakeServer = (state: { latest: number; liveUntil: number | null }) => ({
      getLatestLedger: vi.fn(async () => ({ sequence: state.latest })),
      getLedgerEntries: vi.fn(async () => ({
        latestLedger: state.latest,
        entries: state.liveUntil === null ? [] : [{ liveUntilLedgerSeq: state.liveUntil }],
      })),
      getAccount: vi.fn(async () => new Account(caller, "100")),
      simulateTransaction: vi.fn(async () => ({
        minResourceFee: "1000",
        latestLedger: state.latest,
        transactionData: new SorobanDataBuilder().build(),
        result: { auth: [] },
      })),
      sendTransaction: vi.fn(async () => {
        state.liveUntil = state.latest + 500_000;
        return { status: "PENDING", hash: "ttl-tx-hash" };
      }),
      getTransaction: vi.fn(async () => ({ status: "SUCCESS" })),
    });

    it("calculates exact remaining ledgers/days from getLedgerEntries + getLatestLedger", async () => {
      const server = fakeServer({ latest: 1_000_000, liveUntil: 1_008_500 });
      const info = await fetchContractInstanceTTL(contractId, server as never);
      expect(server.getLatestLedger).toHaveBeenCalled();
      expect(server.getLedgerEntries).toHaveBeenCalled();
      expect(info.remainingLedgers).toBe(8_500);
      expect(info.remainingDays).toBeCloseTo((8_500 * 5) / 86_400);
      expect(info.requiresRestoration).toBe(true);
      expect(info.status).toBe("critical");
    });

    it("reports archived when the ledger entry is missing, and throws on RPC failure", async () => {
      const archived = await fetchContractInstanceTTL(
        contractId,
        fakeServer({ latest: 1_000_000, liveUntil: null }) as never,
      );
      expect(archived.status).toBe("archived");
      expect(archived.remainingLedgers).toBe(0);

      const failing = {
        getLatestLedger: vi.fn(async () => {
          throw new Error("RPC down");
        }),
        getLedgerEntries: vi.fn(async () => ({ latestLedger: 1, entries: [] })),
      };
      await expect(fetchContractInstanceTTL(contractId, failing as never)).rejects.toThrow(
        "RPC down",
      );
    });

    it("extends via a real signed transaction and re-queries live TTL", async () => {
      const state = { latest: 1_000_000, liveUntil: 1_008_500 as number | null };
      const server = fakeServer(state);
      const result = await extendContractInstanceTTL({
        contractId,
        callerAddress: caller,
        extendToLedgers: DEFAULT_EXTEND_LEDGERS,
        walletType: "freighter",
        server: server as never,
        signTransaction: async (xdr) => xdr,
        pollIntervalMs: 0,
      });
      expect(result.success).toBe(true);
      expect(result.operation).toBe("extendFootprintTtl");
      expect(result.txHash).toBe("ttl-tx-hash");
      expect(result.newRemainingLedgers).toBe(500_000);
      expect(server.sendTransaction).toHaveBeenCalled();
    });

    it("restores archived state with restoreFootprint and rejects mock wallets", async () => {
      const state = { latest: 1_000_000, liveUntil: null as number | null };
      const server = fakeServer(state);
      const result = await extendContractInstanceTTL({
        contractId,
        callerAddress: caller,
        walletType: "freighter",
        server: server as never,
        signTransaction: async (xdr) => xdr,
        pollIntervalMs: 0,
      });
      expect(result.operation).toBe("restoreFootprint");

      await expect(
        extendContractInstanceTTL({
          contractId,
          callerAddress: caller,
          walletType: "mock",
          server: server as never,
        }),
      ).rejects.toThrow("real wallet signature");
    });
  });
});
