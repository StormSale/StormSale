import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  buildExecuteSplitPayload,
  resolveSplitRecipientInput,
  type SplitRecipient,
} from "../pages/SplitPay";

describe("SplitPay federation address resolution", () => {
  it("resolves a valid federation address (teammate*lobstr.co) to a Stellar G... key", async () => {
    const expectedKey = Keypair.random().publicKey();
    const mockResolver = vi.fn().mockResolvedValue({
      status: "federated",
      address: expectedKey,
    });

    const result = await resolveSplitRecipientInput("teammate*lobstr.co", mockResolver);

    expect(mockResolver).toHaveBeenCalledWith("teammate*lobstr.co");
    expect(result.resolutionStatus).toBe("federated");
    expect(result.resolvedAddress).toBe(expectedKey);
    expect(result.resolutionError).toBeUndefined();
  });

  it("returns an inline validation error for invalid federation handles", async () => {
    const mockResolver = vi.fn().mockResolvedValue({
      status: "invalid",
      error: "Enter a valid G... public key or name*domain.com federation address.",
    });

    const result = await resolveSplitRecipientInput("invalid*", mockResolver);

    expect(result.resolutionStatus).toBe("invalid");
    expect(result.resolvedAddress).toBeUndefined();
    expect(result.resolutionError).toContain("valid");
  });

  it("passes resolved G... addresses into the execute_split payload", () => {
    const resolvedKey = Keypair.random().publicKey();
    const recipients: SplitRecipient[] = [
      {
        id: "1",
        address: "teammate*lobstr.co",
        resolvedAddress: resolvedKey,
        resolutionStatus: "federated",
        label: "Teammate",
        bps: 10000,
      },
    ];

    expect(buildExecuteSplitPayload(recipients)).toEqual([
      { address: resolvedKey, bps: 10000 },
    ]);
  });
});
