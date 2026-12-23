// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const discover = vi.hoisted(() => vi.fn());
vi.mock("../lib/sep24", () => ({ discoverTransferServer: discover }));

import {
  TESTNET_ANCHOR_DOMAIN,
  checkSep24WithdrawAvailability,
  getAutoSwapAvailability,
  resolveAnchorDomain,
} from "../lib/anchorHealth";

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  discover.mockResolvedValue("https://anchor.example/sep24/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("resolveAnchorDomain", () => {
  it("prefers the configured domain on either network", () => {
    expect(resolveAnchorDomain("PUBLIC", " anchor.example ")).toBe("anchor.example");
    expect(resolveAnchorDomain("TESTNET", "anchor.example")).toBe("anchor.example");
  });
  it("falls back to the SDF test anchor on Testnet only", () => {
    expect(resolveAnchorDomain("TESTNET", undefined)).toBe(TESTNET_ANCHOR_DOMAIN);
    expect(resolveAnchorDomain("PUBLIC", undefined)).toBeNull();
    expect(resolveAnchorDomain("PUBLIC", "  ")).toBeNull();
  });
});

describe("checkSep24WithdrawAvailability", () => {
  it("is unavailable, with the reason, when no anchor is configured", async () => {
    const result = await checkSep24WithdrawAvailability(null, "USDC");
    expect(result).toEqual({ status: "unavailable", reason: expect.stringContaining("VITE_SEP24_ANCHOR_DOMAIN") });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is available when /info enables withdrawals for the asset", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ withdraw: { USDC: { enabled: true } } }));
    expect(await checkSep24WithdrawAvailability("anchor.example", "USDC")).toEqual({ status: "available" });
    expect(fetchMock).toHaveBeenCalledWith("https://anchor.example/sep24/info", expect.any(Object));
  });

  it("is unavailable when the asset is disabled or missing", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ withdraw: { USDC: { enabled: false } } }));
    const disabled = await checkSep24WithdrawAvailability("anchor.example", "USDC");
    expect(disabled.status).toBe("unavailable");
    fetchMock.mockResolvedValue(jsonResponse({ withdraw: {} }));
    expect((await checkSep24WithdrawAvailability("anchor.example", "USDC")).status).toBe("unavailable");
    fetchMock.mockResolvedValue(jsonResponse({ deposit: { USDC: { enabled: true } } }));
    expect((await checkSep24WithdrawAvailability("anchor.example", "USDC")).status).toBe("unavailable");
  });

  it("is unavailable on an HTTP error, invalid JSON, or a network failure", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, 503));
    const http = await checkSep24WithdrawAvailability("anchor.example", "USDC");
    expect(http).toEqual({ status: "unavailable", reason: expect.stringContaining("HTTP 503") });

    fetchMock.mockResolvedValue(new Response("not json", { status: 200 }));
    expect((await checkSep24WithdrawAvailability("anchor.example", "USDC")).status).toBe("unavailable");

    fetchMock.mockRejectedValue(new Error("connection refused"));
    expect(await checkSep24WithdrawAvailability("anchor.example", "USDC")).toEqual({
      status: "unavailable",
      reason: expect.stringContaining("connection refused"),
    });
  });

  it("is unavailable when the anchor's stellar.toml cannot be discovered", async () => {
    discover.mockRejectedValue(new Error("stellar.toml for anchor.example does not declare TRANSFER_SERVER_SEP0024"));
    const result = await checkSep24WithdrawAvailability("anchor.example", "USDC");
    expect(result).toEqual({ status: "unavailable", reason: expect.stringContaining("TRANSFER_SERVER_SEP0024") });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getAutoSwapAvailability", () => {
  it("is a labelled preview on Testnet", () => {
    expect(getAutoSwapAvailability("TESTNET", undefined)).toEqual({ status: "available", preview: true });
  });
  it("is unavailable on Mainnet without a real router", () => {
    expect(getAutoSwapAvailability("PUBLIC", undefined).status).toBe("unavailable");
    expect(getAutoSwapAvailability("PUBLIC", "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAASOROSW").status).toBe(
      "unavailable",
    );
  });
  it("is available on Mainnet with a configured router", () => {
    expect(
      getAutoSwapAvailability("PUBLIC", "CBQHNAXSI55GX2GN6D67GK7BHVPSLJUGZQEU7WJ5LKR5PNUCGLIMAO4K"),
    ).toEqual({ status: "available" });
  });
});
