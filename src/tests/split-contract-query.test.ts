import { describe, it, expect, vi, beforeEach } from "vitest";
import { getSplitContractQuery } from "../lib/splitReceipt";

describe("getSplitContractQuery decoder and receipt", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("correctly fetches and maps SplitRecord with bigint totalAmount, recipients, and shares", async () => {
    const mockResponse = {
      splitId: "split-123",
      payer: "GA7QW5KXGPTR4N2K9J2M3N4P5Q6R7S8T9U0V1W2X3Y4Z5A6B7C8D9E0F",
      asset: "XLM",
      totalAmount: "1000000000",
      recipientCount: 2,
      timestamp: "1700000000",
      txHash: "abc123hash",
      recipients: [
        { recipient: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", shareBps: 5000, amount: "500000000" },
        { recipient: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", shareBps: 5000, amount: "500000000" },
      ],
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    } as Response);

    const result = await getSplitContractQuery("split-123");
    expect(result).not.toBeNull();
    expect(result?.splitId).toBe("split-123");
    expect(result?.totalAmount).toBe("1000000000");
    expect(result?.recipientCount).toBe(2);
    expect(result?.recipients).toHaveLength(2);
    expect(result?.recipients?.[0].amount).toBe("500000000");
    expect(result?.recipients?.[0].shareBps).toBe(5000);
  });

  it("returns null for non-existent split or empty id", async () => {
    expect(await getSplitContractQuery("   ")).toBeNull();

    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
    } as Response);

    const result = await getSplitContractQuery("non-existent");
    expect(result).toBeNull();
  });
});
