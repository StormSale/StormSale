import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * #711 — JoinCampaignButton live enrollment.
 *
 * The chain read (`getCampaignContractQuery`, Soroban `get_campaign`) and the
 * backend registration (`registerUser`, POST /api/users) are mocked at their
 * module boundaries; everything between them — campaign parsing/active
 * check, enrollment orchestration, referral-link building, and the
 * component — is the real code. Live Testnet enrollment needs a funded
 * wallet, which CI does not have.
 */

const AFFILIATE = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const ADVERTISER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

const wallet = vi.hoisted(() => ({ userAddress: null as string | null }));
const notify = vi.hoisted(() => vi.fn());
const lookupCampaign = vi.hoisted(() => vi.fn());
const registerAffiliate = vi.hoisted(() => vi.fn());

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({
    userAddress: wallet.userAddress,
    isConnected: Boolean(wallet.userAddress),
  }),
}));

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: notify }),
}));

vi.mock("../lib/stellar", () => ({
  getCampaignContractQuery: lookupCampaign,
}));

vi.mock("../utils/api", () => ({
  registerUser: registerAffiliate,
}));

import { JoinCampaignButton } from "../components/affiliate/JoinCampaignButton";
import {
  CampaignEnrollmentError,
  buildCampaignReferralLink,
  enrollInCampaign,
  parseOnChainCampaign,
} from "../lib/campaignEnrollment";
import { saveBrandConfig, DEFAULT_BRAND_CONFIG } from "../lib/branding";

const ACTIVE_CAMPAIGN = {
  id: 1042,
  advertiser: ADVERTISER,
  commission_rate: 1000,
  brand: "apex-gear",
  is_active: true,
};

const joinWith = async (campaignId: string) => {
  render(<JoinCampaignButton />);
  fireEvent.change(screen.getByPlaceholderText(/Campaign ID, e\.g\./), {
    target: { value: campaignId },
  });
  fireEvent.click(screen.getByRole("button", { name: /Join Campaign/i }));
};

const referralLinkInput = () =>
  screen.queryByLabelText("Your referral link") as HTMLInputElement | null;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  wallet.userAddress = AFFILIATE;
  lookupCampaign.mockResolvedValue(ACTIVE_CAMPAIGN);
  registerAffiliate.mockResolvedValue({ role: "AFFILIATE" });
});

describe("JoinCampaignButton — live enrollment (#711)", () => {
  it("active campaign: verifies on-chain, registers backend, shows exact referral link", async () => {
    await joinWith("1042");

    await waitFor(() => expect(referralLinkInput()).not.toBeNull());
    expect(lookupCampaign).toHaveBeenCalledWith(1042);
    expect(registerAffiliate).toHaveBeenCalledWith(AFFILIATE, "AFFILIATE");
    expect(referralLinkInput()?.value).toBe(
      `${window.location.origin}/?brand=apex-gear&c=1042&ref=${AFFILIATE}`,
    );
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
  });

  it("inactive campaign: clear error, no backend registration, no link", async () => {
    lookupCampaign.mockResolvedValue({ ...ACTIVE_CAMPAIGN, is_active: false });

    await joinWith("1042");

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          message: expect.stringContaining("not active on-chain"),
        }),
      ),
    );
    expect(registerAffiliate).not.toHaveBeenCalled();
    expect(referralLinkInput()).toBeNull();
  });

  it("campaign not found on-chain: error and no link", async () => {
    lookupCampaign.mockResolvedValue(null);

    await joinWith("9999");

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          message: expect.stringContaining("not found on-chain"),
        }),
      ),
    );
    expect(registerAffiliate).not.toHaveBeenCalled();
    expect(referralLinkInput()).toBeNull();
  });

  it("wallet not connected: error before any chain or backend call", async () => {
    wallet.userAddress = null;

    await joinWith("1042");

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: "error", title: "Wallet Not Connected" }),
      ),
    );
    expect(lookupCampaign).not.toHaveBeenCalled();
    expect(registerAffiliate).not.toHaveBeenCalled();
    expect(referralLinkInput()).toBeNull();
  });

  it("backend registration failure: error and no fabricated link", async () => {
    registerAffiliate.mockRejectedValue(new Error("Backend registration failed"));

    await joinWith("1042");

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          message: expect.stringContaining("No referral link was issued"),
        }),
      ),
    );
    expect(referralLinkInput()).toBeNull();
  });

  it("RPC lookup failure: error and no link", async () => {
    lookupCampaign.mockRejectedValue(new Error("RPC unreachable"));

    await joinWith("1042");

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "error",
          message: expect.stringContaining("Could not verify campaign #1042 on-chain"),
        }),
      ),
    );
    expect(registerAffiliate).not.toHaveBeenCalled();
    expect(referralLinkInput()).toBeNull();
  });

  it("rejects a contract address instead of a numeric campaign id", async () => {
    await joinWith("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");

    await waitFor(() =>
      expect(screen.getByText(/Campaign ID must be a whole number/)).toBeTruthy(),
    );
    expect(lookupCampaign).not.toHaveBeenCalled();
    expect(referralLinkInput()).toBeNull();
  });
});

describe("campaignEnrollment lib", () => {
  it("builds the exact ?brand=&c=&ref= referral link format", () => {
    expect(
      buildCampaignReferralLink({
        campaignId: 7,
        affiliateAddress: AFFILIATE,
        brand: "apex-gear",
        origin: "https://stormsale.xyz",
      }),
    ).toBe(`https://stormsale.xyz/?brand=apex-gear&c=7&ref=${AFFILIATE}`);
  });

  it("omits brand rather than fabricating one when none is known", async () => {
    lookupCampaign.mockResolvedValue({ id: 7, advertiser: ADVERTISER, commission_rate: 500 });

    const enrolled = await enrollInCampaign({
      campaignId: "7",
      userAddress: AFFILIATE,
      origin: "https://stormsale.xyz",
    });

    expect(enrolled.referralLink).toBe(`https://stormsale.xyz/?c=7&ref=${AFFILIATE}`);
    expect(enrolled.referralLink).not.toContain(DEFAULT_BRAND_CONFIG.subdomain);
  });

  it("uses the advertiser's genuinely stored brand config when present", async () => {
    saveBrandConfig(ADVERTISER, { ...DEFAULT_BRAND_CONFIG, subdomain: "apex-gear" });
    lookupCampaign.mockResolvedValue({ id: 7, advertiser: ADVERTISER, commission_rate: 500 });

    const enrolled = await enrollInCampaign({
      campaignId: "7",
      userAddress: AFFILIATE,
      origin: "https://stormsale.xyz",
    });

    expect(enrolled.referralLink).toBe(
      `https://stormsale.xyz/?brand=apex-gear&c=7&ref=${AFFILIATE}`,
    );
  });

  it("treats paused/completed/depleted records as inactive", () => {
    for (const raw of [
      { id: 1, status: "Paused" },
      { id: 1, status: { tag: "Completed" } },
      { id: 1, remaining_budget: 0n },
      { id: 1, active: false },
    ]) {
      expect(() => parseOnChainCampaign(raw, 1)).toThrowError(
        expect.objectContaining({ code: "campaign_inactive" }),
      );
    }
    expect(parseOnChainCampaign({ id: 1, status: "Active" }, 1).campaignId).toBe(1);
    expect(() => parseOnChainCampaign(null, 1)).toThrowError(CampaignEnrollmentError);
  });
});

describe("JoinCampaignButton source — no legacy references", () => {
  it("contains no legacy contract-join references", () => {
    const source = readFileSync("src/components/affiliate/JoinCampaignButton.tsx", "utf8");
    expect(source).not.toMatch(/factory/i);
    expect(source).not.toMatch(/evm/i);
    expect(source).not.toMatch(/0x[0-9a-f]/i);
    expect(source).not.toMatch(/\.joinCampaign\s*\(/);
    expect(source).not.toMatch(/campaignAddress/);
  });
});
