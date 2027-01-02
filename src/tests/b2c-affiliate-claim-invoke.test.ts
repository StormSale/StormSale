// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  Account,
  Address,
  Keypair,
  StrKey,
  TransactionBuilder,
  scValToNative,
  type Transaction,
} from "@stellar/stellar-sdk";
import { claimPayoutContractCall } from "../lib/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";
import { STELLAR_CONFIG } from "../config/stellar";
import "../lib/passkeySigner";

// Passkey signing is the device-key path; route it to the test's signXDR spy.
const passkeySign = vi.hoisted(() => ({
  fn: (xdr: string): Promise<string> => Promise.resolve(xdr),
}));
vi.mock("../lib/passkeySigner", () => ({
  signXdrWithPasskey: (xdr: string) => passkeySign.fn(xdr),
}));

// Keep real SDK behaviour, but skip Soroban footprint assembly (needs a full simulation payload).
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      assembleTransaction: (tx: unknown) => ({ build: () => tx }),
    },
  };
});

const mockSignXdrWithPasskey = vi.fn();

vi.mock("../lib/passkeySigner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/passkeySigner")>();
  return {
    ...actual,
    signXdrWithPasskey: (...args: unknown[]) => mockSignXdrWithPasskey(...args),
  };
});

describe("claimPayoutContractCall non-mock invocation (RPC + wallet boundary isolated)", () => {
  const affiliateKeypair = Keypair.random();
  const affiliate = affiliateKeypair.publicKey();

  // Fake Soroban RPC server handed to each executeWithFallback callback.
  const makeServer = (overrides: Record<string, unknown> = {}) => ({
    getAccount: vi.fn(async (addr: string) => new Account(addr, "1")),
    simulateTransaction: vi.fn(async (_tx: Transaction) => ({ id: "1", latestLedger: 1 })),
    sendTransaction: vi.fn(async (tx: Transaction) => ({
      status: "PENDING",
      hash: "f".repeat(64),
      tx,
    })),
    getTransaction: vi.fn(async () => ({ status: "SUCCESS", returnValue: undefined })),
    ...overrides,
  });

  let signXDR: ReturnType<typeof vi.fn>;

  const originalContractId = STELLAR_CONFIG.contractId;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
      clear: () => undefined,
    });
    (STELLAR_CONFIG as any).contractId = StrKey.encodeContract(Buffer.alloc(32, 7));
    const signFn = vi.fn(async (xdrStr: string, networkPassphrase: string) => {
      const tx = TransactionBuilder.fromXDR(xdrStr, networkPassphrase);
      tx.sign(affiliateKeypair);
      return tx.toXDR();
    });
    signXDR = signFn;
    mockSignXdrWithPasskey.mockReset();
    mockSignXdrWithPasskey.mockImplementation((xdrStr: string, networkPassphrase?: string) =>
      signFn(xdrStr, networkPassphrase ?? STELLAR_CONFIG.networkPassphrase),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    (STELLAR_CONFIG as any).contractId = originalContractId;
  });

  it("invokes claim_payout with the affiliate Address and u32 campaign id", async () => {
    const server = makeServer();
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
      fn(server),
    );

    const pendingCall = claimPayoutContractCall(affiliate, 101, "passkey", "USDC");
    await vi.runAllTimersAsync();
    const res = await pendingCall;

    expect(res).toMatchObject({ success: true, txHash: "f".repeat(64), asset: "USDC" });
    expect(server.getAccount).toHaveBeenCalledWith(affiliate);
    expect(signXDR).toHaveBeenCalledTimes(1);

    const simulatedTx = server.simulateTransaction.mock.calls[0][0] as Transaction;
    const invoke = (simulatedTx.operations[0] as any).func.invokeContract;
    expect(invoke.functionName.toString()).toBe("claim_payout");
    expect(invoke.args).toHaveLength(2);

    const [addrArg, campaignArg] = invoke.args;
    expect(addrArg.type).toBe("scvAddress");
    expect(Address.fromScVal(addrArg).toString()).toBe(affiliate);
    expect(campaignArg.type).toBe("scvU32");
    expect(scValToNative(campaignArg)).toBe(101);
  });

  it("propagates a rejected invocation as a rejection", async () => {
    const server = makeServer({
      simulateTransaction: vi.fn(async () => {
        throw new Error("RPC unavailable");
      }),
    });
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
      fn(server),
    );

    await expect(claimPayoutContractCall(affiliate, 101, "passkey", "USDC")).rejects.toThrow(
      /Soroban invocation preparation failed.*RPC unavailable/,
    );
    expect(signXDR).not.toHaveBeenCalled();
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  it("propagates a wallet signing rejection", async () => {
    const server = makeServer();
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
      fn(server),
    );
    signXDR.mockRejectedValueOnce(new Error("Signature rejected"));

    await expect(claimPayoutContractCall(affiliate, 101, "passkey", "USDC")).rejects.toThrow(
      "Signature rejected",
    );
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });
});
