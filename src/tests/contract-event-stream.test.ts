// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { SorobanEventStreamEngine, type SorobanStreamEvent } from "../lib/sorobanEvents";
import { useSorobanEvents } from "../hooks/useSorobanEvents";
import { reconcileOptimistic, type OptimisticEntry } from "../lib/eventReconciliation";

const rpcResponse = (events: Record<string, unknown>[]) => ({
  ok: true,
  json: async () => ({ result: { events } }),
});

const flush = async () => {
  await vi.advanceTimersByTimeAsync(0);
};

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("Soroban contract event streaming (#424)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setHidden(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("deduplication by topic and ledger sequence", () => {
    it("emits an event without an explicit id only once across repeated polls", async () => {
      const dup = { ledger: 900, topic: ["create_campaign"], value: { campaignId: 1 } };
      const fetchFn = vi.fn().mockResolvedValue(rpcResponse([dup, dup]));
      const onEvent = vi.fn();
      const engine = new SorobanEventStreamEngine({
        fetchFn: fetchFn as unknown as typeof fetch,
        onEvent,
        basePollingIntervalMs: 1000,
      });

      engine.start();
      await flush();
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(1000);
      engine.stop();

      expect(fetchFn.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(onEvent).toHaveBeenCalledTimes(1);
    });

    it("keeps events that share a ledger but have different topics", async () => {
      const fetchFn = vi.fn().mockResolvedValue(
        rpcResponse([
          { ledger: 910, topic: ["create_campaign"], value: {} },
          { ledger: 910, topic: ["claim_payout"], value: {} },
          { ledger: 911, topic: ["create_campaign"], value: {} },
        ]),
      );
      const onEvent = vi.fn();
      const engine = new SorobanEventStreamEngine({
        fetchFn: fetchFn as unknown as typeof fetch,
        onEvent,
      });

      engine.start();
      await flush();
      engine.stop();

      expect(onEvent.mock.calls.map(([e]) => `${e.ledger}:${e.topicName}`)).toEqual([
        "910:create_campaign",
        "910:claim_payout",
        "911:create_campaign",
      ]);
    });

    it("advances the start ledger past the last event so the next poll does not replay it", async () => {
      const fetchFn = vi
        .fn()
        .mockResolvedValueOnce(rpcResponse([{ id: "a", ledger: 1000, topic: ["log_sale"] }]))
        .mockResolvedValue(rpcResponse([]));
      const engine = new SorobanEventStreamEngine({
        fetchFn: fetchFn as unknown as typeof fetch,
        startLedger: 990,
        basePollingIntervalMs: 1000,
      });

      engine.start();
      await flush();
      await vi.advanceTimersByTimeAsync(1000);
      engine.stop();

      const startLedgers = fetchFn.mock.calls.map(
        ([, init]) => JSON.parse((init as RequestInit).body as string).params[0].startLedger,
      );
      expect(startLedgers.slice(0, 2)).toEqual([990, 1001]);
    });
  });

  describe("unsubscription on unmount", () => {
    it("stops polling and removes the visibility listener when the component unmounts", async () => {
      const fetchFn = vi.fn().mockResolvedValue(rpcResponse([]));
      vi.stubGlobal("fetch", fetchFn);
      const removeSpy = vi.spyOn(document, "removeEventListener");

      const { unmount } = renderHook(() => useSorobanEvents({ pollingIntervalMs: 1000 }));
      await flush();
      const callsBeforeUnmount = fetchFn.mock.calls.length;
      expect(callsBeforeUnmount).toBeGreaterThanOrEqual(1);

      unmount();
      expect(removeSpy).toHaveBeenCalledWith("visibilitychange", expect.any(Function));

      await vi.advanceTimersByTimeAsync(10_000);
      expect(fetchFn.mock.calls.length).toBe(callsBeforeUnmount);
      vi.unstubAllGlobals();
    });

    it("does not deliver events that resolve after the engine was stopped", async () => {
      let resolveFetch: (value: unknown) => void = () => {};
      const fetchFn = vi.fn().mockReturnValue(new Promise((resolve) => (resolveFetch = resolve)));
      const onEvent = vi.fn();
      const engine = new SorobanEventStreamEngine({
        fetchFn: fetchFn as unknown as typeof fetch,
        onEvent,
        basePollingIntervalMs: 1000,
      });

      engine.start();
      engine.stop();
      resolveFetch(rpcResponse([{ id: "late", ledger: 5, topic: ["log_sale"] }]));
      await vi.advanceTimersByTimeAsync(5000);

      // No further polls are scheduled once stopped.
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });
  });

  describe("backlog catch-up after sleep or backgrounding", () => {
    it("polls immediately when the tab becomes visible again and delivers the backlog", async () => {
      setHidden(true);
      const fetchFn = vi
        .fn()
        .mockResolvedValueOnce(rpcResponse([]))
        .mockResolvedValue(
          rpcResponse([
            { id: "b1", ledger: 2001, topic: ["log_sale"] },
            { id: "b2", ledger: 2002, topic: ["claim_payout"] },
          ]),
        );
      const onEvent = vi.fn();
      const engine = new SorobanEventStreamEngine({
        fetchFn: fetchFn as unknown as typeof fetch,
        onEvent,
        basePollingIntervalMs: 5000,
        maxBackgroundIntervalMs: 30_000,
      });

      engine.start();
      await flush();
      expect(engine.isBackgrounded()).toBe(true);
      expect(fetchFn).toHaveBeenCalledTimes(1);

      // Backgrounded tab waits the long interval (6x base, capped), not the base interval.
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchFn).toHaveBeenCalledTimes(1);

      setHidden(false);
      await flush();

      expect(fetchFn).toHaveBeenCalledTimes(2);
      expect(onEvent.mock.calls.map(([e]) => e.id)).toEqual(["b1", "b2"]);
      engine.stop();
    });

    it("recovers with exponential backoff after failed polls and resumes without losing events", async () => {
      const fetchFn = vi
        .fn()
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValue(rpcResponse([{ id: "r1", ledger: 3000, topic: ["create_campaign"] }]));
      const onEvent = vi.fn();
      const onStatusChange = vi.fn();
      const engine = new SorobanEventStreamEngine({
        fetchFn: fetchFn as unknown as typeof fetch,
        onEvent,
        onStatusChange,
        initialBackoffMs: 1000,
      });

      engine.start();
      await flush();
      expect(engine.getStatus()).toBe("Reconnecting");
      expect(engine.getRetryCount()).toBe(1);

      await vi.advanceTimersByTimeAsync(2000); // backoff for retry 1
      expect(engine.getRetryCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(4000); // backoff for retry 2

      expect(engine.getStatus()).toBe("Connected");
      expect(engine.getRetryCount()).toBe(0);
      expect(onEvent).toHaveBeenCalledTimes(1);
      engine.stop();
    });
  });

  describe("optimistic update reconciliation", () => {
    const event = (
      value: Record<string, unknown>,
      topicName = "claim_payout",
    ): SorobanStreamEvent => ({
      id: "ev",
      type: "contract",
      ledger: 10,
      ledgerClosedAt: new Date().toISOString(),
      contractId: "C1",
      topic: [topicName],
      value,
      topicName,
    });
    const pending = (expected: Record<string, unknown>): OptimisticEntry => ({
      id: "opt-1",
      topicName: "claim_payout",
      expected,
      status: "pending",
    });

    it("confirms a pending entry when the on-chain payload matches", () => {
      const [entry] = reconcileOptimistic([pending({ amount: 50 })], event({ amount: "50" }));
      expect(entry.status).toBe("confirmed");
      expect(entry.actual).toEqual({ amount: "50" });
    });

    it("corrects a pending entry when the on-chain payload differs", () => {
      const [entry] = reconcileOptimistic([pending({ amount: 50 })], event({ amount: 45 }));
      expect(entry.status).toBe("corrected");
      expect(entry.actual).toEqual({ amount: 45 });
    });

    it("ignores events for other topics and never re-applies a reconciled entry", () => {
      const entries = [pending({ amount: 50 })];
      expect(reconcileOptimistic(entries, event({ amount: 50 }, "create_campaign"))).toBe(entries);

      const once = reconcileOptimistic(entries, event({ amount: 50 }));
      const twice = reconcileOptimistic(once, event({ amount: 99 }));
      expect(twice).toBe(once);
      expect(twice[0].status).toBe("confirmed");
    });
  });
});
