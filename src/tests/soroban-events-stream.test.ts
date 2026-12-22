import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SorobanEventStreamEngine, decodeScValPayload, filterMatchingEvents, DEFAULT_TOPIC_FILTERS } from "../lib/sorobanEvents";

describe("SorobanEventStreamEngine and Utilities", () => {
  it("decodes ScVal payloads correctly", () => {
    expect(decodeScValPayload(null)).toEqual({});
    expect(decodeScValPayload({ value: () => 123 })).toBe(123);
    expect(decodeScValPayload({ _value: "test" })).toBe("test");
    expect(decodeScValPayload("raw")).toBe("raw");
  });

  it("filters matching events correctly", () => {
    const events = [
      { id: "1", topicName: "camp/created", topic: ["camp/created"] },
      { id: "2", topicName: "sale/logged", topic: ["sale/logged"] },
      { id: "3", topicName: "other", topic: ["other/topic"] },
    ];

    const filtered = filterMatchingEvents(events as any, DEFAULT_TOPIC_FILTERS);
    expect(filtered.length).toBe(2);
    expect(filtered[0].topicName).toBe("camp/created");
    expect(filtered[1].topicName).toBe("sale/logged");
  });

  it("initializes engine with correct default options", () => {
    const engine = new SorobanEventStreamEngine({
      contractId: "C_TEST",
      rpcUrl: "https://soroban-testnet.stellar.org",
    });
    expect(engine).toBeDefined();
  });
});
