/**
 * Live affiliate leaderboard (#714).
 *
 * Rankings come from `${API_URL}/leaderboard`, which the backend builds from
 * indexed `("payout", "claimed")` contract events, so an affiliate's volume
 * is what they have actually claimed on-chain. Nothing here invents rows: an
 * empty response is an empty leaderboard, and errors throw.
 *
 * Response: `{ entries: [{ address, claimedVolume, payoutCount, lastClaimedAt? }] }`
 * where `claimedVolume` is in whole token units, either as a number or as a
 * stroop integer string (`"12500000000"` = 1 250 XLM) when `unit: "stroops"`.
 */

import { API_URL } from "../utils/api";
import { STELLAR_CONFIG } from "../config/stellar";
import { getStellarExpertUrl } from "./stellar/explorer";
import {
  getAffiliatePrivacy,
  getClaimedBadges,
  getMaskedPseudonym,
  maskStellarAddress,
} from "./affiliateLeaderboard";
import type {
  AffiliateRankingItem,
  LeaderboardStats,
  LeaderboardTimeframe,
} from "../types/affiliateLeaderboard";

const STROOPS = 10_000_000;
const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;

export interface LeaderboardEntry {
  address: string;
  /** Claimed payout volume, whole token units. */
  claimedVolume: number;
  payoutCount: number;
  lastClaimedAt?: string;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function toUnits(value: unknown, stroops: boolean): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return stroops ? value / STROOPS : value;
  }
  if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value)) {
    return stroops ? Number(value) / STROOPS : Number(value);
  }
  return null;
}

/** Parses one leaderboard entry; null for anything that is not a real G-address with volume. */
export function parseLeaderboardEntry(raw: unknown, stroops = false): LeaderboardEntry | null {
  const r = asRecord(raw);
  if (!r || typeof r.address !== "string" || !STELLAR_ACCOUNT.test(r.address)) return null;
  const claimedVolume = toUnits(r.claimedVolume, stroops);
  const payoutCount = Number(r.payoutCount);
  if (claimedVolume === null || !Number.isInteger(payoutCount) || payoutCount < 0) return null;
  return {
    address: r.address,
    claimedVolume,
    payoutCount,
    lastClaimedAt: typeof r.lastClaimedAt === "string" ? r.lastClaimedAt : undefined,
  };
}

/** Fetches claimed-payout rankings for a timeframe. */
export async function fetchLiveLeaderboard(
  timeframe: LeaderboardTimeframe,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<LeaderboardEntry[]> {
  const res = await fetchFn(`${API_URL}/leaderboard?timeframe=${encodeURIComponent(timeframe)}`);
  if (!res.ok) throw new Error(`Leaderboard service request failed (HTTP ${res.status}).`);
  const body = asRecord(await res.json());
  if (!body || !Array.isArray(body.entries)) {
    throw new Error("Leaderboard service returned an unexpected response.");
  }
  const stroops = body.unit === "stroops";
  return body.entries
    .map((e) => parseLeaderboardEntry(e, stroops))
    .filter((e): e is LeaderboardEntry => e !== null);
}

/** Stellar Expert account page for an affiliate on the configured network. */
export function affiliateExplorerUrl(address: string): string {
  return getStellarExpertUrl(
    "account",
    address,
    STELLAR_CONFIG.network === "PUBLIC" ? "public" : "testnet",
  );
}

/**
 * Ranks live entries by claimed volume (or payout count), applying the
 * local privacy preference and claimed badges. Volume fields all carry the
 * requested timeframe's value, so the table's timeframe column reads it.
 */
export function rankLiveLeaderboard(
  entries: LeaderboardEntry[],
  options: { search?: string; sortBy?: "sales" | "conversions" | "commission" } = {},
): { items: AffiliateRankingItem[]; stats: LeaderboardStats } {
  const sorted = [...entries].sort((a, b) =>
    options.sortBy === "conversions"
      ? b.payoutCount - a.payoutCount || b.claimedVolume - a.claimedVolume
      : b.claimedVolume - a.claimedVolume || b.payoutCount - a.payoutCount,
  );
  let items: AffiliateRankingItem[] = sorted.map((e, i) => ({
    rank: i + 1,
    address: e.address,
    maskedAddress: maskStellarAddress(e.address),
    pseudonym: getMaskedPseudonym(e.address),
    isPrivacyMasked: getAffiliatePrivacy(e.address),
    avatarSeed: e.address,
    weeklyGrossSales: e.claimedVolume,
    monthlyGrossSales: e.claimedVolume,
    allTimeGrossSales: e.claimedVolume,
    verifiedSalesCount: e.payoutCount,
    conversionRate: 0,
    commissionEarnedXlm: e.claimedVolume,
    activeCampaigns: 0,
    claimedBadges: getClaimedBadges(e.address),
    joinedAt: e.lastClaimedAt ?? "",
  }));

  const stats: LeaderboardStats = {
    totalMonthlyVolume: items.reduce((sum, i) => sum + i.monthlyGrossSales, 0),
    activeAffiliatesCount: items.length,
    totalBadgesClaimed: items.reduce((sum, i) => sum + i.claimedBadges.length, 0),
    topAffiliateMonthlyVolume: items[0]?.monthlyGrossSales ?? 0,
  };

  const q = options.search?.trim().toLowerCase();
  if (q) {
    items = items.filter(
      (i) =>
        i.address.toLowerCase().includes(q) ||
        i.pseudonym.toLowerCase().includes(q) ||
        String(i.rank) === q,
    );
  }
  return { items: items.slice(0, 50), stats };
}
