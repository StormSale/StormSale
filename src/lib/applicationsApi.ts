/**
 * Private campaign applications across devices (#716).
 *
 * Live wallets persist campaign access policies, affiliate applications and
 * advertiser decisions at `${API_URL}/applications`. Server state is merged
 * into the local campaign-access store ({@link mergeRemoteAccessState}), so
 * the existing gates — {@link getAffiliateAccess} and the tracking-link
 * builder — read what the backend says. Errors throw; a live wallet never
 * falls back to a local-only application.
 *
 * Endpoints:
 *   GET   /applications?affiliate=G… | ?advertiser=G…  → { applications, policies }
 *   GET   /applications/policies/:campaignId            → policy (404 when none)
 *   PUT   /applications/policies/:campaignId            ← { advertiser, visibility }
 *   POST  /applications                                 ← application
 *   PATCH /applications/:id                             ← { status, reviewer }
 */

import { API_URL } from "../utils/api";
import {
  mergeRemoteAccessState,
  normalizeCampaignId,
  prepareApplication,
  prepareReview,
  type AffiliateApplication,
  type ApplicationInput,
  type CampaignAccessPolicy,
  type CampaignVisibility,
} from "./campaignAccess";

type FetchFn = typeof fetch;
const defaultFetch: FetchFn = (...args) => fetch(...args);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const STATUSES = ["pending", "approved", "rejected"] as const;

export function parsePolicy(raw: unknown): CampaignAccessPolicy | null {
  const r = asRecord(raw);
  if (!r || typeof r.advertiser !== "string") return null;
  if (r.visibility !== "public" && r.visibility !== "private") return null;
  let campaignId: string;
  try {
    campaignId = normalizeCampaignId(r.campaignId as string);
  } catch {
    return null;
  }
  return {
    campaignId,
    visibility: r.visibility,
    advertiser: r.advertiser,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : Date.parse(String(r.updatedAt)) || 0,
  };
}

const toMillis = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? undefined : ms;
  }
  return undefined;
};

export function parseApplication(raw: unknown): AffiliateApplication | null {
  const r = asRecord(raw);
  if (!r || typeof r.id !== "string" || typeof r.affiliate !== "string") return null;
  if (!STATUSES.includes(r.status as (typeof STATUSES)[number])) return null;
  let campaignId: string;
  try {
    campaignId = normalizeCampaignId(r.campaignId as string);
  } catch {
    return null;
  }
  const submittedAt = toMillis(r.submittedAt);
  if (submittedAt === undefined) return null;
  return {
    id: r.id,
    campaignId,
    affiliate: r.affiliate,
    channels: Array.isArray(r.channels)
      ? r.channels.filter((c): c is string => typeof c === "string")
      : [],
    message: typeof r.message === "string" ? r.message : "",
    status: r.status as AffiliateApplication["status"],
    submittedAt,
    reviewedAt: toMillis(r.reviewedAt),
    reviewedBy: typeof r.reviewedBy === "string" ? r.reviewedBy : undefined,
  };
}

async function failure(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => null);
  const message = asRecord(body)?.error;
  return new Error(
    typeof message === "string" && message ? message : `${fallback} (HTTP ${res.status}).`,
  );
}

const unexpected = () => new Error("Application service returned an unexpected response.");

/** Reads the backend's applications and policies for one wallet into the local store. */
export async function syncAccessState(
  filter: { affiliate: string } | { advertiser: string },
  fetchFn: FetchFn = defaultFetch,
): Promise<{ applications: AffiliateApplication[]; policies: CampaignAccessPolicy[] }> {
  const [key, value] =
    "affiliate" in filter ? ["affiliate", filter.affiliate] : ["advertiser", filter.advertiser];
  const res = await fetchFn(`${API_URL}/applications?${key}=${encodeURIComponent(value.trim())}`);
  if (!res.ok) throw await failure(res, "Application service request failed");
  const body = asRecord(await res.json());
  if (!body || !Array.isArray(body.applications)) throw unexpected();
  const applications = body.applications
    .map(parseApplication)
    .filter((a): a is AffiliateApplication => a !== null);
  const policies = (Array.isArray(body.policies) ? body.policies : [])
    .map(parsePolicy)
    .filter((p): p is CampaignAccessPolicy => p !== null);
  mergeRemoteAccessState({ applications, policies });
  return { applications, policies };
}

/** Reads one campaign's access policy into the local store; null when the backend has none. */
export async function syncCampaignPolicy(
  campaignId: string | number,
  fetchFn: FetchFn = defaultFetch,
): Promise<CampaignAccessPolicy | null> {
  const id = normalizeCampaignId(campaignId);
  const res = await fetchFn(`${API_URL}/applications/policies/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res, "Could not load the campaign's access setting");
  const policy = parsePolicy(await res.json());
  if (!policy) throw unexpected();
  mergeRemoteAccessState({ policies: [policy] });
  return policy;
}

/** Publishes a campaign's visibility so affiliates on other devices see it. */
export async function publishCampaignPolicy(
  campaignId: string | number,
  advertiser: string,
  visibility: CampaignVisibility,
  fetchFn: FetchFn = defaultFetch,
): Promise<CampaignAccessPolicy> {
  const id = normalizeCampaignId(campaignId);
  const res = await fetchFn(`${API_URL}/applications/policies/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ advertiser: advertiser.trim(), visibility }),
  });
  if (!res.ok) throw await failure(res, "Could not save the campaign's access setting");
  const policy = parsePolicy(await res.json());
  if (!policy) throw unexpected();
  mergeRemoteAccessState({ policies: [policy] });
  return policy;
}

/**
 * Submits an application through the backend. The campaign's policy is
 * refreshed first, then the same validation as the local flow runs, so an
 * affiliate cannot apply to a public campaign or apply twice.
 */
export async function submitApplicationLive(
  input: ApplicationInput,
  fetchFn: FetchFn = defaultFetch,
): Promise<AffiliateApplication> {
  await syncCampaignPolicy(input.campaignId, fetchFn);
  const draft = prepareApplication(input);
  const res = await fetchFn(`${API_URL}/applications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      campaignId: draft.campaignId,
      affiliate: draft.affiliate,
      channels: draft.channels,
      message: draft.message,
    }),
  });
  if (!res.ok) throw await failure(res, "Could not submit the application");
  const created = parseApplication(await res.json());
  if (!created) throw unexpected();
  mergeRemoteAccessState({ applications: [created] });
  return created;
}

/** Records the advertiser's decision through the backend. */
export async function reviewApplicationLive(
  applicationId: string,
  reviewer: string,
  decision: "approved" | "rejected",
  fetchFn: FetchFn = defaultFetch,
): Promise<AffiliateApplication> {
  prepareReview(applicationId, reviewer, decision);
  const res = await fetchFn(`${API_URL}/applications/${encodeURIComponent(applicationId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: decision, reviewer: reviewer.trim() }),
  });
  if (!res.ok) throw await failure(res, "Could not record the decision");
  const updated = parseApplication(await res.json());
  if (!updated) throw unexpected();
  mergeRemoteAccessState({ applications: [updated] });
  return updated;
}
