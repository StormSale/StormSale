import { useCallback, useEffect, useRef, useState } from "react";
import { STELLAR_CONFIG } from "../config/stellar";
import {
  CAMPAIGNS_CHANGED_EVENT,
  fetchAdvertiserKpis,
  fetchOnChainRole,
  simulateCreateCampaignFee,
  type AdvertiserKpis,
  type CreateCampaignArgs,
  type OnChainRole,
} from "../lib/advertiserLive";

/** The placeholder contract id means no contract is configured to read from. */
export const isLiveContractConfigured = (contractId: string = STELLAR_CONFIG.contractId) =>
  /^C[A-Z2-7]{55}$/.test(contractId) && !/^CA{55}$/.test(contractId);

/** Demo wallets (GASTORMSALE7…) never reach the network. */
export const isDemoAddress = (address: string | null | undefined) =>
  !address || address.startsWith("GASTORMSALE7");

export type LiveStatus = "idle" | "loading" | "ready" | "error";

/** The on-chain role of `address`, read live when a contract is configured (#694). */
export function useOnChainRole(
  address: string | null | undefined,
  fetchRole: typeof fetchOnChainRole = fetchOnChainRole,
) {
  const enabled = isLiveContractConfigured() && !isDemoAddress(address);
  const [state, setState] = useState<{
    status: LiveStatus;
    role: OnChainRole | null;
    error?: string;
  }>({ status: "idle", role: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || !address) {
      setState({ status: "idle", role: null });
      return;
    }
    let cancelled = false;
    setState({ status: "loading", role: null });
    fetchRole(address).then(
      (role) => !cancelled && setState({ status: "ready", role }),
      (err: unknown) =>
        !cancelled &&
        setState({
          status: "error",
          role: null,
          error: err instanceof Error ? err.message : String(err),
        }),
    );
    return () => {
      cancelled = true;
    };
  }, [address, enabled, fetchRole, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/**
 * Debounced dry-run of `create_campaign` for the current form values (#697).
 * Returns the estimated fee in stroops, or the reason it could not be estimated.
 */
export function useCreateCampaignFee(
  args: CreateCampaignArgs | null,
  simulate: typeof simulateCreateCampaignFee = simulateCreateCampaignFee,
  delayMs = 500,
) {
  const enabled = isLiveContractConfigured() && !!args && !isDemoAddress(args.advertiser);
  const key = args
    ? `${args.advertiser}|${args.commissionRatePercent}|${args.clearingPeriodSecs}|${args.budgetStroops}`
    : "";
  const [state, setState] = useState<{
    status: LiveStatus;
    key: string;
    feeStroops: bigint | null;
    error?: string;
  }>({ status: "idle", key: "", feeStroops: null });
  // The simulation reads the latest args; `key` decides when to re-run.
  const argsRef = useRef(args);
  useEffect(() => {
    argsRef.current = args;
  });

  useEffect(() => {
    if (!enabled) {
      setState({ status: "idle", key: "", feeStroops: null });
      return;
    }
    let cancelled = false;
    setState({ status: "loading", key, feeStroops: null });
    const timer = setTimeout(() => {
      simulate(argsRef.current!).then(
        (feeStroops) => !cancelled && setState({ status: "ready", key, feeStroops }),
        (err: unknown) =>
          !cancelled &&
          setState({
            status: "error",
            key,
            feeStroops: null,
            error: err instanceof Error ? err.message : String(err),
          }),
      );
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, enabled, simulate, delayMs]);

  if (!enabled) return { status: "idle" as LiveStatus, key, feeStroops: null };
  // An estimate is only valid for the inputs it was made for.
  return state.key === key ? state : { status: "loading" as LiveStatus, key, feeStroops: null };
}

/**
 * Live advertiser KPIs (#699). Reloads when a campaign is created, topped up
 * or refunded in this app, and on an interval for changes made elsewhere.
 */
export function useAdvertiserKpis(
  address: string | null | undefined,
  load: typeof fetchAdvertiserKpis = fetchAdvertiserKpis,
  pollMs = 30_000,
) {
  const enabled = isLiveContractConfigured() && !isDemoAddress(address);
  const [state, setState] = useState<{
    status: LiveStatus;
    kpis: AdvertiserKpis | null;
    error?: string;
  }>({ status: "idle", kpis: null });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener(CAMPAIGNS_CHANGED_EVENT, refresh);
    const timer = setInterval(refresh, pollMs);
    return () => {
      window.removeEventListener(CAMPAIGNS_CHANGED_EVENT, refresh);
      clearInterval(timer);
    };
  }, [enabled, pollMs, refresh]);

  useEffect(() => {
    if (!enabled || !address) {
      setState({ status: "idle", kpis: null });
      return;
    }
    let cancelled = false;
    // Keep the last figures on screen while a refresh is in flight.
    setState((prev) => ({ ...prev, status: prev.kpis ? prev.status : "loading" }));
    load(address).then(
      (kpis) => !cancelled && setState({ status: "ready", kpis }),
      (err: unknown) =>
        !cancelled &&
        setState((prev) => ({
          ...prev,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        })),
    );
    return () => {
      cancelled = true;
    };
  }, [address, enabled, load, tick]);

  return { ...state, refresh };
}
