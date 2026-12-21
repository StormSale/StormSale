import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { OnChainRole } from "../lib/advertiserLive";

const mocks = vi.hoisted(() => ({
  web3: {
    userAddress: null as string | null,
    network: "TESTNET",
    connectorType: "passkey" as "passkey" | "passphrase" | "demo" | null,
  },
  roleState: {
    status: "ready" as "idle" | "loading" | "ready" | "error",
    role: "Auditor" as OnChainRole | null,
    error: undefined as string | undefined,
    retry: vi.fn(),
  },
  showNotification: vi.fn(),
}));

vi.mock("framer-motion", () => ({
  motion: new Proxy(
    {},
    {
      get:
        () =>
        ({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) => {
          const { initial: _i, animate: _a, exit: _e, transition: _t, ...domProps } = rest;
          return <div {...(domProps as Record<string, unknown>)}>{children}</div>;
        },
    },
  ),
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => mocks.web3,
  useSafeWeb3: () => mocks.web3,
}));

vi.mock("../context/NotificationContext", () => ({
  NotificationProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useNotification: () => ({
    showNotification: mocks.showNotification,
    dismissNotification: vi.fn(),
  }),
}));

vi.mock("../hooks/useAdvertiserLive", () => ({
  useOnChainRole: () => mocks.roleState,
}));

import { CONTRACT_ADDRESSES } from "../config/contracts";
import * as auditLedger from "../lib/auditLedger";
import { canAuditSales, explorerTxUrl } from "../lib/advertiserLive";
import { auditSaleContractCall, stellarOperations } from "../lib/stellar";
import { VerifyAccess } from "../components/auditor/VerifyAccess";
import { Auditor } from "../pages/Auditor";

const AUDITOR_KEY = Keypair.random().publicKey();
const AFFILIATE_KEY = Keypair.random().publicKey();
const LIVE_TX_HASH = "a".repeat(64);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.web3.userAddress = AUDITOR_KEY;
  mocks.web3.network = "TESTNET";
  mocks.web3.connectorType = "passkey";
  mocks.roleState.status = "ready";
  mocks.roleState.role = "Auditor";
  mocks.roleState.error = undefined;
  mocks.roleState.retry = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("canAuditSales", () => {
  it("allows only Auditor and Admin roles", () => {
    expect(canAuditSales("Auditor")).toBe(true);
    expect(canAuditSales("Admin")).toBe(true);
    expect(canAuditSales("Advertiser")).toBe(false);
    expect(canAuditSales("Affiliate")).toBe(false);
    expect(canAuditSales(null)).toBe(false);
    expect(canAuditSales(undefined)).toBe(false);
  });
});

describe("auditSaleContractCall", () => {
  it("invokes Soroban audit_sale(auditor, campaign_id, affiliate) with live wallet and returns Stellar Expert link", async () => {
    const spy = vi
      .spyOn(stellarOperations, "invokeSorobanMethod")
      .mockResolvedValue({ success: true, txHash: LIVE_TX_HASH, resultValue: null });

    const res = await auditSaleContractCall(AUDITOR_KEY, 42, AFFILIATE_KEY, "passkey");

    expect(res).toEqual({
      success: true,
      txHash: LIVE_TX_HASH,
      explorerUrl: explorerTxUrl(LIVE_TX_HASH),
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const [caller, method, scArgs, walletType] = spy.mock.calls[0];
    expect(caller).toBe(AUDITOR_KEY);
    expect(method).toBe("audit_sale");
    expect(walletType).toBe("passkey");
    expect(scArgs).toHaveLength(3);
    expect(scValToNative(scArgs[0])).toBe(AUDITOR_KEY);
    expect(scValToNative(scArgs[1])).toBe(42);
    expect(scValToNative(scArgs[2])).toBe(AFFILIATE_KEY);
  });

  it("rejects invalid inputs and demo wallets without triggering Soroban invocation", async () => {
    const spy = vi.spyOn(stellarOperations, "invokeSorobanMethod");

    await expect(auditSaleContractCall("NOT_A_KEY", 1, AFFILIATE_KEY, "passkey")).rejects.toThrow(
      /Invalid auditor Stellar public key/i,
    );
    await expect(auditSaleContractCall(AUDITOR_KEY, 1, "BAD_AFF", "passkey")).rejects.toThrow(
      /Invalid affiliate Stellar public key/i,
    );
    await expect(auditSaleContractCall(AUDITOR_KEY, -1, AFFILIATE_KEY, "passkey")).rejects.toThrow(
      /Invalid campaign ID/i,
    );
    await expect(auditSaleContractCall(AUDITOR_KEY, 1.5, AFFILIATE_KEY, "passkey")).rejects.toThrow(
      /Invalid campaign ID/i,
    );
    await expect(auditSaleContractCall(AUDITOR_KEY, 1, AFFILIATE_KEY, "demo")).rejects.toThrow(
      /live signing wallet/i,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("decodes Soroban contract errors and never falls back to a mock hash", async () => {
    vi.spyOn(stellarOperations, "invokeSorobanMethod").mockRejectedValue(
      new Error("HostError: Error(Contract, #3)"),
    );

    await expect(auditSaleContractCall(AUDITOR_KEY, 7, AFFILIATE_KEY, "passphrase")).rejects.toThrow(
      /Unauthorized: this wallet does not have the required on-chain role/i,
    );
  });
});

describe("VerifyAccess on-chain Approve Sale action", () => {
  it("approves a live Testnet sale in one click, updates status to Audited, and shows Stellar Expert tx link", async () => {
    const invokeSpy = vi
      .spyOn(stellarOperations, "invokeSorobanMethod")
      .mockResolvedValue({ success: true, txHash: LIVE_TX_HASH, resultValue: null });

    render(<VerifyAccess initialCampaignId="7" initialAffiliateAddress={AFFILIATE_KEY} />);

    expect(screen.getByTestId("sale-audit-status").textContent).toBe("Pending Audit");
    expect(screen.getByTestId("auditor-role-verified-badge").textContent).toContain("Auditor");

    const approveBtn = screen.getByTestId("approve-sale-onchain-btn") as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(false);

    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(screen.getByTestId("sale-audit-status").textContent).toBe("Audited");
    });

    const txLink = screen.getByTestId("audit-sale-tx-link") as HTMLAnchorElement;
    expect(txLink.href).toBe(explorerTxUrl(LIVE_TX_HASH));
    expect(screen.getByTestId("audit-sale-receipt").textContent).toContain("Audited");
    expect(invokeSpy).toHaveBeenCalledTimes(1);
  });

  it("permits Admin wallets to approve sales on-chain", async () => {
    mocks.roleState.role = "Admin";
    vi.spyOn(stellarOperations, "invokeSorobanMethod").mockResolvedValue({
      success: true,
      txHash: LIVE_TX_HASH,
      resultValue: null,
    });

    render(<VerifyAccess />);
    fireEvent.change(screen.getByLabelText("Campaign ID (u32)"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Affiliate Wallet Address"), {
      target: { value: AFFILIATE_KEY },
    });
    fireEvent.click(screen.getByTestId("approve-sale-onchain-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("sale-audit-status").textContent).toBe("Audited");
    });
  });

  it("shows Auditor role required before signing for unauthorized Affiliate wallets and blocks signing", () => {
    mocks.roleState.role = "Affiliate";
    const invokeSpy = vi.spyOn(stellarOperations, "invokeSorobanMethod");

    render(<VerifyAccess initialCampaignId="7" initialAffiliateAddress={AFFILIATE_KEY} />);

    const banner = screen.getByTestId("auditor-role-required-banner");
    expect(banner.textContent).toContain("Auditor role required");
    expect(banner.textContent).toContain("Affiliate");

    const approveBtn = screen.getByTestId("approve-sale-onchain-btn") as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);
    fireEvent.click(approveBtn);
    expect(invokeSpy).not.toHaveBeenCalled();
  });

  it("shows Auditor role required when wallet is disconnected or mock", () => {
    mocks.web3.userAddress = null;
    mocks.roleState.status = "idle";
    mocks.roleState.role = null;

    render(<VerifyAccess />);
    expect(screen.getByTestId("auditor-role-required-banner").textContent).toContain(
      "Auditor role required",
    );
    expect((screen.getByTestId("approve-sale-onchain-btn") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("handles loading and error states during on-chain role check with retry", () => {
    mocks.roleState.status = "loading";
    mocks.roleState.role = null;
    const { rerender } = render(<VerifyAccess />);
    expect(screen.getByTestId("auditor-role-loading")).toBeTruthy();
    expect((screen.getByTestId("approve-sale-onchain-btn") as HTMLButtonElement).disabled).toBe(
      true,
    );

    mocks.roleState.status = "error";
    mocks.roleState.error = "RPC offline";
    rerender(<VerifyAccess />);
    expect(screen.getByTestId("auditor-role-error").textContent).toContain("RPC offline");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.roleState.retry).toHaveBeenCalledTimes(1);
  });

  it("validates campaign ID and affiliate address before calling Soroban and surfaces live RPC errors", async () => {
    const invokeSpy = vi
      .spyOn(stellarOperations, "invokeSorobanMethod")
      .mockRejectedValue(new Error("HostError: Error(Contract, #6)"));

    render(<VerifyAccess />);

    fireEvent.change(screen.getByLabelText("Campaign ID (u32)"), { target: { value: "" } });
    fireEvent.click(screen.getByTestId("approve-sale-onchain-btn"));
    expect(screen.getByTestId("audit-sale-error").textContent).toContain("Campaign ID");
    expect(invokeSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Campaign ID (u32)"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Affiliate Wallet Address"), {
      target: { value: "INVALID" },
    });
    fireEvent.click(screen.getByTestId("approve-sale-onchain-btn"));
    expect(screen.getByTestId("audit-sale-error").textContent).toContain("Affiliate address");
    expect(invokeSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Affiliate Wallet Address"), {
      target: { value: AFFILIATE_KEY },
    });
    fireEvent.click(screen.getByTestId("approve-sale-onchain-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("audit-sale-error").textContent).toContain(
        "No recorded sale found",
      );
    });
    expect(screen.getByTestId("sale-audit-status").textContent).toBe("Pending Audit");
  });

  it("normalizes padded campaign IDs, persists Audited receipt across remounts, and logs the escrow contract ID", async () => {
    vi.spyOn(stellarOperations, "invokeSorobanMethod").mockResolvedValue({
      success: true,
      txHash: LIVE_TX_HASH,
      resultValue: null,
    });

    const { unmount } = render(
      <VerifyAccess initialCampaignId="007" initialAffiliateAddress={AFFILIATE_KEY} />,
    );
    fireEvent.click(screen.getByTestId("approve-sale-onchain-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("sale-audit-status").textContent).toBe("Audited");
    });
    expect((screen.getByTestId("approve-sale-onchain-btn") as HTMLButtonElement).disabled).toBe(
      true,
    );

    const ledgerEntries = auditLedger.getAccessLogsForCampaign(CONTRACT_ADDRESSES.CAMPAIGN_ESCROW);
    expect(ledgerEntries).toHaveLength(1);
    expect(ledgerEntries[0].saleId).toBe("7");
    expect(ledgerEntries[0].detail).toContain(AFFILIATE_KEY);

    // Remounting VerifyAccess (as happens on Auditor tab switches) restores Audited receipt
    unmount();
    render(<VerifyAccess initialCampaignId="7" initialAffiliateAddress={AFFILIATE_KEY} />);
    expect(screen.getByTestId("sale-audit-status").textContent).toBe("Audited");
    expect((screen.getByTestId("approve-sale-onchain-btn") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByTestId("audit-sale-tx-link") as HTMLAnchorElement).href).toBe(
      explorerTxUrl(LIVE_TX_HASH),
    );
  });

  it("preserves confirmed on-chain approval and allows retrying ledger recording if ledger append fails", async () => {
    const invokeSpy = vi
      .spyOn(stellarOperations, "invokeSorobanMethod")
      .mockResolvedValue({ success: true, txHash: LIVE_TX_HASH, resultValue: null });
    const appendSpy = vi
      .spyOn(auditLedger, "appendAuditAccessEvent")
      .mockRejectedValueOnce(new Error("Storage quota exceeded"))
      .mockResolvedValueOnce({
        sequence: 1,
        timestamp: new Date().toISOString(),
        action: "access_granted",
        auditorPublicKey: AUDITOR_KEY,
        saleId: "9",
        campaignAddress: CONTRACT_ADDRESSES.CAMPAIGN_ESCROW,
        detail: `On-chain audit_sale approved for affiliate ${AFFILIATE_KEY} (tx ${LIVE_TX_HASH})`,
        prevHash: "0".repeat(64),
        eventHash: "b".repeat(64),
      });

    render(<VerifyAccess initialCampaignId="9" initialAffiliateAddress={AFFILIATE_KEY} />);
    fireEvent.click(screen.getByTestId("approve-sale-onchain-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("audit-ledger-write-error")).toBeTruthy();
    });
    // On-chain receipt stays visible and no on-chain error banner is displayed
    expect(screen.getByTestId("sale-audit-status").textContent).toBe("Audited");
    expect(screen.queryByTestId("audit-sale-error")).toBeNull();

    // Retry ledger write without invoking Soroban again
    fireEvent.click(screen.getByTestId("retry-audit-ledger-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("audit-ledger-write-error")).toBeNull();
    });
    expect(invokeSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledTimes(2);
  });
});

describe("Auditor dashboard role banner and quick action", () => {
  it("shows Auditor role required banner on the dashboard when connected wallet lacks Auditor/Admin role", () => {
    mocks.roleState.status = "ready";
    mocks.roleState.role = "Advertiser";

    render(<Auditor onBack={() => {}} />);

    const banner = screen.getByTestId("auditor-dashboard-role-banner");
    expect(banner.textContent).toContain("Auditor role required");
    expect(banner.textContent).toContain("Advertiser");
    expect(screen.queryByTestId("auditor-dashboard-approve-bar")).toBeNull();
  });

  it("shows Approve Sale On-Chain action bar for verified Auditor and navigates to Verify Access tab", () => {
    mocks.roleState.status = "ready";
    mocks.roleState.role = "Auditor";

    render(<Auditor onBack={() => {}} />);

    const bar = screen.getByTestId("auditor-dashboard-approve-bar");
    expect(bar.textContent).toContain("Auditor");
    fireEvent.click(screen.getByRole("button", { name: "Approve Sale On-Chain" }));
    expect(screen.getByText("On-Chain Sale Approval")).toBeTruthy();
  });
});
