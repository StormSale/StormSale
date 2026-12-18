import { useCallback, useEffect, useState } from "react";
import { syncAccessState } from "../lib/applicationsApi";

export type AccessSyncState =
  { status: "idle" | "syncing" | "synced" } | { status: "error"; message: string };

/**
 * Keeps the local campaign-access store in step with the backend for a live
 * wallet (#716): polls the wallet's applications and policies so an
 * application filed on one device, or a decision made on another, shows up
 * here without a reload. `filter` null (mock wallet, disconnected) does nothing.
 */
export function useCampaignAccessSync(
  filter: { affiliate: string } | { advertiser: string } | null,
  intervalMs = 10_000,
  sync: typeof syncAccessState = syncAccessState,
) {
  const [state, setState] = useState<AccessSyncState>({ status: "idle" });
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
    const address = key.slice(2);
    const query = key.startsWith("a:") ? { affiliate: address } : { advertiser: address };
    const run = () => {
      setState((s) => (s.status === "synced" ? s : { status: "syncing" }));
      sync(query)
        .then(() => active && setState({ status: "synced" }))
        .catch(
          (err: unknown) =>
            active &&
            setState({
              status: "error",
              message: err instanceof Error ? err.message : "Application service unavailable.",
            }),
        );
    };
    run();
    const timer = setInterval(run, Math.max(3000, intervalMs));
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [key, intervalMs, sync, tick]);

  return { state, refresh };
}
