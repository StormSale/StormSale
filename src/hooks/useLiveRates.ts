import { useState, useEffect } from "react";
import { fetchLiveRates, type PriceFeedRates } from "../lib/priceFeed";

export function useLiveRates(): PriceFeedRates & { refresh: () => Promise<void> } {
  const [rates, setRates] = useState<PriceFeedRates>({
    xlmUsd: 0.125,
    eurcUsd: 1.0,
    lastUpdated: Date.now(),
    isStale: false,
  });

  const load = async () => {
    const r = await fetchLiveRates();
    setRates(r);
  };

  useEffect(() => {
    load();
    const interval = setInterval(load, 60_000);
    return () => clearInterval(interval);
  }, []);

  return {
    ...rates,
    refresh: load,
  };
}
