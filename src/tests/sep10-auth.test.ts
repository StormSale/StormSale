// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

// Fix jsdom Uint8Array cross-realm mismatch with node modules (@stellar/js-xdr)
if (typeof TextEncoder !== "undefined") {
  const origEncode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = function (input?: string) {
    const arr = origEncode.call(this, input);
    return Buffer.from(arr);
  };
}

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Keypair, Networks, Transaction } from "@stellar/stellar-sdk";
import {
  buildSep10ChallengeTransaction,
  verifySep10SignedChallenge,
  issueRoleScopedJwt,
  verifyJwtToken,
  authenticateWithSep10,
  saveSep10Session,
  getActiveSep10Session,
  clearSep10Session,
  fetchLiveSep10Challenge,
  submitSep10SignedChallenge,
  signSep10ChallengeWithConnector,
  getSep10AuthHeaders,
  isSep10SessionExpired,
  authenticatedFetch,
  SEP10_DEFAULT_HOME_DOMAIN,
  SEP10_EXPIRED_EVENT,
} from "../lib/sep10Auth";
import { Web3Provider, useWeb3 } from "../context/Web3Context";

const mockSignFreighter = vi.fn();
vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    checkFreighterInstalled: vi.fn().mockResolvedValue(true),
    connectFreighterWallet: vi
      .fn()
      .mockResolvedValue("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"),
    signFreighterTransaction: (xdr: string, opts: any) => mockSignFreighter(xdr, opts),
  };
});

vi.mock("../utils/api", () => ({
  registerUser: vi
    .fn()
    .mockImplementation((addr, role) =>
      Promise.resolve({ success: true, address: addr, role: role || "affiliate" }),
    ),
}));

describe("Stellar SEP-0010 Challenge-Response Authentication Suite (#112)", () => {
  const testClient = Keypair.random();
  const clientAddress = testClient.publicKey();
  let localStorageMock: Record<string, string> = {};

  beforeEach(() => {
    localStorageMock = {};
    const mockStorage = {
      getItem: (key: string) => localStorageMock[key] ?? null,
      setItem: (key: string, val: string) => {
        localStorageMock[key] = val;
      },
      removeItem: (key: string) => {
        delete localStorageMock[key];
      },
      clear: () => {
        localStorageMock = {};
      },
      length: 0,
      key: () => null,
    };
    Object.defineProperty(window, "localStorage", {
      value: mockStorage,
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  /* =========================================================================
     1. CHALLENGE TRANSACTION GENERATION
     ========================================================================= */

  describe("Challenge Transaction Generation", () => {
    it("generates a cryptographically valid SEP-0010 challenge transaction", () => {
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);

      expect(challenge.transactionXdr).toBeDefined();
      expect(typeof challenge.transactionXdr).toBe("string");
      expect(challenge.serverPublicKey).toBeDefined();
      expect(challenge.clientPublicKey).toBe(clientAddress);
      expect(challenge.nonce).toHaveLength(64);
      expect(challenge.networkPassphrase).toBe(Networks.TESTNET);
      expect(challenge.expiresAt).toBeGreaterThan(Date.now());
    });

    it("throws an error if client address is missing", () => {
      expect(() => {
        buildSep10ChallengeTransaction("");
      }).toThrow("Client Stellar address is required to construct SEP-0010 challenge.");
    });
  });

  /* =========================================================================
     2. SIGNATURE VERIFICATION
     ========================================================================= */

  describe("SEP-0010 Challenge Verification", () => {
    it("verifies a validly dual-signed challenge transaction", () => {
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);

      // Client signs the challenge transaction
      const tx = new Transaction(challenge.transactionXdr, challenge.networkPassphrase);
      tx.sign(testClient);
      const signedXdr = tx.toXDR();

      const result = verifySep10SignedChallenge(
        signedXdr,
        clientAddress,
        challenge.serverPublicKey,
        challenge.networkPassphrase,
      );

      expect(result.valid).toBe(true);
      expect(result.clientAddress).toBe(clientAddress);
    });

    it("rejects mock simulated MOCK_SIGNED_ string as invalid XDR", () => {
      const mockXdr = `MOCK_SIGNED_${clientAddress}_nonce123`;
      const result = verifySep10SignedChallenge(mockXdr, clientAddress);

      expect(result.valid).toBe(false);
    });

    it("rejects challenge when client signature is missing", () => {
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);
      // Unsigned by client (only signed by server)
      const result = verifySep10SignedChallenge(
        challenge.transactionXdr,
        clientAddress,
        challenge.serverPublicKey,
        challenge.networkPassphrase,
      );

      expect(result.valid).toBe(false);
      expect(result.error).toContain("Missing or invalid client signature");
    });

    it("rejects challenge signed by a different unmatching keypair", () => {
      const rogueKey = Keypair.random();
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);

      const tx = new Transaction(challenge.transactionXdr, challenge.networkPassphrase);
      tx.sign(rogueKey);
      const signedXdr = tx.toXDR();

      const result = verifySep10SignedChallenge(
        signedXdr,
        clientAddress,
        challenge.serverPublicKey,
        challenge.networkPassphrase,
      );

      expect(result.valid).toBe(false);
      expect(result.error).toContain("Missing or invalid client signature");
    });
  });

  /* =========================================================================
     3. ROLE-SCOPED JWT ISSUANCE & VERIFICATION
     ========================================================================= */

  describe("Role-Scoped JWT Issuance and Verification", () => {
    it("issues and validates a role-scoped JWT token", () => {
      const token = issueRoleScopedJwt(clientAddress, "advertiser", SEP10_DEFAULT_HOME_DOMAIN);

      expect(typeof token).toBe("string");
      const parts = token.split(".");
      expect(parts).toHaveLength(3);

      const verified = verifyJwtToken(token);
      expect(verified.valid).toBe(true);
      expect(verified.payload?.sub).toBe(clientAddress);
      expect(verified.payload?.role).toBe("advertiser");
      expect(verified.payload?.iss).toBe(SEP10_DEFAULT_HOME_DOMAIN);
      expect(verified.payload?.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    });

    it("rejects tampered JWT tokens", () => {
      const token = issueRoleScopedJwt(clientAddress, "affiliate");
      const parts = token.split(".");

      // Tamper with payload
      const tamperedPayload = btoa(JSON.stringify({ sub: clientAddress, role: "admin_superuser" }));
      const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

      const res = verifyJwtToken(tamperedToken);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("Invalid token signature");
    });

    it("rejects unsigned or malformed tokens", () => {
      const unsignedToken = "header.payload";
      const res = verifyJwtToken(unsignedToken);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("Invalid JWT structure");
    });

    it("rejects forged tokens with arbitrary signature", () => {
      const validToken = issueRoleScopedJwt(clientAddress, "affiliate");
      const parts = validToken.split(".");
      const forgedToken = `${parts[0]}.${parts[1]}.c29tZV9mb3JnZWRfc2lnbmF0dXJl`;
      const res = verifyJwtToken(forgedToken);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("Invalid token signature");
    });

    it("rejects expired JWT tokens", () => {
      // Issue token with 0 second expiration
      const expiredToken = issueRoleScopedJwt(
        clientAddress,
        "affiliate",
        SEP10_DEFAULT_HOME_DOMAIN,
        -10,
      );

      const res = verifyJwtToken(expiredToken);
      expect(res.valid).toBe(false);
      expect(res.error).toBe("Token has expired");
    });
  });

  /* =========================================================================
     4. FREIGHTER CHALLENGE AUTHENTICATION WORKFLOW
     ========================================================================= */

  describe("End-to-End SEP-0010 Authentication Flow", () => {
    it("completes mock SEP-0010 authentication flow seamlessly", async () => {
      const res = await authenticateWithSep10(clientAddress, "merchant", true);

      expect(res.success).toBe(true);
      expect(res.token).toBeDefined();
      expect(res.session?.role).toBe("merchant");
      expect(res.session?.address).toBe(clientAddress);

      const stored = getActiveSep10Session();
      expect(stored?.token).toBe(res.token);
    });

    it("completes Freighter SEP-0010 authentication flow when signed against live backend", async () => {
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);
      const issuedJwt = issueRoleScopedJwt(clientAddress, "affiliate", SEP10_DEFAULT_HOME_DOMAIN);
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/challenge")) {
          return new Response(
            JSON.stringify({
              transaction: challenge.transactionXdr,
              network_passphrase: challenge.networkPassphrase,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ token: issuedJwt, role: "affiliate" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      mockSignFreighter.mockImplementationOnce(async (xdr: string, opts: any) => {
        const tx = new Transaction(xdr, opts.networkPassphrase);
        tx.sign(testClient);
        return tx.toXDR();
      });

      const res = await authenticateWithSep10(
        clientAddress,
        "affiliate",
        false,
        SEP10_DEFAULT_HOME_DOMAIN,
        {
          connectorType: "freighter",
          fetchFn: mockFetch as unknown as typeof fetch,
          apiBaseUrl: "https://api.stormsale.test",
        },
      );

      expect(res.success).toBe(true);
      expect(res.token).toBe(issuedJwt);
      expect(res.session?.address).toBe(clientAddress);
      expect(mockSignFreighter).toHaveBeenCalled();
      expect(mockFetch).toHaveBeenCalledWith(
        `https://api.stormsale.test/api/auth/challenge?account=${encodeURIComponent(clientAddress)}`,
        expect.objectContaining({ method: "GET" }),
      );
      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.stormsale.test/api/auth/token",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("handles Freighter rejection gracefully without mock fallback", async () => {
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);
      const mockFetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            transaction: challenge.transactionXdr,
            network_passphrase: challenge.networkPassphrase,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

      mockSignFreighter.mockRejectedValueOnce(new Error("User rejected Freighter signing"));

      const res = await authenticateWithSep10(
        clientAddress,
        "affiliate",
        false,
        SEP10_DEFAULT_HOME_DOMAIN,
        {
          connectorType: "freighter",
          fetchFn: mockFetch as unknown as typeof fetch,
          apiBaseUrl: "https://api.stormsale.test",
        },
      );

      expect(res.success).toBe(false);
      expect(res.error).toContain("User rejected Freighter signing");
    });

    it("fails cleanly when backend challenge or token endpoint returns an HTTP error", async () => {
      const errFetch = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Account not allowed" }), { status: 403 }),
      );
      await expect(
        fetchLiveSep10Challenge(clientAddress, {
          fetchFn: errFetch as unknown as typeof fetch,
          apiBaseUrl: "https://api.stormsale.test",
        }),
      ).rejects.toThrow("Account not allowed");

      const tokenErrFetch = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Invalid challenge signature" }), { status: 401 }),
      );
      await expect(
        submitSep10SignedChallenge("AAAA", {
          fetchFn: tokenErrFetch as unknown as typeof fetch,
          apiBaseUrl: "https://api.stormsale.test",
        }),
      ).rejects.toThrow("Invalid challenge signature");
    });

    it("signs SEP-10 challenges with Albedo and xBull globals when present and rejects unavailable connectors", async () => {
      const challenge = buildSep10ChallengeTransaction(clientAddress, SEP10_DEFAULT_HOME_DOMAIN);
      (globalThis as any).albedo = {
        tx: vi.fn().mockResolvedValue({ signed_envelope_xdr: "SIGNED_ALBEDO_XDR" }),
      };
      (globalThis as any).xBullSDK = {
        sign: vi.fn().mockResolvedValue("SIGNED_XBULL_XDR"),
      };
      try {
        const albedoSigned = await signSep10ChallengeWithConnector(
          challenge.transactionXdr,
          "albedo",
          challenge.networkPassphrase,
        );
        expect(albedoSigned).toBe("SIGNED_ALBEDO_XDR");

        const xbullSigned = await signSep10ChallengeWithConnector(
          challenge.transactionXdr,
          "xbull",
          challenge.networkPassphrase,
        );
        expect(xbullSigned).toBe("SIGNED_XBULL_XDR");
      } finally {
        delete (globalThis as any).albedo;
        delete (globalThis as any).xBullSDK;
      }

      await expect(
        signSep10ChallengeWithConnector(challenge.transactionXdr, "readonly"),
      ).rejects.toThrow(/cannot sign a live SEP-10 challenge/);
    });

    it("attaches Bearer JWT headers and retries once on 401 via authenticatedFetch", async () => {
      const initialToken = issueRoleScopedJwt(clientAddress, "affiliate");
      const refreshedToken = issueRoleScopedJwt(clientAddress, "affiliate");
      saveSep10Session({
        token: initialToken,
        address: clientAddress,
        role: "affiliate",
        issuedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        homeDomain: SEP10_DEFAULT_HOME_DOMAIN,
      });

      expect(getSep10AuthHeaders()).toEqual({ Authorization: `Bearer ${initialToken}` });
      expect(isSep10SessionExpired(getActiveSep10Session())).toBe(false);

      const expiredListener = vi.fn();
      window.addEventListener(SEP10_EXPIRED_EVENT, expiredListener);

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Expired" }), { status: 401 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

      const res = await authenticatedFetch(
        "https://api.stormsale.test/api/campaigns",
        { method: "GET" },
        {
          fetchFn: mockFetch as unknown as typeof fetch,
          onTokenExpired: async () => refreshedToken,
        },
      );

      window.removeEventListener(SEP10_EXPIRED_EVENT, expiredListener);

      expect(res.status).toBe(200);
      expect(expiredListener).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const firstHeaders = new Headers((mockFetch.mock.calls[0][1] as RequestInit).headers);
      const secondHeaders = new Headers((mockFetch.mock.calls[1][1] as RequestInit).headers);
      expect(firstHeaders.get("Authorization")).toBe(`Bearer ${initialToken}`);
      expect(secondHeaders.get("Authorization")).toBe(`Bearer ${refreshedToken}`);
    });
  });

  /* =========================================================================
     5. SESSION STORAGE & WEB3 CONTEXT INTEGRATION
     ========================================================================= */

  describe("Storage and Web3Context Integration", () => {
    it("stores and clears active sessions in localStorage", () => {
      const now = Date.now();
      saveSep10Session({
        token: "jwt_token_123",
        address: clientAddress,
        role: "auditor",
        issuedAt: now,
        expiresAt: now + 3600_000,
        homeDomain: SEP10_DEFAULT_HOME_DOMAIN,
      });

      const active = getActiveSep10Session();
      expect(active?.token).toBe("jwt_token_123");
      expect(active?.role).toBe("auditor");

      clearSep10Session();
      expect(getActiveSep10Session()).toBeNull();
    });

    it("integrates authenticateSep10 and cleans up session upon disconnect in Web3Context", async () => {
      const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(Web3Provider, null, children);

      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.connectWallet("mock");
      });

      expect(result.current.isConnected).toBe(true);

      let authRes: any;
      await act(async () => {
        authRes = await result.current.authenticateSep10("advertiser");
      });

      expect(authRes.success).toBe(true);
      expect(result.current.sep10Session).toBeDefined();
      expect(result.current.userRole).toBe("advertiser");

      act(() => {
        result.current.disconnectWallet();
      });

      expect(result.current.sep10Session).toBeNull();
      expect(getActiveSep10Session()).toBeNull();
    });
  });
});
