/**
 * Live campaign enrollment for affiliates (#711).
 *
 * Replaces the legacy contract-address join flow: an affiliate enters the
 * numeric Soroban campaign id, the campaign is read back from the escrow
 * contract (`get_campaign` via {@link getCampaignContractQuery}) and verified
 * active, the wallet is registered with the backend as an affiliate
 * ({@link registerUser} — `POST /api/users`; the backend exposes no
 * per-campaign enrollment route, wallet+role registration is the existing
 * registration boundary), and only then is a referral link issued.
 *
 * No link is ever fabricated: a missing/inactive campaign, an unreachable
 * RPC, a disconnected wallet, or a backend failure all throw
 * {@link CampaignEnrollmentError} before any link exists. There are no mock
 * or hardcoded fallbacks in this path.
 */

import { getCampaignContractQuery } from "./stellar";
import { registerUser } from "../utils/api";
import { findStoredBrandConfig, isValidSubdomain } from "./branding";
import { normalizeCampaignId } from "./campaignAccess";

export type CampaignEnrollmentErrorCode =
  | "wallet_not_connected"
  | "invalid_campaign_id"
  | "campaign_not_found"
  | "campaign_inactive"
  | "campaign_lookup_failed"
  | "backend_registration_failed";

export class CampaignEnrollmentError extends Error {
  readonly code: CampaignEnrollmentErrorCode;

  constructor(code: CampaignEnrollmentErrorCode, message: string) {
    super(message);
    this.name = "CampaignEnrollmentError";
    this.code = code;
  }
}

/** The on-chain campaign fields enrollment depends on, normalized. */
export interface OnChainCampaign {
  campaignId: number;
  /** Advertiser wallet from the contract record, when present. */
  advertiser?: string;
  /** Commission rate in basis points from the contract record, when present. */
  commissionRateBps?: number;
  /** Brand subdomain for the referral link, when one is genuinely known. */
  brand?: string;
}

export interface CampaignEnrollment {
  campaign: OnChainCampaign;
  /** Working referral link: `?brand=<brand>&c=<campaignId>&ref=<wallet>`. */
  referralLink: string;
}

export interface CampaignEnrollmentDeps {
  /** Live Soroban `get_campaign` read. */
  lookupCampaign: (campaignId: number) => Promise<unknown>;
  /** Backend affiliate registration. */
  registerAffiliate: (walletAddress: string, role: string) => Promise<unknown>;
  /**
   * Resolves the advertiser's brand subdomain. Defaults to a brand config
   * actually stored for that advertiser — never a default/demo config.
   */
  resolveBrand: (advertiser: string) => string | undefined;
}

const defaultDeps: CampaignEnrollmentDeps = {
  lookupCampaign: getCampaignContractQuery,
  registerAffiliate: registerUser,
  resolveBrand: (advertiser) => {
    const stored = findStoredBrandConfig(advertiser);
    return stored && isValidSubdomain(stored.subdomain) ? stored.subdomain : undefined;
  },
};

const INACTIVE_STATUSES = new Set([
  "paused",
  "completed",
  "complete",
  "depleted",
  "inactive",
  "closed",
  "refunded",
  "cancelled",
  "canceled",
  "ended",
  "expired",
]);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asNonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const asFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  return undefined;
};

/** Soroban enums decode to a string or a `{ tag }`-shaped object. */
const statusText = (value: unknown): string | undefined => {
  const direct = asNonEmptyString(value);
  if (direct) return direct.toLowerCase();
  const record = asRecord(value);
  const tag = record ? (asNonEmptyString(record.tag) ?? asNonEmptyString(record.name)) : undefined;
  return tag?.toLowerCase();
};

/**
 * Normalizes a raw `get_campaign` result and verifies the campaign is active.
 *
 * `getCampaignContractQuery` returns `null` when the simulation fails, which
 * is how a nonexistent campaign id surfaces. Activity is read from whichever
 * field the contract record carries (`is_active`/`active`, a `status` enum,
 * or a depleted remaining budget); a record with none of those is an existing
 * campaign with no inactivity signal, so existence is the active signal.
 */
export function parseOnChainCampaign(raw: unknown, campaignId: number): OnChainCampaign {
  const record = asRecord(raw);
  if (!record) {
    throw new CampaignEnrollmentError(
      "campaign_not_found",
      `Campaign #${campaignId} was not found on-chain. Check the campaign ID and try again.`,
    );
  }

  const activeFlag = record.is_active ?? record.active ?? record.isActive;
  const status = statusText(record.status ?? record.state);
  const remainingBudget = asFiniteNumber(
    record.remaining_budget ?? record.remainingBudget ?? record.remaining_escrow,
  );

  const inactive =
    activeFlag === false ||
    (status !== undefined && INACTIVE_STATUSES.has(status)) ||
    (remainingBudget !== undefined && remainingBudget <= 0);

  if (inactive) {
    throw new CampaignEnrollmentError(
      "campaign_inactive",
      `Campaign #${campaignId} is not active on-chain, so it cannot accept new affiliates.`,
    );
  }

  const brand = asNonEmptyString(record.brand ?? record.subdomain ?? record.brand_slug);

  return {
    campaignId,
    advertiser: asNonEmptyString(record.advertiser ?? record.owner),
    commissionRateBps: asFiniteNumber(record.commission_rate ?? record.commissionRate),
    brand: brand && isValidSubdomain(brand) ? brand : undefined,
  };
}

/**
 * Builds the referral link in the format the branded campaign view reads
 * (`?brand=...&c=<id>&ref=<wallet>`, see BrandedCampaignView/App routing).
 * The `brand` parameter is included only when a real brand subdomain is
 * known; `c` alone still routes to the campaign.
 */
export function buildCampaignReferralLink(input: {
  campaignId: number;
  affiliateAddress: string;
  brand?: string;
  origin?: string;
}): string {
  const origin =
    input.origin ?? (typeof window !== "undefined" ? window.location.origin : undefined);
  if (!origin) {
    throw new CampaignEnrollmentError(
      "campaign_lookup_failed",
      "Could not determine the site origin for the referral link.",
    );
  }
  const url = new URL("/", origin);
  if (input.brand) url.searchParams.set("brand", input.brand);
  url.searchParams.set("c", String(input.campaignId));
  url.searchParams.set("ref", input.affiliateAddress);
  return url.toString();
}

/**
 * Enrolls the connected wallet in a live campaign: verify on-chain, register
 * with the backend, then issue the referral link. Throws
 * {@link CampaignEnrollmentError} — with no link — on any failure.
 */
export async function enrollInCampaign(
  input: { campaignId: string; userAddress: string | null | undefined; origin?: string },
  deps: CampaignEnrollmentDeps = defaultDeps,
): Promise<CampaignEnrollment> {
  const userAddress = input.userAddress?.trim();
  if (!userAddress) {
    throw new CampaignEnrollmentError(
      "wallet_not_connected",
      "Connect your Stellar wallet before joining a campaign.",
    );
  }

  let campaignId: number;
  try {
    campaignId = Number(normalizeCampaignId(input.campaignId));
  } catch {
    throw new CampaignEnrollmentError(
      "invalid_campaign_id",
      "Campaign ID must be the whole-number on-chain campaign id shared by the advertiser.",
    );
  }

  let raw: unknown;
  try {
    raw = await deps.lookupCampaign(campaignId);
  } catch (error) {
    throw new CampaignEnrollmentError(
      "campaign_lookup_failed",
      `Could not verify campaign #${campaignId} on-chain (${
        error instanceof Error ? error.message : String(error)
      }). No enrollment was made — try again.`,
    );
  }

  const campaign = parseOnChainCampaign(raw, campaignId);
  if (!campaign.brand && campaign.advertiser) {
    campaign.brand = deps.resolveBrand(campaign.advertiser);
  }

  try {
    await deps.registerAffiliate(userAddress, "AFFILIATE");
  } catch (error) {
    throw new CampaignEnrollmentError(
      "backend_registration_failed",
      `Campaign #${campaignId} is active, but backend affiliate registration failed (${
        error instanceof Error ? error.message : String(error)
      }). No referral link was issued — try again.`,
    );
  }

  return {
    campaign,
    referralLink: buildCampaignReferralLink({
      campaignId,
      affiliateAddress: userAddress,
      brand: campaign.brand,
      origin: input.origin,
    }),
  };
}
