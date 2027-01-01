/**
 * Bookmarkable campaign watchlists & escrow-deposit alerts (Issue #173).
 *
 * Watchlists are persisted locally per user profile (wallet address, or a
 * shared "local-profile" bucket before sign-in) and mirrored into the user
 * profile record. A `deposit_escrow` Soroban event updates the watched
 * campaign's escrow reserve and returns a browser-notification payload.
 */

import type { SorobanStreamEvent } from "./sorobanEvents";

export interface WatchlistStorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type WatchlistCampaignStatus = "active" | "paused" | "ended";

export interface WatchlistCampaign {
  id: string;
  name: string;
  advertiser: string;
  category: string;
  asset: string;
  commissionRate: string;
  clearingPeriod: string;
  totalPool: string;
  contractAddress: string;
  description: string;
  status: WatchlistCampaignStatus;
  escrowReserve: number;
  escrowAsset: string;
  addedAt: number;
  escrowUpdatedAt: number;
}

export interface WatchlistCampaignInput {
  id: string;
  name: string;
  advertiser?: string;
  category?: string;
  asset?: string;
  commissionRate?: string;
  clearingPeriod?: string;
  totalPool?: string;
  contractAddress?: string;
  description?: string;
  status?: WatchlistCampaignStatus;
  escrowReserve?: number;
  escrowAsset?: string;
}

export interface DepositEscrowEvent {
  campaignId: string;
  contractId?: string;
  amount: number;
  asset: string;
  timestamp: number;
  txHash?: string;
  ledger?: number;
}

export interface WatchlistDepositNotification {
  title: string;
  body: string;
  tag: string;
  campaignId: string;
  escrowReserve: number;
  asset: string;
}

export interface WatchlistDepositResult {
  campaign: WatchlistCampaign;
  deposit: DepositEscrowEvent;
  notification: WatchlistDepositNotification;
}

export interface WatchlistProfileRecord {
  profileKey: string;
  watchedCampaignIds: string[];
  updatedAt: number;
}

export const WATCHLIST_STORAGE_KEY = "stormsale_campaign_watchlists_v1";
export const USER_PROFILE_STORAGE_KEY = "stormsale_user_profiles_v1";
export const WATCHLIST_UPDATE_EVENT = "stormsale:watchlist-updated";

const resolveStorage = (storage?: WatchlistStorageBackend): WatchlistStorageBackend => {
  if (storage) return storage;
  if (typeof localStorage !== "undefined") return localStorage;
  return { getItem: () => null, setItem: () => {} };
};

export function getWatchlistProfileKey(userAddress?: string | null): string {
  const normalized = userAddress?.trim().toLowerCase();
  return normalized ? `user:${normalized}` : "local-profile";
}

export function parseEscrowAmount(value: string | number | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
  if (typeof value !== "string") return 0;
  const parsed = parseFloat(value.replace(/,/g, "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function extractAssetCode(value: string | undefined, fallback = "XLM"): string {
  if (!value) return fallback;
  const match = value.match(/\b(XLM|USDC|EURC)\b/i);
  return match ? match[1].toUpperCase() : fallback;
}

function readMap(storage?: WatchlistStorageBackend): Record<string, WatchlistCampaign[]> {
  try {
    const raw = resolveStorage(storage).getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const map: Record<string, WatchlistCampaign[]> = {};
    for (const [key, entries] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue;
      map[key] = entries
        .filter(
          (entry): entry is WatchlistCampaign =>
            Boolean(entry) &&
            typeof entry === "object" &&
            typeof (entry as WatchlistCampaign).id === "string" &&
            typeof (entry as WatchlistCampaign).name === "string",
        )
        .map((entry) => ({
          ...entry,
          status:
            entry.status === "paused" || entry.status === "ended" ? entry.status : "active",
          escrowReserve: Number.isFinite(entry.escrowReserve) ? entry.escrowReserve : 0,
          escrowAsset: entry.escrowAsset || entry.asset || "XLM",
          addedAt: Number.isFinite(entry.addedAt) ? entry.addedAt : Date.now(),
          escrowUpdatedAt: Number.isFinite(entry.escrowUpdatedAt)
            ? entry.escrowUpdatedAt
            : Number.isFinite(entry.addedAt)
              ? entry.addedAt
              : Date.now(),
        }));
    }
    return map;
  } catch {
    return {};
  }
}

function readProfileMap(
  storage?: WatchlistStorageBackend,
): Record<string, WatchlistProfileRecord> {
  try {
    const raw = resolveStorage(storage).getItem(USER_PROFILE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, WatchlistProfileRecord>;
  } catch {
    return {};
  }
}

function emitWatchlistUpdated(profileKey: string): void {
  if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(WATCHLIST_UPDATE_EVENT, { detail: { profileKey } }),
    );
  }
}

export function loadWatchlist(
  profileKey: string,
  storage?: WatchlistStorageBackend,
): WatchlistCampaign[] {
  const entries = readMap(storage)[profileKey] ?? [];
  return entries.slice().sort((a, b) => b.addedAt - a.addedAt);
}

export function loadUserProfileRecord(
  profileKey: string,
  storage?: WatchlistStorageBackend,
): WatchlistProfileRecord | null {
  return readProfileMap(storage)[profileKey] ?? null;
}

export function saveWatchlist(
  profileKey: string,
  campaigns: WatchlistCampaign[],
  storage?: WatchlistStorageBackend,
): void {
  const store = resolveStorage(storage);
  const map = readMap(store);
  const deduped: WatchlistCampaign[] = [];
  const seen = new Set<string>();
  for (const campaign of Array.isArray(campaigns) ? campaigns : []) {
    if (!campaign || seen.has(campaign.id)) continue;
    seen.add(campaign.id);
    deduped.push(campaign);
  }
  map[profileKey] = deduped;

  try {
    store.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(map));
  } catch (err) {
    console.warn("[watchlist] Could not persist watchlist:", err);
  }

  // Mirror the bookmarked ids into the local user profile record.
  const profiles = readProfileMap(store);
  profiles[profileKey] = {
    profileKey,
    watchedCampaignIds: deduped.map((campaign) => campaign.id),
    updatedAt: Date.now(),
  };
  try {
    store.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(profiles));
  } catch (err) {
    console.warn("[watchlist] Could not persist profile watchlist:", err);
  }

  emitWatchlistUpdated(profileKey);
}

export function isCampaignWatched(
  profileKey: string,
  campaignId: string,
  storage?: WatchlistStorageBackend,
): boolean {
  return loadWatchlist(profileKey, storage).some((campaign) => campaign.id === campaignId);
}

export function toWatchlistCampaign(
  input: WatchlistCampaignInput,
  existing?: WatchlistCampaign,
): WatchlistCampaign {
  const asset =
    input.asset?.toUpperCase() ||
    extractAssetCode(input.totalPool, existing?.asset || "XLM");
  const escrowReserve =
    input.escrowReserve !== undefined
      ? Math.max(0, Number(input.escrowReserve) || 0)
      : existing?.escrowReserve ?? parseEscrowAmount(input.totalPool);
  const now = Date.now();

  return {
    id: String(input.id),
    name: input.name || existing?.name || `Campaign ${input.id}`,
    advertiser: input.advertiser || existing?.advertiser || "StormSale Marketplace",
    category: input.category || existing?.category || "General",
    asset,
    commissionRate: input.commissionRate || existing?.commissionRate || "—",
    clearingPeriod: input.clearingPeriod || existing?.clearingPeriod || "—",
    totalPool: input.totalPool || existing?.totalPool || `${escrowReserve.toLocaleString()} ${asset}`,
    contractAddress: input.contractAddress || existing?.contractAddress || "",
    description: input.description || existing?.description || "",
    status: input.status || existing?.status || "active",
    escrowReserve,
    escrowAsset: input.escrowAsset || existing?.escrowAsset || asset,
    addedAt: existing?.addedAt ?? now,
    escrowUpdatedAt: existing?.escrowUpdatedAt ?? now,
  };
}

export function addCampaignToWatchlist(
  profileKey: string,
  input: WatchlistCampaignInput,
  storage?: WatchlistStorageBackend,
): WatchlistCampaign[] {
  const campaigns = loadWatchlist(profileKey, storage);
  const existing = campaigns.find((campaign) => campaign.id === String(input.id));
  const nextCampaign = toWatchlistCampaign(input, existing);
  const next = existing
    ? campaigns.map((campaign) =>
        campaign.id === nextCampaign.id ? nextCampaign : campaign,
      )
    : [nextCampaign, ...campaigns];
  saveWatchlist(profileKey, next, storage);
  return next;
}

export function removeCampaignFromWatchlist(
  profileKey: string,
  campaignId: string,
  storage?: WatchlistStorageBackend,
): WatchlistCampaign[] {
  const next = loadWatchlist(profileKey, storage).filter(
    (campaign) => campaign.id !== String(campaignId),
  );
  saveWatchlist(profileKey, next, storage);
  return next;
}

export function toggleCampaignInWatchlist(
  profileKey: string,
  input: WatchlistCampaignInput,
  storage?: WatchlistStorageBackend,
): { watched: boolean; campaigns: WatchlistCampaign[] } {
  const currentlyWatched = isCampaignWatched(profileKey, String(input.id), storage);
  if (currentlyWatched) {
    const campaigns = removeCampaignFromWatchlist(profileKey, String(input.id), storage);
    return { watched: false, campaigns };
  }
  const campaigns = addCampaignToWatchlist(profileKey, input, storage);
  return { watched: true, campaigns };
}

export function updateWatchlistEscrow(
  profileKey: string,
  campaignId: string,
  amount: number,
  mode: "delta" | "set" = "delta",
  storage?: WatchlistStorageBackend,
): WatchlistCampaign | null {
  const campaigns = loadWatchlist(profileKey, storage);
  let updated: WatchlistCampaign | null = null;
  const next = campaigns.map((campaign) => {
    if (campaign.id !== String(campaignId)) return campaign;
    const nextReserve =
      mode === "set"
        ? Math.max(0, amount)
        : Math.max(0, campaign.escrowReserve + Math.max(0, amount));
    updated = {
      ...campaign,
      escrowReserve: Math.round(nextReserve * 10000000) / 10000000,
      totalPool: `${nextReserve.toLocaleString()} ${campaign.escrowAsset}`,
      escrowUpdatedAt: Date.now(),
    };
    return updated;
  });
  if (updated) saveWatchlist(profileKey, next, storage);
  return updated;
}

const fieldFrom = (source: unknown, keys: string[]): unknown => {
  if (!source || typeof source !== "object") return undefined;
  const record = source as Record<string, unknown>;
  const lowerKeys = new Map(
    Object.keys(record).map((key) => [key.toLowerCase().replace(/[_-]/g, ""), key]),
  );
  for (const key of keys) {
    const direct = record[key];
    if (direct !== undefined && direct !== null) return direct;
    const found = lowerKeys.get(key.toLowerCase().replace(/[_-]/g, ""));
    if (found && record[found] !== undefined && record[found] !== null) {
      return record[found];
    }
  }
  return undefined;
};

const toComparableNumber = (value: unknown): number => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = parseFloat(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

/**
 * Parses a `deposit_escrow` Soroban event into a normalized deposit payload.
 * Supports object values, JSON string values, and array-shaped values.
 */
export function parseDepositEscrowEvent(
  event: Partial<SorobanStreamEvent> & {
    topic?: string[];
    topicName?: string;
    value?: unknown;
    contractId?: string;
    ledger?: number;
    ledgerClosedAt?: string;
    id?: string;
  },
): DepositEscrowEvent | null {
  if (!event) return null;
  const topics = Array.isArray(event.topic) ? event.topic.map(String) : [];
  const matchesTopic =
    String(event.topicName || "").toLowerCase().includes("deposit_escrow") ||
    topics.some((topic) => topic.toLowerCase().includes("deposit_escrow"));
  if (!matchesTopic) return null;

  const rawValue: unknown = event.value;
  let value: unknown = rawValue;
  if (typeof rawValue === "string") {
    try {
      value = JSON.parse(rawValue);
    } catch {
      // Allow plain string amounts such as "500".
      const amount = parseFloat(rawValue);
      value = Number.isFinite(amount) ? { amount } : {};
    }
  }

  let campaignId = fieldFrom(value, ["campaignId", "campaign_id", "campaign"]);
  let amountRaw = fieldFrom(value, [
    "amount",
    "amountXlm",
    "amount_xlm",
    "deposit",
    "depositAmount",
    "budget",
  ]);
  if (Array.isArray(value)) {
    if (campaignId === undefined) campaignId = value[0];
    if (amountRaw === undefined) amountRaw = value[1];
  }

  if (campaignId === undefined) {
    const fallbackTopic = topics.find(
      (topic) =>
        !topic.toLowerCase().includes("deposit_escrow") &&
        topic.trim().length > 0,
    );
    if (fallbackTopic) campaignId = fallbackTopic;
  }

  const parsedCampaignId = String(campaignId ?? event.contractId ?? "").trim();
  if (!parsedCampaignId) return null;

  let amount = toComparableNumber(amountRaw);
  const stroops = toComparableNumber(fieldFrom(value, ["amountStroops", "amount_stroops"]));
  if (amount <= 0 && stroops > 0) amount = stroops / 1e7;
  if (amount < 0) amount = 0;

  const asset =
    String(fieldFrom(value, ["asset", "assetCode", "asset_code", "currency"]) || "XLM")
      .toUpperCase()
      .trim() || "XLM";
  const timestampRaw = fieldFrom(value, ["timestamp", "time", "ledgerClosedAt"]);
  const timestamp =
    typeof timestampRaw === "number"
      ? timestampRaw < 1e12
        ? timestampRaw * 1000
        : timestampRaw
      : typeof timestampRaw === "string" && Number.isFinite(Date.parse(timestampRaw))
        ? Date.parse(timestampRaw)
        : event.ledgerClosedAt && Number.isFinite(Date.parse(event.ledgerClosedAt))
          ? Date.parse(event.ledgerClosedAt)
          : Date.now();
  const txHashRaw = fieldFrom(value, ["txHash", "tx_hash", "transactionHash"]);
  const contractId =
    String(fieldFrom(value, ["contractId", "contract_id"]) || event.contractId || "").trim() ||
    undefined;

  return {
    campaignId: parsedCampaignId,
    contractId,
    amount,
    asset,
    timestamp,
    txHash: txHashRaw ? String(txHashRaw) : undefined,
    ledger: typeof event.ledger === "number" ? event.ledger : undefined,
  };
}

const normalizeIdToken = (value: string) => value.trim().toLowerCase();

const trailingDigits = (value: string): string | null => {
  const match = value.match(/(\d+)$/);
  return match ? String(Number(match[1])) : null;
};

function findWatchedCampaign(
  campaigns: WatchlistCampaign[],
  deposit: DepositEscrowEvent,
): WatchlistCampaign | undefined {
  const candidates = [deposit.campaignId, deposit.contractId]
    .filter((candidate): candidate is string => Boolean(candidate))
    .map(normalizeIdToken);
  const numericCandidates = candidates
    .map(trailingDigits)
    .filter((candidate): candidate is string => Boolean(candidate));

  return campaigns.find((campaign) => {
    const ids = [campaign.id, campaign.contractAddress]
      .filter(Boolean)
      .map(normalizeIdToken);
    if (ids.some((id) => candidates.includes(id))) return true;
    const campaignDigits = ids
      .map(trailingDigits)
      .filter((candidate): candidate is string => Boolean(candidate));
    return (
      numericCandidates.length > 0 &&
      campaignDigits.some((digits) => numericCandidates.includes(digits))
    );
  });
}

/**
 * Applies a `deposit_escrow` event to the watchlist. Returns null when the
 * campaign is not watched or the event cannot be parsed.
 */
export function processDepositEscrowEvent(
  profileKey: string,
  event: Parameters<typeof parseDepositEscrowEvent>[0],
  storage?: WatchlistStorageBackend,
): WatchlistDepositResult | null {
  const deposit = parseDepositEscrowEvent(event);
  if (!deposit) return null;

  const campaigns = loadWatchlist(profileKey, storage);
  const watched = findWatchedCampaign(campaigns, deposit);
  if (!watched) return null;

  const nextReserve =
    deposit.amount > 0
      ? Math.round((watched.escrowReserve + deposit.amount) * 10000000) / 10000000
      : watched.escrowReserve;
  const updated: WatchlistCampaign = {
    ...watched,
    escrowReserve: nextReserve,
    escrowAsset: deposit.asset || watched.escrowAsset,
    totalPool: `${nextReserve.toLocaleString()} ${deposit.asset || watched.escrowAsset}`,
    escrowUpdatedAt: deposit.timestamp,
  };

  saveWatchlist(
    profileKey,
    campaigns.map((campaign) => (campaign.id === watched.id ? updated : campaign)),
    storage,
  );

  const asset = deposit.asset || updated.escrowAsset;
  const amountLabel =
    deposit.amount > 0 ? `${deposit.amount.toLocaleString()} ${asset}` : "New funds";
  const notification: WatchlistDepositNotification = {
    title: `Escrow Deposit: ${updated.name}`,
    body: `${amountLabel} deposited to ${updated.name}. Current escrow reserve: ${nextReserve.toLocaleString()} ${asset}.`,
    tag: `watchlist-deposit-${updated.id}`,
    campaignId: updated.id,
    escrowReserve: nextReserve,
    asset,
  };

  return { campaign: updated, deposit, notification };
}

export function isBrowserNotificationsSupported(): boolean {
  return typeof globalThis !== "undefined" && "Notification" in globalThis;
}

export function getBrowserNotificationPermission(): NotificationPermission | "unsupported" {
  if (!isBrowserNotificationsSupported()) return "unsupported";
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | "unsupported"
> {
  if (!isBrowserNotificationsSupported()) return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (typeof Notification.requestPermission !== "function") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showBrowserNotification(
  title: string,
  options: { body?: string; tag?: string; icon?: string; badge?: string } = {},
): boolean {
  if (!isBrowserNotificationsSupported() || Notification.permission !== "granted") {
    return false;
  }
  try {
    new Notification(title, {
      body: options.body,
      tag: options.tag,
      icon: options.icon ?? "/icons/icon-192x192.png",
      badge: options.badge ?? "/icons/icon-192x192.png",
    });
    return true;
  } catch {
    return false;
  }
}

export function subscribeWatchlist(
  profileKey: string,
  listener: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handleCustom = (event: Event) => {
    const detail = (event as CustomEvent<{ profileKey?: string }>).detail;
    if (!detail?.profileKey || detail.profileKey === profileKey) listener();
  };
  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === WATCHLIST_STORAGE_KEY ||
      event.key === USER_PROFILE_STORAGE_KEY
    ) {
      listener();
    }
  };
  window.addEventListener(WATCHLIST_UPDATE_EVENT, handleCustom);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(WATCHLIST_UPDATE_EVENT, handleCustom);
    window.removeEventListener("storage", handleStorage);
  };
}
