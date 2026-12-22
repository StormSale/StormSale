// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest";
import { Account, StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import { checkContractEscrowSolvency, fetchContractTokenBalance } from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";
import { STELLAR_CONFIG } from "../config/stellar";

const contractId = StrKey.encodeContract(Buffer.alloc(32, 1));
const tokenAddress = StrKey.encodeContract(Buffer.alloc(32, 2));

const mockRpc = (simulateTransaction: ReturnType<typeof vi.fn>) => {
  const server = {
    getAccount: vi.fn(async (address: string) => new Account(address, "1")),
    simulateTransaction,
  };
  vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
    fn(server),
  );
  return server;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchContractTokenBalance RPC simulation", () => {
  it("returns the exact i128 contract token balance above 2^53", async () => {
    const balance = 9007199254740993n;
    const simulateTransaction = vi.fn(async () => ({
      result: { retval: nativeToScVal(balance, { type: "i128" }) },
    }));
    const server = mockRpc(simulateTransaction);

    const result = await fetchContractTokenBalance({ contractId, tokenAddress });

    expect(result).toBe(balance);
    expect(server.simulateTransaction).toHaveBeenCalledTimes(1);
  });

  it("throws on simulation error and reports unavailable solvency", async () => {
    const simulateTransaction = vi.fn(async () => ({
      error: "Host call trapped",
    }));
    mockRpc(simulateTransaction);

    await expect(fetchContractTokenBalance({ contractId, tokenAddress })).rejects.toThrow();

    const result = await checkContractEscrowSolvency({
      requiredAmount: 100n,
      fetchBalance: () => fetchContractTokenBalance({ contractId, tokenAddress }),
    });
    expect(result.status).toBe("unavailable");
    expect(result.contractBalance).toBeNull();
  });

  it("throws when a simulation response has no result", async () => {
    const simulateTransaction = vi.fn(async () => ({}));
    mockRpc(simulateTransaction);

    await expect(fetchContractTokenBalance({ contractId, tokenAddress })).rejects.toThrow();
  });

  it("rejects a network that differs from the configured network", async () => {
    const otherNetwork = STELLAR_CONFIG.network === "PUBLIC" ? "TESTNET" : "PUBLIC";
    await expect(
      fetchContractTokenBalance({ contractId, tokenAddress, network: otherNetwork }),
    ).rejects.toThrow(/configured network/);
  });

  it("accepts a network matching the configured network case-insensitively", async () => {
    const balance = 42n;
    const simulateTransaction = vi.fn(async () => ({
      result: { retval: nativeToScVal(balance, { type: "i128" }) },
    }));
    mockRpc(simulateTransaction);

    const result = await fetchContractTokenBalance({
      contractId,
      tokenAddress,
      network: STELLAR_CONFIG.network.toLowerCase(),
    });

    expect(result).toBe(balance);
  });
});
