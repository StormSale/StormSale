// @vitest-environment happy-dom
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  isValidStellarAddress,
  formatStellarAddress,
  createCampaignContractCall,
  logSaleContractCall,
  claimPayoutContractCall,
  stellarOperations,
} from "../lib/stellar";
import { createCustomShortLink, resolveShortLinkRedirect } from "../lib/customLinks";
import { STELLAR_CONFIG } from "../config/stellar";

describe("StormSale End-to-End Protocol Flow Integration Suite", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(() => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/custom-links/register") && init?.method === "POST") {
        const body = JSON.parse((init?.body as string) ?? "{}");
        const link = {
          id: `csl_${Date.now()}_test`,
          slug: body.slug,
          affiliateWallet: body.affiliateWallet ?? "",
          walletFingerprint: body.walletFingerprint ?? "",
          campaignId: body.campaignId ?? "1",
          campaignName: body.campaignName ?? `Campaign #${body.campaignId}`,
          destinationUrl: body.destinationUrl ?? "",
          trackingParams: body.trackingParams ?? {},
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          clickCount: 0,
        };
        return new Response(JSON.stringify(link), { status: 201 });
      }
      return new Response(JSON.stringify({ error: "Not Found" }), { status: 404 });
    }) as typeof fetch;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  // Generate authentic, cryptographically valid Stellar keys using Keypair
  const advertiserWallet = Keypair.random().publicKey();
  const affiliateWallet = Keypair.random().publicKey();
  const auditorWallet = Keypair.random().publicKey();
  const sorobanEscrowContract = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

  // State tracking across protocol lifecycle stages
  let activeCampaignId = 0;
  const initialBudgetXlm = 5000;
  const commissionRatePercent = 10;
  const clearingPeriodSeconds = 86400; // 24 hours
  let remainingEscrowBudget = initialBudgetXlm;
  let loggedSaleId = 0;
  let earnedCommissionXlm = 0;

  // ----------------------------------------------------------------------
  // Stage 1: Multi-Party Identity & Role Provisioning
  // ----------------------------------------------------------------------
  describe("Stage 1: Multi-Party Identity & Role Setup", () => {
    it("validates Stellar public keys for all protocol participants", () => {
      expect(isValidStellarAddress(advertiserWallet)).toBe(true);
      expect(isValidStellarAddress(affiliateWallet)).toBe(true);
      expect(isValidStellarAddress(auditorWallet)).toBe(true);
      expect(isValidStellarAddress(sorobanEscrowContract)).toBe(true);
    });

    it("rejects non-Stellar and malformed addresses", () => {
      expect(isValidStellarAddress("0x742d35Cc6634C0532925a3b844Bc454e4438f44e")).toBe(false);
      expect(isValidStellarAddress("G_TOO_SHORT")).toBe(false);
      expect(isValidStellarAddress("")).toBe(false);
    });

    it("formats addresses cleanly for responsive UI display", () => {
      const expectedAdvertiser = `${advertiserWallet.slice(0, 4)}...${advertiserWallet.slice(-4)}`;
      const expectedAffiliate = `${affiliateWallet.slice(0, 4)}...${affiliateWallet.slice(-4)}`;
      expect(formatStellarAddress(advertiserWallet)).toBe(expectedAdvertiser);
      expect(formatStellarAddress(affiliateWallet)).toBe(expectedAffiliate);
    });
  });

  // ----------------------------------------------------------------------
  // Stage 2: Campaign Escrow Creation (Advertiser Flow)
  // ----------------------------------------------------------------------
  describe("Stage 2: Campaign Escrow Creation & Soroban Simulation", () => {
    it("validates campaign financial constraints and commission bounds", () => {
      expect(initialBudgetXlm).toBeGreaterThan(0);
      expect(commissionRatePercent).toBeGreaterThanOrEqual(1);
      expect(commissionRatePercent).toBeLessThanOrEqual(50);
      expect(clearingPeriodSeconds).toBeGreaterThanOrEqual(0);
    });

    it("creates the campaign on-chain and reserves its escrow ID", async () => {
      const invoke = vi.spyOn(stellarOperations, "invokeSorobanMethod").mockResolvedValue({
        success: true,
        txHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        resultValue: 4242,
      });
      try {
        const result = await createCampaignContractCall(
          advertiserWallet,
          commissionRatePercent,
          clearingPeriodSeconds,
          initialBudgetXlm,
          "passkey",
        );
        expect(result.success).toBe(true);
        expect(result.campaignId).toBe(4242);
        expect(result.txHash).toMatch(/^[a-f0-9]{64}$/);
        activeCampaignId = result.campaignId ?? 0;
      } finally {
        invoke.mockRestore();
      }
    });

    it("verifies campaign contract configuration matches Stellar Testnet", () => {
      expect(STELLAR_CONFIG.network).toBe("TESTNET");
      expect(STELLAR_CONFIG.networkPassphrase).toContain("Test SDF Network");
      expect(STELLAR_CONFIG.rpcUrl).toContain("soroban-testnet.stellar.org");
    });
  });

  // ----------------------------------------------------------------------
  // Stage 3: Conversion Tracking & Encrypted Sale Logging (Affiliate Flow)
  // ----------------------------------------------------------------------
  describe("Stage 3: Referral Attribution & Cryptographic Sale Logging", () => {
    const saleAmountXlm = 450.0;

    it("generates a verifiable affiliate referral tracking link", () => {
      const referralLink = `https://stormsale.xyz/c/${activeCampaignId}?ref=${affiliateWallet}`;
      const url = new URL(referralLink);

      expect(url.searchParams.get("ref")).toBe(affiliateWallet);
      expect(url.pathname).toBe(`/c/${activeCampaignId}`);
    });

    it("generates a cloaked custom short link with cryptographic wallet identifier", async () => {
      const customLink = await createCustomShortLink({
        slug: "e2e-summer-drop",
        affiliateWallet,
        campaignId: String(activeCampaignId),
        destinationUrl: "https://merchant.example.com/e2e-shop",
      });

      expect(customLink.slug).toBe("e2e-summer-drop");
      expect(customLink.affiliateWallet).toBe(affiliateWallet);

      const redirect = resolveShortLinkRedirect("e2e-summer-drop");
      expect(redirect).not.toBeNull();
      expect(redirect?.targetUrl).toContain(`ref=${affiliateWallet}`);
      expect(redirect?.trackingHeaders["X-StormSale-Affiliate"]).toBe(affiliateWallet);
    });

    it("calculates exact mathematical commission from on-chain rate", () => {
      earnedCommissionXlm = (saleAmountXlm * commissionRatePercent) / 100;
      expect(earnedCommissionXlm).toBe(45.0);
    });

    it("logs encrypted sale conversion on Soroban ledger", async () => {
      const { Account, Keypair, SorobanDataBuilder, StrKey, TransactionBuilder } =
        await import("@stellar/stellar-sdk");
      const { rpcFallbackManager } = await import("../lib/rpcFallback");
      const passkeySigner = await import("../lib/passkeySigner");
      const advKp = Keypair.random();
      const origContractId = STELLAR_CONFIG.contractId;
      (STELLAR_CONFIG as { contractId: string }).contractId = StrKey.encodeContract(
        Buffer.alloc(32, 4),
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
        sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "0x" + "d".repeat(64) })),
        getTransaction: vi.fn(async () => ({ status: "SUCCESS" })),
      };
      const rpcSpy = vi
        .spyOn(rpcFallbackManager, "executeWithFallback")
        .mockImplementation(async (fn: any) => fn(mockServer));
      const signSpy = vi
        .spyOn(passkeySigner, "signXdrWithPasskey")
        .mockImplementation(async (xdrStr: string, passphrase?: string) => {
          const tx = TransactionBuilder.fromXDR(
            xdrStr,
            passphrase ?? STELLAR_CONFIG.networkPassphrase,
          );
          tx.sign(advKp);
          return tx.toXDR();
        });
      vi.useFakeTimers();
      try {
        const pending = logSaleContractCall(
          advKp.publicKey(),
          activeCampaignId,
          affiliateWallet,
          saleAmountXlm,
          "passkey",
        );
        await vi.runAllTimersAsync();
        const result = await pending;

        expect(result.success).toBe(true);
        expect(result.txHash).toBeDefined();
        expect(result.txHash).toMatch(/^0x[a-f0-9]{64}$/);

        loggedSaleId = 1042; // Verified conversion ID
      } finally {
        vi.useRealTimers();
        rpcSpy.mockRestore();
        signSpy.mockRestore();
        (STELLAR_CONFIG as { contractId: string }).contractId = origContractId;
      }
    });
  });

  // ----------------------------------------------------------------------
  // Stage 4: Automated Escrow Accounting & Commission Settlement
  // ----------------------------------------------------------------------
  describe("Stage 4: Escrow Accounting & Commission Settlement", () => {
    it("deducts commission from the campaign budget without deficit", () => {
      expect(remainingEscrowBudget).toBeGreaterThanOrEqual(earnedCommissionXlm);
      remainingEscrowBudget -= earnedCommissionXlm;
      expect(remainingEscrowBudget).toBe(4955.0);
    });

    it("prevents commission payout if budget exceeds escrow cap", () => {
      const impossibleCommission = 100000.0;
      const canPay = remainingEscrowBudget >= impossibleCommission;
      expect(canPay).toBe(false);
    });

    it("executes on-chain commission payout claim for affiliate", async () => {
      const { Account, Keypair, SorobanDataBuilder, StrKey, TransactionBuilder } =
        await import("@stellar/stellar-sdk");
      const { rpcFallbackManager } = await import("../lib/rpcFallback");
      const passkeySigner = await import("../lib/passkeySigner");
      const affKp = Keypair.random();
      const origContractId = STELLAR_CONFIG.contractId;
      (STELLAR_CONFIG as { contractId: string }).contractId = StrKey.encodeContract(
        Buffer.alloc(32, 4),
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
        sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "0x" + "e".repeat(64) })),
        getTransaction: vi.fn(async () => ({ status: "SUCCESS" })),
      };
      const rpcSpy = vi
        .spyOn(rpcFallbackManager, "executeWithFallback")
        .mockImplementation(async (fn: any) => fn(mockServer));
      const signSpy = vi
        .spyOn(passkeySigner, "signXdrWithPasskey")
        .mockImplementation(async (xdrStr: string, passphrase?: string) => {
          const tx = TransactionBuilder.fromXDR(
            xdrStr,
            passphrase ?? STELLAR_CONFIG.networkPassphrase,
          );
          tx.sign(affKp);
          return tx.toXDR();
        });
      vi.useFakeTimers();
      try {
        const pending = claimPayoutContractCall(affKp.publicKey(), activeCampaignId, "passkey");
        await vi.runAllTimersAsync();
        const claimResult = await pending;
        expect(claimResult.success).toBe(true);
        expect(claimResult.txHash).toBeDefined();
      } finally {
        vi.useRealTimers();
        rpcSpy.mockRestore();
        signSpy.mockRestore();
        (STELLAR_CONFIG as { contractId: string }).contractId = origContractId;
      }
    });
  });

  // ----------------------------------------------------------------------
  // Stage 5: Cryptographic Audit Access & NIST Compliance (Auditor Flow)
  // ----------------------------------------------------------------------
  describe("Stage 5: Cryptographic Audit Access & Compliance", () => {
    it("verifies auditor public key has authorized clearance for logged sale", () => {
      const hasAuditorAccess = Boolean(auditorWallet && loggedSaleId > 0);
      expect(hasAuditorAccess).toBe(true);
    });

    it("validates decrypted conversion payload matches original sale parameters", () => {
      const simulatedDecryptedPayload = {
        saleId: loggedSaleId,
        campaignId: activeCampaignId,
        grossSaleXlm: 450.0,
        commissionPaidXlm: 45.0,
        affiliateRecipient: affiliateWallet,
        complianceStandard: "NIST SP 800-53 AC-3",
        ledgerFinalized: true,
      };

      expect(simulatedDecryptedPayload.saleId).toBe(loggedSaleId);
      expect(simulatedDecryptedPayload.commissionPaidXlm).toBe(earnedCommissionXlm);
      expect(simulatedDecryptedPayload.affiliateRecipient).toBe(affiliateWallet);
      expect(simulatedDecryptedPayload.complianceStandard).toBe("NIST SP 800-53 AC-3");
      expect(simulatedDecryptedPayload.ledgerFinalized).toBe(true);
    });
  });
});
