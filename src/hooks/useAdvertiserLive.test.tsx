// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const VALID_CONTRACT = vi.hoisted(() => "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR");
vi.mock("../config/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/stellar")>();
  return { ...actual, STELLAR_CONFIG: { ...actual.STELLAR_CONFIG, contractId: VALID_CONTRACT } };
});

import {
  isDemoAddress,
  isLiveContractConfigured,
  useAdvertiserKpis,
  useCreateCampaignFee,
  useOnChainRole,
} from "./useAdvertiserLive";
import {
  announceCampaignsChanged,
  campaignShareLink,
  type AdvertiserKpis,
  type CreateCampaignArgs,
} from "../lib/advertiserLive";

const ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";
const DEMO = "GASTORMSALE7DEMOACCOUNT";

const kpis = (activeCampaigns: number): AdvertiserKpis => ({
  activeCampaigns,
  totalCampaigns: activeCampaigns,
  totalLockedEscrowXlm: 0,
  verifiedSales: 0,
  paidCommissionsXlm: 0,
  escrowByCampaign: [],
  recentEvents: [],
});

afterEach(() => {
  vi.useRealTimers();
});

describe("live gating", () => {
  it("treats the unset placeholder contract id as not configured", () => {
    expect(isLiveContractConfigured()).toBe(true);
    expect(isLiveContractConfigured("C" + "A".repeat(55))).toBe(false);
    expect(isLiveContractConfigured("not-a-contract")).toBe(false);
  });

  it("never sends demo wallets to the network", () => {
    expect(isDemoAddress(DEMO)).toBe(true);
    expect(isDemoAddress(null)).toBe(true);
    expect(isDemoAddress(undefined)).toBe(true);
    expect(isDemoAddress(ADDRESS)).toBe(false);
  });

  it("announces campaign changes and builds links against the page origin", () => {
    const listener = vi.fn();
    window.addEventListener("stormsale:campaigns:changed", listener);
    announceCampaignsChanged();
    window.removeEventListener("stormsale:campaigns:changed", listener);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(campaignShareLink(5, undefined)).toBe(`${window.location.origin}/c/5`);
  });
});

describe("useOnChainRole (#694)", () => {
  it("stays idle for demo wallets", () => {
    const fetchRole = vi.fn();
    const { result } = renderHook(() => useOnChainRole(DEMO, fetchRole));
    expect(result.current.status).toBe("idle");
    expect(fetchRole).not.toHaveBeenCalled();
  });

  it("loads the role, and retries after a failed read", async () => {
    const fetchRole = vi
      .fn()
      .mockRejectedValueOnce(new Error("rpc down"))
      .mockRejectedValueOnce("plain failure")
      .mockResolvedValueOnce("Affiliate");
    const { result } = renderHook(() => useOnChainRole(ADDRESS, fetchRole));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("rpc down");

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.error).toBe("plain failure"));

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.role).toBe("Affiliate");
    expect(fetchRole).toHaveBeenCalledWith(ADDRESS);
  });

  it("drops a result that arrives after the wallet changed", async () => {
    let resolveFirst: (role: string) => void = () => {};
    const fetchRole = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce("Advertiser");
    const { result, rerender } = renderHook(({ address }) => useOnChainRole(address, fetchRole), {
      initialProps: { address: ADDRESS },
    });
    rerender({ address: "GC" + ADDRESS.slice(2) });
    await waitFor(() => expect(result.current.role).toBe("Advertiser"));
    await act(async () => resolveFirst("Affiliate"));
    expect(result.current.role).toBe("Advertiser");
  });
});

describe("useCreateCampaignFee (#697)", () => {
  const args = (budgetStroops: bigint): CreateCampaignArgs => ({
    advertiser: ADDRESS,
    commissionRatePercent: 10,
    clearingPeriodSecs: 86400,
    budgetStroops,
  });

  it("is idle without complete inputs or for a demo wallet", () => {
    const simulate = vi.fn();
    const { result, rerender } = renderHook(({ a }) => useCreateCampaignFee(a, simulate, 0), {
      initialProps: { a: null as CreateCampaignArgs | null },
    });
    expect(result.current.status).toBe("idle");
    rerender({ a: { ...args(1n), advertiser: DEMO } });
    expect(result.current.status).toBe("idle");
    expect(simulate).not.toHaveBeenCalled();
  });

  it("debounces the simulation and only reports an estimate for current inputs", async () => {
    vi.useFakeTimers();
    const simulate = vi.fn().mockResolvedValue(54_421n);
    const { result, rerender } = renderHook(({ a }) => useCreateCampaignFee(a, simulate, 500), {
      initialProps: { a: args(10n) },
    });
    rerender({ a: args(20n) });
    expect(result.current.status).toBe("loading");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(simulate).toHaveBeenCalledTimes(1);
    expect(simulate).toHaveBeenCalledWith(args(20n));
    expect(result.current).toMatchObject({ status: "ready", feeStroops: 54_421n });

    // New inputs: the old estimate is withheld until the new one lands.
    rerender({ a: args(30n) });
    expect(result.current).toMatchObject({ status: "loading", feeStroops: null });
  });

  it("reports why an estimate is unavailable", async () => {
    const simulate = vi
      .fn()
      .mockRejectedValueOnce(new Error("simulation failed"))
      .mockRejectedValueOnce(42);
    const { result, rerender } = renderHook(({ a }) => useCreateCampaignFee(a, simulate, 0), {
      initialProps: { a: args(10n) },
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("simulation failed");
    rerender({ a: args(11n) });
    await waitFor(() => expect(result.current.error).toBe("42"));
  });
});

describe("useAdvertiserKpis (#699)", () => {
  it("is idle without a live wallet", () => {
    const load = vi.fn();
    const { result } = renderHook(() => useAdvertiserKpis(null, load));
    expect(result.current.status).toBe("idle");
    expect(load).not.toHaveBeenCalled();
  });

  it("reloads when a campaign is created, topped up or refunded", async () => {
    const load = vi.fn().mockResolvedValueOnce(kpis(1)).mockResolvedValue(kpis(2));
    const { result } = renderHook(() => useAdvertiserKpis(ADDRESS, load, 60_000));
    await waitFor(() => expect(result.current.kpis?.activeCampaigns).toBe(1));

    act(() => announceCampaignsChanged());
    await waitFor(() => expect(result.current.kpis?.activeCampaigns).toBe(2));
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledWith(ADDRESS);
  });

  it("polls for changes made outside this app", async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockResolvedValueOnce(kpis(1)).mockResolvedValue(kpis(5));
    const { result, unmount } = renderHook(() => useAdvertiserKpis(ADDRESS, load, 1_000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.kpis?.activeCampaigns).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current.kpis?.activeCampaigns).toBe(5);
    unmount();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the last figures when a refresh fails", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(kpis(4))
      .mockRejectedValueOnce(new Error("rpc down"))
      .mockRejectedValueOnce("offline");
    const { result } = renderHook(() => useAdvertiserKpis(ADDRESS, load, 60_000));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current).toMatchObject({ error: "rpc down", kpis: kpis(4) });

    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.error).toBe("offline"));
  });

  it("clears the figures when the wallet disconnects", async () => {
    const load = vi.fn().mockResolvedValue(kpis(1));
    const { result, rerender } = renderHook(({ a }) => useAdvertiserKpis(a, load, 60_000), {
      initialProps: { a: ADDRESS as string | null },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ a: null });
    expect(result.current).toMatchObject({ status: "idle", kpis: null });
  });
});
