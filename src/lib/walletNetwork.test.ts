import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import {
  normalizeWalletNetwork,
  getWalletNetworkMismatch,
  assertWalletNetworkMatches,
  WalletNetworkMismatchError,
} from "./stellar";
import { NetworkMismatchBanner } from "../components/shared/NetworkMismatchBanner";

describe("wallet network mismatch", () => {
  it("normalizes network names and passphrases", () => {
    expect(normalizeWalletNetwork("mainnet")).toBe("PUBLIC");
    expect(normalizeWalletNetwork("Public Global Stellar Network ; September 2015")).toBe("PUBLIC");
    expect(normalizeWalletNetwork("Test SDF Network ; September 2015")).toBe("TESTNET");
    expect(normalizeWalletNetwork("testnet")).toBe("TESTNET");
  });

  it("returns null when networks match and exact instructions when they do not", () => {
    expect(getWalletNetworkMismatch("TESTNET", "TESTNET")).toBeNull();
    const m = getWalletNetworkMismatch("PUBLIC", "TESTNET");
    expect(m?.message).toContain("switch to Testnet");
    expect(m?.message).toContain("Mainnet (Public)");
  });

  it("assertWalletNetworkMatches throws for a mismatched Freighter wallet", async () => {
    await expect(assertWalletNetworkMatches("freighter", async () => "PUBLIC")).rejects.toBeInstanceOf(
      WalletNetworkMismatchError,
    );
    await expect(
      assertWalletNetworkMatches("freighter", async () => "TESTNET"),
    ).resolves.toBeUndefined();
  });

  it("does not query or block local signers", async () => {
    const boom = async () => {
      throw new Error("should not be called");
    };
    await expect(assertWalletNetworkMatches("passkey", boom)).resolves.toBeUndefined();
    await expect(assertWalletNetworkMatches("demo", boom)).resolves.toBeUndefined();
  });

  it("banner renders instructions and disappears when mismatch clears", () => {
    const mismatch = getWalletNetworkMismatch("PUBLIC", "TESTNET");
    const { rerender } = render(createElement(NetworkMismatchBanner, { mismatch }));
    expect(screen.getByRole("alert").textContent).toContain("switch to Testnet");
    rerender(createElement(NetworkMismatchBanner, { mismatch: null }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
