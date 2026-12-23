import { useState, useEffect } from "react";
import { fetchLiveRates, type PriceFeedRates } from "../lib/priceFeed";

import { useRef } from "react";

export function useLiveRates(): PriceFeedRates & { refresh: () => Promise<void> } {
  const [rates, setRates] = useState<PriceFeedRates>({
    xlmUsd: 0.125,
    eurcUsd: 1.0,
    lastUpdated: 0,
    isStale: true,
  });

  const isFetchingRef = useRef(false);

  const load = async () => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    try {
    const r = await fetchLiveRates();
    setRates(r);
    } finally {
      isFetchingRef.current = false;
    }
  };

  useEffect(() => {
    load();
    const interval = setInterval(() => {
      const age = Date.now() - rates.lastUpdated;
      if (age > 60_000 && rates.lastUpdated > 0) {
        setRates((prev) => ({ ...prev, isStale: true }));
      }
      load();
    }, 60_000);
    return () => clearInterval(interval);
  }, [rates.lastUpdated]);

  return {
    ...rates,
    isStale: rates.isStale || (rates.lastUpdated > 0 && Date.now() - rates.lastUpdated > 60_000),
    refresh: load,
  };
}
