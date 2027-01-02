// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";

const FROM = Keypair.random().publicKey();
const TO = Keypair.random().publicKey();

const horizon = vi.hoisted(() => ({
  accounts: new Map<string, { balances: unknown[]; [k: string]: unknown }>(),
  submitted: [] as string[],
  failNext: null as Error | null,
  submitError: null as unknown,
  txRecords: new Map<string, { successful: boolean }>(),
  txLookupError: null as Error | null,
}));

vi.mock("@stellar/stellar-sdk", async (orig) => {
  const actual = await orig<typeof import("@stellar/stellar-sdk")>();
  class FakeServer {
    async loadAccount(id: string) {
      if (horizon.failNext) {
        const err = horizon.failNext;
        horizon.failNext = null;
        throw err;
      }
      const acct = horizon.accounts.get(id);
      if (!acct) throw new actual.NotFoundError("not found", {});
      const account = new actual.Account(id, "100");
      return Object.assign(account, acct);
    }
    async submitTransaction(tx: { toXDR(): string }) {
      if (horizon.submitError) {
        const err = horizon.submitError;
        horizon.submitError = null;
        throw err;
      }
      horizon.submitted.push(tx.toXDR());
      return { hash: "abc123" };
    }
    transactions() {
      return {
        transaction: (hash: string) => ({
          call: async () => {
            if (horizon.txLookupError) throw horizon.txLookupError;
            const rec = horizon.txRecords.get(hash);
            if (!rec) throw new actual.NotFoundError("not found", {});
            return rec;
          },
        }),
      };
    }
  }
  return { ...actual, Horizon: { ...actual.Horizon, Server: FakeServer } };
});

import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import {
  assetFor,
  fetchSpendableBalances,
  fromStroops,
  preparePayment,
  resolvePendingPayment,
  sendPayment,
  SendError,
  submitPayment,
  UnclearSubmitError,
  validateSend,
} from "../features/funds/send";
import {
  FUNDS_TAB_KEY,
  plateTheme,
  requestFundsTab,
  takeRequestedFundsTab,
} from "../features/funds/plateTheme";

const sign = vi.fn(async (xdr: string) => xdr);

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

function lastOperation() {
  const xdr = horizon.submitted.at(-1)!;
  const tx = TransactionBuilder.fromXDR(xdr, STELLAR_CONFIG.networkPassphrase);
  return { op: (tx as { operations: { type: string }[] }).operations[0], tx };
}

beforeEach(() => {
  horizon.accounts.clear();
  horizon.submitted.length = 0;
  sign.mockClear();
  horizon.accounts.set(FROM, { balances: [] });
  horizon.submitError = null;
  horizon.txRecords.clear();
  horizon.txLookupError = null;
});

describe("validateSend", () => {
  const base = { from: FROM, to: TO, amount: "5" };
  it("accepts a valid payment", () => {
    expect(validateSend(base)).toBeNull();
  });
  it("rejects bad recipients, amounts, balances and memos", () => {
    expect(validateSend({ ...base, to: "" })).toMatch(/recipient/);
    expect(validateSend({ ...base, to: "nope" })).toMatch(/not a valid/);
    expect(validateSend({ ...base, to: FROM })).toMatch(/own account/);
    expect(validateSend({ ...base, amount: "" })).toMatch(/Enter an amount/);
    expect(validateSend({ ...base, amount: "-1" })).toMatch(/positive/);
    expect(validateSend({ ...base, amount: "1.12345678" })).toMatch(/7 decimals/);
    expect(validateSend(base, "4")).toMatch(/available balance/);
    expect(validateSend({ ...base, memo: "x".repeat(29) })).toMatch(/28 bytes/);
  });
});

describe("assetFor", () => {
  it("maps codes to Stellar assets", () => {
    expect(assetFor("XLM").isNative()).toBe(true);
    const usdc = assetFor("USDC");
    expect(usdc.getCode()).toBe("USDC");
    expect(usdc.getIssuer()).toBe(SUPPORTED_ESCROW_ASSETS.USDC.issuer);
  });
});

describe("sendPayment", () => {
  it("sends XLM to an existing account with a memo", async () => {
    horizon.accounts.set(TO, { balances: [] });
    const hash = await sendPayment({
      from: FROM,
      to: TO,
      assetCode: "XLM",
      amount: "2.5",
      memo: "hi",
      sign,
    });
    expect(hash).toBe("abc123");
    expect(sign).toHaveBeenCalledOnce();
    const { op, tx } = lastOperation();
    expect(op.type).toBe("payment");
    const memo = (tx as { memo: { type: string; value: Uint8Array | string } }).memo;
    expect(memo.type).toBe("text");
    expect(Buffer.from(memo.value).toString()).toBe("hi");
  });

  it("opens a new account when sending at least 1 XLM to it", async () => {
    await sendPayment({ from: FROM, to: TO, assetCode: "XLM", amount: "3", sign });
    expect(lastOperation().op.type).toBe("createAccount");
  });

  it("refuses less than 1 XLM to a new account", async () => {
    await expect(
      sendPayment({ from: FROM, to: TO, assetCode: "XLM", amount: "0.5", sign }),
    ).rejects.toThrow(/at least 1 XLM/);
    expect(horizon.submitted).toHaveLength(0);
  });

  it("refuses tokens to an account that doesn't exist", async () => {
    await expect(
      sendPayment({ from: FROM, to: TO, assetCode: "USDC", amount: "5", sign }),
    ).rejects.toThrow(/doesn't exist yet/);
  });

  it("refuses tokens the recipient doesn't trust, and sends when it does", async () => {
    horizon.accounts.set(TO, { balances: [] });
    await expect(
      sendPayment({ from: FROM, to: TO, assetCode: "USDC", amount: "5", sign }),
    ).rejects.toBeInstanceOf(SendError);

    horizon.accounts.set(TO, {
      balances: [{ asset_code: "USDC", asset_issuer: SUPPORTED_ESCROW_ASSETS.USDC.issuer }],
    });
    await sendPayment({ from: FROM, to: TO, assetCode: "USDC", amount: "5", sign });
    expect(lastOperation().op.type).toBe("payment");
  });

  it("rejects invalid input before touching the network", async () => {
    await expect(
      sendPayment({ from: FROM, to: "bad", assetCode: "XLM", amount: "1", sign }),
    ).rejects.toThrow(/not a valid/);
  });

  it("passes through unexpected Horizon errors", async () => {
    const boom = new Error("horizon down");
    horizon.failNext = boom;
    await expect(
      sendPayment({ from: FROM, to: TO, assetCode: "XLM", amount: "1", sign }),
    ).rejects.toBe(boom);
  });
});

describe("plate theme and Funds tab hand-off", () => {
  it("picks role colours with a fallback", () => {
    expect(plateTheme("ADVERTISER").label).toBe("Advertiser");
    expect(plateTheme("affiliate").label).toBe("Affiliate");
    expect(plateTheme(null).label).toBe("Account");
    expect(plateTheme("unknown").label).toBe("Account");
  });

  it("hands a requested tab to the Funds page once", () => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    requestFundsTab("swap");
    expect(takeRequestedFundsTab()).toBe("swap");
    expect(takeRequestedFundsTab()).toBeNull();
    sessionStorage.setItem(FUNDS_TAB_KEY, "bogus");
    expect(takeRequestedFundsTab()).toBeNull();
  });

  it("survives unavailable storage", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("sessionStorage", { setItem: blocked, getItem: blocked, removeItem: blocked });
    expect(() => requestFundsTab("add")).not.toThrow();
    expect(takeRequestedFundsTab()).toBeNull();
    vi.unstubAllGlobals();
  });
});

const USDC_ISSUER = SUPPORTED_ESCROW_ASSETS.USDC.issuer;

describe("fetchSpendableBalances", () => {
  it("keeps back the reserve, liabilities, fee and margin, at full precision", async () => {
    horizon.accounts.set(FROM, {
      subentry_count: 2,
      num_sponsoring: 0,
      num_sponsored: 0,
      balances: [
        { asset_type: "native", balance: "10.0000000", selling_liabilities: "1.0000000" },
        {
          asset_type: "credit_alphanum4",
          asset_code: "USDC",
          asset_issuer: USDC_ISSUER,
          balance: "42.0051000",
          selling_liabilities: "0.0001000",
        },
        {
          asset_type: "credit_alphanum4",
          asset_code: "USDC",
          asset_issuer: "GOTHER",
          balance: "99",
        },
      ],
    });
    // 10 − 1 liabilities − (2+2)×0.5 reserve − 0.00001 fee − 0.01 margin
    expect(await fetchSpendableBalances(FROM)).toEqual({
      XLM: "6.98999",
      USDC: "42.005",
      EURC: "0",
    });
  });

  it("never goes negative, and treats a missing account as empty", async () => {
    horizon.accounts.set(FROM, {
      subentry_count: 3,
      balances: [{ asset_type: "native", balance: "2.0000000" }],
    });
    expect((await fetchSpendableBalances(FROM)).XLM).toBe("0");
    expect(await fetchSpendableBalances(TO)).toEqual({ XLM: "0", USDC: "0", EURC: "0" });
  });

  it("passes through unexpected errors", async () => {
    horizon.failNext = new Error("down");
    await expect(fetchSpendableBalances(FROM)).rejects.toThrow("down");
  });

  it("formats stroops", () => {
    expect(fromStroops(12_345_000n)).toBe("1.2345");
    expect(fromStroops(10_000_000n)).toBe("1");
    expect(fromStroops(-5n)).toBe("0");
  });
});

describe("prepare / submit / resolve", () => {
  const input = () => ({ from: FROM, to: TO, assetCode: "XLM" as const, amount: "2", sign });

  it("prepares a signed envelope with its hash and time bound", async () => {
    horizon.accounts.set(TO, { balances: [] });
    const p = await preparePayment(input());
    expect(p.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(p.validUntil).toBeGreaterThan(Date.now() / 1000);
    expect(p.summary).toEqual({ to: TO, amount: "2", assetCode: "XLM" });
    expect(horizon.submitted).toHaveLength(0);
  });

  it("treats timeouts and 5xx as unclear, keeping the envelope", async () => {
    horizon.accounts.set(TO, { balances: [] });
    const p = await preparePayment(input());
    horizon.submitError = { response: { status: 504 } };
    const err = await submitPayment(p).catch((e) => e);
    expect(err).toBeInstanceOf(UnclearSubmitError);
    expect((err as UnclearSubmitError).payment).toBe(p);

    horizon.submitError = new Error("network down");
    await expect(submitPayment(p)).rejects.toBeInstanceOf(UnclearSubmitError);
  });

  it.each([
    [{ operations: ["op_underfunded"] }, /Not enough balance/],
    [{ operations: ["op_no_trust"] }, /can't receive/],
    [{ operations: ["op_no_destination"] }, /doesn't exist/],
    [{ transaction: "tx_bad_seq" }, /changed meanwhile/],
    [{ transaction: "tx_too_late" }, /expired/],
    [{ transaction: "tx_insufficient_fee" }, /tx_insufficient_fee/],
    [undefined, /unknown error/],
  ])("maps a 4xx rejection %j to a clear error", async (codes, message) => {
    horizon.accounts.set(TO, { balances: [] });
    const p = await preparePayment(input());
    horizon.submitError = { response: { status: 400, data: { extras: { result_codes: codes } } } };
    const err = await submitPayment(p).catch((e) => e);
    expect(err).toBeInstanceOf(SendError);
    expect(err).not.toBeInstanceOf(UnclearSubmitError);
    expect(err.message).toMatch(message);
  });

  it("resolves an unclear envelope from Horizon's record", async () => {
    horizon.accounts.set(TO, { balances: [] });
    const p = await preparePayment(input());
    const now = Math.floor(Date.now() / 1000);

    expect(await resolvePendingPayment(p, now)).toBe("retry");
    expect(await resolvePendingPayment(p, p.validUntil + 11)).toBe("expired");

    horizon.txRecords.set(p.hash, { successful: true });
    expect(await resolvePendingPayment(p, now)).toBe("applied");
    horizon.txRecords.set(p.hash, { successful: false });
    expect(await resolvePendingPayment(p, now)).toBe("failed");

    horizon.txLookupError = new Error("horizon down");
    await expect(resolvePendingPayment(p)).rejects.toThrow("horizon down");
  });
});
