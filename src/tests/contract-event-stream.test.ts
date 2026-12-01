// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import React from "react";
import {
  SorobanEventsProvider,
  useSorobanEventsContext,
  type SorobanEventsContextType,
} from "../context/SorobanEventsContext";
import { SorobanEventStreamEngine, type SorobanStreamEvent } from "../lib/sorobanEvents";

vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({
    showNotification: vi.fn(),
    notifications: [],
    dismissNotification: vi.fn(),
    notifyLowEscrowBalance: vi.fn(),
    checkEscrowBalances: vi.fn(),
    clearAllNotifications: vi.fn(),
  }),
}));

vi.mock("../context/Web3Context", () => ({
  useWeb3: () => ({
    activeRpcEndpoint: { url: "https://soroban-testnet.stellar.org" },
  }),
}));

const CONTRACT_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

interface RawRpcEvent {
  id?: string;
  type?: string;
  ledger: number;
  ledgerClosedAt?: string;
  contractId?: string;
  topic: string[];
  value: unknown;
}

function rpcResponse(events: RawRpcEvent[]): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ jsonrpc: "2.0", id: 1, result: { events } }),
  } as unknown as Response;
}

function makeFetch(batches: RawRpcEvent[][]) {
  let call = 0;
  return vi.fn(async () => {
    const batch = batches[Math.min(call, batches.length - 1)] ?? [];
    call++;
    return rpcResponse(batch);
  });
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("Soroban Contract Event Streaming & Subscription Race Condition Suite (#424)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  });

  it("Test event stream deduplication using topic hashing and ledger sequence numbers", async () => {
    const duplicated: RawRpcEvent = {
      id: "0001005-0000000001",
      ledger: 1005,
      contractId: CONTRACT_ID,
      topic: ["create_campaign", "campaign_1"],
      value: { name: "Test Campaign" },
    };
    // Same id-less event (dedup key derived from ledger + topic hash) delivered twice.
    const idless: RawRpcEvent = {
      ledger: 1006,
      contractId: CONTRACT_ID,
      topic: ["log_sale", "campaign_1"],
      value: { amount: 10 },
    };
    const fetchFn = makeFetch([
      [duplicated, duplicated, idless],
      [duplicated, idless],
      [],
    ]);

    const received: SorobanStreamEvent[] = [];
    const engine = new SorobanEventStreamEngine({
      rpcUrl: "https://soroban-testnet.stellar.org",
      contractId: CONTRACT_ID,
      startLedger: 1000,
      basePollingIntervalMs: 1000,
      topicFilters: ["create_campaign", "log_sale"],
      onEvent: (ev) => received.push(ev),
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    engine.start();
    await vi.advanceTimersByTimeAsync(2500);
    engine.stop();

    expect(fetchFn.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(received.map((e) => e.id)).toEqual(["0001005-0000000001", "1006-log_sale:campaign_1"]);
    expect(received[0].topicName).toBe("create_campaign");
    expect(received[1].topicName).toBe("log_sale");

    // The cursor advances past the highest ledger seen, so later polls request newer ledgers only.
    const lastBody = JSON.parse(
      (fetchFn.mock.calls[fetchFn.mock.calls.length - 1] as unknown as [string, RequestInit])[1]
        .body as string,
    );
    expect(lastBody.params[0].startLedger).toBe(1007);
  });

  it("Verify unsubscription on React component unmount to prevent memory leaks", async () => {
    const fetchMock = makeFetch([
      [
        {
          id: "evt-1",
          ledger: 2000,
          contractId: CONTRACT_ID,
          topic: ["create_campaign"],
          value: { name: "Live" },
        },
      ],
      [],
    ]);
    vi.stubGlobal("fetch", fetchMock);

    const captured: { ctx: SorobanEventsContextType | null } = { ctx: null };
    const UnsubTestComponent = () => {
      captured.ctx = useSorobanEventsContext();
      return React.createElement("div", { "data-testid": "sub-test" }, "Active");
    };

    const callback = vi.fn();
    let unsubscribe: () => void = () => {};

    const { unmount } = render(
      React.createElement(
        SorobanEventsProvider,
        { contractIdOverride: CONTRACT_ID, initialPollIntervalMs: 1000 },
        React.createElement(UnsubTestComponent, null),
      ),
    );

    const ctx = captured.ctx;
    if (!ctx) throw new Error("SorobanEvents context was not provided");
    act(() => {
      unsubscribe = ctx.subscribeToTopic("create_campaign", callback);
    });
    expect(typeof unsubscribe).toBe("function");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(fetchMock).toHaveBeenCalled();

    unsubscribe();
    unmount();

    // After unmount the engine is stopped: no further RPC polling, no late callbacks.
    const callsAtUnmount = fetchMock.mock.calls.length;
    const callbackCallsAtUnmount = callback.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock.mock.calls.length).toBe(callsAtUnmount);
    expect(callback.mock.calls.length).toBe(callbackCallsAtUnmount);
    expect(() => unsubscribe()).not.toThrow();
  });

  it("Test backlog catch-up polling when browser resumes from sleep or tab backgrounding", async () => {
    const backlog: RawRpcEvent[] = [
      { id: "b-1", ledger: 1010, contractId: CONTRACT_ID, topic: ["claim_payout"], value: 1 },
      { id: "b-2", ledger: 1011, contractId: CONTRACT_ID, topic: ["claim_payout"], value: 2 },
      { id: "b-3", ledger: 1012, contractId: CONTRACT_ID, topic: ["claim_payout"], value: 3 },
    ];
    let resumed = false;
    const fetchFn = vi.fn(async () => rpcResponse(resumed ? backlog : []));

    const received: SorobanStreamEvent[] = [];
    const engine = new SorobanEventStreamEngine({
      rpcUrl: "https://soroban-testnet.stellar.org",
      contractId: CONTRACT_ID,
      startLedger: 1000,
      basePollingIntervalMs: 1000,
      maxBackgroundIntervalMs: 30_000,
      topicFilters: ["claim_payout"],
      onEvent: (ev) => received.push(ev),
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    engine.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Tab goes to the background: polling slows down to the background interval.
    setDocumentHidden(true);
    expect(engine.isBackgrounded()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    const callsWhileHidden = fetchFn.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchFn.mock.calls.length).toBe(callsWhileHidden);

    // Browser wakes up: an immediate catch-up poll fetches the missed backlog.
    resumed = true;
    setDocumentHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.isBackgrounded()).toBe(false);
    expect(fetchFn.mock.calls.length).toBe(callsWhileHidden + 1);
    expect(received.map((e) => e.ledger)).toEqual([1010, 1011, 1012]);

    // Regular foreground cadence resumes and the backlog is not replayed.
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchFn.mock.calls.length).toBeGreaterThanOrEqual(callsWhileHidden + 3);
    expect(received).toHaveLength(3);
    engine.stop();
  });

  it("Verify optimistic UI updates reconcile correctly with incoming on-chain event payloads", async () => {
    const optimisticState: {
      campaigns: { id: string; name: string; status: string; onChainLedger?: number }[];
      status: string;
    } = {
      campaigns: [{ id: "c-1", name: "Optimistic Campaign", status: "pending" }],
      status: "optimistic",
    };

    const reconcileWithEvent = (state: typeof optimisticState, event: SorobanStreamEvent) => {
      const value = event.value as { name?: string } | undefined;
      if (event.topicName === "create_campaign" && value?.name) {
        return {
          ...state,
          campaigns: state.campaigns.map((c) =>
            c.name === value.name ? { ...c, status: "confirmed", onChainLedger: event.ledger } : c,
          ),
          status: "synced",
        };
      }
      return state;
    };

    let state = optimisticState;
    const fetchFn = makeFetch([
      [
        {
          id: "evt-2050",
          ledger: 2050,
          contractId: CONTRACT_ID,
          topic: ["create_campaign"],
          value: { name: "Optimistic Campaign", id: "c-1" },
        },
      ],
      [],
    ]);
    const engine = new SorobanEventStreamEngine({
      contractId: CONTRACT_ID,
      startLedger: 2000,
      basePollingIntervalMs: 1000,
      topicFilters: ["create_campaign"],
      onEvent: (ev) => {
        state = reconcileWithEvent(state, ev);
      },
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(state.campaigns[0].status).toBe("pending");
    engine.start();
    await vi.advanceTimersByTimeAsync(0);
    engine.stop();

    expect(state.status).toBe("synced");
    expect(state.campaigns[0].status).toBe("confirmed");
    expect(state.campaigns[0].onChainLedger).toBe(2050);
  });
});
