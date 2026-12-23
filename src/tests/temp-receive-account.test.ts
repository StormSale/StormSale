// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { Keypair, Operation, Transaction } from "@stellar/stellar-sdk";
import {
  TEMP_RECEIVE_VAULT_KEY,
  buildSweepTransaction,
  buildUsdcTrustlineTransaction,
  computeSweepAmounts,
  createTempReceiveAccount,
  decryptTempReceiveSeed,
  encryptTempReceiveSeed,
  loadTempReceiveAccount,
  vaultContainsPlaintextSeed,
} from "../lib/tempReceiveAccount";

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const memoryStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: memoryStorage,
  });
}

describe("Temporary Receive Account (#754)", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it("round-trips AES-GCM vault encryption and keeps the seed out of localStorage", async () => {
    const keypair = Keypair.random();
    const record = await encryptTempReceiveSeed(keypair.secret());
    localStorage.setItem(TEMP_RECEIVE_VAULT_KEY, JSON.stringify(record));

    expect(await decryptTempReceiveSeed(record)).toBe(keypair.secret());
    expect(vaultContainsPlaintextSeed(keypair.secret())).toBe(false);
    expect(localStorage.getItem(TEMP_RECEIVE_VAULT_KEY)).not.toContain(keypair.secret());
  });

  it("creates and reloads an encrypted temporary account", async () => {
    const created = await createTempReceiveAccount();
    const loaded = await loadTempReceiveAccount();
    expect(loaded?.publicKey).toBe(created.publicKey);
    expect(loaded?.secret.startsWith("S")).toBe(true);
    expect(vaultContainsPlaintextSeed(loaded!.secret)).toBe(false);
  });

  it("builds a USDC trustline transaction", () => {
    const source = Keypair.random();
    const tx = buildUsdcTrustlineTransaction({
      sourceAddress: source.publicKey(),
      sequence: "1",
    });
    expect(tx).toBeInstanceOf(Transaction);
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe("changeTrust");
  });

  it("builds a sweep with XLM payment, USDC payment, and accountMerge", () => {
    const source = Keypair.random();
    const destination = Keypair.random().publicKey();
    const amounts = computeSweepAmounts({
      xlmBalance: 10,
      usdcBalance: 4.5,
      subentryCount: 1,
    });
    expect(amounts.xlmPayment).toBeGreaterThan(0);
    expect(amounts.reserveReclaimed).toBe(1.5);

    const tx = buildSweepTransaction({
      sourceAddress: source.publicKey(),
      destination,
      sequence: "2",
      balances: { xlmBalance: 10, usdcBalance: 4.5, subentryCount: 1 },
    });
    const types = tx.operations.map((op) => op.type);
    expect(types).toEqual(["payment", "payment", "accountMerge"]);
    const merge = tx.operations[2] as Operation.AccountMerge;
    expect(merge.destination).toBe(destination);
  });

  it("skips dust payments when balances cannot cover reserve and fees", () => {
    const source = Keypair.random();
    const destination = Keypair.random().publicKey();
    const tx = buildSweepTransaction({
      sourceAddress: source.publicKey(),
      destination,
      sequence: "3",
      balances: { xlmBalance: 1, usdcBalance: 0, subentryCount: 0 },
    });
    expect(tx.operations.map((op) => op.type)).toEqual(["accountMerge"]);
  });
});
