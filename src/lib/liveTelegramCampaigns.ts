/**
 * Live campaigns for the Telegram Mini App browser (#715).
 *
 * The backend index (`GET ${API_URL}/campaigns`) supplies each campaign's
 * on-chain id and its display metadata (title, description, tags, currency).
 * The economics shown to affiliates — commission, clearing period, remaining
 * budget and whether the campaign is active — are read from the escrow
 * contract with `get_campaign`, so a campaign that is closed or drained
 * on-chain is not listed even if the index still has it.
 *
 * An index failure throws. A single campaign whose on-chain read fails is
 * skipped rather than shown with guessed numbers.
 */

import { API_URL } from "../utils/api";
import { STELLAR_CONFIG } from "../config/stellar";

const STROOPS = 10_000_000;
const ASSETS = ["USDC", "EURC", "XLM"] as const;
type Asset = (typeof ASSETS)[number];

/** The shape TelegramCampaignBrowser renders. */
export interface LiveTelegramCampaign {
  id: string;
  name: string;
  advertiser: string;
  category: string;
  asset: Asset;
  commissionRate: string;
  clearingPeriod: string;
  totalPool: string;
  activeAffiliates: number;
  contractAddress: string;
  description: string;
}

export interface LiveTelegramCampaignDeps {
  fetchFn: typeof fetch;
  getCampaign: (campaignId: number) => Promise<unknown>;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const toNumber = (value: unknown): number | null => {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return null;
};

/** "Instant", "36 Hours", "7 Days" … from a clearing period in seconds. */
export function formatClearing(seconds: number): string {
  if (seconds <= 0) return "Instant";
  if (seconds % 86400 === 0) return `${seconds / 86400} Day${seconds === 86400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} Hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} Min`;
  return `${seconds}s`;
}

const formatAmount = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 });

const shortAddress = (address: string) =>
  address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;

/**
 * Builds a browser row from an index record and its on-chain struct; null
 * when the campaign is inactive, has no budget left, or the struct is malformed.
 */
export function toLiveTelegramCampaign(
  indexRow: Record<string, unknown>,
  onChain: unknown,
): LiveTelegramCampaign | null {
  const chain = asRecord(onChain);
  if (!chain || chain.active !== true) return null;
  const id = toNumber(chain.id ?? indexRow.onChainId);
  const bps = toNumber(chain.commission_rate);
  const clearing = toNumber(chain.clearing_period);
  const budgetStroops = toNumber(chain.budget);
  if (id === null || bps === null || clearing === null || budgetStroops === null) return null;
  if (budgetStroops <= 0) return null;

  const currency = String(indexRow.currency ?? "XLM").toUpperCase();
  const asset: Asset = (ASSETS as readonly string[]).includes(currency)
    ? (currency as Asset)
    : "XLM";
  const advertiserRecord = asRecord(indexRow.advertiser);
  const advertiser =
    typeof chain.advertiser === "string"
      ? chain.advertiser
      : typeof advertiserRecord?.walletAddress === "string"
        ? advertiserRecord.walletAddress
        : "";
  const tags = typeof indexRow.tags === "string" ? indexRow.tags.split(",") : [];

  return {
    id: String(id),
    name:
      typeof indexRow.title === "string" && indexRow.title.trim()
        ? indexRow.title.trim()
        : `Campaign #${id}`,
    advertiser: shortAddress(advertiser),
    category: tags.map((t) => t.trim()).find(Boolean) ?? "On-chain campaign",
    asset,
    commissionRate: `${formatAmount(bps / 100)}% on sale`,
    clearingPeriod: formatClearing(clearing),
    totalPool: `${formatAmount(budgetStroops / STROOPS)} ${asset}`,
    activeAffiliates: 0,
    contractAddress: STELLAR_CONFIG.contractId,
    description: typeof indexRow.description === "string" ? indexRow.description : "",
  };
}

/** Lists active, funded campaigns: backend index + live `get_campaign` reads. */
export async function fetchLiveTelegramCampaigns(
  deps: LiveTelegramCampaignDeps,
): Promise<LiveTelegramCampaign[]> {
  const res = await deps.fetchFn(`${API_URL}/campaigns`);
  if (!res.ok) throw new Error(`Campaign index request failed (HTTP ${res.status}).`);
  const body: unknown = await res.json();
  const rows = Array.isArray(body) ? body : asRecord(body)?.campaigns;
  if (!Array.isArray(rows)) throw new Error("Campaign index returned an unexpected response.");

  const indexed = rows
    .map(asRecord)
    .filter((r): r is Record<string, unknown> => r !== null)
    .filter((r) => /^\d+$/.test(String(r.onChainId ?? "")));

  const results = await Promise.all(
    indexed.map(async (row) => {
      try {
        return toLiveTelegramCampaign(row, await deps.getCampaign(Number(row.onChainId)));
      } catch {
        return null;
      }
    }),
  );
  return results.filter((c): c is LiveTelegramCampaign => c !== null);
}
