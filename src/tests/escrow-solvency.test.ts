import { describe, it, expect } from "vitest";
import {
  checkContractEscrowSolvency,
  fetchContractTokenBalance,
  normalizeEscrowAmount,
} from "../lib/stellar";

describe("escrow solvency", () => {
  it("normalizes numeric, string and bigint required amounts", () => {
    expect(normalizeEscrowAmount(100)).toBe(100n);
    expect(normalizeEscrowAmount("250")).toBe(250n);
    expect(normalizeEscrowAmount(75n)).toBe(75n);
  });

  it("rejects non-integer or non-finite required amounts", () => {
    expect(() => normalizeEscrowAmount("12.5")).toThrow(/Invalid required escrow amount/);
    expect(() => normalizeEscrowAmount(12.5)).toThrow(/Invalid required escrow amount/);
    expect(() => normalizeEscrowAmount(Number.NaN)).toThrow(/Invalid required escrow amount/);
  });

  it("returns verified when live contract balance covers the required commission", async () => {
    const result = await checkContractEscrowSolvency({
      requiredAmount: 500n,
      fetchBalance: async () => 750n,
    });
    expect(result.status).toBe("verified");
    expect(result.contractBalance).toBe(750n);
    expect(result.requiredAmount).toBe(500n);
  });

  it("returns insufficient when live contract balance is below the required commission", async () => {
    const result = await checkContractEscrowSolvency({
      requiredAmount: "900",
      fetchBalance: async () => 400n,
    });
    expect(result.status).toBe("insufficient");
    expect(result.contractBalance).toBe(400n);
    expect(result.requiredAmount).toBe(900n);
  });

  it("reports unavailable when the live balance query fails", async () => {
    const result = await checkContractEscrowSolvency({
      requiredAmount: 100n,
      fetchBalance: async () => {
        throw new Error("RPC down");
      },
    });
    expect(result.status).toBe("unavailable");
    expect(result.contractBalance).toBeNull();
    expect(result.error).toContain("RPC down");
  });

  it("reports unavailable when the required amount cannot be normalized", async () => {
    const result = await checkContractEscrowSolvency({
      requiredAmount: "not-a-number",
      fetchBalance: async () => 1000n,
    });
    expect(result.status).toBe("unavailable");
    expect(result.requiredAmount).toBe(0n);
  });

  it("requires a contract id for live balance queries", async () => {
    await expect(
      fetchContractTokenBalance({ contractId: "   ", tokenAddress: "C123" }),
    ).rejects.toThrow(/Missing campaign contract id/);
  });

  it("requires a token address for live balance queries", async () => {
    await expect(
      fetchContractTokenBalance({ contractId: "C123", tokenAddress: "   " }),
    ).rejects.toThrow(/Missing token contract address/);
  });
});
