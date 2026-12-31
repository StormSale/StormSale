// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { Keypair } from "@stellar/stellar-sdk";
import type { HorizonAccountState } from "../lib/stellar";
import { SUPPORTED_ESCROW_ASSETS } from "../config/stellar";
import { DEFAULT_HORIZON_NODES, rpcFallbackManager } from "../lib/rpcFallback";
import { savePersistedWalletSession } from "../features/auth/web3/sessionPersistence";
import { inspectMultiSigAccount } from "../lib/multisig";

type MultiSigResult = Awaited<ReturnType<typeof inspectMultiSigAccount>>;
const NULL_MULTISIG = null as unknown as MultiSigResult;

const providerDeps = vi.hoisted(() => ({
  isPausedContractQuery: vi.fn(),
  getTokenAllowanceQuery: vi.fn(),
}));

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    isPausedContractQuery: providerDeps.isPausedContractQuery,
    getTokenAllowanceQuery: providerDeps.getTokenAllowanceQuery,
  };
});

vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: vi.fn().mockResolvedValue(null),
}));

vi.mock("../utils/api", () => ({
  registerUser: vi
    .fn()
    .mockImplementation((addr: string, role?: string) =>
      Promise.resolve({ success: true, address: addr, role: role || "AFFILIATE" }),
    ),
}));

import {
  fetchAssetBalances,
  fetchAssetBalancesWithState,
  fetchXlmBalance,
  fetchXlmBalanceWithState,
  fundTestnetAccount,
  FRIENDBOT_REQUEST_TIMEOUT_MS,
  parseHorizonAccountState,
} from "../lib/stellar";
import { FRIENDBOT_RECONCILE_INTERVAL_MS, Web3Provider, useWeb3 } from "../context/Web3Context";
import { UserMenu } from "../components/shared/UserMenu";

function jsonResponse(status: number, body: unknown = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function accountPayload(xlm: string, extraBalances: unknown[] = []) {
  return {
    balances: [{ asset_type: "native", balance: xlm }, ...extraBalances],
  };
}

function urlOf(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  if (input && typeof (input as Request).url === "string") return (input as Request).url;
  return String(input);
}

const ISSUER_USDC =
  SUPPORTED_ESCROW_ASSETS.USDC.issuer ?? "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const ISSUER_EURC =
  SUPPORTED_ESCROW_ASSETS.EURC.issuer ?? "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO";

describe("State-aware Horizon balance functions and Friendbot helper (#656)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(rpcFallbackManager, "checkAllHealth").mockResolvedValue([]);
    providerDeps.isPausedContractQuery.mockResolvedValue(false);
    providerDeps.getTokenAllowanceQuery.mockResolvedValue(0);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parseHorizonAccountState maps 404 to unfunded, 2xx to active, and other codes or undefined to offline", () => {
    expect(parseHorizonAccountState(404)).toBe("unfunded");
    expect(parseHorizonAccountState(200)).toBe("active");
    expect(parseHorizonAccountState(204)).toBe("active");
    expect(parseHorizonAccountState(299)).toBe("active");
    expect(parseHorizonAccountState(400)).toBe("offline");
    expect(parseHorizonAccountState(429)).toBe("offline");
    expect(parseHorizonAccountState(500)).toBe("offline");
    expect(parseHorizonAccountState(503)).toBe("offline");
    expect(parseHorizonAccountState(0)).toBe("offline");
    expect(parseHorizonAccountState(undefined)).toBe("offline");
  });

  it("returns active state and formatted real XLM balance on Horizon 200", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, accountPayload("123.4567890")));

    const result = await fetchXlmBalanceWithState("GTEST");

    expect(result).toEqual({ state: "active", balance: "123.4568" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/accounts/GTEST");
  });

  it("returns 0.0000 on active account without a native balance entry or without balance field", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        balances: [{ asset_code: "USDC", asset_issuer: ISSUER_USDC, balance: "10.00" }],
      }),
    );
    expect(await fetchXlmBalanceWithState("GTEST")).toEqual({ state: "active", balance: "0.0000" });

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { balances: [{ asset_type: "native" }] }));
    expect(await fetchXlmBalanceWithState("GTEST")).toEqual({ state: "active", balance: "0.0000" });
  });

  it("treats Horizon 404 as unfunded on the first responding node without failing over or reading body", async () => {
    const jsonSpy = vi.fn().mockRejectedValue(new Error("body must not be read on 404"));
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      json: jsonSpy,
    } as unknown as Response);

    const result = await fetchXlmBalanceWithState("GNEWACCOUNT");

    expect(result).toEqual({ state: "unfunded", balance: "0.0000000 (Unfunded)" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(jsonSpy).not.toHaveBeenCalled();

    const assets = await fetchAssetBalancesWithState("GNEWACCOUNT");
    expect(assets).toEqual({
      state: "unfunded",
      balances: { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("treats exhausted HTTP 500/503 outages across all Horizon nodes as offline, never unfunded or active", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(503, { detail: "Service Unavailable" }));

    const xlm = await fetchXlmBalanceWithState("GTEST");
    expect(xlm).toEqual({ state: "offline", balance: "0.00" });
    expect(fetchMock.mock.calls.length).toBe(DEFAULT_HORIZON_NODES.length);
    expect(DEFAULT_HORIZON_NODES.length).toBeGreaterThan(1);

    fetchMock.mockClear();
    fetchMock.mockImplementation(async () => jsonResponse(500, { detail: "Internal Error" }));
    const assets = await fetchAssetBalancesWithState("GTEST");
    expect(assets).toEqual({
      state: "offline",
      balances: { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
    });
    expect(fetchMock.mock.calls.length).toBe(DEFAULT_HORIZON_NODES.length);
  });

  it("treats network-level rejections across all Horizon nodes as offline", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));

    expect(await fetchXlmBalanceWithState("GTEST")).toEqual({ state: "offline", balance: "0.00" });
    expect(fetchMock.mock.calls.length).toBe(DEFAULT_HORIZON_NODES.length);

    fetchMock.mockClear();
    const assets = await fetchAssetBalancesWithState("GTEST");
    expect(assets).toEqual({
      state: "offline",
      balances: { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
    });
    expect(fetchMock.mock.calls.length).toBe(DEFAULT_HORIZON_NODES.length);
  });

  it("fails over from an unreachable primary node to a healthy secondary node and reports active", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("primary node network down"))
      .mockResolvedValueOnce(jsonResponse(502))
      .mockResolvedValue(jsonResponse(200, accountPayload("77.7")));

    const result = await fetchXlmBalanceWithState("GTEST");

    expect(result).toEqual({ state: "active", balance: "77.7000" });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(jsonResponse(503, { detail: "Service Unavailable" }))
      .mockResolvedValueOnce(
        jsonResponse(
          200,
          accountPayload("8.25", [
            { asset_code: "USDC", asset_issuer: ISSUER_USDC, balance: "31.50" },
          ]),
        ),
      );
    const assets = await fetchAssetBalancesWithState("GTEST");
    expect(assets).toEqual({
      state: "active",
      balances: { XLM: "8.2500", USDC: "31.50", EURC: "0.00" },
    });
    expect(fetchMock.mock.calls.length).toBe(2);
  });

  it("handles response.json() failures on 2xx responses as offline", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new SyntaxError("Unexpected token <")),
    } as unknown as Response);

    expect(await fetchXlmBalanceWithState("GTEST")).toEqual({ state: "offline", balance: "0.00" });
  });

  it("filters USDC and EURC balances by trusted asset issuer and defaults missing balances to 0.00", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        200,
        accountPayload("12.5", [
          {
            asset_code: "USDC",
            asset_issuer: "GFAKEISSUER111111111111111111111111111111111111111111",
            balance: "9999.99",
          },
          {
            asset_code: "EURC",
            asset_issuer: "GFAKEEURCISSUER11111111111111111111111111111111111111",
            balance: "8888.88",
          },
          { asset_code: "EURC", asset_issuer: ISSUER_EURC, balance: "42.129" },
          { asset_code: "USDC", balance: "777.00" },
        ]),
      ),
    );
    expect(await fetchAssetBalancesWithState("GTEST")).toEqual({
      state: "active",
      balances: { XLM: "12.5000", USDC: "0.00", EURC: "42.13" },
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        200,
        accountPayload("12.5", [
          { asset_code: "USDC", asset_issuer: ISSUER_USDC, balance: "250.555" },
          { asset_code: "EURC", asset_issuer: ISSUER_EURC },
        ]),
      ),
    );
    expect(await fetchAssetBalancesWithState("GTEST")).toEqual({
      state: "active",
      balances: { XLM: "12.5000", USDC: "250.56", EURC: "0.00" },
    });

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { balances: [] }));
    expect(await fetchAssetBalancesWithState("GTEST")).toEqual({
      state: "active",
      balances: { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        200,
        accountPayload("1.00", [
          { asset_code: "USDC", asset_issuer: "GANYCUSTOMISSUER", balance: "3.00" },
          { asset_code: "EURC", asset_issuer: "GANYCUSTOMISSUER2", balance: "4.00" },
        ]),
      ),
    );
    const originalUsdcIssuer = SUPPORTED_ESCROW_ASSETS.USDC.issuer;
    const originalEurcIssuer = SUPPORTED_ESCROW_ASSETS.EURC.issuer;
    try {
      SUPPORTED_ESCROW_ASSETS.USDC.issuer = undefined;
      SUPPORTED_ESCROW_ASSETS.EURC.issuer = undefined;
      expect(await fetchAssetBalancesWithState("GTEST")).toEqual({
        state: "active",
        balances: { XLM: "1.0000", USDC: "3.00", EURC: "4.00" },
      });
    } finally {
      SUPPORTED_ESCROW_ASSETS.USDC.issuer = originalUsdcIssuer;
      SUPPORTED_ESCROW_ASSETS.EURC.issuer = originalEurcIssuer;
    }
  });

  it("keeps legacy string-returning fetchXlmBalance and fetchAssetBalances wrappers compatible", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, accountPayload("55.43219")));
    expect(await fetchXlmBalance("GTEST")).toBe("55.4322");

    fetchMock.mockResolvedValueOnce(jsonResponse(404));
    expect(await fetchXlmBalance("GTEST")).toBe("0.0000000 (Unfunded)");

    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await fetchXlmBalance("GTEST")).toBe("0.00");

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      jsonResponse(
        200,
        accountPayload("10.0", [
          { asset_code: "USDC", asset_issuer: ISSUER_USDC, balance: "5.25" },
          { asset_code: "EURC", asset_issuer: ISSUER_EURC, balance: "3.75" },
        ]),
      ),
    );
    expect(await fetchAssetBalances("GTEST")).toEqual({
      XLM: "10.0000",
      USDC: "5.25",
      EURC: "3.75",
    });

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse(404));
    expect(await fetchAssetBalances("GTEST")).toEqual({
      XLM: "0.00",
      USDC: "0.00",
      EURC: "0.00",
    });
  });

  it("fundTestnetAccount returns true on 2xx, false on non-ok or network errors, and clears its timer", async () => {
    const clearTimeoutSpy = vi.spyOn(global, "clearTimeout");

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { detail: "created" }));
    expect(await fundTestnetAccount("GADDR")).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://friendbot.stellar.org?addr=GADDR");

    fetchMock.mockResolvedValueOnce(jsonResponse(400, { detail: "rate limited" }));
    expect(await fundTestnetAccount("GADDR")).toBe(false);

    fetchMock.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await fundTestnetAccount("GADDR")).toBe(false);

    expect(clearTimeoutSpy).toHaveBeenCalled();
  });

  it("fundTestnetAccount aborts and returns false when a Friendbot fetch stalls past the timeout", async () => {
    vi.useFakeTimers();
    try {
      let observedSignal: AbortSignal | undefined;
      fetchMock.mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            observedSignal = init?.signal ?? undefined;
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          }),
      );

      const pending = fundTestnetAccount("GSTALLED");
      await vi.advanceTimersByTimeAsync(FRIENDBOT_REQUEST_TIMEOUT_MS - 1);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(observedSignal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toBe(false);
      expect(observedSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fundTestnetAccount still resolves false on timeout even if fetch ignores AbortSignal", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise<Response>(() => {}));

      const pending = fundTestnetAccount("GIGNORESIGNAL");
      await vi.advanceTimersByTimeAsync(FRIENDBOT_REQUEST_TIMEOUT_MS);

      expect(await pending).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns offline state and legacy zero-balance fallbacks for malformed 200 Horizon payloads", async () => {
    const malformedPayloads: unknown[] = [
      { balances: {} },
      {},
      { balances: null },
      { balances: [null] },
      { balances: ["native"] },
      null,
      [],
      { balances: [{ asset_type: "native", balance: { toString: null } }] },
      { balances: [{ asset_type: "native", balance: { bad: true } }] },
      { balances: [{ asset_type: "native", balance: 123 }] },
    ];

    for (const payload of malformedPayloads) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValue(jsonResponse(200, payload));

      expect(await fetchXlmBalanceWithState("GMALFORMED")).toEqual({
        state: "offline",
        balance: "0.00",
      });
      expect(await fetchAssetBalancesWithState("GMALFORMED")).toEqual({
        state: "offline",
        balances: { XLM: "0.00", USDC: "0.00", EURC: "0.00" },
      });
      await expect(fetchXlmBalance("GMALFORMED")).resolves.toBe("0.00");
      await expect(fetchAssetBalances("GMALFORMED")).resolves.toEqual({
        XLM: "0.00",
        USDC: "0.00",
        EURC: "0.00",
      });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    }
  });

  it("notifies onTimeout only on ambiguous Friendbot timeouts and never on fast HTTP failures", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
      const onTimeout = vi.fn();
      const pending = fundTestnetAccount("GTIMEOUTCB", { onTimeout });
      expect(onTimeout).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(FRIENDBOT_REQUEST_TIMEOUT_MS);
      expect(await pending).toBe(false);
      expect(onTimeout).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    const onHttpFailureTimeout = vi.fn();
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { detail: "Too many requests" }));
    expect(await fundTestnetAccount("GRATELIMIT", { onTimeout: onHttpFailureTimeout })).toBe(false);
    expect(onHttpFailureTimeout).not.toHaveBeenCalled();

    const onOkTimeout = vi.fn();
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { detail: "Account created" }));
    expect(await fundTestnetAccount("GOKCB", { onTimeout: onOkTimeout })).toBe(true);
    expect(onOkTimeout).not.toHaveBeenCalled();
  });
});

interface HorizonScript {
  account: (callIndex: number) => Response | Promise<Response>;
  friendbot?: (url: string, init?: RequestInit) => Response | Promise<Response>;
}

describe("Web3Context + UserMenu integration with real Horizon fetchers (#656)", () => {
  const ADDRESS = Keypair.random().publicKey();
  let horizonScript: HorizonScript;
  let horizonCalls: string[];
  let friendbotCalls: Array<{ url: string; signal?: AbortSignal | null }>;
  let horizonCallCounter: number;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    cleanup();

    horizonCalls = [];
    friendbotCalls = [];
    horizonCallCounter = 0;
    horizonScript = {
      account: () => jsonResponse(404),
    };

    providerDeps.isPausedContractQuery.mockReset().mockResolvedValue(false);
    providerDeps.getTokenAllowanceQuery.mockReset().mockResolvedValue(0);
    vi.mocked(inspectMultiSigAccount).mockReset().mockResolvedValue(NULL_MULTISIG);
    vi.spyOn(rpcFallbackManager, "checkAllHealth").mockResolvedValue([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    const fetchMock = vi.fn().mockImplementation((input: unknown, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.includes("friendbot.stellar.org")) {
        friendbotCalls.push({ url, signal: init?.signal });
        if (horizonScript.friendbot) return Promise.resolve(horizonScript.friendbot(url, init));
        return Promise.resolve(jsonResponse(200, { detail: "Account created" }));
      }
      if (url.includes("/accounts/")) {
        horizonCalls.push(url);
        return Promise.resolve(horizonScript.account(horizonCallCounter++));
      }
      return Promise.reject(new Error(`Unexpected network request blocked in test: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  function Probe() {
    const ctx = useWeb3();
    return (
      <>
        <pre data-testid="ctx-probe">
          {JSON.stringify({
            horizonAccountState: ctx.horizonAccountState,
            xlmBalance: ctx.xlmBalance,
            isFundingTestnet: ctx.isFundingTestnet,
            fundingError: ctx.fundingError,
            isRefreshingBalance: Boolean(ctx.isRefreshingBalance),
            connectorType: ctx.connectorType,
            network: ctx.network,
            userAddress: ctx.userAddress,
          })}
        </pre>
        <button
          type="button"
          data-testid="probe-refresh"
          onClick={() => void ctx.refreshBalances()}
        >
          Refresh
        </button>
        <button
          type="button"
          data-testid="probe-friendbot"
          onClick={() => {
            void ctx.requestFriendbotFunding().then((ok) => {
              (window as unknown as { __friendbotResult?: boolean }).__friendbotResult = ok;
            });
          }}
        >
          Fund
        </button>
        <UserMenu />
      </>
    );
  }

  function readProbe(): Record<string, unknown> {
    return JSON.parse(screen.getByTestId("ctx-probe").textContent || "{}");
  }

  function renderWithProvider() {
    return render(
      <Web3Provider>
        <Probe />
      </Web3Provider>,
    );
  }

  function openMenu() {
    fireEvent.click(screen.getByRole("button", { name: /Account menu for/i }));
  }

  function persistSession(
    overrides: Partial<Parameters<typeof savePersistedWalletSession>[0]> = {},
  ) {
    savePersistedWalletSession({
      connectorType: "passkey",
      userAddress: ADDRESS,
      network: "TESTNET",
      userRole: "AFFILIATE",
      persistedAt: Date.now(),
      ...overrides,
    });
  }

  it("shows offline alert (never unfunded or Friendbot) during Horizon outage and recovers real balance on retry", async () => {
    horizonScript.account = () => jsonResponse(503, { detail: "Horizon down" });
    persistSession();

    renderWithProvider();

    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("offline");
    });
    expect(readProbe().xlmBalance).toBe("0.00");
    expect(friendbotCalls).toHaveLength(0);

    openMenu();
    expect(screen.getByTestId("usermenu-horizon-offline")).toBeTruthy();
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    expect(screen.queryByTestId("usermenu-activate-friendbot")).toBeNull();

    horizonScript.account = () => jsonResponse(200, accountPayload("25.43219"));
    fireEvent.click(screen.getByTestId("usermenu-retry-balance-refresh"));

    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("active");
      expect(screen.getByTestId("user-xlm-balance").textContent).toBe("25.4322 XLM");
    });
    expect(screen.queryByTestId("usermenu-horizon-offline")).toBeNull();
    expect(friendbotCalls).toHaveLength(0);
  });

  it("fetches real Friendbot funding for an unfunded account and updates state from refreshed Horizon balance", async () => {
    let fundedOnHorizon = false;
    horizonScript.account = () =>
      fundedOnHorizon
        ? jsonResponse(
            200,
            accountPayload("42.5", [
              { asset_code: "USDC", asset_issuer: ISSUER_USDC, balance: "12.00" },
            ]),
          )
        : jsonResponse(404);
    horizonScript.friendbot = () => {
      fundedOnHorizon = true;
      return jsonResponse(200, { detail: "Account created" });
    };
    persistSession();

    renderWithProvider();

    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("unfunded");
    });
    expect(friendbotCalls).toHaveLength(0);

    openMenu();
    expect(screen.getByTestId("usermenu-unfunded-callout")).toBeTruthy();
    expect(screen.getByTestId("user-xlm-balance").textContent).toBe("0.0000 XLM");

    fireEvent.click(screen.getByTestId("probe-refresh"));
    await waitFor(() => {
      expect(readProbe().isRefreshingBalance).toBe(false);
    });
    expect(readProbe().horizonAccountState).toBe("unfunded");

    const menuTrigger = screen.getByRole("button", { name: /Account menu for/i });
    const activateBtn = screen.getByTestId("usermenu-activate-friendbot");
    activateBtn.focus();
    fireEvent.click(activateBtn);

    expect(document.activeElement).toBe(menuTrigger);
    await waitFor(() => {
      expect(friendbotCalls.length).toBe(1);
      expect(readProbe().horizonAccountState).toBe("active");
      expect(screen.getByTestId("user-xlm-balance").textContent).toBe("42.5000 XLM");
    });
    expect(friendbotCalls[0]?.url).toBe(`https://friendbot.stellar.org?addr=${ADDRESS}`);
    expect(friendbotCalls[0]?.signal?.aborted).toBe(false);
    expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
    expect(screen.queryByTestId("usermenu-friendbot-status")).toBeNull();
    expect(readProbe().fundingError).toBeNull();
  });

  it("handles stalled Friendbot requests through the UI timeout and exposes a working Retry action", async () => {
    horizonScript.account = () => jsonResponse(404);
    persistSession();

    renderWithProvider();
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("unfunded");
    });

    openMenu();
    expect(screen.getByTestId("usermenu-activate-friendbot")).toBeTruthy();

    horizonScript.friendbot = () => new Promise<Response>(() => {});

    vi.useFakeTimers();
    try {
      const activateBtn = screen.getByTestId("usermenu-activate-friendbot");
      fireEvent.click(activateBtn);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(readProbe().isFundingTestnet).toBe(true);
      expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
      expect(screen.getByTestId("usermenu-friendbot-status").textContent).toContain(
        "Funding Testnet XLM via Friendbot...",
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(FRIENDBOT_REQUEST_TIMEOUT_MS);
      });

      for (let i = 0; i < 4; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(FRIENDBOT_RECONCILE_INTERVAL_MS);
        });
      }

      expect(readProbe().isFundingTestnet).toBe(false);
      expect(String(readProbe().fundingError)).toMatch(/rate-limited|failed/i);
      expect(screen.getByTestId("usermenu-friendbot-status").getAttribute("role")).toBe("alert");
      expect(screen.getByTestId("usermenu-retry-friendbot")).toBeTruthy();
      expect(screen.queryByTestId("usermenu-unfunded-callout")).toBeNull();
      expect(friendbotCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }

    let activeDuringRetry: Element | null = null;
    const trigger = screen.getByRole("button", { name: /Account menu for/i });
    horizonScript.friendbot = () => {
      activeDuringRetry = document.activeElement;
      horizonScript.account = () => jsonResponse(200, accountPayload("100.00"));
      return jsonResponse(200, { detail: "Account created" });
    };

    const retryBtn = screen.getByTestId("usermenu-retry-friendbot");
    retryBtn.focus();
    fireEvent.click(retryBtn);

    expect(activeDuringRetry).toBe(trigger);
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("active");
      expect(readProbe().fundingError).toBeNull();
    });
    expect(screen.getByTestId("user-xlm-balance").textContent).toBe("100.0000 XLM");
    expect(friendbotCalls).toHaveLength(2);
  });

  it("reports an honest timeout when Friendbot responds but Horizon never confirms a positive balance", async () => {
    horizonScript.account = () => jsonResponse(404);
    persistSession();

    renderWithProvider();
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("unfunded");
    });

    openMenu();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByTestId("usermenu-activate-friendbot"));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      for (let i = 0; i < 6; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1500);
        });
      }

      expect(readProbe().isFundingTestnet).toBe(false);
      expect(String(readProbe().fundingError)).toMatch(/Timed out waiting for Horizon/i);
      expect(readProbe().horizonAccountState).toBe("unfunded");
      expect(screen.getByTestId("usermenu-retry-friendbot")).toBeTruthy();
      expect(friendbotCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-funds unfunded passkey connections on Testnet, but never auto-funds when Horizon is offline", async () => {
    horizonScript.account = () => jsonResponse(200, accountPayload("0.0"));
    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });

    horizonScript.account = () => jsonResponse(404);
    await act(async () => {
      await result.current.connectWallet("passkey", ADDRESS);
    });
    await waitFor(() => {
      expect(friendbotCalls.length).toBe(1);
      expect(result.current.horizonAccountState).toBe("unfunded");
    });
    unmount();

    friendbotCalls.length = 0;
    horizonScript.account = () => jsonResponse(502, { detail: "Bad Gateway" });
    const second = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });

    await act(async () => {
      await second.result.current.connectWallet("passkey", ADDRESS);
    });

    expect(second.result.current.horizonAccountState).toBe("offline");
    expect(friendbotCalls).toHaveLength(0);
    second.unmount();
  });

  it("guards requestFriendbotFunding for missing userAddress, demo/mock connectors, and non-Testnet networks", async () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Web3Provider>{children}</Web3Provider>
    );

    const noUser = renderHook(() => useWeb3(), { wrapper });
    await act(async () => {
      expect(await noUser.result.current.requestFriendbotFunding()).toBe(false);
    });
    noUser.unmount();

    persistSession({ connectorType: "demo", network: "TESTNET" });
    const demo = renderHook(() => useWeb3(), { wrapper });
    await act(async () => {
      expect(await demo.result.current.requestFriendbotFunding()).toBe(false);
    });
    demo.unmount();

    window.localStorage.clear();
    persistSession({ connectorType: "mock", network: "TESTNET" });
    const mock = renderHook(() => useWeb3(), { wrapper });
    await act(async () => {
      expect(await mock.result.current.requestFriendbotFunding()).toBe(false);
    });
    mock.unmount();

    window.localStorage.clear();
    persistSession({ connectorType: "passkey", network: "PUBLIC" });
    const mainnet = renderHook(() => useWeb3(), { wrapper });
    expect(mainnet.result.current.network).toBe("PUBLIC");
    await act(async () => {
      expect(await mainnet.result.current.requestFriendbotFunding()).toBe(false);
    });
    mainnet.unmount();

    expect(friendbotCalls).toHaveLength(0);
  });

  it("maps combined XLM and asset fetch states conservatively in refreshBalance", async () => {
    const states: HorizonAccountState[] = ["active", "unfunded", "offline"];
    window.localStorage.clear();
    persistSession({ connectorType: "readonly", network: "PUBLIC" });

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });
    await waitFor(() => {
      expect(result.current.horizonAccountState).toBe("unfunded");
    });

    for (const xlmState of states) {
      for (const assetState of states) {
        const pair = [xlmState, assetState];
        let logicalIdx = 0;
        let offlineAttempts = 0;
        horizonScript.account = () => {
          const current = pair[logicalIdx];
          if (current === "offline") {
            offlineAttempts++;
            if (offlineAttempts >= DEFAULT_HORIZON_NODES.length) {
              offlineAttempts = 0;
              logicalIdx++;
            }
            return jsonResponse(503);
          }
          logicalIdx++;
          return current === "active"
            ? jsonResponse(200, accountPayload("5.00"))
            : jsonResponse(404);
        };

        await act(async () => {
          await result.current.refreshBalances();
        });

        const expected: HorizonAccountState = pair.includes("offline")
          ? "offline"
          : pair.includes("unfunded")
            ? "unfunded"
            : "active";
        expect(result.current.horizonAccountState).toBe(expected);
        expect(result.current.isRefreshingBalance).toBe(false);
      }
    }

    unmount();
  });

  it("reconciles Horizon after an ambiguous Friendbot timeout without resubmitting Friendbot", async () => {
    let createdOnChain = false;
    horizonScript.account = () =>
      createdOnChain
        ? jsonResponse(200, accountPayload("88.25"))
        : jsonResponse(404, { detail: "not found" });
    horizonScript.friendbot = () => new Promise<Response>(() => {});
    persistSession();

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });
    await waitFor(() => {
      expect(result.current.horizonAccountState).toBe("unfunded");
    });

    vi.useFakeTimers();
    try {
      let settled = false;
      let ok = false;
      let fundingPromise: Promise<boolean> = Promise.resolve(false);
      act(() => {
        fundingPromise = result.current.requestFriendbotFunding().then((value) => {
          settled = true;
          ok = value;
          return value;
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(friendbotCalls).toHaveLength(1);
      expect(result.current.isFundingTestnet).toBe(true);

      createdOnChain = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FRIENDBOT_REQUEST_TIMEOUT_MS - 1000);
      });
      expect(settled).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
        for (let i = 0; i < 20 && !settled; i++) {
          await vi.advanceTimersByTimeAsync(10);
        }
      });
      expect(settled).toBe(true);
      await act(async () => {
        await fundingPromise;
      });

      expect(ok).toBe(true);
      expect(friendbotCalls).toHaveLength(1);
      expect(result.current.horizonAccountState).toBe("active");
      expect(result.current.xlmBalance).toBe("88.2500");
      expect(result.current.fundingError).toBeNull();
      expect(result.current.isFundingTestnet).toBe(false);
    } finally {
      vi.useRealTimers();
      unmount();
    }
  });

  it("stops ambiguous-timeout reconciliation when Horizon is offline and keeps failure state visible", async () => {
    horizonScript.account = () => jsonResponse(404);
    persistSession();

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });
    await waitFor(() => {
      expect(result.current.horizonAccountState).toBe("unfunded");
    });

    horizonScript.account = () => jsonResponse(503, { detail: "Horizon down" });
    horizonScript.friendbot = () => new Promise<Response>(() => {});

    vi.useFakeTimers();
    try {
      let settled = false;
      let ok = true;
      let fundingPromise: Promise<boolean> = Promise.resolve(false);
      act(() => {
        fundingPromise = result.current.requestFriendbotFunding().then((value) => {
          settled = true;
          ok = value;
          return value;
        });
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(FRIENDBOT_REQUEST_TIMEOUT_MS);
        for (let i = 0; i < 20 && !settled; i++) {
          await vi.advanceTimersByTimeAsync(10);
        }
      });
      expect(settled).toBe(true);
      await act(async () => {
        await fundingPromise;
      });

      expect(ok).toBe(false);
      expect(friendbotCalls).toHaveLength(1);
      expect(String(result.current.fundingError)).toMatch(/rate-limited|failed/i);
      expect(result.current.horizonAccountState).toBe("offline");
      expect(result.current.isFundingTestnet).toBe(false);
    } finally {
      vi.useRealTimers();
      unmount();
    }
  });

  it("clears an obsolete Friendbot error only after refresh confirms active positive balance", async () => {
    horizonScript.account = () => jsonResponse(404);
    horizonScript.friendbot = () => jsonResponse(400, { detail: "Too many requests" });
    persistSession();

    renderWithProvider();
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("unfunded");
    });
    openMenu();

    fireEvent.click(screen.getByTestId("usermenu-activate-friendbot"));
    await waitFor(() => {
      expect(readProbe().fundingError).toBeTruthy();
      expect(screen.getByTestId("usermenu-friendbot-status").getAttribute("role")).toBe("alert");
    });
    expect(screen.getByTestId("usermenu-retry-friendbot")).toBeTruthy();

    horizonScript.account = () => jsonResponse(200, accountPayload("12.75"));
    fireEvent.click(screen.getByTestId("probe-refresh"));

    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("active");
      expect(readProbe().fundingError).toBeNull();
      expect(screen.getByTestId("user-xlm-balance").textContent).toBe("12.7500 XLM");
    });
    expect(screen.queryByTestId("usermenu-friendbot-status")).toBeNull();
    expect(friendbotCalls).toHaveLength(1);

    horizonScript.account = () => jsonResponse(404);
    fireEvent.click(screen.getByTestId("probe-friendbot"));
    await waitFor(() => {
      expect(readProbe().fundingError).toBeTruthy();
    });

    horizonScript.account = () => jsonResponse(503, { detail: "Horizon down" });
    fireEvent.click(screen.getByTestId("probe-refresh"));
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("offline");
    });
    expect(readProbe().fundingError).toBeTruthy();
    expect(screen.getByTestId("usermenu-horizon-offline")).toBeTruthy();
  });

  it("moves focus to the menu trigger before retrying Horizon balance refresh", async () => {
    horizonScript.account = () => jsonResponse(503, { detail: "Horizon down" });
    persistSession();

    renderWithProvider();
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("offline");
    });
    openMenu();
    const menuTrigger = screen.getByRole("button", { name: /Account menu for/i });

    let activeDuringFetch: Element | null = null;
    horizonScript.account = () => {
      if (activeDuringFetch === null) activeDuringFetch = document.activeElement;
      return jsonResponse(200, accountPayload("15.00"));
    };

    const retryBtn = screen.getByTestId("usermenu-retry-balance-refresh") as HTMLButtonElement;
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);
    fireEvent.click(retryBtn);

    expect(document.activeElement).toBe(menuTrigger);
    expect(activeDuringFetch).toBe(menuTrigger);
    await waitFor(() => {
      expect(readProbe().horizonAccountState).toBe("active");
    });
  });

  it("ignores refresh completions that belong to a wallet replaced by connectWallet", async () => {
    const addressA = Keypair.random().publicKey();
    const addressB = Keypair.random().publicKey();
    let addressACalls = 0;
    let resolveAssetA: ((res: Response) => void) | undefined;

    horizonScript.account = () => {
      const url = horizonCalls[horizonCalls.length - 1] ?? "";
      if (url.includes(addressA)) {
        addressACalls++;
        if (addressACalls === 1) return jsonResponse(404);
        if (addressACalls === 2) {
          return new Promise<Response>((resolve) => {
            resolveAssetA = resolve;
          });
        }
      }
      return jsonResponse(200, accountPayload("25.00"));
    };

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider initialUserAddress={addressA}>{children}</Web3Provider>
      ),
    });

    let refreshA: Promise<unknown> = Promise.resolve();
    act(() => {
      refreshA = result.current.refreshBalances();
    });
    await act(async () => {
      for (let i = 0; i < 20 && !resolveAssetA; i++) {
        await Promise.resolve();
      }
    });
    expect(typeof resolveAssetA).toBe("function");
    expect(result.current.isRefreshingBalance).toBe(true);

    await act(async () => {
      await result.current.connectWallet("passkey", addressB);
    });

    expect(result.current.userAddress).toBe(addressB);
    expect(result.current.horizonAccountState).toBe("active");
    expect(result.current.xlmBalance).toBe("25.0000");
    expect(result.current.isRefreshingBalance).toBe(false);

    await act(async () => {
      resolveAssetA!(jsonResponse(404));
      await refreshA;
    });

    expect(result.current.userAddress).toBe(addressB);
    expect(result.current.horizonAccountState).toBe("active");
    expect(result.current.xlmBalance).toBe("25.0000");
    expect(result.current.isRefreshingBalance).toBe(false);
    unmount();
  });

  it("supersedes overlapping refreshes for the same wallet and ignores refreshes after disconnect", async () => {
    const addressA = Keypair.random().publicKey();
    let deferFetches = false;
    const pendingResolvers: Array<(res: Response) => void> = [];

    horizonScript.account = () => {
      if (deferFetches) {
        return new Promise<Response>((resolve) => {
          pendingResolvers.push(resolve);
        });
      }
      return jsonResponse(200, accountPayload("25.00"));
    };

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider initialUserAddress={addressA}>{children}</Web3Provider>
      ),
    });

    deferFetches = true;
    let firstRefresh: Promise<unknown> = Promise.resolve();
    act(() => {
      firstRefresh = result.current.refreshBalances();
    });
    await act(async () => {
      for (let i = 0; i < 20 && pendingResolvers.length < 1; i++) {
        await Promise.resolve();
      }
    });
    expect(pendingResolvers.length).toBeGreaterThanOrEqual(1);

    deferFetches = false;
    await act(async () => {
      await result.current.refreshBalances();
    });
    expect(result.current.xlmBalance).toBe("25.0000");

    deferFetches = false;
    await act(async () => {
      pendingResolvers[0]!(jsonResponse(200, accountPayload("5.00")));
      await firstRefresh;
    });
    expect(result.current.xlmBalance).toBe("25.0000");
    expect(result.current.isRefreshingBalance).toBe(false);

    deferFetches = true;
    pendingResolvers.length = 0;
    let thirdRefresh: Promise<unknown> = Promise.resolve();
    act(() => {
      thirdRefresh = result.current.refreshBalances();
    });
    await act(async () => {
      for (let i = 0; i < 20 && pendingResolvers.length < 1; i++) {
        await Promise.resolve();
      }
    });
    deferFetches = false;
    act(() => {
      result.current.disconnectWallet();
    });

    await act(async () => {
      pendingResolvers[0]!(jsonResponse(200, accountPayload("999.00")));
      await thirdRefresh;
    });
    expect(result.current.userAddress).toBeNull();
    expect(result.current.xlmBalance).toBe("0.00");
    expect(result.current.horizonAccountState).toBeNull();
    expect(result.current.isRefreshingBalance).toBe(false);
    unmount();
  });

  it("rejects stale persisted hydration across a wallet switch without superseding the new wallet refresh or stranding loading state", async () => {
    const addressA = Keypair.random().publicKey();
    const addressB = Keypair.random().publicKey();
    persistSession({ connectorType: "freighter", userAddress: addressA });

    let releaseHydrationMultiSig: ((value: MultiSigResult) => void) | undefined;
    vi.mocked(inspectMultiSigAccount).mockImplementation((addr: string) => {
      if (addr === addressA) {
        return new Promise<MultiSigResult>((resolve) => {
          releaseHydrationMultiSig = resolve;
        });
      }
      return Promise.resolve(NULL_MULTISIG);
    });

    const deferredBResolvers: Array<(res: Response) => void> = [];
    let deferB = true;
    horizonScript.account = () => {
      const url = horizonCalls[horizonCalls.length - 1] ?? "";
      if (url.includes(addressB) && deferB) {
        return new Promise<Response>((resolve) => {
          deferredBResolvers.push(resolve);
        });
      }
      return jsonResponse(200, accountPayload("30.00"));
    };

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });

    await act(async () => {
      for (let i = 0; i < 20 && !releaseHydrationMultiSig; i++) {
        await Promise.resolve();
      }
    });
    expect(typeof releaseHydrationMultiSig).toBe("function");
    expect(horizonCalls.filter((u) => u.includes(addressA))).toHaveLength(0);

    let connectB: Promise<void> = Promise.resolve();
    act(() => {
      connectB = result.current.connectWallet("passkey", addressB);
    });
    await act(async () => {
      for (let i = 0; i < 30 && deferredBResolvers.length < 1; i++) {
        await Promise.resolve();
      }
    });
    expect(deferredBResolvers.length).toBeGreaterThanOrEqual(1);
    expect(result.current.userAddress).toBe(addressB);
    expect(result.current.isRefreshingBalance).toBe(true);

    await act(async () => {
      releaseHydrationMultiSig!(NULL_MULTISIG);
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    });

    deferB = false;
    await act(async () => {
      for (const resolve of deferredBResolvers.splice(0)) {
        resolve(jsonResponse(200, accountPayload("30.00")));
      }
      await connectB;
    });

    expect(result.current.userAddress).toBe(addressB);
    expect(result.current.horizonAccountState).toBe("active");
    expect(result.current.xlmBalance).toBe("30.0000");
    expect(result.current.isRefreshingBalance).toBe(false);
    expect(horizonCalls.filter((u) => u.includes(addressA))).toHaveLength(0);
    unmount();
  });

  it("checks Horizon on non-timeout Friendbot failures and clears false funding errors on retry when the account is funded", async () => {
    const address = Keypair.random().publicKey();
    horizonScript.account = () => jsonResponse(404);
    horizonScript.friendbot = () =>
      jsonResponse(400, { detail: "Account already funded or exists" });
    persistSession({ connectorType: "passkey", userAddress: address, network: "TESTNET" });

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });

    await act(async () => {
      await result.current.connectWallet("passkey", address);
    });
    await waitFor(() => {
      expect(result.current.fundingError).toBeTruthy();
      expect(result.current.isFundingTestnet).toBe(false);
    });
    expect(friendbotCalls).toHaveLength(1);
    expect(result.current.horizonAccountState).toBe("unfunded");

    horizonScript.account = () => jsonResponse(200, accountPayload("50.00"));

    let retryOk = false;
    await act(async () => {
      retryOk = await result.current.requestFriendbotFunding();
    });

    expect(retryOk).toBe(true);
    expect(friendbotCalls).toHaveLength(2);
    expect(result.current.horizonAccountState).toBe("active");
    expect(result.current.xlmBalance).toBe("50.0000");
    expect(result.current.fundingError).toBeNull();
    expect(result.current.isFundingTestnet).toBe(false);
    unmount();
  });

  it("resets isFundingTestnet when connecting a new wallet replaces an in-flight funding run", async () => {
    const addressA = Keypair.random().publicKey();
    const addressB = Keypair.random().publicKey();

    let releaseFriendbot: ((res: Response) => void) | undefined;
    horizonScript.friendbot = (url: string) => {
      if (url.includes(addressA)) {
        return new Promise<Response>((resolve) => {
          releaseFriendbot = resolve;
        });
      }
      return jsonResponse(400, { detail: "already funded" });
    };
    let horizonFunded = false;
    horizonScript.account = () =>
      horizonFunded ? jsonResponse(200, accountPayload("75.00")) : jsonResponse(404);

    const { result, unmount } = renderHook(() => useWeb3(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Web3Provider>{children}</Web3Provider>
      ),
    });

    await act(async () => {
      await result.current.connectWallet("passkey", addressA);
    });
    await waitFor(() => {
      expect(friendbotCalls.some((c) => c.url.includes(addressA))).toBe(true);
      expect(result.current.isFundingTestnet).toBe(true);
    });

    horizonFunded = true;
    await act(async () => {
      await result.current.connectWallet("passkey", addressB);
    });
    expect(result.current.userAddress).toBe(addressB);
    expect(result.current.isFundingTestnet).toBe(false);
    expect(result.current.horizonAccountState).toBe("active");

    releaseFriendbot?.(jsonResponse(200, { detail: "Account created" }));
    await act(async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    });
    expect(result.current.isFundingTestnet).toBe(false);
    expect(result.current.fundingError).toBeNull();
    expect(result.current.userAddress).toBe(addressB);
    unmount();
  });
});
