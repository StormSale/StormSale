/**
 * Live XLM/USD and EURC/USD price feed with Pyth Hermes primary,
 * CoinGecko fallback, and 60-second in-memory caching.
 */

export interface PriceFeedRates {
  xlmUsd: number;
  eurcUsd: number;
  lastUpdated: number;
  isStale: boolean;
}

let cachedRates: { xlmUsd: number; eurcUsd: number; timestamp: number } | null = null;
const CACHE_TTL_MS = 60_000;

// Pyth Hermes Price Feed IDs
const PYTH_XLM_USD_ID = "db9a4ee7589d1466070a7df8448ec8df804791e809ff09ae3f6311b51e70e28f";
const PYTH_EURC_USD_ID = "b673bb2f69febe8b7b75f826359f518e100f2452077e682255bc27d14c2c5c99";

export async function fetchPythPrices(): Promise<{ xlmUsd: number; eurcUsd: number } | null> {
  try {
    const url = `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${PYTH_XLM_USD_ID}&ids[]=${PYTH_EURC_USD_ID}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();
    const parsed = data?.parsed;
    if (!Array.isArray(parsed)) return null;

    let xlmUsd: number | null = null;
    let eurcUsd: number | null = null;

    for (const item of parsed) {
      if (item.id === PYTH_XLM_USD_ID && item.price) {
        const rate = Number(item.price.price) * Math.pow(10, Number(item.price.expo));
        if (Number.isFinite(rate) && rate > 0) xlmUsd = rate;
      } else if (item.id === PYTH_EURC_USD_ID && item.price) {
        const rate = Number(item.price.price) * Math.pow(10, Number(item.price.expo));
        if (Number.isFinite(rate) && rate > 0) eurcUsd = rate;
      }
    }

    if (xlmUsd !== null && eurcUsd !== null) {
      return { xlmUsd, eurcUsd };
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchCoinGeckoPrices(): Promise<{ xlmUsd: number; eurcUsd: number } | null> {
  try {
    const url = "https://api.coingecko.com/api/v3/simple/price?ids=stellar,euro-coin&vs_currencies=usd";
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();
    const xlmUsd = data?.stellar?.usd;
    const eurcUsd = data?.["euro-coin"]?.usd;
    if (typeof xlmUsd === "number" && Number.isFinite(xlmUsd) && xlmUsd > 0 && typeof eurcUsd === "number" && Number.isFinite(eurcUsd) && eurcUsd > 0) {
      return { xlmUsd, eurcUsd };
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchLiveRates(): Promise<PriceFeedRates> {
  const now = Date.now();
  if (cachedRates && now - cachedRates.timestamp < CACHE_TTL_MS) {
    return {
      xlmUsd: cachedRates.xlmUsd,
      eurcUsd: cachedRates.eurcUsd,
      lastUpdated: cachedRates.timestamp,
      isStale: false,
    };
  }

  // Try Pyth Hermes
  let fresh = await fetchPythPrices();
  // Fallback to CoinGecko
  if (!fresh) {
    fresh = await fetchCoinGeckoPrices();
  }

  if (fresh) {
    cachedRates = {
      xlmUsd: fresh.xlmUsd,
      eurcUsd: fresh.eurcUsd,
      timestamp: now,
    };
    return {
      xlmUsd: fresh.xlmUsd,
      eurcUsd: fresh.eurcUsd,
      lastUpdated: now,
      isStale: false,
    };
  }

  // Fallback to last known cache or defaults if offline
  const lastKnown = cachedRates || { xlmUsd: 0.125, eurcUsd: 1.0, timestamp: now };
  return {
    xlmUsd: lastKnown.xlmUsd,
    eurcUsd: lastKnown.eurcUsd,
    lastUpdated: lastKnown.timestamp,
    isStale: true,
  };
}
