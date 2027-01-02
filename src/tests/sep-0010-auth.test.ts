// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

// Fix jsdom Uint8Array cross-realm mismatch with node modules (@stellar/js-xdr)
if (typeof TextEncoder !== "undefined") {
  const origEncode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = function (input?: string) {
    return Buffer.from(origEncode.call(this, input));
  };
}

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Keypair, Networks, Transaction } from "@stellar/stellar-sdk";
import {
  SEP10_CHALLENGE_TIMEOUT_SECONDS,
  SEP10_DEFAULT_HOME_DOMAIN,
  SEP10_EXPIRED_EVENT,
  STORAGE_KEY_SEP10_SESSION,
  authenticatedFetch,
  buildSep10ChallengeTransaction,
  getActiveSep10Session,
  saveSep10Session,
  verifySep10SignedChallenge,
  type Sep10AuthSession,
} from "../lib/sep10Auth";
import {
  SEP10_REFRESH_LEAD_MS,
  getSep10RefreshDelayMs,
  onSep10SessionExpired,
  scheduleSep10Refresh,
  verifySep10ChallengeDomain,
} from "../lib/sep10Session";

const PASSPHRASE = Networks.TESTNET;

describe("SEP-0010 Stellar Web Authentication JWT lifecycle (#427)", () => {
  const server = Keypair.random();
  const client = Keypair.random();

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const challenge = (domain = SEP10_DEFAULT_HOME_DOMAIN) =>
    buildSep10ChallengeTransaction(client.publicKey(), domain, server, PASSPHRASE);

  const clientSigned = (xdrString: string) => {
    const tx = new Transaction(xdrString, PASSPHRASE);
    tx.sign(client);
    return tx.toXDR();
  };

  const makeSession = (expiresAt: number): Sep10AuthSession => ({
    token: "header.payload.sig",
    address: client.publicKey(),
    role: "affiliate",
    issuedAt: Date.now(),
    expiresAt,
    homeDomain: SEP10_DEFAULT_HOME_DOMAIN,
  });

  describe("challenge decoding and time bounds", () => {
    it("decodes a challenge with a manageData auth op sourced from the client", () => {
      const built = challenge();
      const tx = new Transaction(built.transactionXdr, PASSPHRASE);

      expect(tx.source).toBe(server.publicKey());
      expect(tx.operations).toHaveLength(1);
      const op = tx.operations[0] as any;
      expect(op.type).toBe("manageData");
      expect(op.name).toBe(`${SEP10_DEFAULT_HOME_DOMAIN} auth`);
      expect(op.source).toBe(client.publicKey());
    });

    it("bounds the challenge to the 5 minute timeout window", () => {
      const built = challenge();
      const tx = new Transaction(built.transactionXdr, PASSPHRASE);
      const min = Number(tx.timeBounds!.minTime);
      const max = Number(tx.timeBounds!.maxTime);

      expect(max - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(
        SEP10_CHALLENGE_TIMEOUT_SECONDS,
      );
      expect(max - Math.floor(Date.now() / 1000)).toBeGreaterThan(
        SEP10_CHALLENGE_TIMEOUT_SECONDS - 5,
      );
      expect(min).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
      expect(built.expiresAt).toBe(max * 1000);
    });

    it("accepts a client-signed challenge inside its time bounds", () => {
      const built = challenge();
      const result = verifySep10SignedChallenge(
        clientSigned(built.transactionXdr),
        client.publicKey(),
        server.publicKey(),
        PASSPHRASE,
      );
      expect(result).toEqual({ valid: true, clientAddress: client.publicKey() });
    });

    it("rejects a challenge after its max time has passed", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const signed = clientSigned(challenge().transactionXdr);

      vi.setSystemTime(
        new Date("2026-01-01T00:00:00Z").getTime() + (SEP10_CHALLENGE_TIMEOUT_SECONDS + 5) * 1000,
      );
      const result = verifySep10SignedChallenge(
        signed,
        client.publicKey(),
        server.publicKey(),
        PASSPHRASE,
      );
      expect(result.valid).toBe(false);
      expect(result.error).toMatch(/expired/i);
    });

    it("rejects a challenge that is not yet valid", () => {
      vi.useFakeTimers();
      const base = new Date("2026-01-01T00:00:00Z").getTime();
      vi.setSystemTime(base);
      const signed = clientSigned(challenge().transactionXdr);

      vi.setSystemTime(base - 120_000);
      expect(
        verifySep10SignedChallenge(signed, client.publicKey(), server.publicKey(), PASSPHRASE)
          .valid,
      ).toBe(false);
    });

    it("rejects a challenge the client has not signed", () => {
      const result = verifySep10SignedChallenge(
        challenge().transactionXdr,
        client.publicKey(),
        server.publicKey(),
        PASSPHRASE,
      );
      expect(result.valid).toBe(false);
      expect(result.error).toMatch(/client signature/i);
    });

    it("rejects a challenge not signed by the expected server key", () => {
      const result = verifySep10SignedChallenge(
        clientSigned(challenge().transactionXdr),
        client.publicKey(),
        Keypair.random().publicKey(),
        PASSPHRASE,
      );
      expect(result.valid).toBe(false);
      expect(result.error).toMatch(/server signature/i);
    });
  });

  describe("home domain verification", () => {
    it("accepts a challenge for the expected backend domain", () => {
      expect(
        verifySep10ChallengeDomain(
          challenge("stormsale.app").transactionXdr,
          "stormsale.app",
          PASSPHRASE,
        ),
      ).toEqual({ valid: true });
    });

    it("rejects a challenge issued for a different domain", () => {
      const result = verifySep10ChallengeDomain(
        challenge("evil.example").transactionXdr,
        "stormsale.app",
        PASSPHRASE,
      );
      expect(result.valid).toBe(false);
      expect(result.error).toMatch(/does not match expected domain "stormsale.app"/);
    });

    it("rejects a domain that only shares a prefix with the expected one", () => {
      const result = verifySep10ChallengeDomain(
        challenge("stormsale.app.evil.example").transactionXdr,
        "stormsale.app",
        PASSPHRASE,
      );
      expect(result.valid).toBe(false);
    });

    it("rejects malformed XDR without throwing", () => {
      expect(verifySep10ChallengeDomain("garbage", "stormsale.app", PASSPHRASE).valid).toBe(false);
    });
  });

  describe("automatic JWT refresh 5 minutes before expiry", () => {
    it("uses a 5 minute lead time", () => {
      expect(SEP10_REFRESH_LEAD_MS).toBe(5 * 60 * 1000);
    });

    it("computes the delay as time-to-expiry minus the lead, never negative", () => {
      const now = 1_000_000;
      expect(getSep10RefreshDelayMs({ expiresAt: now + 3_600_000 }, now)).toBe(3_600_000 - 300_000);
      expect(getSep10RefreshDelayMs({ expiresAt: now + 60_000 }, now)).toBe(0);
      expect(getSep10RefreshDelayMs({ expiresAt: now - 1 }, now)).toBe(0);
    });

    it("fires the refresh exactly 5 minutes before the token expires", async () => {
      vi.useFakeTimers();
      const refresh = vi.fn();
      scheduleSep10Refresh({ expiresAt: Date.now() + 3_600_000 }, refresh);

      await vi.advanceTimersByTimeAsync(3_600_000 - SEP10_REFRESH_LEAD_MS - 1);
      expect(refresh).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("refreshes immediately when the token is already inside the lead window", async () => {
      vi.useFakeTimers();
      const refresh = vi.fn();
      scheduleSep10Refresh({ expiresAt: Date.now() + 60_000 }, refresh);
      await vi.advanceTimersByTimeAsync(0);
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("does not refresh after being cancelled (logout or unmount)", async () => {
      vi.useFakeTimers();
      const refresh = vi.fn();
      const cancel = scheduleSep10Refresh({ expiresAt: Date.now() + 3_600_000 }, refresh);
      cancel();
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  describe("401 Unauthorized handling", () => {
    it("clears the session and notifies the UI so the sign-in modal can open", async () => {
      saveSep10Session(makeSession(Date.now() + 3_600_000));
      expect(getActiveSep10Session()).not.toBeNull();

      const onExpired = vi.fn();
      const stop = onSep10SessionExpired(onExpired);
      const fetchFn = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));

      const response = await authenticatedFetch("/api/private", {}, { fetchFn });

      expect(response.status).toBe(401);
      expect(fetchFn.mock.calls[0][1].headers.get("Authorization")).toMatch(/^Bearer /);
      expect(getActiveSep10Session()).toBeNull();
      expect(window.localStorage.getItem(STORAGE_KEY_SEP10_SESSION)).toBeNull();
      expect(onExpired).toHaveBeenCalledTimes(1);
      stop();
    });

    it("dispatches the expiry event on window", async () => {
      const listener = vi.fn();
      window.addEventListener(SEP10_EXPIRED_EVENT, listener);
      const fetchFn = vi.fn().mockResolvedValue(new Response("", { status: 401 }));

      await authenticatedFetch("/api/private", {}, { fetchFn });

      expect(listener).toHaveBeenCalledTimes(1);
      window.removeEventListener(SEP10_EXPIRED_EVENT, listener);
    });

    it("does not touch the session on successful responses", async () => {
      saveSep10Session(makeSession(Date.now() + 3_600_000));
      const onExpired = vi.fn();
      const stop = onSep10SessionExpired(onExpired);
      const fetchFn = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));

      await authenticatedFetch("/api/private", {}, { fetchFn });

      expect(getActiveSep10Session()).not.toBeNull();
      expect(onExpired).not.toHaveBeenCalled();
      stop();
    });

    it("stops notifying once the listener is removed", async () => {
      const onExpired = vi.fn();
      onSep10SessionExpired(onExpired)();
      const fetchFn = vi.fn().mockResolvedValue(new Response("", { status: 401 }));

      await authenticatedFetch("/api/private", {}, { fetchFn });
      expect(onExpired).not.toHaveBeenCalled();
    });

    it("retries once with a refreshed token when a refresh callback returns one", async () => {
      saveSep10Session(makeSession(Date.now() + 3_600_000));
      const fetchFn = vi
        .fn()
        .mockResolvedValueOnce(new Response("", { status: 401 }))
        .mockResolvedValueOnce(new Response("{}", { status: 200 }));

      const response = await authenticatedFetch(
        "/api/private",
        {},
        { fetchFn, onTokenExpired: async () => "fresh.jwt.token" },
      );

      expect(response.status).toBe(200);
      expect(fetchFn).toHaveBeenCalledTimes(2);
      expect(fetchFn.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer fresh.jwt.token");
    });
  });
});
