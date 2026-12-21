import { describe, it, expect, vi, beforeEach } from "vitest";

// Only the browser-extension boundary is stubbed; stellar.ts logic runs for real.
const getNetwork = vi.fn();
vi.mock("@stellar/freighter-api", () => ({ getNetwork }));

import {
  signWalletTransaction,
  invokeSorobanMethod,
  getCurrentNetwork,
  WalletNetworkMismatchError,
} from "./stellar";

describe("network check before signing / Soroban calls", () => {
  beforeEach(() => getNetwork.mockReset());

  it("getCurrentNetwork returns the wallet network", async () => {
    getNetwork.mockResolvedValue({ network: "TESTNET", networkPassphrase: "x" });
    await expect(getCurrentNetwork()).resolves.toBe("TESTNET");
  });

  it("signWalletTransaction rejects with exact instructions on mismatch", async () => {
    getNetwork.mockResolvedValue({ network: "PUBLIC", networkPassphrase: "x" });
    const err = await signWalletTransaction("AAAA", "freighter").catch((e) => e);
    expect(err).toBeInstanceOf(WalletNetworkMismatchError);
    expect(err.message).toContain("switch to Testnet");
  });

  it("invokeSorobanMethod fails fast on mismatch, before simulation", async () => {
    getNetwork.mockResolvedValue({ network: "PUBLIC", networkPassphrase: "x" });
    await expect(invokeSorobanMethod("GABC", "ping", [], "freighter")).rejects.toBeInstanceOf(
      WalletNetworkMismatchError,
    );
  });
});
