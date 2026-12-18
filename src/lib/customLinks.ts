/**
 * src/lib/customLinks.ts
 *
 * Custom short-link client library.
 *
 * Storage strategy:
 *  - Shared Upstash Redis via same-origin Vercel Serverless Functions
 *    (/api/custom-links/*) is the ONLY authoritative store — globally
 *    persistent, cross-device, server-enforced unique slugs.
 *  - An in-memory session cache is populated from API responses for
 *    synchronous read helpers. It is never a fallback: when the live API
 *    fails (network error, 5xx, or a 503 REDIS_NOT_CONFIGURED), the async
 *    functions throw a CustomLinksApiError carrying the server's message
 *    and configuration guidance instead of silently serving cached data.
 *
 * NOTE: window.localStorage is NOT used anywhere in this module.
 */
import type {
  CustomShortLink,
  SlugAvailabilityResult,
  CreateShortLinkInput,
  ShortLinkRedirectResult,
} from "../types/affiliateLink";
import { isValidStellarAddress } from "./stellar";
import { routeTrafficToVariant } from "../utils/abTesting";
import { sanitizeRedirectUrl } from "./redirectSanitizer";

export const STORMSALE_SHORT_DOMAIN = "stormsale.xyz";

// ---------------------------------------------------------------------------
// API endpoints (same-origin; the serverless functions ship with the app)
// ---------------------------------------------------------------------------
export const CUSTOM_LINKS_API = {
  register: () => `/api/custom-links/register`,
  availability: (slug: string) => `/api/custom-links/availability?slug=${encodeURIComponent(slug)}`,
  resolve: (slug: string) => `/api/custom-links/resolve?slug=${encodeURIComponent(slug)}`,
  list: (wallet: string) => `/api/custom-links/list?wallet=${encodeURIComponent(wallet)}`,
  delete: (slug: string, wallet: string) =>
    `/api/custom-links/delete?slug=${encodeURIComponent(slug)}&wallet=${encodeURIComponent(wallet)}`,
} as const;

/**
 * Error thrown when the live custom-links API cannot serve a request.
 * Carries the HTTP status (0 for a network failure) and, for the server's
 * 503 REDIS_NOT_CONFIGURED response, the machine-readable code, the missing
 * environment variable names, and the setup guidance so the UI can show
 * exactly what to configure instead of a generic failure.
 */
export class CustomLinksApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly missingEnvVars?: string[];
  readonly guidance?: string;

  constructor(
    message: string,
    options: {
      status: number;
      code?: string;
      missingEnvVars?: string[];
      guidance?: string;
      cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "CustomLinksApiError";
    this.status = options.status;
    this.code = options.code;
    this.missingEnvVars = options.missingEnvVars;
    this.guidance = options.guidance;
  }

  /** True when the server reported its Redis store is not configured. */
  get isConfigError(): boolean {
    return this.code === "REDIS_NOT_CONFIGURED";
  }
}

/** Builds a CustomLinksApiError from a non-2xx API response body. */
async function apiErrorFromResponse(res: Response, fallback: string): Promise<CustomLinksApiError> {
  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    code?: unknown;
    missingEnvVars?: unknown;
    guidance?: unknown;
  };
  const serverMessage = typeof data.error === "string" && data.error ? data.error : null;
  const guidance = typeof data.guidance === "string" && data.guidance ? data.guidance : undefined;
  const message = serverMessage
    ? guidance && !serverMessage.includes(guidance)
      ? `${serverMessage} ${guidance}`
      : serverMessage
    : `${fallback}: ${res.status} ${res.statusText}`.trim();
  return new CustomLinksApiError(message, {
    status: res.status,
    code: typeof data.code === "string" ? data.code : undefined,
    missingEnvVars: Array.isArray(data.missingEnvVars)
      ? data.missingEnvVars.filter((v): v is string => typeof v === "string")
      : undefined,
    guidance,
  });
}

/** fetch() wrapper: network failures become a typed error, never a fallback. */
async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err: unknown) {
    throw new CustomLinksApiError(
      "Could not reach the short-link service. Check your connection and try again.",
      { status: 0, cause: err },
    );
  }
}

// ---------------------------------------------------------------------------
// Reserved slugs / constants
// ---------------------------------------------------------------------------
export const RESERVED_SLUGS = new Set([
  "c",
  "api",
  "dashboard",
  "affiliate",
  "advertiser",
  "auditor",
  "auth",
  "login",
  "register",
  "admin",
  "settings",
  "terms",
  "privacy",
  "help",
  "support",
  "explore",
  "webhook",
  "contracts",
]);

// ---------------------------------------------------------------------------
// Crypto helpers
// ---------------------------------------------------------------------------

/** Generate a deterministic SHA-256 fingerprint for a Stellar wallet address. */
export async function computeWalletFingerprint(walletAddress: string): Promise<string> {
  const bytes = new TextEncoder().encode(walletAddress.trim());
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  return `wf_${hex}`;
}

// ---------------------------------------------------------------------------
// Slug utilities
// ---------------------------------------------------------------------------

/**
 * Normalizes a raw user input slug:
 * - Trims whitespace
 * - Converts to lowercase
 * - Replaces spaces and underscores with single hyphen
 * - Removes disallowed characters
 */
export function normalizeSlug(rawSlug: string): string {
  if (!rawSlug) return "";
  return rawSlug
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Validates the format of an alphanumeric slug */
export function validateSlugFormat(slug: string): { valid: boolean; reason?: string } {
  if (!slug || slug.trim().length === 0) {
    return { valid: false, reason: "Slug cannot be empty." };
  }

  const normalized = normalizeSlug(slug);

  if (normalized.length < 3) {
    return { valid: false, reason: "Slug must be at least 3 characters long." };
  }
  if (normalized.length > 50) {
    return { valid: false, reason: "Slug cannot exceed 50 characters." };
  }

  const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  if (!slugRegex.test(normalized)) {
    return {
      valid: false,
      reason: "Slug must contain only alphanumeric characters separated by single hyphens.",
    };
  }

  if (RESERVED_SLUGS.has(normalized)) {
    return {
      valid: false,
      reason: `'${normalized}' is a reserved protocol route and cannot be used as a custom slug.`,
    };
  }

  return { valid: true };
}

// ---------------------------------------------------------------------------
// In-memory session cache (NOT the authoritative store — that is Redis via API)
// ---------------------------------------------------------------------------

/** Per-page session cache populated from API responses */
let inMemoryLinks: CustomShortLink[] | null = null;

/** Resets the session cache (for test isolation) */
export function resetCustomLinksStore(): void {
  inMemoryLinks = null;
}

/**
 * Returns the current in-memory session cache.
 * This reflects only the links fetched during this page session.
 * For globally accurate listings, call fetchAllCustomLinks() first.
 */
export function getAllCustomLinks(): CustomShortLink[] {
  return inMemoryLinks ?? [];
}

/** Updates the in-memory session cache */
export function saveCustomLinks(links: CustomShortLink[]): void {
  inMemoryLinks = links;
}

/**
 * Synchronous lookup of a slug from the in-memory session cache.
 * Returns null if the link hasn't been fetched yet; call fetchCustomLinkBySlug()
 * for a definitive network-backed lookup.
 */
export function getCustomLinkBySlug(slug: string): CustomShortLink | null {
  const normalized = normalizeSlug(slug);
  if (!normalized) return null;
  return (inMemoryLinks ?? []).find((l) => l.slug.toLowerCase() === normalized) ?? null;
}

// ---------------------------------------------------------------------------
// Shared-store API functions (use these for authoritative operations)
// ---------------------------------------------------------------------------

/**
 * Fetches all custom short-links for an affiliate wallet from the shared store.
 * Populates the in-memory session cache.
 */
export async function fetchAllCustomLinks(affiliateWallet: string): Promise<CustomShortLink[]> {
  const res = await apiFetch(CUSTOM_LINKS_API.list(affiliateWallet));
  if (!res.ok) {
    throw await apiErrorFromResponse(res, "Failed to fetch custom links");
  }
  const links: CustomShortLink[] = await res.json();
  if (!Array.isArray(links)) {
    throw new CustomLinksApiError("Short-link service returned an unexpected response.", {
      status: res.status,
    });
  }
  inMemoryLinks = links;
  return links;
}

/**
 * Resolves a slug from the shared store and increments its global click counter.
 * Populates the in-memory session cache entry for this slug.
 */
export async function fetchCustomLinkBySlug(slug: string): Promise<CustomShortLink | null> {
  const normalized = normalizeSlug(slug);
  if (!normalized) return null;

  // Always resolve against the live store: the server increments the click
  // counter on every resolve, so serving a cached copy would lose the click.
  // Failures propagate — there is deliberately no cache fallback.
  const res = await apiFetch(CUSTOM_LINKS_API.resolve(normalized));
  if (res.status === 404) return null;
  if (!res.ok) {
    throw await apiErrorFromResponse(res, `Failed to resolve slug '${normalized}'`);
  }

  const link: CustomShortLink = await res.json();

  // Update session cache
  if (inMemoryLinks === null) {
    inMemoryLinks = [link];
  } else {
    const idx = inMemoryLinks.findIndex((l) => l.slug === link.slug);
    if (idx >= 0) {
      inMemoryLinks[idx] = link;
    } else {
      inMemoryLinks.unshift(link);
    }
  }

  return link;
}

/**
 * Checks format validity of a slug client-side, then queries the shared store
 * to determine real-time availability.
 */
export async function checkSlugAvailabilityRemote(
  rawSlug: string,
): Promise<SlugAvailabilityResult> {
  const normalizedSlug = normalizeSlug(rawSlug);

  const formatValidation = validateSlugFormat(rawSlug);
  if (!formatValidation.valid) {
    return { slug: rawSlug, normalizedSlug, isAvailable: false, reason: formatValidation.reason };
  }

  // Authoritative check against the shared store. API/configuration failures
  // throw a CustomLinksApiError (with setup guidance for a 503
  // REDIS_NOT_CONFIGURED) so callers can distinguish "could not verify" from
  // "slug taken" instead of silently guessing from the local cache.
  const res = await apiFetch(CUSTOM_LINKS_API.availability(normalizedSlug));
  if (!res.ok) {
    throw await apiErrorFromResponse(res, "Could not verify slug availability");
  }
  const data = (await res.json().catch(() => ({}))) as { available?: unknown };
  if (typeof data.available !== "boolean") {
    throw new CustomLinksApiError("Short-link service returned an unexpected response.", {
      status: res.status,
    });
  }
  if (data.available) {
    return { slug: rawSlug, normalizedSlug, isAvailable: true };
  }
  return {
    slug: rawSlug,
    normalizedSlug,
    isAvailable: false,
    reason: `Slug '${normalizedSlug}' is already registered by another affiliate.`,
  };
}

/**
 * Synchronous format-only availability check (does NOT query the shared store).
 * Use checkSlugAvailabilityRemote() for authoritative uniqueness checking.
 */
export function checkSlugAvailability(rawSlug: string): SlugAvailabilityResult {
  const normalizedSlug = normalizeSlug(rawSlug);
  const formatValidation = validateSlugFormat(rawSlug);
  if (!formatValidation.valid) {
    return { slug: rawSlug, normalizedSlug, isAvailable: false, reason: formatValidation.reason };
  }

  const existing = getCustomLinkBySlug(normalizedSlug);
  if (existing) {
    return {
      slug: rawSlug,
      normalizedSlug,
      isAvailable: false,
      reason: `Slug '${normalizedSlug}' is already registered by another affiliate.`,
    };
  }

  return { slug: rawSlug, normalizedSlug, isAvailable: true };
}

/** Generate a short link URL string */
export function getShortLinkUrl(slug: string, baseUrl?: string): string {
  const normalized = normalizeSlug(slug);
  if (baseUrl) {
    return `${baseUrl.replace(/\/+$/, "")}/c/${normalized}`;
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/c/${normalized}`;
  }
  return `https://${STORMSALE_SHORT_DOMAIN}/c/${normalized}`;
}

// ---------------------------------------------------------------------------
// Create / Delete  (go directly to shared store)
// ---------------------------------------------------------------------------

/**
 * Creates a new custom short link in the shared store.
 * The server enforces slug uniqueness atomically — concurrent registrations
 * of the same slug from any client are safely rejected with a 409 response.
 */
export async function createCustomShortLink(input: CreateShortLinkInput): Promise<CustomShortLink> {
  const normalized = normalizeSlug(input.slug);

  // 1. Client-side format validation (fast path before network call)
  const formatCheck = validateSlugFormat(normalized);
  if (!formatCheck.valid) {
    throw new Error(formatCheck.reason ?? "Invalid slug format.");
  }

  // 2. Wallet validation
  if (!input.affiliateWallet || !isValidStellarAddress(input.affiliateWallet)) {
    throw new Error(
      "Invalid cryptographic wallet identifier. Must be a valid Stellar public key (G...) or contract address (C...).",
    );
  }

  // 3. Destination URL validation
  if (!input.destinationUrl?.trim()) {
    throw new Error("Merchant destination URL is required.");
  }

  let formattedDestination = input.destinationUrl.trim();
  if (!formattedDestination.startsWith("http://") && !formattedDestination.startsWith("https://")) {
    formattedDestination = `https://${formattedDestination}`;
  }

  try {
    const parsed = new URL(formattedDestination);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Invalid destination URL format.");
    }
  } catch {
    throw new Error("Invalid destination URL format.");
  }

  const walletFingerprint = await computeWalletFingerprint(input.affiliateWallet);

  const trackingParams: Record<string, string> = {
    ref: input.affiliateWallet,
    campaign: input.campaignId,
    utm_source: "stormsale",
    utm_medium: "affiliate",
    utm_campaign: input.customUtmCampaign ?? normalized,
    ...(input.extraTrackingParams ?? {}),
  };

  const payload = {
    slug: normalized,
    affiliateWallet: input.affiliateWallet,
    walletFingerprint,
    campaignId: input.campaignId,
    campaignName: input.campaignName ?? `Campaign #${input.campaignId}`,
    destinationUrl: formattedDestination,
    trackingParams,
  };

  // 4. POST to shared store — server enforces uniqueness via Redis SET NX.
  // Failures (including 503 REDIS_NOT_CONFIGURED with setup guidance)
  // propagate as CustomLinksApiError; no local/session link is fabricated.
  const res = await apiFetch(CUSTOM_LINKS_API.register(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw await apiErrorFromResponse(
      res,
      res.status === 409
        ? `Slug '${normalized}' is already registered by another affiliate.`
        : "Registration failed",
    );
  }

  const newLink: CustomShortLink = await res.json();

  // Update session cache
  if (inMemoryLinks === null) {
    inMemoryLinks = [newLink];
  } else {
    inMemoryLinks.unshift(newLink);
  }

  return newLink;
}

/**
 * Deletes a custom short link from the shared store.
 * Only the owning affiliate wallet can delete its own slugs.
 */
export async function deleteCustomShortLink(
  slugOrId: string,
  affiliateWallet?: string,
): Promise<boolean> {
  // Resolve slug from session cache if an ID was passed
  let slug = slugOrId;
  const cached = (inMemoryLinks ?? []).find((l) => l.id === slugOrId || l.slug === slugOrId);
  if (cached) {
    slug = cached.slug;
  }
  const wallet = affiliateWallet || cached?.affiliateWallet;

  if (!wallet) {
    throw new Error("Connect the owning wallet to delete this link.");
  }

  const res = await apiFetch(CUSTOM_LINKS_API.delete(slug, wallet), {
    method: "DELETE",
  });

  if (res.status === 404) return false;
  if (!res.ok) {
    throw await apiErrorFromResponse(res, "Deletion failed");
  }

  // Update session cache only on successful 2xx response
  if (inMemoryLinks) {
    const prevLen = inMemoryLinks.length;
    inMemoryLinks = inMemoryLinks.filter((l) => l.slug !== slug && l.id !== slugOrId);
    return inMemoryLinks.length < prevLen;
  }

  return true;
}

// ---------------------------------------------------------------------------
// URL building & tracking helpers (pure / synchronous)
// ---------------------------------------------------------------------------

function parseHttpDestination(destinationUrl: string): URL | null {
  try {
    const check = sanitizeRedirectUrl(destinationUrl);
    if (!check.isValid || !check.sanitizedUrl) return null;
    return new URL(check.sanitizedUrl);
  } catch {
    return null;
  }
}

export function isHttpDestination(destinationUrl: string): boolean {
  return sanitizeRedirectUrl(destinationUrl).isValid;
}

/**
 * Builds the final destination URL preserving all affiliate tracking parameters
 * and inbound query parameters. Core attribution parameters (ref, campaign,
 * storm_slug, storm_fp) cannot be overridden by inbound visitor query strings.
 */
export function buildDestinationRedirectUrl(
  link: CustomShortLink,
  inboundQuery?: string | URLSearchParams,
): string {
  let destination = link.destinationUrl;
  if (link.landingVariants && link.landingVariants.length > 0) {
    const seed = link.affiliateWallet || link.walletFingerprint || link.slug;
    const variant = routeTrafficToVariant(link.landingVariants, seed);
    if (variant && variant.url) {
      destination = variant.url;
    }
  }

  const url = parseHttpDestination(destination);
  if (!url) {
    throw new Error("Merchant destination must use HTTP or HTTPS.");
  }

  // 1. Attach configured affiliate tracking params
  Object.entries(link.trackingParams).forEach(([key, val]) => {
    url.searchParams.set(key, val);
  });

  // 2. Ensure core attribution is explicitly set (cannot be overridden)
  url.searchParams.set("ref", link.affiliateWallet);
  url.searchParams.set("campaign", link.campaignId);
  url.searchParams.set("storm_slug", link.slug);
  url.searchParams.set("storm_fp", link.walletFingerprint);

  // 3. Preserve inbound visitor parameters — protected params are skipped
  if (inboundQuery) {
    const PROTECTED_PARAMS = new Set(["ref", "campaign", "storm_slug", "storm_fp"]);
    const inboundParams =
      typeof inboundQuery === "string"
        ? new URLSearchParams(inboundQuery.startsWith("?") ? inboundQuery.slice(1) : inboundQuery)
        : inboundQuery;

    inboundParams.forEach((value, key) => {
      if (!PROTECTED_PARAMS.has(key)) {
        url.searchParams.set(key, value);
      }
    });
  }

  return url.toString();
}

/** Generate standard HTTP tracking header metadata for merchant attribution */
export function buildTrackingHeaders(link: CustomShortLink): Record<string, string> {
  return {
    "X-StormSale-Affiliate": link.affiliateWallet,
    "X-StormSale-Wallet-Fingerprint": link.walletFingerprint,
    "X-StormSale-Campaign": link.campaignId,
    "X-StormSale-Slug": link.slug,
    "X-StormSale-Redirect-Timestamp": new Date().toISOString(),
    "X-StormSale-Protocol-Version": "1.0",
  };
}

/**
 * Records a click on a short link in the session cache.
 * The authoritative click count is incremented server-side by fetchCustomLinkBySlug().
 */
export function recordShortLinkClick(slug: string): void {
  const normalized = normalizeSlug(slug);
  if (!inMemoryLinks) return;
  const linkIndex = inMemoryLinks.findIndex((l) => l.slug.toLowerCase() === normalized);
  if (linkIndex !== -1) {
    inMemoryLinks[linkIndex].clickCount = (inMemoryLinks[linkIndex].clickCount || 0) + 1;
    inMemoryLinks[linkIndex].lastClickedAt = new Date().toISOString();
  }
}

/**
 * Synchronous resolve from session cache only.
 * Use resolveShortLinkRedirectAsync() for authoritative cross-device resolution.
 */
export function resolveShortLinkRedirect(
  slug: string,
  inboundQuery?: string | URLSearchParams,
): ShortLinkRedirectResult | null {
  const link = getCustomLinkBySlug(slug);
  if (!link || !parseHttpDestination(link.destinationUrl)) return null;

  recordShortLinkClick(slug);

  const targetUrl = buildDestinationRedirectUrl(link, inboundQuery);
  const trackingHeaders = buildTrackingHeaders(link);

  return {
    slug: link.slug,
    targetUrl,
    affiliateWallet: link.affiliateWallet,
    walletFingerprint: link.walletFingerprint,
    campaignId: link.campaignId,
    trackingHeaders,
    trackingParams: link.trackingParams,
    clickCount: link.clickCount,
  };
}

/**
 * Asynchronous resolve that queries the shared store for authoritative cross-device
 * resolution. Increments the global click counter server-side.
 */
export async function resolveShortLinkRedirectAsync(
  slug: string,
  inboundQuery?: string | URLSearchParams,
): Promise<ShortLinkRedirectResult | null> {
  const link = await fetchCustomLinkBySlug(slug);
  if (!link || !parseHttpDestination(link.destinationUrl)) return null;

  const targetUrl = buildDestinationRedirectUrl(link, inboundQuery);
  const trackingHeaders = buildTrackingHeaders(link);

  return {
    slug: link.slug,
    targetUrl,
    affiliateWallet: link.affiliateWallet,
    walletFingerprint: link.walletFingerprint,
    campaignId: link.campaignId,
    trackingHeaders,
    trackingParams: link.trackingParams,
    clickCount: link.clickCount,
  };
}

/** Dispatches tracking beacon for the redirect event */
export function dispatchTrackingBeacon(result: ShortLinkRedirectResult): void {
  if (typeof window === "undefined") return;

  const payload = {
    event: "affiliate.shortlink.redirect",
    slug: result.slug,
    affiliateWallet: result.affiliateWallet,
    walletFingerprint: result.walletFingerprint,
    campaignId: result.campaignId,
    targetUrl: result.targetUrl,
    timestamp: new Date().toISOString(),
  };

  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
      navigator.sendBeacon("/api/tracking/click", blob);
    }
  } catch {
    // Non-blocking beacon attempt
  }
}
