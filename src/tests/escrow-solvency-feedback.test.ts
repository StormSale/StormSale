// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest";
import { Account, StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import {
  fetchContractTokenBalance,
  normalizeEscrowAmount,
} from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";
import { STELLAR_CONFIG } from "../config/stellar";

const contractId = StrKey.encodeContract(Buffer.alloc(32, 3));
const tokenAddress = StrKey.encodeContract(Buffer.alloc(32, 4));

const mockRpc = (simulateTransaction: ReturnType<typeof vi.fn>) => {
  const server = {
    getAccount: vi.fn(async (address: string) => new Account(address, "1")),
    simulateTransaction,
  };
  vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
    fn(server),
  );
  vi.spyOn(rpcFallbackManager, "getActiveRpcServer").mockReturnValue(server as any);
  return server;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchContractTokenBalance", () => {
  it("returns the exact simulated i128 balance", async () => {
    const balance = 9007199254740993n; // above 2^53
    const simulateTransaction = vi.fn(async () => ({
      result: { retval: nativeToScVal(balance, { type: "i128" }) },
    }));
    mockRpc(simulateTransaction);

    const result = await fetchContractTokenBalance({ contractId, tokenAddress });

    expect(result).toBe(balance);
    expect(simulateTransaction).toHaveBeenCalledTimes(1);
  });

  it("throws when the simulation reports an error", async () => {
    mockRpc(vi.fn(async () => ({ error: "HostError: balance query failed" })));

    await expect(
      fetchContractTokenBalance({ contractId, tokenAddress }),
    ).rejects.toThrow();
  });

  it("throws when the simulation result is missing", async () => {
    mockRpc(vi.fn(async () => ({})));

    await expect(
      fetchContractTokenBalance({ contractId, tokenAddress }),
    ).rejects.toThrow();
  });

  it("rejects a network that differs from the configured network", async () => {
    const otherNetwork = STELLAR_CONFIG.network === "PUBLIC" ? "TESTNET" : "PUBLIC";

    await expect(
      fetchContractTokenBalance({
        contractId,
        tokenAddress,
        network: otherNetwork as any,
      }),
    ).rejects.toThrow(/configured network/);
  });
});

describe("normalizeEscrowAmount", () => {
  it("rejects a fractional numeric required amount instead of truncating it", () => {
    expect(() => normalizeEscrowAmount(12.7)).toThrow(/Invalid required escrow amount/);
    expect(normalizeEscrowAmount(12)).toBe(12n);
  });
});
