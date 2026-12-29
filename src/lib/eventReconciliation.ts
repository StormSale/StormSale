/**
 * Reconciles optimistic UI entries with on-chain Soroban event payloads.
 */
import type { SorobanStreamEvent } from "./sorobanEvents";

export interface OptimisticEntry {
  id: string;
  topicName: string;
  /** Expected on-chain value, e.g. the amount the UI showed optimistically. */
  expected: Record<string, unknown>;
  status: "pending" | "confirmed" | "corrected";
  /** The authoritative on-chain value once an event has arrived. */
  actual?: Record<string, unknown>;
}

/**
 * Matches the first pending entry for the event's topic. A matching payload confirms it; a
 * differing payload marks it `corrected` and keeps the on-chain values as the source of truth.
 * Entries already reconciled are never touched, so replayed events cannot flip state twice.
 */
export function reconcileOptimistic(
  entries: OptimisticEntry[],
  event: SorobanStreamEvent,
): OptimisticEntry[] {
  const index = entries.findIndex((e) => e.status === "pending" && e.topicName === event.topicName);
  if (index === -1 || !event.value || typeof event.value !== "object") return entries;

  const actual = event.value as Record<string, unknown>;
  const matches = Object.entries(entries[index].expected).every(
    ([key, value]) => String(actual[key]) === String(value),
  );
  return entries.map((entry, i) =>
    i === index ? { ...entry, actual, status: matches ? "confirmed" : "corrected" } : entry,
  );
}
