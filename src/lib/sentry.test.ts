import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Sentry from "@sentry/react";
import { beforeSend, scrubString, setWeb3SentryContext } from "./sentry";

vi.mock("@sentry/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sentry/react")>();
  return {
    ...actual,
    setTag: vi.fn(),
    addBreadcrumb: vi.fn(),
  };
});

describe("Sentry Web3 Context Tagging & Secret/JWT Scrubbing (#745)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("attaches stellar_network, connector_type, and contract_id tags and records a breadcrumb", () => {
    setWeb3SentryContext({
      stellarNetwork: "TESTNET",
      connectorType: "freighter",
      contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
    });

    expect(Sentry.setTag).toHaveBeenCalledWith("stellar_network", "TESTNET");
    expect(Sentry.setTag).toHaveBeenCalledWith("connector_type", "freighter");
    expect(Sentry.setTag).toHaveBeenCalledWith(
      "contract_id",
      "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
    );
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "web3.context",
        level: "info",
        data: {
          stellar_network: "TESTNET",
          connector_type: "freighter",
          contract_id: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
        },
      }),
    );
  });

  it("redacts 56-char S... Stellar secret keys before sending", () => {
    const secretA = "S" + "A2BCDEFGHIJKLMNOPQRSTUVWXYZ234567".repeat(2).slice(0, 55);
    const secretZ = "S" + "Z765432ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(2).slice(0, 55);

    const scrubbed = beforeSend({
      message: `Signing failed with ${secretA} and backup ${secretZ}`,
      extra: { raw: secretZ },
    });

    expect(scrubbed.message).not.toContain(secretA);
    expect(scrubbed.message).not.toContain(secretZ);
    expect(scrubbed.message).toContain("[REDACTED_STELLAR_SECRET]");
    expect((scrubbed.extra as { raw: string }).raw).toBe("[REDACTED_STELLAR_SECRET]");
  });

  it("redacts JWT tokens in beforeSend and scrubString", () => {
    const fakeJwt = [
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "eyJzdWIiOiJHQUFBIn0",
      "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
    ].join(".");

    expect(scrubString(`Bearer ${fakeJwt}`)).toBe("Bearer [REDACTED_JWT]");

    const scrubbed = beforeSend({
      message: `SEP-10 session error: ${fakeJwt}`,
      breadcrumbs: [{ message: `Auth header ${fakeJwt}` }],
    });

    expect(scrubbed.message).not.toContain(fakeJwt);
    expect(scrubbed.message).toContain("[REDACTED_JWT]");
    expect(scrubbed.breadcrumbs[0].message).toContain("[REDACTED_JWT]");
  });
});
