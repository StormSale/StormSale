/**
 * Live backend API client for campaign metadata (#702) and webhook
 * registration / dispatch (#705).
 *
 * Base URL: `VITE_API_URL` may be configured either as the API origin
 * (`http://localhost:3000`) or with the `/api` suffix already included
 * (`http://localhost:3000/api`, as in `.env.example`). It is normalised so
 * requests always hit exactly one `/api` segment, e.g.
 * `POST {VITE_API_URL}/api/campaigns` and `POST {VITE_API_URL}/api/webhooks`.
 *
 * The backend itself lives outside this repo, so response parsing is
 * defensive: direct objects and `{ data | campaign | metadata | webhook |
 * delivery }` envelopes are accepted, as are common field-name variants.
 */

import { backendAuthHeaders } from "./backendSession";

export function normalizeApiBase(raw: string | undefined | null): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "/api";
  if (/\/api$/i.test(trimmed)) return trimmed;
  return `${trimmed}/api`;
}

const STORAGE_KEY_SEP10_SESSION = "stormsale_enc_sep10_session";

function getBearerAuthHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    // Inside the try: a throwing localStorage getter (blocked cookies /
    // privacy mode) must fall back to no-authorization, not break writes.
    if (!window.localStorage) return {};
    const raw = window.localStorage.getItem(STORAGE_KEY_SEP10_SESSION);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { token?: string; expiresAt?: number };
    if (!parsed?.token) return {};
    if (typeof parsed.expiresAt === "number" && parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(STORAGE_KEY_SEP10_SESSION);
      return {};
    }
    return { Authorization: `Bearer ${parsed.token}` };
  } catch {
    return {};
  }
}

/**
 * Authorization for backend writes: the passkey backend session when there is
 * one (what the StormSale backend verifies), else a stored SEP-10 session.
 */
function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    ...getBearerAuthHeader(),
    ...backendAuthHeaders(),
    ...(extra ?? {}),
  };
}

export const API_BASE_URL = normalizeApiBase(import.meta.env.VITE_API_URL as string | undefined);

function apiUrl(path: string, baseUrl: string = API_BASE_URL): string {
  return `${normalizeApiBase(baseUrl)}${path.startsWith("/") ? path : `/${path}`}`;
}

type FetchFn = typeof fetch;

function timeoutSignal(ms = 8000): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
    ? AbortSignal.timeout(ms)
    : undefined;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unwrap(value: unknown, keys: string[]): Record<string, unknown> | null {
  const record = asRecord(value);
  if (!record) return null;
  for (const key of keys) {
    const inner = asRecord(record[key]);
    if (inner) return inner;
  }
  return record;
}

function pickString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function pickNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Campaign metadata (#702)
// ---------------------------------------------------------------------------

export interface CampaignMetadata {
  campaignId: number;
  commissionTiers?: unknown;
  txHash?: string;
  name?: string;
  description?: string;
  productUrl?: string;
  brand?: string;
}

export interface CampaignMetadataInput {
  campaignId: number;
  txHash: string;
  /** Optional for save-only retries that only republish tier metadata. */
  name?: string;
  description?: string;
  productUrl?: string;
  brand?: string;
  advertiserAddress?: string;
  /**
   * Tiered commission schedule (#102): percent table + contract-unit
   * mapping from buildCommissionTierMetadata. The escrow contract has no
   * tier entrypoint yet, so this backend payload is how the schedule is
   * persisted cross-device; payouts remain at the on-chain base rate.
   */
  commissionTiers?: unknown;
}

export function parseCampaignMetadata(
  value: unknown,
  fallbackCampaignId?: number,
): CampaignMetadata | null {
  const record = unwrap(value, ["data", "campaign", "metadata"]);
  if (!record) return null;
  const reportedId = pickNumber(record, [
    "campaignId",
    "campaign_id",
    "onChainId",
    "on_chain_id",
    "id",
  ]);
  // A response that explicitly identifies a different campaign must never be
  // merged onto the requested one.
  if (
    reportedId !== undefined &&
    fallbackCampaignId !== undefined &&
    reportedId !== fallbackCampaignId
  ) {
    return null;
  }
  const campaignId = reportedId ?? fallbackCampaignId;
  if (campaignId === undefined) return null;
  return {
    campaignId,
    txHash: pickString(record, ["txHash", "tx_hash", "transactionHash"]),
    name: pickString(record, ["name", "title", "campaignName", "campaign_name"]),
    description: pickString(record, ["description", "desc"]),
    productUrl: pickString(record, ["productUrl", "product_url", "url", "externalUrl"]),
    brand: pickString(record, ["brand", "brandName", "brand_name"]),
    commissionTiers: record.commissionTiers ?? record.commission_tiers,
  };
}

/**
 * Persists campaign metadata to the live backend, keyed by
 * (campaignId, txHash). Call immediately after `create_campaign` confirms
 * on-chain. Throws on backend failure so callers can warn without treating
 * the on-chain campaign as failed.
 */
export async function postCampaignMetadata(
  input: CampaignMetadataInput,
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<CampaignMetadata> {
  const res = await fetchFn(apiUrl("/campaigns", baseUrl), {
    method: "POST",
    headers: buildAuthHeaders({ "Content-Type": "application/json" }),
    signal: timeoutSignal(),
    body: JSON.stringify({
      campaignId: input.campaignId,
      txHash: input.txHash,
      name: input.name,
      description: input.description || undefined,
      productUrl: input.productUrl || undefined,
      brand: input.brand || undefined,
      advertiserAddress: input.advertiserAddress || undefined,
      commissionTiers: input.commissionTiers || undefined,
    }),
  });
  const json = await readJson(res);
  if (!res.ok) {
    const record = asRecord(json);
    throw new Error(
      pickString(record ?? {}, ["error", "message"]) ??
        `Campaign metadata save failed (HTTP ${res.status}).`,
    );
  }
  return parseCampaignMetadata(json, input.campaignId) ?? { ...input };
}

/** Fetches metadata for one campaign; returns null when unavailable. */
export async function fetchCampaignMetadata(
  campaignId: number,
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<CampaignMetadata | null> {
  try {
    const res = await fetchFn(
      apiUrl(`/campaigns/${encodeURIComponent(String(campaignId))}`, baseUrl),
      {
        signal: timeoutSignal(),
      },
    );
    if (!res.ok) return null;
    return parseCampaignMetadata(await readJson(res), campaignId);
  } catch {
    return null;
  }
}

/** Fetches metadata for many campaigns into a map keyed by campaignId. */
export async function fetchCampaignMetadataMap(
  campaignIds: number[],
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<Map<number, CampaignMetadata>> {
  const unique = [...new Set(campaignIds.filter((id) => Number.isFinite(id)))];
  const results = await Promise.all(
    unique.map(async (id) => [id, await fetchCampaignMetadata(id, fetchFn, baseUrl)] as const),
  );
  const map = new Map<number, CampaignMetadata>();
  for (const [id, metadata] of results) {
    if (metadata) map.set(id, metadata);
  }
  return map;
}

export interface CampaignDisplayMetadata {
  name: string;
  description?: string;
  productUrl?: string;
  brand?: string;
}

/**
 * Merges backend metadata over an on-chain campaign for display. When the
 * backend has no metadata (or is unreachable), the title gracefully falls
 * back to `Campaign #<id>`.
 */
export function mergeCampaignMetadata(
  campaignId: number,
  metadata: CampaignMetadata | null | undefined,
  existingName?: string,
): CampaignDisplayMetadata {
  return {
    name: metadata?.name || existingName || `Campaign #${campaignId}`,
    description: metadata?.description,
    productUrl: metadata?.productUrl,
    brand: metadata?.brand,
  };
}

// ---------------------------------------------------------------------------
// Webhooks (#705)
// ---------------------------------------------------------------------------

/** SHA-256 hex digest of a webhook secret; only the hash leaves the browser. */
export async function hashWebhookSecret(secret: string): Promise<string> {
  const bytes = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface WebhookRegistrationInput {
  id?: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  isActive?: boolean;
  description?: string;
}

export interface WebhookRegistration {
  backendId?: string;
  secretHash: string;
}

/**
 * Registers a webhook URL and the SHA-256 hash of its secret with the live
 * backend (`POST {VITE_API_URL}/api/webhooks`). The raw secret is never sent.
 */
export async function registerWebhook(
  input: WebhookRegistrationInput,
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<WebhookRegistration> {
  const secretHash = await hashWebhookSecret(input.secret);
  const res = await fetchFn(apiUrl("/webhooks", baseUrl), {
    method: "POST",
    headers: buildAuthHeaders({ "Content-Type": "application/json" }),
    signal: timeoutSignal(),
    body: JSON.stringify({
      id: input.id,
      name: input.name,
      url: input.url,
      secretHash,
      events: input.events,
      isActive: input.isActive ?? true,
      description: input.description || undefined,
    }),
  });
  const json = await readJson(res);
  if (!res.ok) {
    const record = asRecord(json);
    throw new Error(
      pickString(record ?? {}, ["error", "message"]) ??
        `Webhook registration failed (HTTP ${res.status}).`,
    );
  }
  const record = unwrap(json, ["data", "webhook", "endpoint"]);
  return {
    backendId: record ? pickString(record, ["id", "webhookId", "webhook_id"]) : undefined,
    secretHash,
  };
}

export interface BackendDeliveryAttempt {
  attemptNumber: number;
  timestamp: string;
  httpStatusCode: number;
  statusText: string;
  durationMs: number;
  responseBody: string;
  error?: string;
}

export interface BackendWebhookDispatchResult {
  /**
   * HTTP status code the backend observed from the destination endpoint.
   * 0 when the backend reported no destination status — never the backend's
   * own HTTP status, which is preserved separately in `backendHttpStatus`.
   */
  httpStatusCode: number;
  /** HTTP status of the backend dispatch response itself. */
  backendHttpStatus: number;
  /** True only when an explicit destination status/attempt was reported. */
  destinationStatusKnown: boolean;
  statusText: string;
  responseBody: string;
  durationMs: number;
  signatureHeader: string;
  error?: string;
  /** Retry attempts the backend performed, oldest first. */
  attempts: BackendDeliveryAttempt[];
}

function parseAttempts(value: unknown): BackendDeliveryAttempt[] {
  if (!Array.isArray(value)) return [];
  const attempts: BackendDeliveryAttempt[] = [];
  value.forEach((item, index) => {
    const record = asRecord(item);
    if (!record) return;
    const httpStatusCode =
      pickNumber(record, ["httpStatusCode", "statusCode", "status_code", "status"]) ?? 0;
    attempts.push({
      attemptNumber:
        pickNumber(record, ["attemptNumber", "attempt", "attempt_number"]) ?? index + 1,
      timestamp:
        pickString(record, ["timestamp", "attemptedAt", "attempted_at", "createdAt"]) ??
        new Date().toISOString(),
      httpStatusCode,
      statusText:
        pickString(record, ["statusText", "status_text"]) ??
        (httpStatusCode >= 200 && httpStatusCode < 300 ? "OK" : "Error"),
      durationMs: pickNumber(record, ["durationMs", "duration_ms"]) ?? 0,
      responseBody: pickString(record, ["responseBody", "response_body", "body"]) ?? "",
      error: pickString(record, ["error", "errorMessage"]),
    });
  });
  return attempts;
}

export function parseBackendDispatchResult(
  value: unknown,
  backendHttpStatus: number,
): BackendWebhookDispatchResult {
  const record = unwrap(value, ["data", "delivery", "result"]) ?? {};
  const attempts = parseAttempts(
    record.attempts ?? record.retryLogs ?? record.retry_logs ?? record.logs,
  );
  const lastAttempt = attempts[attempts.length - 1];
  const reportedDestinationStatus =
    pickNumber(record, [
      "destinationHttpStatusCode",
      "destinationStatusCode",
      "destination_status_code",
      "destinationStatus",
      "httpStatusCode",
      "statusCode",
      "status_code",
    ]) ?? lastAttempt?.httpStatusCode;
  const destinationStatusKnown =
    reportedDestinationStatus !== undefined && reportedDestinationStatus > 0;
  const httpStatusCode = destinationStatusKnown ? reportedDestinationStatus : 0;
  return {
    httpStatusCode,
    backendHttpStatus,
    destinationStatusKnown,
    statusText:
      pickString(record, ["statusText", "status_text"]) ??
      lastAttempt?.statusText ??
      (httpStatusCode >= 200 && httpStatusCode < 300 ? "OK" : "Error"),
    responseBody:
      pickString(record, ["responseBody", "response_body", "body"]) ??
      lastAttempt?.responseBody ??
      "",
    durationMs: pickNumber(record, ["durationMs", "duration_ms"]) ?? lastAttempt?.durationMs ?? 0,
    signatureHeader: pickString(record, ["signatureHeader", "signature_header", "signature"]) ?? "",
    error:
      pickString(record, ["error", "errorMessage"]) ??
      lastAttempt?.error ??
      (destinationStatusKnown
        ? undefined
        : "Backend did not report a destination status; delivery outcome is unknown."),
    attempts,
  };
}

export interface WebhookDispatchInput {
  /** Backend registration id (falls back to the local endpoint id). */
  webhookId: string;
  event: string;
  payload: Record<string, unknown>;
  deliveryId?: string;
  /** True for the WebhookManager "test delivery" action. */
  isTest?: boolean;
}

/**
 * Asks the backend to perform the real HTTP POST to the registered webhook
 * URL (HMAC signing/verification happens server-side) and returns the actual
 * destination status code plus any retry logs the backend reports.
 *
 * Assumed backend contract (documented in the PR): test deliveries go to
 * `POST /api/webhooks/:id/test`, live event deliveries to
 * `POST /api/webhooks/:id/dispatch`.
 */
export async function dispatchWebhookViaBackend(
  input: WebhookDispatchInput,
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<BackendWebhookDispatchResult> {
  const startedAt = Date.now();
  const action = input.isTest ? "test" : "dispatch";
  const res = await fetchFn(
    apiUrl(`/webhooks/${encodeURIComponent(input.webhookId)}/${action}`, baseUrl),
    {
      method: "POST",
      headers: buildAuthHeaders({ "Content-Type": "application/json" }),
      signal: timeoutSignal(),
      body: JSON.stringify({
        event: input.event,
        payload: input.payload,
        deliveryId: input.deliveryId,
        isTest: Boolean(input.isTest),
      }),
    },
  );
  const json = await readJson(res);
  const parsed = parseBackendDispatchResult(json, res.status);
  if (!parsed.destinationStatusKnown) {
    // The backend response alone (even HTTP 200, or a backend-level 410)
    // is not evidence about the destination; never mark delivered or
    // deactivate a subscription from it.
    return {
      ...parsed,
      durationMs: parsed.durationMs || Date.now() - startedAt,
      error:
        parsed.error ??
        (res.ok
          ? "Backend did not report a destination status; delivery outcome is unknown."
          : `Backend webhook dispatch failed (HTTP ${res.status}) without reporting a destination status.`),
    };
  }
  return { ...parsed, durationMs: parsed.durationMs || Date.now() - startedAt };
}

/**
 * Updates a backend webhook registration (pause/resume/edit) so revocation is
 * durable server-side, not only in this browser. Throws on backend failure.
 */
export async function updateWebhookRegistration(
  backendId: string,
  patch: { isActive?: boolean; name?: string; url?: string; events?: string[] },
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<void> {
  const res = await fetchFn(apiUrl(`/webhooks/${encodeURIComponent(backendId)}`, baseUrl), {
    method: "PATCH",
    headers: buildAuthHeaders({ "Content-Type": "application/json" }),
    signal: timeoutSignal(),
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const record = asRecord(await readJson(res));
    throw new Error(
      pickString(record ?? {}, ["error", "message"]) ??
        `Webhook registration update failed (HTTP ${res.status}).`,
    );
  }
}

/** Deletes a backend webhook registration. Throws on backend failure. */
export async function deleteWebhookRegistration(
  backendId: string,
  fetchFn: FetchFn = fetch,
  baseUrl: string = API_BASE_URL,
): Promise<void> {
  const res = await fetchFn(apiUrl(`/webhooks/${encodeURIComponent(backendId)}`, baseUrl), {
    method: "DELETE",
    headers: buildAuthHeaders(),
    signal: timeoutSignal(),
  });
  if (!res.ok && res.status !== 404) {
    const record = asRecord(await readJson(res));
    throw new Error(
      pickString(record ?? {}, ["error", "message"]) ??
        `Webhook registration delete failed (HTTP ${res.status}).`,
    );
  }
}

export type BackendStatus = "online" | "offline" | "unconfigured";

export function resolveBackendHealthUrl(
  apiUrl: string | undefined = import.meta.env.VITE_API_URL,
): string | null {
  if (!apiUrl || !apiUrl.trim()) return null;
  const trimmed = apiUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/api")) return `${trimmed}/health`;
  return `${trimmed}/api/health`;
}

export async function pingBackendHealth(
  fetchFn: typeof fetch = fetch,
  apiUrl: string | undefined = import.meta.env.VITE_API_URL,
): Promise<BackendStatus> {
  const url = resolveBackendHealthUrl(apiUrl);
  if (!url) return "unconfigured";
  try {
    const response = await fetchFn(url, { method: "GET" });
    return response.ok ? "online" : "offline";
  } catch {
    return "offline";
  }
}
