// @vitest-environment happy-dom
import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";
import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";
import { NotificationProvider } from "../context/NotificationContext";
import {
  getMinClaimThreshold,
  isBelowMinClaimThreshold,
  fetchAffiliateMaturedClaims,
  type ClaimableCampaignItem,
} from "../lib/batchClaim";
import { claimPayoutContractCall } from "../lib/stellar";

const AFFILIATE = "GAFFILIATE_B2C_CLAIM_TEST_WALLET_123456";

const mockClaimPayoutOnChain = vi.fn();
const mockBatchClaimPayoutsOnChain = vi.fn();

const mockWeb3 = {
  userAddress: AFFILIATE,
  connectorType: "mock",
  isConnected: true,
  claimPayoutOnChain: (...a: unknown[]) => mockClaimPayoutOnChain(...a),
  batchClaimPayoutsOnChain: (...a: unknown[]) => mockBatchClaimPayoutsOnChain(...a),
};

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => mockWeb3,
  useSafeWeb3: () => mockWeb3,
}));

const renderClaims = () =>
  React.createElement(NotificationProvider, null, React.createElement(ClaimPayouts));

describe("Claim threshold helpers", () => {
  it("uses 1 XLM and 0.5 USDC minimums", () => {
    expect(getMinClaimThreshold("XLM")).toBe(1);
    expect(getMinClaimThreshold("USDC")).toBe(0.5);
    expect(getMinClaimThreshold()).toBe(1);
    expect(getMinClaimThreshold("UNKNOWN")).toBe(1);
  });

  it("flags balances below the minimum and accepts the boundary", () => {
    expect(isBelowMinClaimThreshold(0.99, "XLM")).toBe(true);
    expect(isBelowMinClaimThreshold(1, "XLM")).toBe(false);
    expect(isBelowMinClaimThreshold(0.49, "USDC")).toBe(true);
    expect(isBelowMinClaimThreshold(0.5, "USDC")).toBe(false);
    expect(isBelowMinClaimThreshold(NaN, "XLM")).toBe(true);
  });
});

describe("Soroban affiliate distributor claim_payout invocation", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns a signed-tx style result in mock wallet mode with the settlement asset", async () => {
    const { Account, SorobanDataBuilder, StrKey, TransactionBuilder } =
      await import("@stellar/stellar-sdk");
    const { rpcFallbackManager } = await import("../lib/rpcFallback");
    const { STELLAR_CONFIG } = await import("../config/stellar");
    const passkeySigner = await import("../lib/passkeySigner");
    const kp = Keypair.random();
    const origContractId = STELLAR_CONFIG.contractId;
    (STELLAR_CONFIG as { contractId: string }).contractId = StrKey.encodeContract(
      Buffer.alloc(32, 3),
    );
    const mockServer = {
      getAccount: vi.fn(async (addr: string) => new Account(addr, "1")),
      simulateTransaction: vi.fn(async () => ({
        id: "1",
        latestLedger: 1,
        transactionData: new SorobanDataBuilder().build().toXDR("base64"),
        minResourceFee: "100",
        results: [{ auth: [] }],
      })),
      sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "0x" + "a".repeat(64) })),
      getTransaction: vi.fn(async () => ({ status: "SUCCESS" })),
    };
    vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
      fn(mockServer),
    );
    vi.spyOn(passkeySigner, "signXdrWithPasskey").mockImplementation(
      async (xdrStr: string, passphrase?: string) => {
        const tx = TransactionBuilder.fromXDR(
          xdrStr,
          passphrase ?? STELLAR_CONFIG.networkPassphrase,
        );
        tx.sign(kp);
        return tx.toXDR();
      },
    );
    vi.useFakeTimers();
    try {
      const pending = claimPayoutContractCall(kp.publicKey(), 101, "passkey", "USDC");
      await vi.runAllTimersAsync();
      const res = await pending;
      expect(res.success).toBe(true);
      expect(res.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(res.asset).toBe("USDC");
    } finally {
      vi.useRealTimers();
      (STELLAR_CONFIG as { contractId: string }).contractId = origContractId;
    }
  });
});

describe("ClaimPayouts instant claim & micro-payout UI", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    // happy-dom's Web Animations API rejects with AbortError when framer-motion unmounts animations
    Object.defineProperty(Element.prototype, "animate", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    mockClaimPayoutOnChain.mockResolvedValue({ txHash: "0xsingle123456789" });
  });

  const pending = () => screen.getByTestId("pending-balance").textContent ?? "";

  it("disables the claim button for balances below the minimum threshold", async () => {
    const real = await fetchAffiliateMaturedClaims(AFFILIATE, { connectorType: "mock" });
    const micro: ClaimableCampaignItem[] = real.map((c, i) => ({
      ...c,
      claimableXlm: i === 0 ? 0.4 : c.claimableXlm,
    }));
    const batch = await import("../lib/batchClaim");
    vi.spyOn(batch, "fetchAffiliateMaturedClaims").mockResolvedValue(micro);

    render(renderClaims());
    await waitFor(() => expect(screen.getByTestId("btn-claim-single-101")).toBeTruthy());

    expect((screen.getByTestId("btn-claim-single-101") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("btn-claim-single-204") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTestId("btn-claim-single-101"));
    expect(mockClaimPayoutOnChain).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("disables batch claim when total is below the minimum", async () => {
    const real = await fetchAffiliateMaturedClaims(AFFILIATE, { connectorType: "mock" });
    const micro = real.map((c) => ({ ...c, claimableXlm: 0.2 }));
    const batch = await import("../lib/batchClaim");
    vi.spyOn(batch, "fetchAffiliateMaturedClaims").mockResolvedValue(micro);

    render(renderClaims());
    await waitFor(() => expect(screen.getByTestId("btn-claim-single-101")).toBeTruthy());
    // 3 x 0.2 = 0.6 XLM < 1 XLM
    await waitFor(() =>
      expect((screen.getByTestId("btn-batch-claim") as HTMLButtonElement).disabled).toBe(true),
    );
    vi.restoreAllMocks();
  });

  it("claims, shows confetti toast, and deducts the amount from pending balance immediately", async () => {
    render(renderClaims());
    await waitFor(() => expect(screen.getByTestId("btn-claim-single-101")).toBeTruthy());
    await waitFor(() => expect(pending()).toContain("155.75 XLM"));

    fireEvent.click(screen.getByTestId("btn-claim-single-101"));

    await waitFor(() => expect(mockClaimPayoutOnChain).toHaveBeenCalledWith(101, undefined, 45.5));
    await waitFor(() => expect(pending()).toContain("110.25 XLM")); // 155.75 - 45.50
    expect(await screen.findByText("Commission Paid Out!")).toBeTruthy();
    expect(screen.getByTestId("toast-confetti-animation")).toBeTruthy();
    expect(screen.getByTestId("toast-view-receipt-btn")).toBeTruthy();
  });

  it("does not deduct pending balance when the claim transaction fails", async () => {
    mockClaimPayoutOnChain.mockRejectedValueOnce(new Error("Signature rejected"));
    render(renderClaims());
    await waitFor(() => expect(pending()).toContain("155.75 XLM"));

    fireEvent.click(screen.getByTestId("btn-claim-single-101"));

    expect(await screen.findByText("Claim Failed")).toBeTruthy();
    expect(pending()).toContain("155.75 XLM");
    expect(screen.queryByTestId("toast-confetti-animation")).toBeNull();
  });

  it("shows the success dialog and zeroes pending balance after a batch claim", async () => {
    mockBatchClaimPayoutsOnChain.mockImplementation(async (items: ClaimableCampaignItem[]) => ({
      success: true,
      txHash: "a".repeat(64),
      totalClaimedXlm: items.reduce((s, i) => s + i.claimableXlm, 0),
      itemizedClaims: items.map((i) => ({
        campaignId: i.campaignId,
        campaignName: i.campaignName,
        claimedXlm: i.claimableXlm,
      })),
      paymentOperationCount: items.length,
    }));
    render(renderClaims());
    await waitFor(() => expect(pending()).toContain("155.75 XLM"));
    await waitFor(() =>
      expect((screen.getByTestId("btn-batch-claim") as HTMLButtonElement).disabled).toBe(false),
    );

    fireEvent.click(screen.getByTestId("btn-batch-claim"));

    expect(await screen.findByText(/Total Commission Received/i)).toBeTruthy();
    expect(screen.getByText(/\+155\.75 XLM/)).toBeTruthy();
    expect(pending()).toContain("0.00 XLM");
    expect(screen.getByTestId("toast-confetti-animation")).toBeTruthy();
  });

  it("passes affiliateAddress explicitly to signWalletTransaction in executeBatchCommissionClaim", async () => {
    const { Account, SorobanDataBuilder, StrKey, TransactionBuilder } =
      await import("@stellar/stellar-sdk");
    const { STELLAR_CONFIG } = await import("../config/stellar");
    const stellarMod = await import("../lib/stellar");
    const { executeBatchCommissionClaim } = await import("../lib/batchClaim");
    const kp = Keypair.random();
    const origContract = STELLAR_CONFIG.contractId;
    (STELLAR_CONFIG as { contractId: string }).contractId = StrKey.encodeContract(
      Buffer.alloc(32, 6),
    );
    const fakeServer = {
      getAccount: vi.fn(async (addr: string) => new Account(addr, "1")),
      simulateTransaction: vi.fn(async () => ({
        id: "1",
        latestLedger: 1,
        transactionData: new SorobanDataBuilder().build().toXDR("base64"),
        minResourceFee: "100",
        results: [{ auth: [] }],
      })),
      sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "0x" + "c".repeat(64) })),
    };
    const rpcSpy = vi.spyOn(stellarMod, "getSorobanRpcServer").mockReturnValue(fakeServer as never);
    const signSpy = vi
      .spyOn(stellarMod, "signWalletTransaction")
      .mockImplementation(async (xdrStr: string) => {
        const tx = TransactionBuilder.fromXDR(xdrStr, STELLAR_CONFIG.networkPassphrase);
        tx.sign(kp);
        return tx.toXDR();
      });
    try {
      const res = await executeBatchCommissionClaim(
        kp.publicKey(),
        [
          {
            campaignId: 101,
            campaignName: "Campaign 101",
            status: "matured",
            advertiserAddress: Keypair.random().publicKey(),
            maturedSalesCount: 1,
            claimableXlm: 10,
            clearingPeriodDays: 7,
            lastSaleDate: new Date(Date.now() - 1000).toISOString(),
          },
        ],
        "passkey",
      );
      expect(res.success).toBe(true);
      expect(signSpy).toHaveBeenCalledWith(expect.any(String), "passkey", kp.publicKey());
    } finally {
      rpcSpy.mockRestore();
      signSpy.mockRestore();
      (STELLAR_CONFIG as { contractId: string }).contractId = origContract;
    }
  });
});
