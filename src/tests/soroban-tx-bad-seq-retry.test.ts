import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdkMocks = vi.hoisted(() => ({
  isSimulationError: vi.fn<(res: unknown) => boolean>(),
  assembleTransaction: vi.fn<(tx: unknown, sim: unknown) => { build: () => unknown }>(),
}));

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Api: {
        ...actual.rpc.Api,
        isSimulationError: (res: unknown) => sdkMocks.isSimulationError(res),
      },
      assembleTransaction: (tx: unknown, sim: unknown) => sdkMocks.assembleTransaction(tx, sim),
    },
  };
});

import { Account, Keypair, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import {
  invokeSorobanMethod,
  isNonRetryableSorobanError,
  isTxBadSeqError,
  stellarOperations,
} from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";

const CALLER_KEYPAIR = Keypair.random();
const CALLER_ADDRESS = CALLER_KEYPAIR.publicKey();
const CONTRACT_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TX_HASH = "b".repeat(64);

function makeFakeServer(overrides: {
  getAccount?: ReturnType<typeof vi.fn>;
  simulateTransaction?: ReturnType<typeof vi.fn>;
  sendTransaction?: ReturnType<typeof vi.fn>;
  getTransaction?: ReturnType<typeof vi.fn>;
}) {
  return {
    getAccount:
      overrides.getAccount ?? vi.fn().mockResolvedValue(new Account(CALLER_ADDRESS, "100")),
    simulateTransaction:
      overrides.simulateTransaction ?? vi.fn().mockResolvedValue({ id: "sim-1" }),
    sendTransaction:
      overrides.sendTransaction ??
      vi.fn().mockResolvedValue({ status: "PENDING", hash: TX_HASH }),
    getTransaction:
      overrides.getTransaction ??
      vi.fn().mockResolvedValue({
        status: "SUCCESS",
        returnValue: nativeToScVal(1, { type: "u32" }),
      }),
  } as unknown as rpc.Server;
}

describe("isTxBadSeqError & isNonRetryableSorobanError", () => {
  it("detects tx_bad_seq from XDR TransactionResult, JSON objects, and error strings", () => {
    expect(isTxBadSeqError(new Error("tx_bad_seq"))).toBe(true);
    expect(isTxBadSeqError(new Error("Transaction failed with txBadSeq"))).toBe(true);
    expect(
      isTxBadSeqError(new Error("submit failed"), {
        result: () => ({ switch: () => ({ name: "txBadSeq" }) }),
      }),
    ).toBe(true);
    expect(isTxBadSeqError(new Error("submit failed"), { code: "tx_bad_seq" })).toBe(true);
    expect(isTxBadSeqError(new Error("HostError: Error(Contract, #3)"))).toBe(false);
    expect(isTxBadSeqError(new Error("User declined signature"))).toBe(false);
  });

  it("classifies contract errors and user rejections as non-retryable", () => {
    expect(isNonRetryableSorobanError(new Error("HostError: Error(Contract, #9)"))).toBe(true);
    expect(isNonRetryableSorobanError(new Error("User declined transaction"))).toBe(true);
    expect(isNonRetryableSorobanError(new Error("User rejected signature"))).toBe(true);
    const webAuthnCancel = new Error("The operation either timed out or was not allowed.");
    webAuthnCancel.name = "NotAllowedError";
    expect(isNonRetryableSorobanError(webAuthnCancel)).toBe(true);
    expect(isNonRetryableSorobanError(new Error("tx_bad_seq"))).toBe(false);
  });
});

describe("invokeSorobanMethod automatic tx_bad_seq retry (#746)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sdkMocks.isSimulationError.mockReset().mockReturnValue(false);
    sdkMocks.assembleTransaction.mockReset().mockImplementation((tx) => ({ build: () => tx }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("recovers automatically on tx_bad_seq by re-fetching account sequence, re-simulating, and retrying once", async () => {
    const getAccount = vi
      .fn()
      .mockResolvedValueOnce(new Account(CALLER_ADDRESS, "100"))
      .mockResolvedValueOnce(new Account(CALLER_ADDRESS, "105"));
    const simulateTransaction = vi.fn().mockResolvedValue({ id: "sim" });
    const sendTransaction = vi
      .fn()
      .mockResolvedValueOnce({
        status: "ERROR",
        errorResult: { result: () => ({ switch: () => ({ name: "txBadSeq" }) }) },
      })
      .mockResolvedValueOnce({ status: "PENDING", hash: TX_HASH });
    const getTransaction = vi.fn().mockResolvedValue({
      status: "SUCCESS",
      returnValue: nativeToScVal(42, { type: "u32" }),
    });

    const fakeServer = makeFakeServer({
      getAccount,
      simulateTransaction,
      sendTransaction,
      getTransaction,
    });
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation((fn) =>
      fn(fakeServer),
    );
    const signSpy = vi
      .spyOn(stellarOperations, "signWalletTransaction")
      .mockImplementation(async (xdrStr) => xdrStr);

    const promise = invokeSorobanMethod(
      CALLER_ADDRESS,
      "log_sale",
      [nativeToScVal(1, { type: "u32" })],
      "passkey",
      CONTRACT_ID,
    );

    await vi.advanceTimersByTimeAsync(2000);
    const res = await promise;

    expect(res).toEqual({ success: true, txHash: TX_HASH, resultValue: 42 });
    expect(getAccount).toHaveBeenCalledTimes(2);
    expect(simulateTransaction).toHaveBeenCalledTimes(2);
    expect(signSpy).toHaveBeenCalledTimes(2);
    expect(sendTransaction).toHaveBeenCalledTimes(2);

    // Verify second submitted tx actually carried the refreshed sequence number (106 vs 101).
    const firstSubmittedSeq = sendTransaction.mock.calls[0][0].sequence;
    const secondSubmittedSeq = sendTransaction.mock.calls[1][0].sequence;
    expect(firstSubmittedSeq).toBe("101");
    expect(secondSubmittedSeq).toBe("106");
  });

  it("retries at most once if a second consecutive tx_bad_seq occurs", async () => {
    const getAccount = vi
      .fn()
      .mockResolvedValueOnce(new Account(CALLER_ADDRESS, "200"))
      .mockResolvedValueOnce(new Account(CALLER_ADDRESS, "201"));
    const simulateTransaction = vi.fn().mockResolvedValue({ id: "sim" });
    const sendTransaction = vi.fn().mockResolvedValue({
      status: "ERROR",
      errorResult: { code: "tx_bad_seq" },
    });

    const fakeServer = makeFakeServer({ getAccount, simulateTransaction, sendTransaction });
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation((fn) =>
      fn(fakeServer),
    );
    vi.spyOn(stellarOperations, "signWalletTransaction").mockImplementation(async (x) => x);

    await expect(
      invokeSorobanMethod(
        CALLER_ADDRESS,
        "claim_payout",
        [nativeToScVal(1, { type: "u32" })],
        "passphrase",
        CONTRACT_ID,
      ),
    ).rejects.toThrow(/tx_bad_seq/i);

    expect(getAccount).toHaveBeenCalledTimes(2);
    expect(simulateTransaction).toHaveBeenCalledTimes(2);
    expect(sendTransaction).toHaveBeenCalledTimes(2);
  });

  it("fails fast without retrying or re-prompting on user signature rejection", async () => {
    const getAccount = vi.fn().mockResolvedValue(new Account(CALLER_ADDRESS, "300"));
    const simulateTransaction = vi.fn().mockResolvedValue({ id: "sim" });
    const sendTransaction = vi.fn();

    const fakeServer = makeFakeServer({ getAccount, simulateTransaction, sendTransaction });
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation((fn) =>
      fn(fakeServer),
    );
    const signSpy = vi
      .spyOn(stellarOperations, "signWalletTransaction")
      .mockRejectedValue(new Error("User declined transaction signature"));

    await expect(
      invokeSorobanMethod(
        CALLER_ADDRESS,
        "claim_payout",
        [nativeToScVal(1, { type: "u32" })],
        "passkey",
        CONTRACT_ID,
      ),
    ).rejects.toThrow(/User declined transaction signature/i);

    expect(getAccount).toHaveBeenCalledTimes(1);
    expect(simulateTransaction).toHaveBeenCalledTimes(1);
    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("fails fast without retrying on Soroban contract errors Error(Contract, #N)", async () => {
    sdkMocks.isSimulationError.mockReturnValue(true);
    const getAccount = vi.fn().mockResolvedValue(new Account(CALLER_ADDRESS, "400"));
    const simulateTransaction = vi.fn().mockResolvedValue({
      error: "HostError: Error(Contract, #9)",
    });
    const sendTransaction = vi.fn();

    const fakeServer = makeFakeServer({ getAccount, simulateTransaction, sendTransaction });
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation((fn) =>
      fn(fakeServer),
    );
    const signSpy = vi.spyOn(stellarOperations, "signWalletTransaction");

    await expect(
      invokeSorobanMethod(
        CALLER_ADDRESS,
        "claim_payout",
        [nativeToScVal(1, { type: "u32" })],
        "passkey",
        CONTRACT_ID,
      ),
    ).rejects.toThrow(/Error\(Contract, #9\)/i);

    expect(getAccount).toHaveBeenCalledTimes(1);
    expect(simulateTransaction).toHaveBeenCalledTimes(1);
    expect(signSpy).not.toHaveBeenCalled();
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("retries once when sendTransaction rejects with a thrown tx_bad_seq error", async () => {
    const getAccount = vi
      .fn()
      .mockResolvedValueOnce(new Account(CALLER_ADDRESS, "500"))
      .mockResolvedValueOnce(new Account(CALLER_ADDRESS, "502"));
    const simulateTransaction = vi.fn().mockResolvedValue({ id: "sim" });
    const sendTransaction = vi
      .fn()
      .mockRejectedValueOnce(new Error("RPC rejected: tx_bad_seq"))
      .mockResolvedValueOnce({ status: "PENDING", hash: TX_HASH });

    const fakeServer = makeFakeServer({ getAccount, simulateTransaction, sendTransaction });
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation((fn) =>
      fn(fakeServer),
    );
    vi.spyOn(stellarOperations, "signWalletTransaction").mockImplementation(async (x) => x);

    const promise = invokeSorobanMethod(
      CALLER_ADDRESS,
      "log_sale",
      [nativeToScVal(2, { type: "u32" })],
      "passkey",
      CONTRACT_ID,
    );

    await vi.advanceTimersByTimeAsync(2000);
    const res = await promise;

    expect(res.success).toBe(true);
    expect(res.txHash).toBe(TX_HASH);
    expect(getAccount).toHaveBeenCalledTimes(2);
    expect(sendTransaction).toHaveBeenCalledTimes(2);
  });
});
