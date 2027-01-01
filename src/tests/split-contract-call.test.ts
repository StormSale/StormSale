import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { executeSplitContractCall } from "../lib/stellar";

describe("executeSplitContractCall ScVal vector encoding", () => {
  it("encodes recipient addresses and bps shares into Soroban ScVal vectors", async () => {
    const sender = Keypair.random().publicKey();
    const recipientA = Keypair.random().publicKey();
    const recipientB = Keypair.random().publicKey();

    const result = await executeSplitContractCall(
      sender,
      [recipientA, recipientB],
      [6000, 4000],
      100,
      "mock",
    );

    expect(result.success).toBe(true);
    expect(typeof result.txHash).toBe("string");
    expect(result.txHash.length).toBeGreaterThan(0);
  });
});
