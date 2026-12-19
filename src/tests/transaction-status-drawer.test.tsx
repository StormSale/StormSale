// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  RECENT_TX_STORAGE_KEY,
  TransactionStatusDrawer,
  buildStellarExpertTxUrl,
  loadRecentConfirmedTxs,
} from "../components/shared/TransactionStatusAnnouncer";

describe("TransactionStatusDrawer & sessionStorage history (#743)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
  });

  it("builds Stellar Expert deep-links for testnet and public networks", () => {
    const hash = "abc123def456";
    expect(buildStellarExpertTxUrl(hash, "TESTNET")).toBe(
      "https://stellar.expert/explorer/testnet/tx/abc123def456",
    );
    expect(buildStellarExpertTxUrl(hash, "PUBLIC")).toBe(
      "https://stellar.expert/explorer/public/tx/abc123def456",
    );
  });

  it("renders nothing when idle and no recent confirmed transactions exist", () => {
    const { container } = render(
      <TransactionStatusDrawer announcement={{ status: "idle" }} pendingCount={0} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("displays lifecycle stages (Simulating -> Signing -> Confirming -> Settled) and persists confirmed tx hash in sessionStorage", () => {
    const txHash = "9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e";
    const onDismiss = vi.fn();

    const { rerender } = render(
      <TransactionStatusDrawer
        announcement={{
          id: "tx-1",
          status: "submitting",
          stage: "simulating",
          description: "Create campaign on Soroban",
        }}
        pendingCount={1}
        isProcessing={true}
        network="TESTNET"
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByTestId("transaction-status-drawer")).toBeDefined();
    expect(screen.getByTestId("tx-stage-simulating").getAttribute("data-active")).toBe("true");
    expect(screen.getByText("1 queued in wallet pipeline")).toBeDefined();

    rerender(
      <TransactionStatusDrawer
        announcement={{
          id: "tx-2",
          status: "queued",
          stage: "confirming",
          description: "Create campaign on Soroban",
          transactionHash: txHash,
        }}
        pendingCount={0}
        isProcessing={true}
        network="TESTNET"
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByTestId("tx-stage-confirming").getAttribute("data-active")).toBe("true");
    const activeLink = screen.getByTestId("active-tx-explorer-link") as HTMLAnchorElement;
    expect(activeLink.href).toBe(buildStellarExpertTxUrl(txHash, "TESTNET"));

    rerender(
      <TransactionStatusDrawer
        announcement={{
          id: "tx-3",
          status: "confirmed",
          stage: "settled",
          description: "Create campaign on Soroban",
          transactionHash: txHash,
        }}
        pendingCount={0}
        isProcessing={false}
        network="TESTNET"
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByTestId("tx-stage-settled").getAttribute("data-completed")).toBe("true");

    // Verify confirmed hash persisted in sessionStorage
    const stored = loadRecentConfirmedTxs();
    expect(stored).toHaveLength(1);
    expect(stored[0].hash).toBe(txHash);
    expect(window.sessionStorage.getItem(RECENT_TX_STORAGE_KEY)).toContain(txHash);

    // Toggle recent history list and verify clickable Stellar Expert link
    fireEvent.click(screen.getByRole("button", { name: /Recent Confirmed \(1\)/i }));
    const historyList = screen.getByTestId("recent-confirmed-tx-list");
    expect(historyList.querySelector("a")?.getAttribute("href")).toBe(
      buildStellarExpertTxUrl(txHash, "TESTNET"),
    );

    fireEvent.click(screen.getByRole("button", { name: /Dismiss transaction status/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
