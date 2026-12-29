import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { scValToNative } from "@stellar/stellar-sdk";
import * as stellar from "../lib/stellar";
import * as advertiserLive from "../lib/advertiserLive";
import { VerifyAccess } from "../components/auditor/VerifyAccess";
import { NotificationProvider } from "../context/NotificationContext";
import * as web3Hook from "../hooks/useWeb3";

const AUDITOR_ADDR = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const AFFILIATE_ADDR = "GA7QW5KXGPTR4N2K9J2M3N4P5Q6R7S8T9U0V1W2X3Y4Z5A6B7C8D9E0F";

// Ensure valid Stellar G-addresses for tests
const VALID_AUDITOR = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const VALID_AFFILIATE = "GD5DJQDDBKGAYNEAXU562HYGOOSYAEOO6AS53PZXBOZGCP5M2OPGMZV3";

describe("Issue #722: auditSaleContractCall & Auditor Dashboard Approval", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("auditSaleContractCall", () => {
    it("invokes Soroban audit_sale with encoded (auditor, campaign_id, affiliate)", async () => {
      const invokeSpy = vi
        .spyOn(stellar.stellarOperations, "invokeSorobanMethod")
        .mockResolvedValue({
          success: true,
          txHash: "abc123livetxhash",
          resultValue: null,
        });

      const res = await stellar.auditSaleContractCall(
        VALID_AUDITOR,
        42,
        VALID_AFFILIATE,
        "freighter",
      );

      expect(res).toEqual({ success: true, txHash: "abc123livetxhash" });
      expect(invokeSpy).toHaveBeenCalledTimes(1);
      const [caller, method, args, wallet] = invokeSpy.mock.calls[0];
      expect(caller).toBe(VALID_AUDITOR);
      expect(method).toBe("audit_sale");
      expect(wallet).toBe("freighter");
      expect(args).toHaveLength(3);
      expect(scValToNative(args[0])).toBe(VALID_AUDITOR);
      expect(scValToNative(args[1])).toBe(42);
      expect(scValToNative(args[2])).toBe(VALID_AFFILIATE);
    });

    it("propagates live Testnet errors without any hardcoded mock fallback", async () => {
      vi.spyOn(stellar.stellarOperations, "invokeSorobanMethod").mockRejectedValue(
        new Error("Soroban simulation failed: HostError: Error(Contract, #1)"),
      );

      await expect(
        stellar.auditSaleContractCall(VALID_AUDITOR, 7, VALID_AFFILIATE, "freighter"),
      ).rejects.toThrow("Soroban simulation failed");
    });

    it("validates auditor address, affiliate address, and positive campaignId", async () => {
      await expect(
        stellar.auditSaleContractCall("invalid", 1, VALID_AFFILIATE, "freighter"),
      ).rejects.toThrow("Invalid auditor Stellar address.");

      await expect(
        stellar.auditSaleContractCall(VALID_AUDITOR, 1, "invalid", "freighter"),
      ).rejects.toThrow("Invalid affiliate Stellar address.");

      await expect(
        stellar.auditSaleContractCall(VALID_AUDITOR, 0, VALID_AFFILIATE, "freighter"),
      ).rejects.toThrow("Campaign ID must be a positive integer.");
    });

    it("returns a simulated hash only when walletType is 'mock'", async () => {
      const invokeSpy = vi.spyOn(stellar.stellarOperations, "invokeSorobanMethod");
      const res = await stellar.auditSaleContractCall(
        AUDITOR_ADDR,
        1,
        AFFILIATE_ADDR,
        "mock",
      );
      expect(res.success).toBe(true);
      expect(res.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(invokeSpy).not.toHaveBeenCalled();
    });

    it("preserves legacy 5-arg auditSaleContractCall overload for demo mode", async () => {
      const res = await stellar.auditSaleContractCall(
        VALID_AUDITOR,
        1,
        "sale-1042",
        true,
        "demo",
      );
      expect(res.success).toBe(true);
      expect(res.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    });
  });

  describe("canAuditSales", () => {
    it("allows only Auditor and Admin roles", () => {
      expect(advertiserLive.canAuditSales("Auditor")).toBe(true);
      expect(advertiserLive.canAuditSales("Admin")).toBe(true);
      expect(advertiserLive.canAuditSales("Affiliate")).toBe(false);
      expect(advertiserLive.canAuditSales("Advertiser")).toBe(false);
    });
  });

  describe("VerifyAccess Approve Sale On-Chain UI", () => {
    const renderVerifyAccess = () =>
      render(
        <NotificationProvider>
          <VerifyAccess />
        </NotificationProvider>,
      );

    it("blocks unauthorized wallets with 'Auditor role required' before signing", async () => {
      vi.spyOn(web3Hook, "useWeb3").mockReturnValue({
        userAddress: VALID_AUDITOR,
        network: "TESTNET",
        userRole: "affiliate",
        connectorType: "freighter",
      } as any);

      vi.spyOn(advertiserLive, "fetchOnChainRole").mockResolvedValue("Affiliate");
      const auditSpy = vi.spyOn(stellar, "auditSaleContractCall");

      renderVerifyAccess();

      // Load first preset (Sale #1042, Campaign ID 1)
      fireEvent.click(screen.getByText("Sale #1042"));
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));

      await waitFor(() => {
        expect(screen.getAllByText("Auditor role required").length).toBeGreaterThanOrEqual(1);
      });
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it("approves live Testnet sale on-chain, displays Stellar Expert link, and updates status to Audited", async () => {
      vi.spyOn(web3Hook, "useWeb3").mockReturnValue({
        userAddress: VALID_AUDITOR,
        network: "TESTNET",
        userRole: "auditor",
        connectorType: "freighter",
      } as any);

      vi.spyOn(advertiserLive, "fetchOnChainRole").mockResolvedValue("Auditor");
      const auditSpy = vi
        .spyOn(stellar, "auditSaleContractCall")
        .mockResolvedValue({ success: true, txHash: "deadbeef1234567890" });

      renderVerifyAccess();

      fireEvent.click(screen.getByText("Sale #1042"));
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));

      await waitFor(() => {
        expect(auditSpy).toHaveBeenCalledWith(
          VALID_AUDITOR,
          1,
          VALID_AUDITOR,
          "freighter",
        );
      });

      await waitFor(() => {
        expect(screen.getAllByText("Audited").length).toBeGreaterThanOrEqual(1);
      });

      const explorerLink = screen.getByRole("link", { name: /View on Stellar Expert/i });
      expect(explorerLink.getAttribute("href")).toBe(
        "https://stellar.expert/explorer/testnet/tx/deadbeef1234567890",
      );
    });

    it("requires a connected wallet and validates Campaign ID and Affiliate Address inputs", async () => {
      vi.spyOn(web3Hook, "useWeb3").mockReturnValue({
        userAddress: null,
        network: "TESTNET",
        userRole: null,
        connectorType: null,
      } as any);

      const { unmount } = renderVerifyAccess();
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));
      await waitFor(() => {
        expect(screen.getAllByText(/Connect an Auditor or Admin wallet/i).length).toBeGreaterThanOrEqual(1);
      });
      unmount();

      vi.spyOn(web3Hook, "useWeb3").mockReturnValue({
        userAddress: VALID_AUDITOR,
        network: "TESTNET",
        userRole: "auditor",
        connectorType: "mock",
      } as any);

      renderVerifyAccess();
      const campaignInput = screen.getByPlaceholderText("e.g. 1");
      const affiliateInput = screen.getByPlaceholderText("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY...");

      // Invalid campaign ID
      fireEvent.change(campaignInput, { target: { value: "0" } });
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));
      await waitFor(() => {
        expect(screen.getAllByText(/Enter a valid positive Campaign ID/i).length).toBeGreaterThanOrEqual(1);
      });

      // Valid campaign ID, invalid affiliate address
      fireEvent.change(campaignInput, { target: { value: "5" } });
      fireEvent.change(affiliateInput, { target: { value: "INVALID" } });
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));
      await waitFor(() => {
        expect(screen.getAllByText(/Enter a valid Stellar affiliate public key/i).length).toBeGreaterThanOrEqual(1);
      });

      // Valid inputs with mock wallet
      fireEvent.change(affiliateInput, { target: { value: VALID_AFFILIATE } });
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));
      await waitFor(() => {
        expect(screen.getAllByText("Audited").length).toBeGreaterThanOrEqual(1);
      });
    });

    it("blocks mock wallet without auditor/admin role and surfaces contract errors", async () => {
      vi.spyOn(web3Hook, "useWeb3").mockReturnValue({
        userAddress: VALID_AUDITOR,
        network: "TESTNET",
        userRole: "affiliate",
        connectorType: "mock",
      } as any);

      const { unmount } = renderVerifyAccess();
      fireEvent.click(screen.getByText("Sale #1042"));
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));
      await waitFor(() => {
        expect(screen.getAllByText("Auditor role required").length).toBeGreaterThanOrEqual(1);
      });
      unmount();

      vi.spyOn(web3Hook, "useWeb3").mockReturnValue({
        userAddress: VALID_AUDITOR,
        network: "TESTNET",
        userRole: "auditor",
        connectorType: "freighter",
      } as any);
      vi.spyOn(advertiserLive, "fetchOnChainRole").mockResolvedValue("Admin");
      vi.spyOn(stellar, "auditSaleContractCall").mockRejectedValue(new Error("RPC timeout"));

      renderVerifyAccess();
      fireEvent.click(screen.getByText("Sale #1042"));
      fireEvent.click(screen.getByRole("button", { name: /Approve Sale On-Chain/i }));
      await waitFor(() => {
        expect(screen.getAllByText("RPC timeout").length).toBeGreaterThanOrEqual(1);
      });
    });
  });
});
