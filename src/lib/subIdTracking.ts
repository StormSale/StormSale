export interface TrackingParams {
  subid1?: string;
  subid2?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

export interface SubIdConversion {
  id: string;
  subid1?: string;
  subid2?: string;
  utmSource?: string;
  amountUsd: number;
}

export interface ChannelBreakdownRow {
  channelKey: string;
  subid1: string;
  subid2: string;
  conversions: number;
  totalRevenueUsd: number;
}

const SAFE_PARAM_PATTERN = /^[a-zA-Z0-9._\- ]{1,64}$/;

export function sanitizeTrackingValue(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || !SAFE_PARAM_PATTERN.test(trimmed)) return undefined;
  return trimmed;
}

export function buildTrackedReferralUrl(baseUrl: string, params: TrackingParams): string {
  const url = new URL(baseUrl);
  const mapping: Array<[string, string | undefined]> = [
    ["subid1", sanitizeTrackingValue(params.subid1)],
    ["subid2", sanitizeTrackingValue(params.subid2)],
    ["utm_source", sanitizeTrackingValue(params.utmSource)],
    ["utm_medium", sanitizeTrackingValue(params.utmMedium)],
    ["utm_campaign", sanitizeTrackingValue(params.utmCampaign)],
  ];
  for (const [key, val] of mapping) {
    if (val) url.searchParams.set(key, val);
  }
  return url.toString();
}

export function extractTrackingParams(urlString: string): TrackingParams {
  const url = new URL(urlString);
  return {
    subid1: sanitizeTrackingValue(url.searchParams.get("subid1") ?? undefined),
    subid2: sanitizeTrackingValue(url.searchParams.get("subid2") ?? undefined),
    utmSource: sanitizeTrackingValue(url.searchParams.get("utm_source") ?? undefined),
    utmMedium: sanitizeTrackingValue(url.searchParams.get("utm_medium") ?? undefined),
    utmCampaign: sanitizeTrackingValue(url.searchParams.get("utm_campaign") ?? undefined),
  };
}

export function aggregateBySubId(
  conversions: SubIdConversion[],
  filterSubId1?: string,
): ChannelBreakdownRow[] {
  const filtered = filterSubId1
    ? conversions.filter((c) => (c.subid1 ?? "direct") === filterSubId1)
    : conversions;

  const map = new Map<string, ChannelBreakdownRow>();
  for (const conv of filtered) {
    const s1 = conv.subid1 || "direct";
    const s2 = conv.subid2 || "default";
    const key = `${s1}::${s2}`;
    const existing = map.get(key) ?? {
      channelKey: key,
      subid1: s1,
      subid2: s2,
      conversions: 0,
      totalRevenueUsd: 0,
    };
    existing.conversions += 1;
    existing.totalRevenueUsd = Number((existing.totalRevenueUsd + conv.amountUsd).toFixed(2));
    map.set(key, existing);
  }
  return Array.from(map.values()).sort((a, b) => b.totalRevenueUsd - a.totalRevenueUsd);
}
