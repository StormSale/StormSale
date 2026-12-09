import { describe, it, expect } from "vitest";
import { FriendbotFaucetClient, isValidStellarPublicKey } from "./friendbotFaucet";

const VALID_PUBKEY = "G" + "A".repeat(55);

describe("FriendbotFaucetClient", () => {
  it("validates Stellar G-address format", () => {
    expect(isValidStellarPublicKey(VALID_PUBKEY)).toBe(true);
    expect(isValidStellarPublicKey("S" + "A".repeat(55))).toBe(false);
    expect(isValidStellarPublicKey("invalid")).toBe(false);
  });

  it("funds account with 10,000 testnet XLM and enforces client cooldown", async () => {
    let clock = 1_000_000;
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ hash: "abc" }), { status: 200 });

    const client = new FriendbotFaucetClient({
      fetchImpl: mockFetch,
      cooldownMs: 30_000,
      nowMs: () => clock,
    });

    const first = await client.requestFunds(VALID_PUBKEY);
    expect(first.ok).toBe(true);
    expect(first.fundedXlm).toBe(10_000);

    clock += 10_000;
    const second = await client.requestFunds(VALID_PUBKEY);
    expect(second.ok).toBe(false);
    expect(second.rateLimited).toBe(true);
    expect(second.retryAfterSeconds).toBe(20);
  });

  it("handles HTTP 429 rate-limit responses with Retry-After header", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("Too Many Requests", {
        status: 429,
        headers: { "retry-after": "45" },
      });

    const client = new FriendbotFaucetClient({ fetchImpl: mockFetch });
    const res = await client.requestFunds(VALID_PUBKEY);
    expect(res.ok).toBe(false);
    expect(res.rateLimited).toBe(true);
    expect(res.retryAfterSeconds).toBe(45);
  });
});
