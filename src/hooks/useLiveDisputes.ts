import { useCallback, useEffect, useState } from "react";
import { listDisputes, type LiveDispute } from "../lib/disputesApi";

export type LiveDisputesState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; disputes: LiveDispute[] };

/**
 * Polls the dispute service for one affiliate's or advertiser's tickets (#717),
 * so a ticket filed on one device appears on the other without a reload.
 */
export function useLiveDisputes(
  filter: { affiliate: string } | { advertiser: string } | null,
  intervalMs = 15_000,
  list: typeof listDisputes = listDisputes,
) {
  const [state, setState] = useState<LiveDisputesState>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const key = filter
    ? "affiliate" in filter
      ? `a:${filter.affiliate}`
      : `d:${filter.advertiser}`
    : "";

  useEffect(() => {
    if (!key) return;
    let active = true;
    const [kind, address] = [key.slice(0, 1), key.slice(2)];
    const load = () =>
      list(kind === "a" ? { affiliate: address } : { advertiser: address })
        .then((disputes) => active && setState({ status: "ready", disputes }))
        .catch(
          (err: unknown) =>
            active &&
            setState({
              status: "error",
              message: err instanceof Error ? err.message : "Dispute service unavailable.",
            }),
        );
    void load();
    const timer = setInterval(() => void load(), Math.max(3000, intervalMs));
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [key, intervalMs, list, tick]);

  return { state, refresh };
}
