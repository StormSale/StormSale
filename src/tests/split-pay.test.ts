import { describe, expect, it } from "vitest";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import {
  encodeExecuteSplitArgs,
  executeSplitContractCall,
  validateSplitConfig,
} from "../lib/stellar";

function keys(count: number): string[] {
  return Array.from({ length: count }, () => Keypair.random().publicKey());
}

describe("executeSplitContractCall validation and ScVal encoding", () => {
  it("encodes a 1-recipient payload", () => {
    const sender = Keypair.random().publicKey();
    const recipients = keys(1);
    const args = encodeExecuteSplitArgs(sender, recipients, [10_000], 25);
    expect(args).toHaveLength(4);
    expect(scValToNative(args[1])).toEqual(recipients);
    expect(scValToNative(args[2])).toEqual([10_000]);
  });

  it("encodes a 3-recipient payload with dust assigned to the last share", () => {
    const sender = Keypair.random().publicKey();
    const recipients = keys(3);
    const shares = [3333, 3333, 3334];
    const args = encodeExecuteSplitArgs(sender, recipients, shares, 10);
    expect(scValToNative(args[1])).toEqual(recipients);
    expect(scValToNative(args[2])).toEqual(shares);
  });

  it("encodes a 25-recipient payload", () => {
    const sender = Keypair.random().publicKey();
    const recipients = keys(25);
    const shares = Array.from({ length: 25 }, (_, index) => (index === 24 ? 400 : 400));
    shares[24] = 10_000 - 400 * 24;
    const args = encodeExecuteSplitArgs(sender, recipients, shares, 100);
    expect(scValToNative(args[1])).toHaveLength(25);
    expect((scValToNative(args[2]) as number[]).reduce((sum, bps) => sum + bps, 0)).toBe(10_000);
  });

  it("rejects invalid configs before signing", async () => {
    const sender = Keypair.random().publicKey();
    const recipient = Keypair.random().publicKey();

    expect(() => validateSplitConfig([], [])).toThrow(/at least one recipient/);
    expect(() => validateSplitConfig(keys(26), Array(26).fill(384))).toThrow(/at most 25/);
    expect(() => validateSplitConfig([recipient], [0])).toThrow(/positive/);
    expect(() => validateSplitConfig([recipient], [9999])).toThrow(/10000/);

    await expect(executeSplitContractCall(sender, [], [], 10, "mock")).rejects.toThrow(
      /at least one recipient/,
    );
    await expect(
      executeSplitContractCall(sender, keys(26), Array(26).fill(384), 10, "mock"),
    ).rejects.toThrow(/at most 25/);
    await expect(executeSplitContractCall(sender, [recipient], [0], 10, "mock")).rejects.toThrow(
      /positive/,
    );
    await expect(executeSplitContractCall(sender, [recipient], [9999], 10, "mock")).rejects.toThrow(
      /10000/,
    );
  });
});
