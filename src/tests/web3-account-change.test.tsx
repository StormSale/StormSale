// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { Web3Provider, useWeb3 } from "../context/Web3Context";
import { Keypair } from "@stellar/stellar-sdk";

const addresses = vi.hoisted(() => ({
  first: "",
  second: "",
}));

const subscriptions = vi.hoisted(() => ({
  freighter: {
    callback: null as null | ((address: string, network?: string) => void),
    cleanup: vi.fn(),
  },
  albedo: {
    callback: null as null | ((address: string, network?: string) => void),
    cleanup: vi.fn(),
  },
}));

const mocks = vi.hoisted(() => ({
  registerUser: vi.fn(),
  inspectMultiSigAccount: vi.fn(),
  fetchOnChainRole: vi.fn(),
  fetchXlmBalance: vi.fn(),
  fetchAssetBalances: vi.fn(),
  getTokenAllowanceQuery: vi.fn(),
  connectFreighterWallet: vi.fn(),
  connectAlbedoWallet: vi.fn(),
  subscribeToFreighterAccountChanges: vi.fn(),
  subscribeToAlbedoAccountChanges: vi.fn(),
}));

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
  NETWORK_ESCROW_ASSETS: {
    TESTNET: {},
    PUBLIC: {},
  },
}));

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    checkFreighterInstalled: vi.fn().mockResolvedValue(true),
    connectFreighterWallet: mocks.connectFreighterWallet,
    connectAlbedoWallet: mocks.connectAlbedoWallet,
    getCurrentNetwork: vi.fn().mockResolvedValue("TESTNET"),
    fetchXlmBalance: mocks.fetchXlmBalance,
    fetchAssetBalances: mocks.fetchAssetBalances,
    getTokenAllowanceQuery: mocks.getTokenAllowanceQuery,
    isPausedContractQuery: vi.fn().mockResolvedValue(false),
    subscribeToFreighterAccountChanges: mocks.subscribeToFreighterAccountChanges,
    subscribeToAlbedoAccountChanges: mocks.subscribeToAlbedoAccountChanges,
  };
});

vi.mock("../lib/advertiserLive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/advertiserLive")>();
  return {
    ...actual,
    fetchOnChainRole: mocks.fetchOnChainRole,
  };
});

vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: mocks.inspectMultiSigAccount,
}));

vi.mock("../utils/api", () => ({
  registerUser: mocks.registerUser,
}));

vi.mock("../lib/rpcFallback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/rpcFallback")>();
  const endpoint = {
    id: "sdf-testnet",
    name: "Stellar SDF Testnet (Primary)",
    url: "https://soroban-testnet.stellar.org",
    type: "primary",
    isLocal: false,
    priority: 1,
    status: "healthy",
    latencyMs: 42,
    lastCheckedAt: new Date().toISOString(),
    consecutiveFailures: 0,
    totalRequests: 1,
    failedRequests: 0,
  };
  return {
    ...actual,
    rpcFallbackManager: {
      ...actual.rpcFallbackManager,
      getActiveEndpoint: vi.fn().mockReturnValue(endpoint),
      getAllEndpoints: vi.fn().mockReturnValue([endpoint]),
      getFailoverHistory: vi.fn().mockReturnValue([]),
      subscribe: vi.fn().mockReturnValue(() => {}),
      checkAllHealth: vi.fn().mockResolvedValue([endpoint]),
      getTimeoutMs: vi.fn().mockReturnValue(5000),
    },
  };
});

describe("Web3Provider live wallet account-change listener", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    addresses.first = Keypair.random().publicKey();
    addresses.second = Keypair.random().publicKey();

    subscriptions.freighter.callback = null;
    subscriptions.albedo.callback = null;

    mocks.connectFreighterWallet.mockResolvedValue(addresses.first);
    mocks.connectAlbedoWallet.mockResolvedValue(addresses.first);
    mocks.fetchXlmBalance.mockImplementation(async (address: string) =>
      address === addresses.second ? "222.0000" : "111.0000",
    );
    mocks.fetchAssetBalances.mockImplementation(async (address: string) => ({
      XLM: address === addresses.second ? "222.0000" : "111.0000",
      USDC: address === addresses.second ? "20.00" : "10.00",
      EURC: "0.00",
    }));
    mocks.getTokenAllowanceQuery.mockResolvedValue(2500);
    mocks.inspectMultiSigAccount.mockResolvedValue({
      isMultiSig: false,
      signers: [],
      threshold: { low: 1, med: 1, high: 1 },
    });
    mocks.registerUser.mockImplementation((address: string) =>
      Promise.resolve({ success: true, address, role: "Affiliate" }),
    );
    mocks.fetchOnChainRole.mockResolvedValue("Advertiser");

    mocks.subscribeToFreighterAccountChanges.mockImplementation((callback) => {
      subscriptions.freighter.callback = callback;
      return () => subscriptions.freighter.cleanup();
    });
    mocks.subscribeToAlbedoAccountChanges.mockImplementation((callback) => {
      subscriptions.albedo.callback = callback;
      return () => subscriptions.albedo.cleanup();
    });
  });

  afterEach(() => {
    cleanup();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Web3Provider>{children}</Web3Provider>
  );

  it("updates userAddress, live balances, multisig and on-chain role without reload", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("freighter");
    });
    await waitFor(() => expect(subscriptions.freighter.callback).toBeTypeOf("function"));

    expect(result.current.userAddress).toBe(addresses.first);

    await act(async () => {
      subscriptions.freighter.callback!(addresses.second, "TESTNET");
    });

    await waitFor(() => expect(result.current.userAddress).toBe(addresses.second));
    await waitFor(() => expect(result.current.userRole).toBe("Advertiser"));
    await waitFor(() => expect(result.current.xlmBalance).toBe("222.0000"));
    await waitFor(() => expect(result.current.assetBalances.USDC).toBe("20.00"));

    expect(mocks.fetchXlmBalance).toHaveBeenCalledWith(addresses.second);
    expect(mocks.fetchAssetBalances).toHaveBeenCalledWith(addresses.second);
    expect(mocks.fetchOnChainRole).toHaveBeenCalledWith(addresses.second);
    expect(mocks.inspectMultiSigAccount).toHaveBeenCalledWith(addresses.second);
    expect(mocks.registerUser).toHaveBeenCalledWith(addresses.second);
  });

  it("does not call live balance/RPC dependencies for the same address", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("freighter");
    });
    await waitFor(() => expect(subscriptions.freighter.callback).toBeTypeOf("function"));

    mocks.fetchXlmBalance.mockClear();
    mocks.fetchOnChainRole.mockClear();

    await act(async () => {
      subscriptions.freighter.callback!(addresses.first, "TESTNET");
    });

    expect(result.current.userAddress).toBe(addresses.first);
    expect(mocks.fetchXlmBalance).not.toHaveBeenCalled();
    expect(mocks.fetchOnChainRole).not.toHaveBeenCalled();
  });

  it("cleans up the listener on disconnect, connector switch and unmount", async () => {
    const { result, unmount } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("freighter");
    });
    await waitFor(() => expect(mocks.subscribeToFreighterAccountChanges).toHaveBeenCalled());

    act(() => {
      result.current.disconnectWallet();
    });
    await waitFor(() => expect(subscriptions.freighter.cleanup).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.connectWallet("freighter");
    });
    await waitFor(() => expect(mocks.subscribeToFreighterAccountChanges).toHaveBeenCalledTimes(2));

    await act(async () => {
      await result.current.connectWallet("albedo");
    });
    await waitFor(() => expect(subscriptions.freighter.cleanup).toHaveBeenCalledTimes(2));
    expect(mocks.subscribeToAlbedoAccountChanges).toHaveBeenCalledTimes(1);

    unmount();
    expect(subscriptions.albedo.cleanup).toHaveBeenCalledTimes(1);
  });

  it("updates account state from the Albedo focus fallback listener", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("albedo");
    });
    await waitFor(() => expect(subscriptions.albedo.callback).toBeTypeOf("function"));

    await act(async () => {
      subscriptions.albedo.callback!(addresses.second);
    });

    await waitFor(() => expect(result.current.userAddress).toBe(addresses.second));
    await waitFor(() => expect(result.current.xlmBalance).toBe("222.0000"));
  });
});
