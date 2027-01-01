/**
 * Two-Tier Referral Code URL Parser & Attribution Persistence Engine (#446)
 *
 * Implements:
 * 1. Two-tier URL query parameter extraction (?ref=CODE & ?parent=PARENT) without corrupting other query params.
 * 2. Deterministic checksum validation (FNV-1a / CRC16 / Stellar address checksum) for referral and parent codes.
 * 3. Secure attribution cookie persistence (SameSite=Lax, Secure, 30-day Max-Age: 2,592,000s) and localStorage fallback.
 * 4. Self-referral prevention (user wallet matching ref or parent code/owner).
 * 5. Attribution persistence and retrieval across internal client-side page transitions within 30-day window.
 *
 * Checkout attribution (#707) additionally captures `?ref=G...&c=<campaignId>`
 * links: the affiliate must be a checksum-valid Stellar public key, the
 * campaign id must fit the contract's u32, and the touch is persisted in
 * localStorage (plus the cookie above) for a configurable window — 30 days by
 * default, overridable per call or via `VITE_REFERRAL_ATTRIBUTION_DAYS` — so
 * it survives refreshes and wallet sign-in until it expires.
 */

import { StrKey } from "@stellar/stellar-sdk";
import { isValidStellarAddress } from "./referralTree";
import { getLocalStorage } from "./storage";

export const ATTRIBUTION_COOKIE_NAME = "storm_b2c_attr";
export const ATTRIBUTION_STORAGE_KEY = "stormsale.b2c.referral.attribution";
export const ATTRIBUTION_WINDOW_DAYS = 30;
export const ATTRIBUTION_WINDOW_SECONDS = 30 * 24 * 60 * 60; // 2,592,000 seconds
export const ATTRIBUTION_WINDOW_MS = ATTRIBUTION_WINDOW_SECONDS * 1000;
export const MAX_ATTRIBUTION_WINDOW_DAYS = 365;

/**
 * Resolves the attribution window in days: an explicit override wins, then
 * the `VITE_REFERRAL_ATTRIBUTION_DAYS` build-time setting, then 30 days.
 * Non-positive or absurd values fall back to the default.
 */
export function resolveAttributionWindowDays(overrideDays?: number | null): number {
  const candidates: unknown[] = [overrideDays, import.meta.env?.VITE_REFERRAL_ATTRIBUTION_DAYS];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === "") continue;
    const days = typeof candidate === "number" ? candidate : Number(candidate);
    if (Number.isFinite(days) && days > 0 && days <= MAX_ATTRIBUTION_WINDOW_DAYS) {
      return days;
    }
  }
  return ATTRIBUTION_WINDOW_DAYS;
}

/**
 * Strict Stellar public-key check for checkout attribution (#707): a real
 * 56-character `G...` address with a valid StrKey checksum. Demo/fixture
 * prefixes accepted elsewhere are deliberately not credited here.
 */
export function isValidReferralStellarAddress(address: string | null | undefined): boolean {
  if (!address || typeof address !== "string") return false;
  try {
    return StrKey.isValidEd25519PublicKey(address.trim());
  } catch {
    return false;
  }
}

/**
 * Parses a `?c=` campaign parameter. Campaign ids are the contract's u32
 * ids, so only whole numbers in `1..4294967295` are accepted.
 */
export function parseCampaignIdParam(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 0xffffffff ? parsed : null;
}

export interface CookieOptions {
  sameSite?: "Lax" | "Strict" | "None";
  secure?: boolean;
  maxAge?: number;
  path?: string;
  domain?: string;
  expires?: Date;
}

export interface ReferralAttributionPayload {
  refCode: string;
  parentCode?: string;
  referrerAddress?: string;
  parentAddress?: string;
  campaignId?: string;
  createdAt?: number;
  expiresAt?: number;
  /** Attribution window in days; defaults to {@link ATTRIBUTION_WINDOW_DAYS}. */
  windowDays?: number;
  /** Alias for {@link ReferralAttributionPayload.windowDays}. */
  expiryDays?: number;
  sourceUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface CaptureReferralAttributionOptions {
  /** Connected wallet, when known, for self-referral prevention. */
  currentUserAddress?: string | null;
  /** Attribution window in days; defaults to the configured 30 days. */
  expiryDays?: number;
  windowDays?: number;
  now?: number;
}

export interface CheckoutAffiliateAttribution extends StoredAttributionData {
  /** Checksum-valid Stellar public key that will be credited. */
  affiliateAddress: string;
}

export interface CaptureReferralAttributionResult extends AttributionProcessResult {
  affiliateAddress: string | null;
  campaignId: number | null;
}

export interface StoredAttributionData {
  refCode: string;
  parentCode?: string;
  referrerAddress?: string;
  parentAddress?: string;
  campaignId?: string;
  createdAt: number;
  expiresAt: number;
  windowDays: number;
  sourceUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface ParsedReferralParams {
  refCode: string | null;
  parentCode: string | null;
  /** Raw `?c=` campaign parameter, when present. Kept in the clean URL. */
  campaignId: string | null;
  isRefValid: boolean;
  isParentValid: boolean;
  isValid: boolean;
  refValidationReason?: string;
  parentValidationReason?: string;
  remainingParams: Record<string, string>;
  cleanUrl: string;
  cleanPath: string;
  rawUrl: string;
  error?: string;
}

export interface SelfReferralValidationResult {
  allowed: boolean;
  isSelfReferral: boolean;
  reason?: string;
}

export interface AttributionProcessResult {
  success: boolean;
  attribution: StoredAttributionData | null;
  isNewTouch: boolean;
  isPersistentTouch: boolean;
  isExpired: boolean;
  isSelfReferralBlocked: boolean;
  cleanUrl: string;
  reason: string;
}

/**
 * Computes a deterministic 4-character hex checksum for a given string using FNV-1a.
 */
export function computeReferralChecksum(payload: string): string {
  if (!payload || typeof payload !== "string") return "";
  const normalized = payload.trim().toUpperCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) & 0xffff).toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Formats a referral code with a deterministic checksum suffix.
 * e.g. formatReferralCode("ALICE") -> "REF-ALICE-E5B2"
 */
export function formatReferralCode(base: string, prefix: string = "REF"): string {
  const cleanBase = base
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const codeBody = prefix ? `${prefix}-${cleanBase}` : cleanBase;
  const checksum = computeReferralChecksum(codeBody);
  return `${codeBody}-${checksum}`;
}

/**
 * Validates a referral code or Stellar address checksum.
 */
export function verifyReferralCodeChecksum(code: string | null | undefined): {
  isValid: boolean;
  baseCode: string;
  checksum?: string;
  isStellarAddress?: boolean;
  reason?: string;
} {
  if (!code || typeof code !== "string" || !code.trim()) {
    return { isValid: false, baseCode: "", reason: "Referral code cannot be empty." };
  }

  const trimmed = code.trim();

  // 1. Check if the code is a valid Stellar wallet address (56-char ed25519 with CRC16)
  if (isValidStellarAddress(trimmed)) {
    return {
      isValid: true,
      baseCode: trimmed,
      isStellarAddress: true,
    };
  }

  // 2. Check formatted referral code with checksum suffix: <BODY>-<CHECKSUM> or <BODY>_<CHECKSUM>
  const match = trimmed.match(/^(.*?)[-_]([A-Fa-f0-9]{4})$/);
  if (match) {
    const body = match[1];
    const extractedChecksum = match[2].toUpperCase();
    const expectedChecksum = computeReferralChecksum(body);

    if (extractedChecksum === expectedChecksum) {
      return {
        isValid: true,
        baseCode: body,
        checksum: extractedChecksum,
      };
    } else {
      return {
        isValid: false,
        baseCode: body,
        checksum: extractedChecksum,
        reason: `Invalid checksum for referral code "${trimmed}". Expected ${expectedChecksum}, got ${extractedChecksum}.`,
      };
    }
  }

  return {
    isValid: false,
    baseCode: trimmed,
    reason: `Invalid referral code format: "${trimmed}". Must be a valid Stellar public key or formatted code with a 4-char hex checksum (e.g. REF-USER-XXXX).`,
  };
}

/**
 * Parses referral query parameters (?ref=CODE and ?parent=PARENT) from a URL string
 * while preserving all other query parameters without corruption.
 */
export function parseReferralQueryParams(urlString: string): ParsedReferralParams {
  try {
    const fallbackBase = "https://stormsale.xyz";
    const isRelative = !urlString.startsWith("http://") && !urlString.startsWith("https://");
    const parsedUrl = new URL(urlString, fallbackBase);

    const ref = parsedUrl.searchParams.get("ref");
    const parent = parsedUrl.searchParams.get("parent");

    // Validate checksums
    const refValidation = ref ? verifyReferralCodeChecksum(ref) : { isValid: false, baseCode: "" };
    const parentValidation = parent
      ? verifyReferralCodeChecksum(parent)
      : { isValid: true, baseCode: "" }; // parent is optional

    const isRefValid = Boolean(ref && refValidation.isValid);
    const isParentValid = Boolean(!parent || parentValidation.isValid);
    const overallValid = Boolean(ref && isRefValid && isParentValid);

    // Extract remaining parameters without corrupting them
    const remainingParams: Record<string, string> = {};
    const cleanParams = new URLSearchParams();

    parsedUrl.searchParams.forEach((value, key) => {
      if (key !== "ref" && key !== "parent") {
        remainingParams[key] = value;
        cleanParams.append(key, value);
      }
    });

    const queryString = cleanParams.toString();
    const queryPart = queryString ? `?${queryString}` : "";
    const hashPart = parsedUrl.hash || "";

    const cleanPath = `${parsedUrl.pathname}${queryPart}${hashPart}`;
    const cleanUrl = isRelative ? cleanPath : `${parsedUrl.origin}${cleanPath}`;

    let error: string | undefined;
    if (ref && !refValidation.isValid) {
      error = refValidation.reason;
    } else if (parent && !parentValidation.isValid) {
      error = parentValidation.reason;
    }

    return {
      refCode: ref,
      parentCode: parent,
      campaignId: parsedUrl.searchParams.get("c"),
      isRefValid,
      isParentValid,
      isValid: overallValid,
      refValidationReason: refValidation.reason,
      parentValidationReason: parentValidation.reason,
      remainingParams,
      cleanUrl,
      cleanPath,
      rawUrl: urlString,
      error,
    };
  } catch (err) {
    return {
      refCode: null,
      parentCode: null,
      campaignId: null,
      isRefValid: false,
      isParentValid: false,
      isValid: false,
      remainingParams: {},
      cleanUrl: urlString,
      cleanPath: urlString,
      rawUrl: urlString,
      error: err instanceof Error ? err.message : "Malformed URL",
    };
  }
}

/**
 * Builds standard compliant Set-Cookie header string with SameSite=Lax, Secure, and 30-day expiration.
 */
export function buildAttributionCookieHeader(
  name: string,
  value: string,
  options: CookieOptions = {},
): string {
  const maxAge = options.maxAge ?? ATTRIBUTION_WINDOW_SECONDS;
  const path = options.path ?? "/";
  const sameSite = options.sameSite ?? "Lax";
  const secure = options.secure ?? true;
  const expires = options.expires ?? new Date(Date.now() + maxAge * 1000);

  let header = `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; Expires=${expires.toUTCString()}; SameSite=${sameSite}`;
  if (secure) {
    header += "; Secure";
  }
  if (options.domain) {
    header += `; Domain=${options.domain}`;
  }
  return header;
}

/**
 * Sets the attribution cookie with SameSite=Lax, Secure, and 30-day expiration.
 * Returns the exact cookie header string set.
 */
export function setAttributionCookie(
  name: string,
  value: string,
  options: CookieOptions = {},
): string {
  const cookieString = buildAttributionCookieHeader(name, value, options);
  if (typeof document !== "undefined") {
    try {
      document.cookie = cookieString;
    } catch {
      // In restricted or server environments
    }
  }
  return cookieString;
}

/**
 * Retrieves a cookie value by name from document.cookie.
 */
export function getAttributionCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const cookies = document.cookie.split(/;\s*/);
  for (const part of cookies) {
    if (part.startsWith(prefix)) {
      try {
        return decodeURIComponent(part.slice(prefix.length));
      } catch {
        return part.slice(prefix.length);
      }
    }
  }
  return null;
}

/**
 * Persists attribution payload into both secure cookies (configurable window,
 * 30 days by default, SameSite=Lax, Secure) and localStorage, so the touch
 * survives refreshes and wallet sign-in.
 */
export function storeReferralAttribution(
  payload: ReferralAttributionPayload,
): StoredAttributionData {
  const now = payload.createdAt || Date.now();
  const windowDays = resolveAttributionWindowDays(payload.windowDays ?? payload.expiryDays);
  const expiresAt = payload.expiresAt || now + windowDays * 24 * 60 * 60 * 1000;

  const storedData: StoredAttributionData = {
    refCode: payload.refCode.trim(),
    parentCode: payload.parentCode?.trim() || undefined,
    referrerAddress: payload.referrerAddress?.trim() || undefined,
    parentAddress: payload.parentAddress?.trim() || undefined,
    campaignId: payload.campaignId?.trim() || undefined,
    createdAt: now,
    expiresAt,
    windowDays,
    sourceUrl: payload.sourceUrl,
    metadata: payload.metadata,
  };

  const serialized = JSON.stringify(storedData);

  // 1. Persist to Cookie
  setAttributionCookie(ATTRIBUTION_COOKIE_NAME, serialized, {
    maxAge: Math.max(0, Math.round((expiresAt - now) / 1000)),
    sameSite: "Lax",
    secure: true,
    path: "/",
    expires: new Date(expiresAt),
  });

  // 2. Persist to localStorage
  const storage = getLocalStorage();
  try {
    storage.setItem(ATTRIBUTION_STORAGE_KEY, serialized);
  } catch (err) {
    console.warn("Failed to save referral attribution to localStorage:", err);
  }

  return storedData;
}

/**
 * Clears stored referral attribution across both localStorage and cookies.
 */
export function clearReferralAttribution(): void {
  // 1. Clear cookie (Max-Age=0, expired date)
  if (typeof document !== "undefined") {
    setAttributionCookie(ATTRIBUTION_COOKIE_NAME, "", {
      maxAge: 0,
      sameSite: "Lax",
      secure: true,
      path: "/",
      expires: new Date(0),
    });
  }

  // 2. Clear localStorage
  const storage = getLocalStorage();
  try {
    storage.removeItem(ATTRIBUTION_STORAGE_KEY);
  } catch {
    // Ignore error
  }
}

/**
 * Retrieves the currently active attribution data from localStorage or cookie fallback.
 * Automatically clears and returns null if the 30-day attribution window has expired.
 */
export function getStoredReferralAttribution(
  currentTimeMs: number = Date.now(),
): StoredAttributionData | null {
  let raw: string | null;

  // 1. Try localStorage
  const storage = getLocalStorage();
  try {
    raw = storage.getItem(ATTRIBUTION_STORAGE_KEY);
  } catch {
    raw = null;
  }

  // 2. Fallback to cookie if localStorage is empty
  if (!raw) {
    raw = getAttributionCookie(ATTRIBUTION_COOKIE_NAME);
  }

  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as StoredAttributionData;
    if (
      !parsed ||
      typeof parsed.refCode !== "string" ||
      !parsed.refCode.trim() ||
      !Number.isFinite(parsed.createdAt) ||
      !Number.isFinite(parsed.expiresAt)
    ) {
      clearReferralAttribution();
      return null;
    }

    // Check the configured expiration window (30 days by default)
    if (currentTimeMs > parsed.expiresAt) {
      clearReferralAttribution();
      return null;
    }

    return {
      ...parsed,
      windowDays:
        Number.isFinite(parsed.windowDays) && parsed.windowDays > 0
          ? parsed.windowDays
          : ATTRIBUTION_WINDOW_DAYS,
    };
  } catch {
    clearReferralAttribution();
    return null;
  }
}

/**
 * Validates against self-referrals:
 * Ensures a connected user's wallet does not match the referral code owner or parent code owner,
 * and that refCode != parentCode.
 */
export function validateSelfReferral(
  userWallet: string | null | undefined,
  refCode: string,
  parentCode?: string,
  codeOwnerMap?: Record<string, string>,
): SelfReferralValidationResult {
  if (!userWallet || typeof userWallet !== "string" || !userWallet.trim()) {
    return { allowed: true, isSelfReferral: false };
  }

  const normalizedUser = userWallet.trim().toLowerCase();
  const normalizedRef = refCode.trim().toLowerCase();
  const normalizedParent = parentCode?.trim().toLowerCase();

  // Helper to resolve wallet address from a code case-insensitively
  const resolveOwner = (code: string): string => {
    const trimmed = code.trim();
    // If the code is already a Stellar address
    if (isValidStellarAddress(trimmed)) {
      return trimmed.toLowerCase();
    }

    if (codeOwnerMap) {
      for (const [key, owner] of Object.entries(codeOwnerMap)) {
        if (key.trim().toLowerCase() === trimmed.toLowerCase()) {
          return owner.trim().toLowerCase();
        }
      }
    }

    // If the baseCode inside matches a mapped wallet (handling prefixes like REF-)
    const check = verifyReferralCodeChecksum(trimmed);
    if (check.isValid && codeOwnerMap) {
      const baseClean = check.baseCode
        .replace(/^REF[-_]/i, "")
        .trim()
        .toLowerCase();
      for (const [key, owner] of Object.entries(codeOwnerMap)) {
        const keyLower = key.trim().toLowerCase();
        if (keyLower === check.baseCode.toLowerCase() || keyLower === baseClean) {
          return owner.trim().toLowerCase();
        }
      }
    }

    return trimmed.toLowerCase();
  };

  const refOwner = resolveOwner(refCode);

  // Check 1: User wallet matches direct referral code or its owner
  if (normalizedUser === normalizedRef || normalizedUser === refOwner) {
    return {
      allowed: false,
      isSelfReferral: true,
      reason:
        "Self-referral prohibited: Connected user wallet cannot be the direct referral affiliate.",
    };
  }

  // Check 2: User wallet matches parent recruiter code or its owner
  if (normalizedParent) {
    const parentOwner = resolveOwner(normalizedParent);
    if (normalizedUser === normalizedParent || normalizedUser === parentOwner) {
      return {
        allowed: false,
        isSelfReferral: true,
        reason:
          "Self-referral prohibited: Connected user wallet cannot be the parent recruiter affiliate.",
      };
    }

    // Check 3: Ref code owner matches Parent code owner
    if (normalizedRef === normalizedParent || refOwner === parentOwner) {
      return {
        allowed: false,
        isSelfReferral: true,
        reason: "Invalid referral chain: Direct referral code cannot match parent recruiter code.",
      };
    }
  }

  return { allowed: true, isSelfReferral: false };
}

/**
 * Handles incoming URL navigation or internal client-side page transitions:
 * - If referral parameters exist: validates checksum, checks self-referral, persists attribution for 30 days.
 * - If transitioning to an internal page without query parameters: maintains and returns active attribution.
 * - If attribution expired (>30 days): clears storage and returns uncommissioned direct state.
 */
export function trackPageTransition(
  targetUrl: string,
  userWallet?: string,
  codeOwnerMap?: Record<string, string>,
  currentTimeMs: number = Date.now(),
): AttributionProcessResult {
  const parsed = parseReferralQueryParams(targetUrl);

  // Case A: New referral parameters present in incoming URL
  if (parsed.refCode) {
    if (!parsed.isValid) {
      return {
        success: false,
        attribution: null,
        isNewTouch: false,
        isPersistentTouch: false,
        isExpired: false,
        isSelfReferralBlocked: false,
        cleanUrl: parsed.cleanUrl,
        reason: parsed.error || "Invalid referral query parameters.",
      };
    }

    // Validate self-referral
    const selfRefCheck = validateSelfReferral(
      userWallet,
      parsed.refCode,
      parsed.parentCode || undefined,
      codeOwnerMap,
    );

    if (!selfRefCheck.allowed) {
      return {
        success: false,
        attribution: null,
        isNewTouch: false,
        isPersistentTouch: false,
        isExpired: false,
        isSelfReferralBlocked: true,
        cleanUrl: parsed.cleanUrl,
        reason: selfRefCheck.reason || "Self-referral blocked.",
      };
    }

    // Resolve addresses if known
    const referrerAddress =
      codeOwnerMap?.[parsed.refCode] ||
      (isValidStellarAddress(parsed.refCode) ? parsed.refCode : undefined);
    const parentAddress = parsed.parentCode
      ? codeOwnerMap?.[parsed.parentCode] ||
        (isValidStellarAddress(parsed.parentCode) ? parsed.parentCode : undefined)
      : undefined;

    // Persist new attribution with the configured window (30 days default),
    // binding it to the `?c=` campaign when that id is well-formed.
    const campaignId = parseCampaignIdParam(parsed.campaignId);
    const stored = storeReferralAttribution({
      refCode: parsed.refCode,
      parentCode: parsed.parentCode || undefined,
      referrerAddress,
      parentAddress,
      campaignId: campaignId !== null ? String(campaignId) : undefined,
      createdAt: currentTimeMs,
      sourceUrl: targetUrl,
    });

    return {
      success: true,
      attribution: stored,
      isNewTouch: true,
      isPersistentTouch: false,
      isExpired: false,
      isSelfReferralBlocked: false,
      cleanUrl: parsed.cleanUrl,
      reason: `Attribution registered successfully for ${parsed.refCode}${parsed.parentCode ? ` with parent ${parsed.parentCode}` : ""}.`,
    };
  }

  // Case B: Client-side internal navigation (no referral params in targetUrl)
  const existing = getStoredReferralAttribution(currentTimeMs);

  if (!existing) {
    return {
      success: false,
      attribution: null,
      isNewTouch: false,
      isPersistentTouch: false,
      isExpired: false,
      isSelfReferralBlocked: false,
      cleanUrl: targetUrl,
      reason: "No active referral attribution for session.",
    };
  }

  // Check if connected wallet conflicts with existing attribution
  if (userWallet) {
    const selfCheck = validateSelfReferral(
      userWallet,
      existing.refCode,
      existing.parentCode,
      codeOwnerMap,
    );
    if (!selfCheck.allowed) {
      clearReferralAttribution();
      return {
        success: false,
        attribution: null,
        isNewTouch: false,
        isPersistentTouch: false,
        isExpired: false,
        isSelfReferralBlocked: true,
        cleanUrl: targetUrl,
        reason: selfCheck.reason || "Self-referral invalidated existing attribution.",
      };
    }
  }

  return {
    success: true,
    attribution: existing,
    isNewTouch: false,
    isPersistentTouch: true,
    isExpired: false,
    isSelfReferralBlocked: false,
    cleanUrl: targetUrl,
    reason: `Attribution persisted across client navigation from initial source (${existing.refCode}).`,
  };
}

/**
 * Strips referral parameters from the current browser URL using history.replaceState
 * without reloading the page or corrupting other query parameters.
 */
export function cleanReferralParamsFromCurrentUrl(): string | null {
  if (typeof window === "undefined" || !window.location) return null;
  const currentUrl = window.location.href;
  const parsed = parseReferralQueryParams(currentUrl);

  if (parsed.refCode && window.history && typeof window.history.replaceState === "function") {
    window.history.replaceState({}, document.title, parsed.cleanPath);
    return parsed.cleanUrl;
  }

  return null;
}

/**
 * Returns the affiliate address a stored attribution would credit at
 * checkout, or null when it does not name a checksum-valid Stellar public
 * key (e.g. legacy referral codes that were never resolved to a wallet).
 */
export function resolveAttributionAffiliateAddress(
  attribution: StoredAttributionData | null | undefined,
): string | null {
  if (!attribution) return null;
  const candidate = attribution.referrerAddress?.trim() || attribution.refCode?.trim();
  return candidate && isValidReferralStellarAddress(candidate) ? candidate : null;
}

/**
 * Reads the attribution that should be credited for a checkout (#707).
 *
 * Returns null when there is no live touch, the touch names no valid Stellar
 * affiliate, it was captured for a different campaign, or the connected
 * wallet is the affiliate themselves (self-referral: the stored touch is
 * cleared so it cannot be credited after a later sign-in either).
 */
export function getCheckoutAffiliateAttribution(
  options: {
    campaignId?: string | number | null;
    currentUserAddress?: string | null;
    now?: number;
  } = {},
): CheckoutAffiliateAttribution | null {
  const stored = getStoredReferralAttribution(options.now ?? Date.now());
  const affiliateAddress = resolveAttributionAffiliateAddress(stored);
  if (!stored || !affiliateAddress) return null;

  const requestedCampaignId = parseCampaignIdParam(options.campaignId);
  const storedCampaignId = parseCampaignIdParam(stored.campaignId);
  if (
    requestedCampaignId !== null &&
    storedCampaignId !== null &&
    requestedCampaignId !== storedCampaignId
  ) {
    return null;
  }

  const currentUser = options.currentUserAddress?.trim();
  if (currentUser && currentUser.toLowerCase() === affiliateAddress.toLowerCase()) {
    clearReferralAttribution();
    return null;
  }

  return { ...stored, affiliateAddress };
}

/**
 * Captures a checkout referral touch from a landing URL (#707).
 *
 * `?ref=` must be a checksum-valid Stellar public key (`G...`) and `?c=`,
 * when present, a valid campaign id; anything else is ignored without
 * disturbing an earlier valid touch. A valid touch is persisted to
 * localStorage (and the attribution cookie) for the configured window —
 * 30 days by default — so it survives refresh and wallet sign-in. When the
 * URL carries no referral, the stored touch is re-validated against the
 * connected wallet instead, which is how sign-in enforces self-referral
 * prevention on a touch captured while signed out.
 */
export function captureReferralAttributionFromUrl(
  urlString: string,
  options: CaptureReferralAttributionOptions = {},
): CaptureReferralAttributionResult {
  const now = options.now ?? Date.now();
  const currentUser = options.currentUserAddress?.trim() || undefined;
  const parsed = parseReferralQueryParams(urlString);
  const ignored = (
    reason: string,
    isSelfReferralBlocked = false,
  ): CaptureReferralAttributionResult => {
    const existing = getStoredReferralAttribution(now);
    return {
      success: false,
      attribution: existing,
      affiliateAddress: resolveAttributionAffiliateAddress(existing),
      campaignId: parseCampaignIdParam(existing?.campaignId),
      isNewTouch: false,
      isPersistentTouch: Boolean(existing),
      isExpired: false,
      isSelfReferralBlocked,
      cleanUrl: parsed.cleanUrl,
      reason,
    };
  };

  if (!parsed.refCode) {
    const checkout = getCheckoutAffiliateAttribution({
      campaignId: parsed.campaignId,
      currentUserAddress: currentUser,
      now,
    });
    return {
      success: Boolean(checkout),
      attribution: checkout,
      affiliateAddress: checkout?.affiliateAddress ?? null,
      campaignId: parseCampaignIdParam(checkout?.campaignId ?? parsed.campaignId),
      isNewTouch: false,
      isPersistentTouch: Boolean(checkout),
      isExpired: false,
      isSelfReferralBlocked: false,
      cleanUrl: parsed.cleanUrl,
      reason: checkout
        ? `Attribution persisted for ${checkout.affiliateAddress}.`
        : "No active referral attribution for session.",
    };
  }

  const affiliateAddress = parsed.refCode.trim();
  if (!isValidReferralStellarAddress(affiliateAddress)) {
    return ignored("Invalid referral address ignored: ref must be a valid Stellar public key.");
  }

  const campaignId = parseCampaignIdParam(parsed.campaignId);
  if (parsed.campaignId !== null && campaignId === null) {
    return ignored("Invalid campaign id ignored: c must be a whole-number campaign id.");
  }

  if (currentUser && currentUser.toLowerCase() === affiliateAddress.toLowerCase()) {
    const existing = getStoredReferralAttribution(now);
    if (
      resolveAttributionAffiliateAddress(existing)?.toLowerCase() === affiliateAddress.toLowerCase()
    ) {
      clearReferralAttribution();
    }
    return ignored(
      "Self-referral prohibited: Connected user wallet cannot be the direct referral affiliate.",
      true,
    );
  }

  const stored = storeReferralAttribution({
    refCode: affiliateAddress,
    referrerAddress: affiliateAddress,
    campaignId: campaignId !== null ? String(campaignId) : undefined,
    createdAt: now,
    windowDays: options.windowDays ?? options.expiryDays,
    sourceUrl: urlString,
  });

  return {
    success: true,
    attribution: stored,
    affiliateAddress,
    campaignId,
    isNewTouch: true,
    isPersistentTouch: false,
    isExpired: false,
    isSelfReferralBlocked: false,
    cleanUrl: parsed.cleanUrl,
    reason: `Attribution registered successfully for ${affiliateAddress}${
      campaignId !== null ? ` on campaign #${campaignId}` : ""
    }.`,
  };
}
