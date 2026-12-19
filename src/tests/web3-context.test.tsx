// @vitest-environment jsdom
import { Buffer } from "buffer";
globalThis.Buffer = Buffer;

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Web3Provider, useWeb3 } from "../context/Web3Context";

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

// Mock stellar library calls
vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    checkFreighterInstalled: vi.fn().mockResolvedValue(true),
    connectFreighterWallet: vi
      .fn()
      .mockResolvedValue("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"),
    connectAlbedoWallet: vi
      .fn()
      .mockResolvedValue("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"),
    connectXbullWallet: vi
      .fn()
      .mockResolvedValue("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"),
    fetchXlmBalance: vi.fn().mockResolvedValue("1500.5"),
    fetchAssetBalances: vi.fn().mockResolvedValue({ XLM: "1500.5", USDC: "250.0", EURC: "0.0" }),
    getTokenAllowanceQuery: vi.fn().mockResolvedValue(5000),
    approveTokenContractCall: vi
      .fn()
      .mockResolvedValue({ success: true, allowance: 5000, txHash: "tx_mock_hash" }),
    approveTokenAllowance: vi
      .fn()
      .mockResolvedValue({ success: true, txHash: "tx_allowance_call" }),
    createCampaignContractCall: vi
      .fn()
      .mockResolvedValue({ success: true, campaignId: 101, txHash: "tx_create_campaign" }),
    logSaleContractCall: vi.fn().mockResolvedValue({ success: true, txHash: "tx_log_sale" }),
    claimPayoutContractCall: vi
      .fn()
      .mockResolvedValue({ success: true, txHash: "tx_claim_payout", claimedAmount: 75 }),
    refundCampaignEscrowContractCall: vi
      .fn()
      .mockResolvedValue({ success: true, txHash: "tx_refund_mock" }),
    fundTestnetAccount: vi.fn().mockResolvedValue(true),
    getCurrentNetwork: vi.fn().mockResolvedValue("TESTNET"),
  };
});

vi.mock("../lib/multisig", () => ({
  inspectMultiSigAccount: vi.fn().mockResolvedValue({
    isMultiSig: true,
    signers: [{ key: "GB...", weight: 1 }],
    threshold: { low: 1, med: 2, high: 2 },
  }),
}));

vi.mock("../lib/escrowTopUp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/escrowTopUp")>();
  return {
    ...actual,
    topUpCampaignEscrowContractCall: vi.fn().mockResolvedValue({
      success: true,
      txHash: "tx_topup_onchain",
      toppedUpAmount: 1000,
    }),
  };
});

vi.mock("../lib/rpcFallback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/rpcFallback")>();
  // Prevent real network calls that would cause the checkRpcHealth test to time out.
  const mockManager = {
    ...actual.rpcFallbackManager,
    checkAllHealth: vi.fn().mockResolvedValue([]),
    getActiveEndpoint: vi.fn().mockReturnValue({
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
      totalRequests: 150,
      failedRequests: 0,
    }),
    getAllEndpoints: vi.fn().mockReturnValue([]),
    getFailoverHistory: vi.fn().mockReturnValue([
      {
        id: "failover_1",
        timestamp: new Date().toISOString(),
        fromEndpointId: "sdf-testnet",
        fromUrl: "https://soroban-testnet.stellar.org",
        toEndpointId: "sdf-testnet",
        toUrl: "https://soroban-testnet.stellar.org",
        reason: "Test failover",
        durationMs: 120,
      },
    ]),
    failoverToNext: vi.fn().mockReturnValue({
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
      totalRequests: 150,
      failedRequests: 0,
    }),
    setActiveEndpoint: vi.fn().mockReturnValue({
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
      totalRequests: 150,
      failedRequests: 0,
    }),
    addEndpoint: vi.fn(),
    subscribe: vi.fn().mockReturnValue(() => {}),
    getTimeoutMs: vi.fn().mockReturnValue(5000),
  };
  return { ...actual, rpcFallbackManager: mockManager };
});
vi.mock("../utils/api", () => ({
  registerUser: vi
    .fn()
    .mockImplementation((_addr, role) => Promise.resolve({ success: true, role })),
}));

vi.mock("../lib/passkeySigner", () => ({
  loadEncryptedPasskeyVault: vi.fn().mockResolvedValue([]),
  registerPasskey: vi.fn().mockResolvedValue({
    id: "pk_test_1",
    label: "Affiliate User",
    stellarAddress: "GBPASSKEYTESTNETACCOUNTADDRESS56CHARSAAAAAAAAAAAAAAAAAA",
    createdAt: "2026-12-19T00:00:00Z",
  }),
  authenticateWithPasskey: vi.fn().mockResolvedValue({
    record: {
      id: "pk_test_1",
      label: "Affiliate User",
      stellarAddress: "GBPASSKEYTESTNETACCOUNTADDRESS56CHARSAAAAAAAAAAAAAAAAAA",
      createdAt: "2026-12-19T00:00:00Z",
    },
  }),
}));

describe("Web3Context Suite — Automated Escrow Top-Up & Wallet Integration (#107)", () => {
  let localStorageMock: Record<string, string> = {};

  beforeEach(() => {
    vi.useFakeTimers();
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
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Web3Provider>{children}</Web3Provider>
  );

  it("provides initial default Web3 state", () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    expect(result.current.userAddress).toBeNull();
    expect(result.current.isConnected).toBe(false);
    expect(result.current.connectorType).toBeNull();
    expect(result.current.xlmBalance).toBe("0.00");
    expect(result.current.tokenAllowance).toBe(0);
  });

  it("throws when topUpCampaignEscrow is called while disconnected", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await expect(result.current.topUpCampaignEscrow(1, 1000)).rejects.toThrow(
      "Wallet not connected",
    );
  });

  it("executes mock topUpCampaignEscrow successfully when connectorType is mock", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet(
        "mock",
        "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      );
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectorType).toBe("mock");

    await act(async () => {
      await result.current.approveTokenAllowance(5000);
    });

    expect(result.current.tokenAllowance).toBe(5000);

    let topUpRes: any;
    await act(async () => {
      topUpRes = await result.current.topUpCampaignEscrow(1, 1000);
    });

    expect(topUpRes.success).toBe(true);
    expect(topUpRes.toppedUpAmount).toBe(1000);
    expect(topUpRes.txHash).toBeDefined();
    expect(result.current.tokenAllowance).toBe(4000);
  });

  it("rejects topUpCampaignEscrow for unsupported connectors (ledger, passkey, readonly)", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet(
        "readonly",
        "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      );
    });

    expect(result.current.connectorType).toBe("readonly");

    await expect(result.current.topUpCampaignEscrow(1, 1000)).rejects.toThrow(
      "Escrow top-up is not supported for readonly wallets.",
    );
  });

  it("executes on-chain topUpCampaignEscrow with Freighter wallet and schedules refreshes", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("freighter");
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectorType).toBe("freighter");

    let topUpRes: any;
    await act(async () => {
      topUpRes = await result.current.topUpCampaignEscrow(2, 1500, "XLM");
    });

    expect(topUpRes.success).toBe(true);
    expect(topUpRes.txHash).toBe("tx_topup_onchain");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
  });

  it("handles wallet disconnection cleanly", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet(
        "mock",
        "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      );
    });
    expect(result.current.isConnected).toBe(true);

    act(() => {
      result.current.disconnectWallet();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.userAddress).toBeNull();
    expect(result.current.connectorType).toBeNull();
  });

  it("handles modal toggles, roles, and balances", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    act(() => {
      result.current.openWalletModal();
    });
    expect(result.current.isWalletModalOpen).toBe(true);

    act(() => {
      result.current.closeWalletModal();
    });
    expect(result.current.isWalletModalOpen).toBe(false);

    await act(async () => {
      await result.current.connectWallet(
        "mock",
        "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      );
    });

    await act(async () => {
      await result.current.updateUserRole("advertiser");
    });
    expect(result.current.userRole).toBe("advertiser");
  });

  it("connects via Albedo and xBull wallets", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("albedo");
    });
    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectorType).toBe("albedo");

    await act(async () => {
      await result.current.connectWallet("xbull");
    });
    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectorType).toBe("xbull");
  });

  it("manages multisig modal and inspects multisig info", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    act(() => {
      result.current.openMultiSigModal("AAAA_MOCK_XDR", "Authorize refund");
    });
    expect(result.current.isMultiSigModalOpen).toBe(true);
    expect(result.current.activeMultiSigXdr).toBe("AAAA_MOCK_XDR");
    expect(result.current.activeMultiSigDescription).toBe("Authorize refund");

    act(() => {
      result.current.closeMultiSigModal();
    });
    expect(result.current.isMultiSigModalOpen).toBe(false);

    let info: any;
    await act(async () => {
      info = await result.current.refreshMultiSigInfo(
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      );
    });
    expect(info?.isMultiSig).toBe(true);
  });

  it("manages RPC fallback modal, endpoint switching, failovers, and custom endpoints", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    act(() => {
      result.current.openRpcModal();
    });
    expect(result.current.isRpcModalOpen).toBe(true);

    act(() => {
      result.current.closeRpcModal();
    });
    expect(result.current.isRpcModalOpen).toBe(false);

    act(() => {
      const endpoints = result.current.rpcEndpoints;
      if (endpoints.length > 0) {
        result.current.switchRpcEndpoint(endpoints[0].id);
      }
    });

    act(() => {
      result.current.simulateRpcFailover("Unit test failover trigger");
    });
    expect(result.current.rpcFailoverHistory.length).toBeGreaterThan(0);

    await act(async () => {
      await result.current.checkRpcHealth();
    });

    act(() => {
      result.current.addCustomRpcEndpoint("Test Backup Node", "https://custom.rpc.testnet", false);
    });
  });

  it("handles token allowances and balances refresh", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("freighter");
    });

    let allowance: number = 0;
    await act(async () => {
      allowance = await result.current.refreshTokenAllowance();
    });
    expect(allowance).toBe(5000);

    let approveRes: any;
    await act(async () => {
      approveRes = await result.current.approveTokenAllowance(7500);
    });
    expect(approveRes.success).toBe(true);

    await act(async () => {
      await result.current.refreshBalances();
    });
    expect(result.current.xlmBalance).toBe("1500.5");

    await act(async () => {
      await result.current.approveAllowance("C_TOKEN_ADDR", "C_SPENDER_ADDR", 250);
    });
  });

  it("handles friendbot testnet account funding", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("freighter");
    });

    let funded = false;
    await act(async () => {
      funded = await result.current.requestFriendbotFunding();
    });
    expect(funded).toBe(true);

    act(() => {
      vi.advanceTimersByTime(2500);
    });
  });

  it("creates campaign on chain in both freighter and mock modes", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    // Freighter mode
    await act(async () => {
      await result.current.connectWallet("freighter");
    });

    let res: any;
    await act(async () => {
      res = await result.current.createCampaignOnChain("Test Campaign 1", 1000, 10, 86400, "XLM");
    });
    expect(res.success).toBe(true);

    // With USDC asset
    await act(async () => {
      res = await result.current.createCampaignOnChain("USDC Campaign", 500, 12, 86400, "USDC");
    });
    expect(res.success).toBe(true);

    // Mock mode
    await act(async () => {
      await result.current.connectWallet(
        "mock",
        "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      );
    });

    let mockRes: any;
    await act(async () => {
      mockRes = await result.current.createCampaignOnChain("Mock Campaign", 200, 15, 86400, "XLM");
    });
    expect(mockRes.success).toBe(true);
    expect(mockRes.campaignId).toBeDefined();
  });

  it("logs sales with a real wallet and claims affiliate payouts in freighter and mock modes", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    // Freighter mode
    await act(async () => {
      await result.current.connectWallet("freighter");
    });

    let saleRes: any;
    await act(async () => {
      saleRes = await result.current.logSaleOnChain(1, "GAFFILIATE_WALLET_ADDRESS", 100);
    });
    expect(saleRes.success).toBe(true);

    let claimRes: any;
    await act(async () => {
      claimRes = await result.current.claimPayoutOnChain(1);
    });
    expect(claimRes.success).toBe(true);

    let refundRes: any;
    await act(async () => {
      refundRes = await result.current.refundCampaignEscrow(1);
    });
    expect(refundRes.success).toBe(true);

    // Mock mode
    await act(async () => {
      await result.current.connectWallet(
        "mock",
        "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777",
      );
    });

    // #713: log_sale never fabricates a confirmation without a real wallet
    await expect(
      result.current.logSaleOnChain(2, "GAFFILIATE_WALLET_ADDRESS", 150),
    ).rejects.toThrow(/log_sale requires a connected Stellar wallet/);

    let mockClaimRes: any;
    await act(async () => {
      mockClaimRes = await result.current.claimPayoutOnChain(2);
    });
    expect(mockClaimRes.success).toBe(true);

    let mockRefundRes: any;
    await act(async () => {
      mockRefundRes = await result.current.refundCampaignEscrow(2);
    });
    expect(mockRefundRes.success).toBe(true);
  });

  it("handles affiliate single and batch claims in mock mode with balance updates and low gas simulation", async () => {
    const { result } = renderHook(() => useWeb3(), { wrapper });

    await act(async () => {
      await result.current.connectWallet("mock", "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777");
    });

    expect(result.current.xlmBalance).toBe("10000.00");

    // Test low gas simulation on single claim
    window.__SIMULATE_LOW_GAS__ = true;
    await expect(result.current.claimPayoutOnChain(101)).rejects.toThrow(/tx_insufficient_fee/);
    delete window.__SIMULATE_LOW_GAS__;

    // Successful single claim in mock mode
    await act(async () => {
      const claimRes = await result.current.claimPayoutOnChain(101);
      expect(claimRes.success).toBe(true);
    });
    // Campaign 101 has 45.5 XLM -> 10000.00 + 45.50 = 10045.50
    expect(result.current.xlmBalance).toBe("10045.50");

    // Test low gas simulation on batch claim
    window.__SIMULATE_LOW_GAS__ = true;
    const mockBatchItems = [
      {
        campaignId: 204,
        campaignName: "Test 204",
        advertiserAddress: "GB...",
        maturedSalesCount: 1,
        claimableXlm: 50.0,
        clearingPeriodDays: 7,
        lastSaleDate: "2026-10-01",
        status: "matured" as const,
      },
    ];
    await expect(result.current.batchClaimPayoutsOnChain(mockBatchItems)).rejects.toThrow(/tx_insufficient_fee/);
    delete window.__SIMULATE_LOW_GAS__;

    // Successful batch claim in mock mode
    await act(async () => {
      const batchRes = await result.current.batchClaimPayoutsOnChain(mockBatchItems);
      expect(batchRes.success).toBe(true);
    });
    // 10045.50 + 50.00 = 10095.50
    expect(result.current.xlmBalance).toBe("10095.50");

    // Batch claim with non-mock connector schedules balance refresh
    (window as any).__MOCK_BATCH__ = true;
    try {
      await act(async () => {
        await result.current.connectWallet("freighter");
      });
      await act(async () => {
        const nonMockBatch = await result.current.batchClaimPayoutsOnChain(mockBatchItems);
        expect(nonMockBatch.success).toBe(true);
      });
    } finally {
      delete (window as any).__MOCK_BATCH__;
    }
  });

  describe("Passkey Testnet Auto-Funding via Friendbot (#753)", () => {
    const PASSKEY_ADDRESS = "GBPASSKEYTESTNETACCOUNTADDRESS56CHARSAAAAAAAAAAAAAAAAAA";

    it("calls fundTestnetAccount and performs a second balance refresh when first Passkey connect is unfunded", async () => {
      const stellar = await import("../lib/stellar");
      vi.mocked(stellar.fetchXlmBalance)
        .mockResolvedValueOnce("0.0000000 (Unfunded)")
        .mockResolvedValueOnce("10000.0000");
      vi.mocked(stellar.fundTestnetAccount).mockResolvedValueOnce(true);

      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.connectWallet("passkey");
      });

      expect(result.current.isConnected).toBe(true);
      expect(result.current.connectorType).toBe("passkey");
      expect(result.current.userAddress).toBe(PASSKEY_ADDRESS);
      expect(stellar.fundTestnetAccount).toHaveBeenCalledTimes(1);
      expect(stellar.fundTestnetAccount).toHaveBeenCalledWith(PASSKEY_ADDRESS);
      expect(stellar.fetchXlmBalance).toHaveBeenCalledTimes(2);
      expect(result.current.xlmBalance).toBe("10000.0000");
    });

    it("degrades gracefully and still completes Passkey login when Friendbot returns HTTP 429 or 500", async () => {
      const stellar = await import("../lib/stellar");
      vi.mocked(stellar.fetchXlmBalance).mockResolvedValueOnce("0.0000000 (Unfunded)");
      vi.mocked(stellar.fundTestnetAccount).mockRejectedValueOnce(
        new Error("Friendbot HTTP 429 Too Many Requests"),
      );

      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.connectWallet("passkey");
      });

      expect(result.current.isConnected).toBe(true);
      expect(result.current.connectorType).toBe("passkey");
      expect(result.current.userAddress).toBe(PASSKEY_ADDRESS);
      expect(stellar.fundTestnetAccount).toHaveBeenCalledTimes(1);
      expect(stellar.fetchXlmBalance).toHaveBeenCalledTimes(1);
      expect(result.current.xlmBalance).toBe("0.0000000 (Unfunded)");

      // Also verify HTTP 500 / non-true return degrades gracefully without throwing
      vi.mocked(stellar.fetchXlmBalance).mockResolvedValueOnce("0.0000000 (Unfunded)");
      vi.mocked(stellar.fundTestnetAccount).mockResolvedValueOnce(false);

      await act(async () => {
        await result.current.connectWallet("passkey");
      });

      expect(result.current.isConnected).toBe(true);
      expect(stellar.fundTestnetAccount).toHaveBeenCalledTimes(2);
      expect(stellar.fetchXlmBalance).toHaveBeenCalledTimes(2);
    });

    it("skips Friendbot auto-funding when the Passkey account already has a funded balance", async () => {
      const stellar = await import("../lib/stellar");
      vi.mocked(stellar.fetchXlmBalance).mockResolvedValueOnce("250.5000");

      const { result } = renderHook(() => useWeb3(), { wrapper });

      await act(async () => {
        await result.current.connectWallet("passkey");
      });

      expect(result.current.isConnected).toBe(true);
      expect(stellar.fundTestnetAccount).not.toHaveBeenCalled();
      expect(stellar.fetchXlmBalance).toHaveBeenCalledTimes(1);
      expect(result.current.xlmBalance).toBe("250.5000");
    });
  });
});
