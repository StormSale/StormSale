/**
 * src/lib/sorobanEvents.ts
 *
 * Soroban RPC Event Streaming Engine with automatic cursor polling,
 * ledger bounds starting from latestLedger - 100, ScVal decoding, and backoff.
 */
import { rpc, xdr } from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";


export interface SorobanEventEngineOptions {
  rpcUrl?: string;
  contractId?: string;
  startLedger?: number;
  basePollingIntervalMs?: number;
  maxBackgroundIntervalMs?: number;
  maxBackoffMs?: number;
  initialBackoffMs?: number;
  topicFilters?: string[];
  onEvent?: (event: SorobanStreamEvent) => void;
  onStatusChange?: (status: StreamingStatus) => void;
  onRevalidate?: () => void;
  fetchFn?: typeof fetch;
}

export const DEFAULT_POLL_INTERVAL_MS = 3000;

export const DEFAULT_MAX_BACKGROUND_MS = 30000; // 30s max backoff when blurred

export const DEFAULT_MAX_BACKOFF_MS = 30000;

export const DEFAULT_INITIAL_BACKOFF_MS = 1000;

/**
 * Calculates exponential backoff with a cap and deterministic/proportional jitter.
 */
export function computeExponentialBackoff(
  retryCount: number,
  initialMs = DEFAULT_INITIAL_BACKOFF_MS,
  maxMs = DEFAULT_MAX_BACKOFF_MS,
): number {
  if (retryCount <= 0) return initialMs;
  const exponential = initialMs * Math.pow(2, retryCount);
  return Math.min(exponential, maxMs);
}

/**
 * Extracts human-readable topic name from raw Soroban event topic strings.
 */
export function parseEventTopicName(topics: string[]): string | undefined {
  if (!topics || topics.length === 0) return undefined;
  for (const topic of topics) {
    for (const filter of DEFAULT_TOPIC_FILTERS) {
      if (topic.toLowerCase().includes(filter.toLowerCase())) {
        return filter;
      }
    }
  }
  return topics[0];
}

/**
 * Filters incoming events against configured topic filters.
 */
export function filterMatchingEvents(
  events: SorobanStreamEvent[],
  allowedTopics: string[],
): SorobanStreamEvent[] {
  if (!allowedTopics || allowedTopics.length === 0) return events;
  const normalizedAllowed = allowedTopics.map((t) => t.toLowerCase());

  return events.filter((e) => {
    if (e.topicName && normalizedAllowed.includes(e.topicName.toLowerCase())) {
      return true;
    }
    return e.topic?.some((t) =>
      normalizedAllowed.some((target) => t.toLowerCase().includes(target)),
    );
  });
}
export type StreamingStatus = "Connected" | "Polling" | "Reconnecting";

export const DEFAULT_TOPIC_FILTERS = [
  "camp/created",
  "sale/logged",
  "sale/audited",
  "payout/claimed",
  "split/executed"
];

export interface SorobanStreamEvent {
  id?: string;
  topicName?: string;
  topic?: string[];
  ledger?: number;
  contractId?: string;
  data?: Record<string, unknown>;
  txHash?: string;
  pagingToken?: string;
}

export interface SorobanEventStreamOptions {
  rpcUrl?: string;
  contractId?: string;
  startLedger?: number;
  basePollingIntervalMs?: number;
  topicFilters?: string[];
  onEvent?: (event: SorobanStreamEvent) => void;
  onStatusChange?: (status: StreamingStatus) => void;
  onRevalidate?: () => void;
}

/**
 * Decodes Stellar ScVal event payloads into typed frontend objects.
 */
export function decodeScValPayload(scVal: any): any {
  if (!scVal) return {};
  try {
    if (typeof scVal.value === "function") {
      return scVal.value();
    }
    if (scVal._value !== undefined) {
      return scVal._value;
    }
    return scVal;
  } catch {
    return {};
  }
}

export class SorobanEventStreamEngine {
  private rpcUrl: string;
  private contractId?: string;
  private startLedger: number;
  private pollingIntervalMs: number;
  private topicFilters: string[];
  private onEvent?: (event: SorobanStreamEvent) => void;
  private onStatusChange?: (status: StreamingStatus) => void;
  private onRevalidate?: () => void;

  private timer: any = null;
  private isRunning = false;
  private latestLedger = 0;
  private paginationCursor?: string;
  private server: rpc.Server;

  constructor(options: SorobanEventStreamOptions = {}) {
    this.rpcUrl = options.rpcUrl || STELLAR_CONFIG.rpcUrl;
    this.contractId = options.contractId || STELLAR_CONFIG.contractId;
    this.startLedger = options.startLedger ?? 0;
    this.pollingIntervalMs = options.basePollingIntervalMs || 5000;
    this.topicFilters = options.topicFilters || DEFAULT_TOPIC_FILTERS;
    this.onEvent = options.onEvent;
    this.onStatusChange = options.onStatusChange;
    this.onRevalidate = options.onRevalidate;
    this.server = new rpc.Server(this.rpcUrl);
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.onStatusChange?.("Polling");
    this.poll();
    this.scheduleNextPoll();
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  public reconnect(): void {
    this.stop();
    this.onStatusChange?.("Reconnecting");
    setTimeout(() => {
      this.start();
    }, 1000);
  }

  public async poll(): Promise<void> {
    if (typeof document !== "undefined" && document.hidden) {
      return;
  }

    try {
      const health = await this.server.getHealth();
      const currentLedger = health.latestLedger;
      if (currentLedger && currentLedger > this.latestLedger) {
        this.latestLedger = currentLedger;
  }

      const startLcl =
        this.startLedger > 0
          ? this.startLedger
          : Math.max(1, (this.latestLedger || 100) - 100);

      const filters: rpc.GetEventsRequest["filters"] = [
          {
          type: "contract",
          contractIds: this.contractId ? [this.contractId] : [],
          topics: this.topicFilters.map((t) => [t]),
          },
      ];

      const res = await this.server.getEvents({
        startLedger: startLcl,
        filters,
        pagination: this.paginationCursor
          ? { cursor: this.paginationCursor, limit: 50 }
          : { limit: 50 },
      });

      if (res.events && res.events.length > 0) {
        for (const ev of res.events) {
          const topicName =
            ev.topic?[0] && typeof ev.topic[0] === "string"
              ? ev.topic[0]
              : "contract_event";

          const streamEvent: SorobanStreamEvent = {
            id: ev.id,
            topicName,
            topic: ev.topic as string[],
            ledger: ev.ledger,
            contractId: ev.contractId,
            data: decodeScValPayload(ev.value),
            txHash: ev.txHash,
            pagingToken: ev.pagingToken,
          };

          this.paginationCursor = ev.pagingToken || this.paginationCursor;
          this.onEvent?.(streamEvent);
        }
        this.onRevalidate?.();
      }

      this.onStatusChange?.("Connected");
    } catch (err) {
      console.warn("[SorobanEventStreamEngine] poll error:", err);
      this.onStatusChange?.("Reconnecting");
    }
  }

  private scheduleNextPoll(): void {
    if (!this.isRunning) return;
    const interval = typeof document !== "undefined" && document.hidden ? this.pollingIntervalMs * 4 : this.pollingIntervalMs;
    this.timer = setTimeout(async () => {
      await this.poll();
      this.scheduleNextPoll();
    }, interval);
  }
}
