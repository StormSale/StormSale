// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";

vi.mock("../config/stellar", () => ({
  STELLAR_CONFIG: {
    network: "TESTNET",
    networkPassphrase: "Test SDF Network ; September 2015",
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/testnet",
    contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    nativeAsset: "XLM",
    nativeDecimals: 7,
  },
  SUPPORTED_ESCROW_ASSETS: {
    XLM: {
      code: "XLM",
      name: "Stellar Lumens",
      decimals: 7,
      contractAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    },
    USDC: { code: "USDC", name: "USD Coin", decimals: 7, contractAddress: "CUSDC" },
    EURC: { code: "EURC", name: "Euro Coin", decimals: 7, contractAddress: "CEURC" },
  },
  NETWORK_ESCROW_ASSETS: { TESTNET: {}, PUBLIC: {} },
}));

const mocks = vi.hoisted(() => ({
  checkFreighterInstalled: vi.fn(),
  connectFreighterWallet: vi.fn(),
  getCurrentNetwork: vi.fn(),
  fetchXlmBalance: vi.fn(),
  fetchAssetBalances: vi.fn(),
  getTokenAllowanceQuery: vi.fn(),
  isPausedContractQuery: vi.fn(),
  registerUser: vi.fn(),
}));

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    checkFreighterInstalled: mocks.checkFreighterInstalled,
    connectFreighterWallet: mocks.connectFreighterWallet,
    getCurrentNetwork: mocks.getCurrentNetwork,
    fetchXlmBalance: mocks.fetchXlmBalance,
    fetchAssetBalances: mocks.fetchAssetBalances,
    getTokenAllowanceQuery: mocks.getTokenAllowanceQuery,
    isPausedContractQuery: mocks.isPausedContractQuery,
  };
});

vi.mock("../utils/api", () => ({
  registerUser: (...args: unknown[]) => mocks.registerUser(...args),
}));

import { Web3Provider, useWeb3 } from "./Web3Context";

function Consumer() {
  const { networkMismatch, connectWallet, disconnectWallet } = useWeb3()!;
  return (
    <div>
      <span data-testid="mismatch">{networkMismatch?.walletNetwork ?? "none"}</span>
      <button onClick={() => void connectWallet("freighter")}>connect</button>
      <button onClick={disconnectWallet}>disconnect</button>
    </div>
  );
}

describe("Web3Provider Freighter network mismatch flow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    localStorage.clear();
    mocks.checkFreighterInstalled.mockResolvedValue(true);
    mocks.connectFreighterWallet.mockResolvedValue(
      "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    );
    mocks.getCurrentNetwork.mockResolvedValue("PUBLIC");
    mocks.fetchXlmBalance.mockResolvedValue("100.00");
    mocks.fetchAssetBalances.mockResolvedValue({ XLM: "100.00", USDC: "0.00", EURC: "0.00" });
    mocks.getTokenAllowanceQuery.mockResolvedValue(0);
    mocks.isPausedContractQuery.mockResolvedValue(false);
    mocks.registerUser.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the banner on connect mismatch and auto-dismisses once the wallet switches network", async () => {
    render(
      <Web3Provider>
        <Consumer />
      </Web3Provider>,
    );

    await act(async () => {
      screen.getByText("connect").click();
      await Promise.resolve();
    });
    await act(async () => {});

    expect(screen.getByTestId("network-mismatch-banner").textContent).toContain(
      "switch to Testnet",
    );
    expect(screen.getByTestId("mismatch").textContent).toBe("PUBLIC");

    mocks.getCurrentNetwork.mockResolvedValue("TESTNET");
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });

    expect(screen.queryByTestId("network-mismatch-banner")).toBeNull();
    expect(screen.getByTestId("mismatch").textContent).toBe("none");
  });

  it("clears the mismatch on disconnect", async () => {
    render(
      <Web3Provider>
        <Consumer />
      </Web3Provider>,
    );

    await act(async () => {
      screen.getByText("connect").click();
      await Promise.resolve();
    });
    await act(async () => {});
    expect(screen.getByTestId("network-mismatch-banner")).toBeTruthy();

    await act(async () => {
      screen.getByText("disconnect").click();
    });
    expect(screen.queryByTestId("network-mismatch-banner")).toBeNull();
  });
});
