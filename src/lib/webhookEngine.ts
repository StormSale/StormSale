import type {
  WebhookEndpoint,
  WebhookDelivery,
  WebhookDeliveryAttempt,
  WebhookEventType,
  ConversionPayloadData,
} from "../types/webhook";
import { generateWebhookSecret } from "./webhookSecurity";
import {
  deleteWebhookRegistration,
  dispatchWebhookViaBackend,
  registerWebhook,
  updateWebhookRegistration,
  type BackendDeliveryAttempt,
} from "./api";
import { addErrorBreadcrumb } from "./errorTracking";

const STORAGE_ENDPOINTS_KEY = "stormsale_webhook_endpoints_v1";
const STORAGE_DELIVERIES_KEY = "stormsale_webhook_deliveries_v1";
const MAX_CONSECUTIVE_FAILURES = 5;
const DEFAULT_DELIVERY_TIMEOUT_MS = 8000;

export function isSafeWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "");

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname.endsWith(".intranet") ||
      hostname.endsWith(".lan") ||
      hostname.endsWith(".home.arpa") ||
      !hostname.includes(".")
    ) {
      return false;
    }

    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
      const octets = hostname.split(".").map(Number);
      if (octets.some((octet) => octet < 0 || octet > 255)) {
        return false;
      }

      const [first, second] = octets;
      return !(
        first === 0 ||
        first === 10 ||
        first === 127 ||
        (first === 192 && second === 0) ||
        (first === 169 && second === 254) ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168) ||
        (first === 192 && second === 88 && octets[2] === 99) ||
        (first === 198 && (second === 18 || second === 19)) ||
        (first === 198 && second === 51 && octets[2] === 100) ||
        (first === 203 && second === 0 && octets[2] === 113) ||
        (first === 100 && second >= 64 && second <= 127) ||
        first >= 224
      );
    }

    if (hostname.includes(":")) {
      return false;
    }

    return hostname.length > 0;
  } catch {
    return false;
  }
}

function generateUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * No seeded demo endpoints: live Testnet execution must only dispatch to
 * endpoints the advertiser actually registered (#705).
 */
export function createDefaultWebhookEndpoints(): WebhookEndpoint[] {
  return [];
}

// In-memory cache for SSR, Node testing, and active runtime
let memoryEndpoints: WebhookEndpoint[] | null = null;
let memoryDeliveries: WebhookDelivery[] = [];

// Track in-flight deliveries and retry timers to prevent overlapping dispatches
const inFlightDeliveries = new Set<string>();
const pendingRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Clear a scheduled retry timer for a delivery
 */
export function clearPendingRetryTimer(deliveryId: string): void {
  const timer = pendingRetryTimers.get(deliveryId);
  if (timer) {
    clearTimeout(timer);
    pendingRetryTimers.delete(deliveryId);
  }
}

/**
 * Reset memory store (useful for unit tests)
 */
export function resetWebhookEngineStore(): void {
  for (const timer of pendingRetryTimers.values()) {
    clearTimeout(timer);
  }
  pendingRetryTimers.clear();
  inFlightDeliveries.clear();
  memoryEndpoints = null;
  memoryDeliveries = [];
}

/**
 * Get registered endpoints from storage or default fallback
 */
export function getRegisteredEndpoints(): WebhookEndpoint[] {
  if (typeof window !== "undefined" && window.localStorage) {
    const raw = localStorage.getItem(STORAGE_ENDPOINTS_KEY);
    if (!raw) {
      memoryEndpoints = [];
    } else {
      try {
        const parsed = JSON.parse(raw);
        memoryEndpoints = Array.isArray(parsed) ? parsed : [];
      } catch {
        memoryEndpoints = [];
      }
    }
  }

  if (!memoryEndpoints) {
    memoryEndpoints = [];
  }
  return memoryEndpoints;
}

/**
 * Save or update a webhook endpoint
 */
export function saveWebhookEndpoint(endpoint: WebhookEndpoint): WebhookEndpoint[] {
  const current = getRegisteredEndpoints();
  const index = current.findIndex((ep) => ep.id === endpoint.id);
  let updated: WebhookEndpoint[];
  if (index >= 0) {
    updated = [...current];
    updated[index] = endpoint;
  } else {
    updated = [endpoint, ...current];
  }
  memoryEndpoints = updated;
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.setItem(STORAGE_ENDPOINTS_KEY, JSON.stringify(updated));
  }
  return updated;
}

/**
 * Registers an endpoint with the live backend (URL + secret hash only, via
 * POST /api/webhooks) and persists it locally with the backend id. Throws
 * when the backend is unreachable so the UI never claims registration that
 * did not happen.
 */
export async function registerWebhookEndpoint(
  endpoint: WebhookEndpoint,
): Promise<WebhookEndpoint[]> {
  const registration = await registerWebhook({
    id: endpoint.backendId || endpoint.id,
    name: endpoint.name,
    url: endpoint.url,
    secret: endpoint.secret,
    events: endpoint.events,
    isActive: endpoint.isActive,
    description: endpoint.description,
  });
  return saveWebhookEndpoint({
    ...endpoint,
    backendId: registration.backendId || endpoint.backendId || endpoint.id,
    secretHash: registration.secretHash,
    simulationMode: "live",
  });
}

/**
 * Delete a webhook endpoint
 */
export function deleteWebhookEndpoint(id: string): WebhookEndpoint[] {
  // Cancel pending retry timers for deliveries associated with this endpoint
  const deliveries = getWebhookDeliveries();
  for (const delivery of deliveries) {
    if (delivery.webhookId === id) {
      clearPendingRetryTimer(delivery.id);
    }
  }

  const current = getRegisteredEndpoints();
  const updated = current.filter((ep) => ep.id !== id);
  memoryEndpoints = updated;
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.setItem(STORAGE_ENDPOINTS_KEY, JSON.stringify(updated));
  }
  return updated;
}

/**
 * Toggle active status of a webhook endpoint
 */
export function toggleWebhookEndpoint(id: string, isActive: boolean): WebhookEndpoint[] {
  if (!isActive) {
    const deliveries = getWebhookDeliveries();
    for (const delivery of deliveries) {
      if (delivery.webhookId === id) {
        clearPendingRetryTimer(delivery.id);
      }
    }
  }

  const current = getRegisteredEndpoints();
  const updated = current.map((ep) => (ep.id === id ? { ...ep, isActive } : ep));
  memoryEndpoints = updated;
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.setItem(STORAGE_ENDPOINTS_KEY, JSON.stringify(updated));
  }
  return updated;
}

/**
 * Get all webhook deliveries from storage
 */
export function getWebhookDeliveries(): WebhookDelivery[] {
  if (typeof window !== "undefined" && window.localStorage) {
    const raw = localStorage.getItem(STORAGE_DELIVERIES_KEY);
    if (raw) {
      try {
        memoryDeliveries = JSON.parse(raw);
      } catch {
        // Keep memoryDeliveries
      }
    }
  }
  return memoryDeliveries;
}

/**
 * Save or update a delivery in storage
 */
export function saveWebhookDelivery(delivery: WebhookDelivery): WebhookDelivery[] {
  const current = getWebhookDeliveries();
  const index = current.findIndex((d) => d.id === delivery.id);
  let updated: WebhookDelivery[];
  if (index >= 0) {
    updated = [...current];
    updated[index] = delivery;
  } else {
    // Keep max 100 historical delivery records
    updated = [delivery, ...current.slice(0, 99)];
  }
  memoryDeliveries = updated;
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.setItem(STORAGE_DELIVERIES_KEY, JSON.stringify(updated));
  }
  return updated;
}

/**
 * Clear all delivery logs from storage
 */
export function clearWebhookDeliveries(): void {
  for (const timer of pendingRetryTimers.values()) {
    clearTimeout(timer);
  }
  pendingRetryTimers.clear();
  inFlightDeliveries.clear();
  memoryDeliveries = [];
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.removeItem(STORAGE_DELIVERIES_KEY);
  }
}

/**
 * Calculate Exponential Backoff Delay in milliseconds
 * Delay = min(baseDelayMs * 2^(attemptNumber - 1), maxDelayMs)
 */
export function calculateBackoffDelayMs(
  attemptNumber: number,
  baseDelayMs = 2000,
  maxDelayMs = 60000,
): number {
  const exponent = Math.max(0, attemptNumber - 1);
  const delay = baseDelayMs * Math.pow(2, exponent);
  return Math.min(delay, maxDelayMs);
}

/**
 * Create a new delivery record
 */
export async function createDeliveryRecord(
  endpoint: WebhookEndpoint,
  event: WebhookEventType,
  payload: Record<string, unknown>,
  maxRetries = 4,
  isTest = false,
): Promise<WebhookDelivery> {
  const deliveryId = `del_${generateUUID()}`;
  const now = new Date().toISOString();

  const delivery: WebhookDelivery = {
    id: deliveryId,
    webhookId: endpoint.id,
    webhookName: endpoint.name,
    url: endpoint.url,
    event,
    status: "queued",
    attempts: 0,
    maxRetries,
    nextRetryAt: null,
    createdAt: now,
    updatedAt: now,
    payload,
    logs: [],
    signatureHeader: "",
    isTest,
    backendId: endpoint.backendId || endpoint.id,
  };

  saveWebhookDelivery(delivery);
  return delivery;
}

export interface DispatchExecutionResult {
  success: boolean;
  httpStatusCode: number;
  statusText: string;
  responseBody: string;
  durationMs: number;
  signatureHeader: string;
  error?: string;
  isPermanentFailure?: boolean;
  /** Retry attempts reported by the backend, oldest first. */
  backendAttempts?: BackendDeliveryAttempt[];
}

/**
 * Executes delivery through the live backend dispatch endpoint (#705): the
 * backend performs the real HTTP POST to the registered URL with HMAC
 * signing server-side and returns the destination status code and retry
 * logs. There is no simulation/mock mode and no direct browser dispatch.
 */
export async function executeHttpDispatch(
  delivery: WebhookDelivery,
  endpoint?: WebhookEndpoint,
  timeoutMs = DEFAULT_DELIVERY_TIMEOUT_MS,
  isTest = false,
): Promise<DispatchExecutionResult> {
  const startTime = Date.now();
  if (!isSafeWebhookUrl(delivery.url)) {
    return {
      success: false,
      httpStatusCode: 400,
      statusText: "Invalid webhook URL",
      signatureHeader: "",
      responseBody: "",
      durationMs: Date.now() - startTime,
      error: "Webhook URL must use HTTPS and a public hostname.",
      isPermanentFailure: true,
    };
  }
  try {
    const result = await Promise.race([
      dispatchWebhookViaBackend({
        webhookId: endpoint?.backendId || delivery.webhookId,
        event: delivery.event,
        payload: delivery.payload,
        deliveryId: delivery.id,
        isTest,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Backend webhook dispatch timed out.")), timeoutMs),
      ),
    ]);
    const success =
      result.destinationStatusKnown &&
      result.httpStatusCode >= 200 &&
      result.httpStatusCode < 300;
    return {
      success,
      httpStatusCode: result.httpStatusCode,
      statusText: result.statusText,
      signatureHeader: result.signatureHeader,
      responseBody: result.responseBody.slice(0, 1000),
      durationMs: result.durationMs || Date.now() - startTime,
      error: success
        ? undefined
        : result.error || `HTTP ${result.httpStatusCode}: ${result.statusText}`,
      backendAttempts: result.attempts,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Backend dispatch failure";
    return {
      success: false,
      httpStatusCode: 0,
      statusText: "Backend Unreachable",
      signatureHeader: "",
      responseBody: JSON.stringify({
        error: message,
        hint: "The StormSale backend (VITE_API_URL) could not dispatch this webhook. Check backend availability and retry.",
      }),
      durationMs: Date.now() - startTime,
      error: message,
    };
  }
}

/**
 * Dispatch a single delivery through the retry queue with race-condition prevention
 */
export async function dispatchDelivery(
  deliveryId: string,
  endpoints?: WebhookEndpoint[],
  isTest?: boolean,
): Promise<WebhookDelivery | null> {
  // Clear any scheduled retry timer for this delivery
  clearPendingRetryTimer(deliveryId);

  // Prevent concurrent in-flight dispatches for the exact same delivery
  if (inFlightDeliveries.has(deliveryId)) {
    return getWebhookDeliveries().find((d) => d.id === deliveryId) || null;
  }

  const deliveries = getWebhookDeliveries();
  const delivery = deliveries.find((d) => d.id === deliveryId);
  if (!delivery) return null;

  addErrorBreadcrumb("webhook.dispatch", `Dispatching webhook ${deliveryId}`, {
    deliveryId,
    endpointCount: endpoints?.length ?? 0,
  });

  // Mark status as delivering
  inFlightDeliveries.add(deliveryId);
  delivery.status = "delivering";
  delivery.updatedAt = new Date().toISOString();
  saveWebhookDelivery(delivery);

  const allEndpoints = endpoints || getRegisteredEndpoints();
  const endpoint = allEndpoints.find((ep) => ep.id === delivery.webhookId);
  // Persisted test mode wins so automatic/manual retries keep the /test
  // route; an explicit argument only seeds a delivery that has none stored.
  const effectiveIsTest = delivery.isTest ?? isTest ?? false;
  if (delivery.isTest === undefined) delivery.isTest = effectiveIsTest;

  try {
    // Bind the attempt to the registration the delivery was created
    // against: if the endpoint was edited/re-registered to a different
    // backend id or URL, do not silently redirect the original event.
    const registrationChanged =
      endpoint &&
      ((delivery.backendId && (endpoint.backendId || endpoint.id) !== delivery.backendId) ||
        endpoint.url !== delivery.url);
    const result: DispatchExecutionResult = registrationChanged
      ? {
          success: false,
          httpStatusCode: 0,
          statusText: "Registration Changed",
          signatureHeader: "",
          responseBody: "",
          durationMs: 0,
          error:
            "Webhook endpoint registration changed since this delivery was created; not dispatched to the replacement destination. Create a new delivery explicitly.",
          isPermanentFailure: true,
        }
      : await executeHttpDispatch(delivery, endpoint, DEFAULT_DELIVERY_TIMEOUT_MS, effectiveIsTest);
    const now = new Date().toISOString();
    const newAttemptNumber = delivery.attempts + 1;

    delivery.signatureHeader = result.signatureHeader;

    const attemptLog: WebhookDeliveryAttempt = {
      attemptNumber: newAttemptNumber,
      timestamp: now,
      httpStatusCode: result.httpStatusCode,
      statusText: result.statusText,
      durationMs: result.durationMs,
      requestHeaders: {
        "Content-Type": "application/json",
        "X-StormSale-Signature": result.signatureHeader,
        "X-StormSale-Event": delivery.event,
        "X-StormSale-Delivery-Id": delivery.id,
      },
      requestPayload: delivery.payload,
      responseBody: result.responseBody,
      error: result.error,
    };

    if (result.backendAttempts && result.backendAttempts.length > 0) {
      // Prefer the backend's own retry logs so history reflects the actual
      // server-side attempts and destination status codes.
      const backendLogs: WebhookDeliveryAttempt[] = result.backendAttempts.map((attempt, i) => ({
        attemptNumber: delivery.attempts + i + 1,
        timestamp: attempt.timestamp,
        httpStatusCode: attempt.httpStatusCode,
        statusText: attempt.statusText,
        durationMs: attempt.durationMs,
        requestHeaders: attemptLog.requestHeaders,
        requestPayload: delivery.payload,
        responseBody: attempt.responseBody,
        error: attempt.error,
      }));
      delivery.attempts = delivery.attempts + backendLogs.length;
      delivery.logs = [...delivery.logs, ...backendLogs];
    } else {
      delivery.attempts = newAttemptNumber;
      delivery.logs = [...delivery.logs, attemptLog];
    }
    delivery.updatedAt = now;

    const getFreshEndpoint = () =>
      getRegisteredEndpoints().find((ep) => ep.id === delivery.webhookId) ?? endpoint;

    if (result.success) {
      delivery.status = "delivered";
      delivery.nextRetryAt = null;

      if (endpoint) {
        const fresh = getFreshEndpoint()!;
        saveWebhookEndpoint({
          ...fresh,
          failureCount: 0,
          totalDeliveries: fresh.totalDeliveries + 1,
          lastDeliveryStatus: "delivered",
          lastDeliveryAt: now,
        });
      }
    } else {
      const fresh = endpoint ? getFreshEndpoint() : undefined;

      if (result.isPermanentFailure) {
        // Permanent URL rejection or invalid destination - do not retry
        delivery.status = "failed";
        delivery.nextRetryAt = null;

        if (fresh) {
          saveWebhookEndpoint({
            ...fresh,
            lastDeliveryStatus: "failed",
            lastDeliveryAt: now,
          });
        }
      } else if (result.httpStatusCode === 410) {
        // Destination unsubscribed (410 Gone) - immediate disable
        delivery.status = "failed";
        delivery.nextRetryAt = null;

        if (fresh) {
          const nextFailureCount = fresh.failureCount + 1;
          saveWebhookEndpoint({
            ...fresh,
            isActive: false,
            failureCount: nextFailureCount,
            lastDeliveryStatus: "failed",
            lastDeliveryAt: now,
          });
        }
      } else if (delivery.attempts < delivery.maxRetries) {
        // Retry scheduled - do not increment endpoint failureCount until retries are exhausted
        const backoffMs = calculateBackoffDelayMs(delivery.attempts);
        const nextRetryDate = new Date(Date.now() + backoffMs);

        delivery.status = "retrying";
        delivery.nextRetryAt = nextRetryDate.toISOString();

        if (fresh) {
          saveWebhookEndpoint({
            ...fresh,
            lastDeliveryStatus: "retrying",
            lastDeliveryAt: now,
          });
        }

        // Schedule automated background retry tracking the updated attempt
        // count (backend may report multiple attempts for one dispatch).
        const currentAttempt = delivery.attempts;
        if (typeof window !== "undefined") {
          const timerId = setTimeout(() => {
            pendingRetryTimers.delete(deliveryId);
            const current = getWebhookDeliveries().find((d) => d.id === deliveryId);
            const currentEp = getRegisteredEndpoints().find((ep) => ep.id === current?.webhookId);
            if (
              current &&
              current.status === "retrying" &&
              current.attempts === currentAttempt &&
              currentEp?.isActive === true
            ) {
              dispatchDelivery(deliveryId);
            }
          }, backoffMs);
          pendingRetryTimers.set(deliveryId, timerId);
        }
      } else {
        // Retries exhausted - increment failureCount and disable if consecutive threshold reached
        delivery.status = "failed";
        delivery.nextRetryAt = null;

        if (fresh) {
          const nextFailureCount = fresh.failureCount + 1;
          const shouldDisableEndpoint = nextFailureCount >= MAX_CONSECUTIVE_FAILURES;
          saveWebhookEndpoint({
            ...fresh,
            failureCount: nextFailureCount,
            isActive: shouldDisableEndpoint ? false : fresh.isActive,
            lastDeliveryStatus: "failed",
            lastDeliveryAt: now,
          });
        }
      }
    }

    saveWebhookDelivery(delivery);
    return delivery;
  } finally {
    inFlightDeliveries.delete(deliveryId);
  }
}

/**
 * Trigger an automated conversion postback across all active endpoints subscribed to conversion.confirmed
 */
export async function triggerConversionPostback(
  data: ConversionPayloadData,
): Promise<WebhookDelivery[]> {
  const endpoints = getRegisteredEndpoints().filter(
    (ep) => ep.isActive && ep.events.includes("conversion.confirmed"),
  );

  const payload: Record<string, unknown> = {
    event: "conversion.confirmed",
    event_id: `evt_${generateUUID()}`,
    timestamp: new Date().toISOString(),
    protocol: "StormSale Stellar Escrow Protocol",
    data: {
      sale_id: data.saleId,
      campaign_address: data.campaignAddress,
      affiliate_address: data.affiliateAddress,
      advertiser_address: data.advertiserAddress,
      amount: data.saleAmount,
      currency: data.currency || "XLM",
      stellar_tx_hash: data.stellarTxHash,
      ledger_timestamp: data.ledgerTimestamp,
      customer_ref: data.customerRef || "Anonymous Customer",
      status: data.status,
    },
  };

  const dispatchedDeliveries: WebhookDelivery[] = [];

  for (const endpoint of endpoints) {
    const delivery = await createDeliveryRecord(endpoint, "conversion.confirmed", payload);
    const updated = await dispatchDelivery(delivery.id);
    if (updated) {
      dispatchedDeliveries.push(updated);
    }
  }

  return dispatchedDeliveries;
}

export interface WebhookSamplePayload extends Record<string, unknown> {
  id: string;
  event: WebhookEventType;
  created_at: string;
  is_test_event: true;
}

export function getWebhookSamplePayload(event: WebhookEventType): WebhookSamplePayload {
  const common = {
    id: `sample_${event.replace(".", "_")}_001`,
    event,
    created_at: new Date().toISOString(),
    is_test_event: true as const,
  };

  switch (event) {
    case "campaign.created":
      return {
        ...common,
        campaign_id: 42,
        campaign_name: "Summer Launch",
        advertiser_address: "GADVERTISER_SAMPLE_WALLET",
        budget: 500,
        currency: "XLM",
        commission_rate_percent: 12,
        clearing_period_seconds: 604800,
        tx_hash: "sample_campaign_transaction",
        status: "created",
      };
    case "conversion.created":
      return {
        ...common,
        conversion_id: "SALE_SAMPLE_001",
        campaign_id: 42,
        campaign_address: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        affiliate_address: "GAFFILIATE_SAMPLE_WALLET",
        advertiser_address: "GADVERTISER_SAMPLE_WALLET",
        amount: 125,
        currency: "XLM",
        tx_hash: "sample_conversion_transaction",
        status: "confirmed",
      };
    case "payout.created":
      return {
        ...common,
        payout_id: "PAYOUT_SAMPLE_001",
        campaign_id: 42,
        affiliate_address: "GAFFILIATE_SAMPLE_WALLET",
        currency: "XLM",
        tx_hash: "sample_payout_transaction",
        status: "claimed",
      };
    default:
      return {
        ...common,
        campaign_id: 42,
        affiliate_address: "GAFFILIATE_SAMPLE_WALLET",
        amount: 125,
        currency: "XLM",
        tx_hash: "sample_transaction",
        status: "sample",
      };
  }
}

/**
 * Starts delivery to matching destinations without requiring the caller to wait.
 * Delivery state and failures remain visible in the webhook manager.
 */
export async function dispatchWebhookEvent(
  event: WebhookEventType,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const endpoints = getRegisteredEndpoints().filter(
      (endpoint) => endpoint.isActive && endpoint.events.includes(event),
    );

    await Promise.all(
      endpoints.map(async (endpoint) => {
        try {
          const delivery = await createDeliveryRecord(endpoint, event, payload);
          await dispatchDelivery(delivery.id, endpoints);
        } catch (error) {
          console.error(`Webhook delivery failed for ${event} (${endpoint.id}):`, error);
        }
      }),
    );
  } catch (error) {
    console.error(`Could not enqueue webhook event ${event}:`, error);
  }
}

/**
 * Dispatch a test dummy payload to a specific webhook endpoint
 */
export async function dispatchTestDummyPayload(
  endpointId: string,
  eventType: WebhookEventType = "conversion.confirmed",
): Promise<WebhookDelivery | null> {
  const endpoints = getRegisteredEndpoints();
  const endpoint = endpoints.find((ep) => ep.id === endpointId);
  if (!endpoint) return null;

  const dummyPayload: Record<string, unknown> =
    eventType === "campaign.created" ||
    eventType === "conversion.created" ||
    eventType === "payout.created"
      ? getWebhookSamplePayload(eventType)
      : {
          event: eventType,
          event_id: `test_evt_${generateUUID()}`,
          timestamp: new Date().toISOString(),
          is_test_event: true,
          protocol: "StormSale Stellar Escrow Protocol",
          data: {
            sale_id: `TEST_SALE_${Math.floor(1000 + Math.random() * 9000)}`,
            campaign_address: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
            affiliate_address: "GAFFILIATE777DEMOWALLET9999STORMTESTNET1234567890",
            advertiser_address: "GADVERTISER888DEMOWALLET9999STORMTESTNET1234567890",
            amount: "250.00",
            currency: "XLM",
            stellar_tx_hash: "0x1111111111111111111111111111111111111111111111111111111111111111",
            ledger_timestamp: new Date().toISOString(),
            customer_ref: "CUST_TEST_REF_42",
            status: "CONFIRMED_ON_LEDGER",
          },
        };

  const delivery = await createDeliveryRecord(endpoint, eventType, dummyPayload, 4, true);
  return await dispatchDelivery(delivery.id);
}

/**
 * Manually trigger immediate retry of a delivery
 */
export async function retryDeliveryNow(deliveryId: string): Promise<WebhookDelivery | null> {
  clearPendingRetryTimer(deliveryId);

  const deliveries = getWebhookDeliveries();
  const delivery = deliveries.find((d) => d.id === deliveryId);
  if (!delivery) return null;

  delivery.status = "queued";
  delivery.nextRetryAt = null;
  saveWebhookDelivery(delivery);

  return await dispatchDelivery(deliveryId);
}

export { generateWebhookSecret };

/**
 * Pause/resume with durable backend revocation: the backend registration is
 * updated first; local state only changes once the backend confirms, so a
 * paused endpoint cannot keep receiving server-side dispatches.
 */
export async function toggleWebhookEndpointSynced(
  id: string,
  isActive: boolean,
): Promise<WebhookEndpoint[]> {
  const endpoint = getRegisteredEndpoints().find((ep) => ep.id === id);
  if (endpoint?.backendId) {
    await updateWebhookRegistration(endpoint.backendId, { isActive });
  }
  return toggleWebhookEndpoint(id, isActive);
}

/**
 * Delete with durable backend revocation (see toggleWebhookEndpointSynced).
 */
export async function deleteWebhookEndpointSynced(id: string): Promise<WebhookEndpoint[]> {
  const endpoint = getRegisteredEndpoints().find((ep) => ep.id === id);
  if (endpoint?.backendId) {
    await deleteWebhookRegistration(endpoint.backendId);
  }
  return deleteWebhookEndpoint(id);
}
