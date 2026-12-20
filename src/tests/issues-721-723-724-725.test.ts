import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchAffiliateMaturedClaims } from "../lib/batchClaim";
import * as stellar from "../lib/stellar";

describe("Issues #721, #723, #724, #725", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("#721 fetchAffiliateMaturedClaims", () => {
    it("returns mock fixtures only when connectorType is 'mock'", async () => {
      const mockClaims = await fetchAffiliateMaturedClaims("GA...", { connectorType: "mock" });
      expect(mockClaims.length).toBe(3);
      expect(mockClaims[0].campaignId).toBe(101);
    });

    it("derives status strictly from on-chain get_campaign + get_sale fields for live connectors", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      vi.spyOn(stellar, "getCampaignContractQuery").mockImplementation(async (id: number) => ({
        id,
        advertiser: "GA7QW5KXGPTR4N2K9J2M3N4P5Q6R7S8T9U0V1W2X3Y4Z5A6B7C8D",
        commission_rate: 1000,
        commissionRatePercent: 10,
        clearing_period: 86400,
        remaining_budget: 0n,
        remainingBudgetStroops: 0n,
        active: true,
        raw: {
          name: `Campaign ${id}`,
          advertiser: "GA7QW5KXGPTR4N2K9J2M3N4P5Q6R7S8T9U0V1W2X3Y4Z5A6B7C8D",
        },
      }));
      vi.spyOn(stellar, "getSaleContractQuery").mockImplementation(async (id: number) => {
        if (id === 1) {
          return {
            campaignId: id,
            claimed: true,
            approvedByAuditor: true,
            timestamp: nowSec - 100000,
            commissionStroops: 10_000_000n,
            amountStroops: 10_000_000n,
            raw: {},
          };
        }
        if (id === 2) {
          return {
            campaignId: id,
            claimed: false,
            approvedByAuditor: false,
            timestamp: nowSec - 100000,
            commissionStroops: 20_000_000n,
            amountStroops: 20_000_000n,
            raw: {},
          };
        }
        if (id === 3) {
          return {
            campaignId: id,
            claimed: false,
            approvedByAuditor: true,
            timestamp: nowSec - 100000,
            commissionStroops: 30_000_000n,
            amountStroops: 30_000_000n,
            raw: {},
          };
        }
        if (id === 4) {
          return {
            campaignId: id,
            claimed: false,
            approvedByAuditor: true,
            timestamp: nowSec - 100,
            commissionStroops: 40_000_000n,
            amountStroops: 40_000_000n,
            raw: {},
          };
        }
        return null;
      });

      const validAddr = "GA7QW5KXGPTR4N2K9J2M3N4P5Q6R7S8T9U0V1W2X3Y4Z5A6B7C8D9E0F";
      const claims = await fetchAffiliateMaturedClaims(validAddr, {
        connectorType: "freighter",
        campaignIds: [1, 2, 3, 4],
      });

      expect(claims.map((c) => [c.campaignId, c.status])).toEqual([
        [1, "claimed"],
        [2, "pending_audit"],
        [3, "matured"],
        [4, "in_clearing"],
      ]);
      expect(claims[2].claimableXlm).toBe(3);
    });
  });

  describe("#723, #724, #725 Admin Soroban helpers", () => {
    it("exports role, pause, and transfer_admin helpers", () => {
      expect(typeof stellar.getRoleContractQuery).toBe("function");
      expect(typeof stellar.grantRoleContractCall).toBe("function");
      expect(typeof stellar.revokeRoleContractCall).toBe("function");
      expect(typeof stellar.isPausedContractQuery).toBe("function");
      expect(typeof stellar.setPausedContractCall).toBe("function");
      expect(typeof stellar.transferAdminContractCall).toBe("function");
      expect(typeof stellar.isAccountFundedOnHorizon).toBe("function");
    });

    it("isAccountFundedOnHorizon returns false for invalid addresses", async () => {
      expect(await stellar.isAccountFundedOnHorizon("invalid")).toBe(false);
    });
  });
});
