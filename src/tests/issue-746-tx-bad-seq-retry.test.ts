// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Account, Keypair, nativeToScVal, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import * as stellar from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";
import * as passkeySigner from "../lib/passkeySigner";
import { STELLAR_CONFIG } from "../config/stellar";

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      assembleTransaction: vi.fn((tx: any) => ({
        build: () => tx,
      })),
    },
  };
});

const TEST_KEYPAIR = Keypair.random();
const CALLER_ADDR = TEST_KEYPAIR.publicKey();
const CONTRACT_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function buildMockSimSuccess(tx: any) {
  return {
    id: "sim-1",
    latestLedger: 100,
    minResourceFee: "100",
    transactionData: {} as any,
    result: { retval: nativeToScVal(1, { type: "u32" }) },
    _tx: tx,
  };
}

describe("Issue #746: invokeSorobanMethod tx_bad_seq retry", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("error classification helpers", () => {
    it("detects tx_bad_seq from XDR result switch and error messages", () => {
      const xdrBadSeq = { result: () => ({ switch: () => ({ name: "txBadSeq" }) }) };
      expect(stellar.isTxBadSeqError(xdrBadSeq)).toBe(true);
      expect(stellar.isTxBadSeqError(new Error("Transaction failed: tx_bad_seq"))).toBe(true);
      expect(stellar.isTxBadSeqError("txBadSeq")).toBe(true);
      expect(stellar.isTxBadSeqError(new Error("tx_insufficient_balance"))).toBe(false);
      expect(stellar.isTxBadSeqError(null)).toBe(false);
    });

    it("marks contract errors and user rejections as non-retryable", () => {
      expect(stellar.isNonRetryableSorobanError(new Error("HostError: Error(Contract, #3)"))).toBe(
        true,
      );
      expect(stellar.isNonRetryableSorobanError(new Error("User rejected the request"))).toBe(true);
      expect(stellar.isNonRetryableSorobanError(new Error("User declined signing"))).toBe(true);
      expect(stellar.isNonRetryableSorobanError(new Error("tx_bad_seq"))).toBe(false);
    });
  });

  describe("invokeSorobanMethod automatic sequence refresh", () => {
    it("recovers automatically on the first retry when sendTransaction returns tx_bad_seq", async () => {
      let seqCounter = 100;
      const getAccountMock = vi.fn(async () => {
        seqCounter += 1;
        return new Account(CALLER_ADDR, String(seqCounter));
      });
      const simulateMock = vi.fn(async (tx: any) => buildMockSimSuccess(tx));
      const sendMock = vi
        .fn()
        .mockResolvedValueOnce({
          status: "ERROR",
          errorResult: { result: () => ({ switch: () => ({ name: "txBadSeq" }) }) },
        })
        .mockResolvedValueOnce({
          status: "PENDING",
          hash: "txhash-recovered-1",
        });
      const getTxMock = vi.fn().mockResolvedValue({
        status: "SUCCESS",
        returnValue: nativeToScVal(42, { type: "u32" }),
      });

      const fakeServer = {
        getAccount: getAccountMock,
        simulateTransaction: simulateMock,
        sendTransaction: sendMock,
        getTransaction: getTxMock,
      };

      vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
        fn(fakeServer),
      );
      vi.spyOn(rpc.Api, "isSimulationError").mockReturnValue(false);

      // Sign with real test keypair so passkeySigner verification & hash check pass
      vi.spyOn(passkeySigner, "verifyTransactionSignature").mockImplementation((xdrStr: string) => {
        return TransactionBuilder.fromXDR(xdrStr, STELLAR_CONFIG.networkPassphrase) as any;
      });
      const signSpy = vi
        .spyOn(passkeySigner, "signXdrWithPasskey")
        .mockImplementation(async (xdrStr: string) => xdrStr);

      const pending = stellar.invokeSorobanMethod(
        CALLER_ADDR,
        "audit_sale",
        [nativeToScVal(1, { type: "u32" })],
        "passkey",
        CONTRACT_ID,
      );

      await vi.advanceTimersByTimeAsync(2000);
      const result = await pending;

      expect(result).toEqual({
        success: true,
        txHash: "txhash-recovered-1",
        resultValue: 42,
      });
      expect(getAccountMock).toHaveBeenCalledTimes(2);
      expect(simulateMock).toHaveBeenCalledTimes(2);
      expect(signSpy).toHaveBeenCalledTimes(2);
      expect(sendMock).toHaveBeenCalledTimes(2);
    });

    it("retries at most once when sendTransaction keeps throwing tx_bad_seq", async () => {
      const getAccountMock = vi.fn(async () => new Account(CALLER_ADDR, "10"));
      const simulateMock = vi.fn(async (tx: any) => buildMockSimSuccess(tx));
      const sendMock = vi.fn().mockRejectedValue(new Error("RPC error: tx_bad_seq"));

      const fakeServer = {
        getAccount: getAccountMock,
        simulateTransaction: simulateMock,
        sendTransaction: sendMock,
      };

      vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
        fn(fakeServer),
      );
      vi.spyOn(rpc.Api, "isSimulationError").mockReturnValue(false);
      vi.spyOn(passkeySigner, "verifyTransactionSignature").mockImplementation((xdrStr: string) => {
        return TransactionBuilder.fromXDR(xdrStr, STELLAR_CONFIG.networkPassphrase) as any;
      });
      vi.spyOn(passkeySigner, "signXdrWithPasskey").mockImplementation(
        async (xdrStr: string) => xdrStr,
      );

      await expect(
        stellar.invokeSorobanMethod(
          CALLER_ADDR,
          "audit_sale",
          [nativeToScVal(1, { type: "u32" })],
          "passkey",
          CONTRACT_ID,
        ),
      ).rejects.toThrow("tx_bad_seq");

      expect(getAccountMock).toHaveBeenCalledTimes(2);
      expect(sendMock).toHaveBeenCalledTimes(2);
    });

    it("fails fast without retrying on contract simulation errors (Error(Contract, #N))", async () => {
      const getAccountMock = vi.fn(async () => new Account(CALLER_ADDR, "10"));
      const simulateMock = vi.fn(async () => ({
        error: "HostError: Error(Contract, #3)",
      }));
      const signSpy = vi.spyOn(passkeySigner, "signXdrWithPasskey");

      const fakeServer = {
        getAccount: getAccountMock,
        simulateTransaction: simulateMock,
      };

      vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
        fn(fakeServer),
      );
      vi.spyOn(rpc.Api, "isSimulationError").mockReturnValue(true);

      await expect(
        stellar.invokeSorobanMethod(
          CALLER_ADDR,
          "audit_sale",
          [nativeToScVal(1, { type: "u32" })],
          "passkey",
          CONTRACT_ID,
        ),
      ).rejects.toThrow("Error(Contract, #3)");

      expect(getAccountMock).toHaveBeenCalledTimes(1);
      expect(simulateMock).toHaveBeenCalledTimes(1);
      expect(signSpy).not.toHaveBeenCalled();
    });

    it("fails fast without re-prompting when the user rejects signing", async () => {
      const getAccountMock = vi.fn(async () => new Account(CALLER_ADDR, "10"));
      const simulateMock = vi.fn(async (tx: any) => buildMockSimSuccess(tx));
      const sendMock = vi.fn();

      const fakeServer = {
        getAccount: getAccountMock,
        simulateTransaction: simulateMock,
        sendTransaction: sendMock,
      };

      vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
        fn(fakeServer),
      );
      vi.spyOn(rpc.Api, "isSimulationError").mockReturnValue(false);
      const signSpy = vi
        .spyOn(passkeySigner, "signXdrWithPasskey")
        .mockRejectedValue(new Error("User rejected the request"));

      await expect(
        stellar.invokeSorobanMethod(
          CALLER_ADDR,
          "audit_sale",
          [nativeToScVal(1, { type: "u32" })],
          "passkey",
          CONTRACT_ID,
        ),
      ).rejects.toThrow("User rejected the request");

      expect(getAccountMock).toHaveBeenCalledTimes(1);
      expect(signSpy).toHaveBeenCalledTimes(1);
      expect(sendMock).not.toHaveBeenCalled();
    });
  });
});
