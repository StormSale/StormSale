import { useCallback, useEffect, useState } from "react";
import { readIsPausedContract } from "../../../lib/stellar";
import { getEmergencyPauseState, subscribeToEmergencyPause } from "../../../lib/emergencyPause";

export const PROTOCOL_PAUSE_POLL_MS = 30_000;

/**
 * The protocol's global pause flag, shared through Web3Context (#724).
 *
 * Live wallets read `is_paused()` from the escrow contract on mount, every
 * 30 s, and when `refresh` is called (the Admin page calls it after
 * `set_paused`). If the read fails the flag stays false and the error is
 * exposed, so a missing entrypoint does not lock every form. The mock
 * connector follows the local sandbox kill-switch.
 */
export function useProtocolPauseState(
  connectorType: string | null,
  query: () => Promise<boolean> = readIsPausedContract,
) {
  const live = Boolean(connectorType && connectorType !== "mock");
  const [livePaused, setLivePaused] = useState(false);
  const [localPaused, setLocalPaused] = useState(() => getEmergencyPauseState().isGlobalPaused);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!live) return;
    try {
      setLivePaused(await query());
      setError(null);
    } catch (err) {
      setLivePaused(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [live, query]);

  useEffect(() => {
    if (live) return;
    return subscribeToEmergencyPause((state) => setLocalPaused(state.isGlobalPaused));
  }, [live]);

  useEffect(() => {
    if (!live) return;
    void refresh();
    const timer = setInterval(() => void refresh(), PROTOCOL_PAUSE_POLL_MS);
    return () => clearInterval(timer);
  }, [live, refresh]);

  return {
    protocolPaused: live ? livePaused : localPaused,
    protocolPauseError: live ? error : null,
    refreshProtocolPaused: refresh,
  };
}
