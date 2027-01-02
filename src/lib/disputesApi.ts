/**
 * Live affiliate dispute tickets (#717), persisted by the backend at
 * `${API_URL}/disputes` instead of this browser's localStorage, so the
 * advertiser sees an affiliate's dispute on their own device.
 *
 * A dispute must reference a campaign that exists on-chain: the campaign id
 * is read back with `get_campaign` before anything is filed, and the
 * campaign's advertiser recorded on-chain is the one the ticket is routed to.
 * Failures throw; there is no local fallback for live wallets.
 */

import { getCampaignContractQuery } from "./stellar";
import { API_URL } from "../utils/api";

export type DisputeStatus = "OPEN" | "RESOLVED" | "REJECTED";

export const DISPUTE_REASONS = [
  "unpaid_commission",
  "missing_attribution",
  "incorrect_amount",
  "other",
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const MAX_EVIDENCE_LINKS = 5;
export const MIN_DESCRIPTION_LENGTH = 10;

export interface LiveDispute {
  id: string;
  campaignId: number;
  affiliate: string;
  advertiser: string;
  /** Hash of the log_sale (or related) transaction the dispute is about. */
  txHash: string;
  reason: DisputeReason;
  description: string;
  evidenceLinks: string[];
  status: DisputeStatus;
  createdAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface NewDisputeInput {
  campaignId: string | number;
  affiliate: string;
  txHash: string;
  reason: DisputeReason;
  description: string;
  evidenceLinks: string[];
}

export interface DisputesApiDeps {
  fetchFn: typeof fetch;
  /** Live Soroban `get_campaign`; null or a throw means "not on-chain". */
  getCampaign: (campaignId: number) => Promise<unknown>;
}

const defaultDeps = (): DisputesApiDeps => ({
  fetchFn: (...args) => fetch(...args),
  getCampaign: getCampaignContractQuery,
});

const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
const TX_HASH = /^[0-9a-f]{64}$/i;

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Validates the form before anything touches the network. Returns an error or null. */
export function validateDisputeInput(input: NewDisputeInput): string | null {
  const campaignId = Number(String(input.campaignId).trim());
  if (!Number.isInteger(campaignId) || campaignId < 0 || campaignId > 4_294_967_295) {
    return "Enter the numeric on-chain campaign ID.";
  }
  if (!STELLAR_ACCOUNT.test(input.affiliate.trim()))
    return "Sign in with a valid StormSale account.";
  if (!TX_HASH.test(input.txHash.trim())) {
    return "Enter the 64-character transaction hash of the sale.";
  }
  if (!DISPUTE_REASONS.includes(input.reason)) return "Choose a dispute reason.";
  if (input.description.trim().length < MIN_DESCRIPTION_LENGTH) {
    return `Describe the problem in at least ${MIN_DESCRIPTION_LENGTH} characters.`;
  }
  const links = input.evidenceLinks.map((l) => l.trim()).filter(Boolean);
  if (links.length > MAX_EVIDENCE_LINKS) return `Add at most ${MAX_EVIDENCE_LINKS} evidence links.`;
  const bad = links.find((l) => !isHttpUrl(l));
  if (bad) return `"${bad}" is not a valid http(s) link.`;
  return null;
}

/** Parses one dispute from the API; null when the record is malformed. */
export function parseDispute(raw: unknown): LiveDispute | null {
  const r = asRecord(raw);
  if (!r) return null;
  const campaignId = Number(r.campaignId);
  const status = r.status;
  if (
    typeof r.id !== "string" ||
    !Number.isInteger(campaignId) ||
    typeof r.affiliate !== "string" ||
    typeof r.advertiser !== "string" ||
    typeof r.txHash !== "string" ||
    typeof r.description !== "string" ||
    (status !== "OPEN" && status !== "RESOLVED" && status !== "REJECTED")
  ) {
    return null;
  }
  return {
    id: r.id,
    campaignId,
    affiliate: r.affiliate,
    advertiser: r.advertiser,
    txHash: r.txHash,
    reason: DISPUTE_REASONS.includes(r.reason as DisputeReason)
      ? (r.reason as DisputeReason)
      : "other",
    description: r.description,
    evidenceLinks: Array.isArray(r.evidenceLinks)
      ? r.evidenceLinks.filter((l): l is string => typeof l === "string")
      : [],
    status,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
    resolvedAt: typeof r.resolvedAt === "string" ? r.resolvedAt : undefined,
    resolutionNote: typeof r.resolutionNote === "string" ? r.resolutionNote : undefined,
  };
}

async function readError(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => null);
  const message = asRecord(body)?.error;
  return new Error(
    typeof message === "string" && message ? message : `${fallback} (HTTP ${res.status}).`,
  );
}

/** Lists disputes filed by an affiliate or routed to an advertiser, newest first. */
export async function listDisputes(
  filter: { affiliate: string } | { advertiser: string },
  deps: Partial<DisputesApiDeps> = {},
): Promise<LiveDispute[]> {
  const { fetchFn } = { ...defaultDeps(), ...deps };
  const [key, value] =
    "affiliate" in filter ? ["affiliate", filter.affiliate] : ["advertiser", filter.advertiser];
  const res = await fetchFn(`${API_URL}/disputes?${key}=${encodeURIComponent(value.trim())}`);
  if (!res.ok) throw await readError(res, "Dispute service request failed");
  const body: unknown = await res.json();
  const rows = Array.isArray(body) ? body : asRecord(body)?.disputes;
  if (!Array.isArray(rows)) throw new Error("Dispute service returned an unexpected response.");
  return rows
    .map(parseDispute)
    .filter((d): d is LiveDispute => d !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Files a dispute after confirming the campaign exists on-chain. The ticket is
 * routed to the advertiser recorded in the contract.
 */
export async function createDispute(
  input: NewDisputeInput,
  deps: Partial<DisputesApiDeps> = {},
): Promise<LiveDispute> {
  const { fetchFn, getCampaign } = { ...defaultDeps(), ...deps };
  const invalid = validateDisputeInput(input);
  if (invalid) throw new Error(invalid);
  const campaignId = Number(String(input.campaignId).trim());

  let campaign: unknown;
  try {
    campaign = await getCampaign(campaignId);
  } catch {
    campaign = null;
  }
  const advertiser = asRecord(campaign)?.advertiser;
  if (typeof advertiser !== "string") {
    throw new Error(`Campaign #${campaignId} does not exist on-chain, so it cannot be disputed.`);
  }

  const res = await fetchFn(`${API_URL}/disputes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      campaignId,
      affiliate: input.affiliate.trim(),
      advertiser,
      txHash: input.txHash.trim().toLowerCase(),
      reason: input.reason,
      description: input.description.trim(),
      evidenceLinks: input.evidenceLinks.map((l) => l.trim()).filter(Boolean),
    }),
  });
  if (!res.ok) throw await readError(res, "Could not file the dispute");
  const created = parseDispute(await res.json());
  if (!created) throw new Error("Dispute service returned an unexpected response.");
  return created;
}

/** Records the advertiser's decision on a dispute. */
export async function resolveDispute(
  disputeId: string,
  decision: { advertiser: string; status: "RESOLVED" | "REJECTED"; resolutionNote?: string },
  deps: Partial<DisputesApiDeps> = {},
): Promise<LiveDispute> {
  const { fetchFn } = { ...defaultDeps(), ...deps };
  const res = await fetchFn(`${API_URL}/disputes/${encodeURIComponent(disputeId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(decision),
  });
  if (!res.ok) throw await readError(res, "Could not update the dispute");
  const updated = parseDispute(await res.json());
  if (!updated) throw new Error("Dispute service returned an unexpected response.");
  return updated;
}
