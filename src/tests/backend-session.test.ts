// @vitest-environment node
// Node environment: ed25519 signing rejects jsdom-realm Uint8Arrays. A minimal
// window with sessionStorage stands in for the browser.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  backendAuthHeaders,
  backendRequest,
  clearBackendSession,
  finishBackendPasskeyLink,
  getBackendSession,
  BackendRequestError,
} from "../lib/backendSession";

const session = (overrides: Partial<Record<string, unknown>> = {}) => ({
  token: "tok",
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  address: "GADDR",
  credentialId: "cred",
  isAdmin: false,
  ...overrides,
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  clear() {
    this.data.clear();
  }
}
const storage = new MemoryStorage();
vi.stubGlobal("window", { sessionStorage: storage, dispatchEvent: () => true });

describe("backend session client", () => {
  beforeEach(() => {
    storage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("window", { sessionStorage: storage, dispatchEvent: () => true });
  });

  it("stores the session from passkey linking and signs the ownership message (SEP-53)", async () => {
    const keypair = Keypair.random();
    const fetchMock = vi.fn(async () =>
      jsonResponse(201, session({ address: keypair.publicKey() })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const message = "StormSale: link this device passkey\nChallenge: abc";
    await finishBackendPasskeyLink({
      keypair,
      ownershipMessage: message,
      registration: {
        id: "id",
        rawId: "id",
        type: "public-key",
        response: { clientDataJSON: "x", attestationObject: "y" },
        clientExtensionResults: {},
      },
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    const digest = new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`Stellar Signed Message:\n${message}`),
      ),
    );
    expect(
      keypair.verify(Buffer.from(digest), Buffer.from(body.ownershipSignature, "base64")),
    ).toBe(true);
    expect(getBackendSession(keypair.publicKey())?.token).toBe("tok");
    expect(backendAuthHeaders()).toEqual({ Authorization: "Bearer tok" });
  });

  it("ignores expired sessions and sessions for another account", () => {
    storage.setItem(
      "stormsale_backend_session_v1",
      JSON.stringify(session({ expiresAt: new Date(Date.now() - 1000).toISOString() })),
    );
    expect(getBackendSession()).toBeNull();

    storage.setItem("stormsale_backend_session_v1", JSON.stringify(session()));
    expect(getBackendSession("GOTHER")).toBeNull();
    expect(getBackendSession("GADDR")).not.toBeNull();
    clearBackendSession();
    expect(getBackendSession()).toBeNull();
  });

  it("clears a revoked session on 401 and surfaces the error code", async () => {
    storage.setItem("stormsale_backend_session_v1", JSON.stringify(session()));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(401, { error: "revoked", code: "PASSKEY_NOT_REGISTERED" })),
    );
    const err = (await backendRequest("/auth/me").catch((e: unknown) => e)) as BackendRequestError;
    expect(err).toBeInstanceOf(BackendRequestError);
    expect(err.status).toBe(401);
    expect(err.code).toBe("PASSKEY_NOT_REGISTERED");
    expect(getBackendSession()).toBeNull();
  });
});
