// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";

const FROM = Keypair.random().publicKey();
const TO = Keypair.random().publicKey();

const horizon = vi.hoisted(() => ({
  accounts: new Map<string, { balances: unknown[] }>(),
  submitted: [] as string[],
  failNext: null as Error | null,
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
      return Object.assign(account, { balances: acct.balances });
    }
    async submitTransaction(tx: { toXDR(): string }) {
      horizon.submitted.push(tx.toXDR());
      return { hash: "abc123" };
    }
  }
  return { ...actual, Horizon: { ...actual.Horizon, Server: FakeServer } };
});

import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import { assetFor, sendPayment, SendError, validateSend } from "../features/funds/send";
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
