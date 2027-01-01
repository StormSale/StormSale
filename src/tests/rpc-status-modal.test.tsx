// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToString } from "react-dom/server";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { RpcStatusModal } from "../components/shared/RpcStatusModal";
import {
  RpcFallbackManager,
  type RpcEndpointStatus,
  type RpcFailoverEvent,
} from "../lib/rpcFallback";

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: vi.fn(),
}));

import { useWeb3 } from "../hooks/useWeb3";

describe("RpcStatusModal Component & Accessibility (#109)", () => {
  const mockEndpoints: RpcEndpointStatus[] = [
    {
      id: "sdf-testnet",
      name: "Stellar SDF Testnet (Primary)",
      url: "https://soroban-testnet.stellar.org",
      type: "primary",
      isLocal: false,
      priority: 1,
      status: "healthy",
      latencyMs: 42,
      latestLedger: 1234567,
      lastCheckedAt: new Date().toISOString(),
      consecutiveFailures: 0,
      totalRequests: 10,
      failedRequests: 0,
    },
    {
      id: "local-node",
      name: "Local Node RPC (Standalone)",
      url: "http://localhost:8000/soroban/rpc",
      type: "local",
      isLocal: true,
      priority: 2,
      status: "degraded",
      latencyMs: null,
      lastCheckedAt: new Date().toISOString(),
      consecutiveFailures: 1,
      totalRequests: 2,
      failedRequests: 1,
    },
  ];

  const mockFailoverHistory: RpcFailoverEvent[] = [
    {
      id: "fo-1",
      timestamp: new Date().toISOString(),
      fromEndpointId: "sdf-testnet",
      fromUrl: "https://soroban-testnet.stellar.org",
      toEndpointId: "local-node",
      toUrl: "http://localhost:8000/soroban/rpc",
      reason: "Simulated connection timeout",
    },
  ];

  const baseWeb3Context = {
    isRpcModalOpen: true,
    closeRpcModal: vi.fn(),
    activeRpcEndpoint: mockEndpoints[0],
    rpcEndpoints: mockEndpoints,
    rpcFailoverHistory: mockFailoverHistory,
    rpcTimeoutMs: 3500,
    switchRpcEndpoint: vi.fn(),
    simulateRpcFailover: vi.fn(),
    checkRpcHealth: vi.fn(),
    addCustomRpcEndpoint: vi.fn(),
    backendStatus: "offline",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useWeb3).mockReturnValue(baseWeb3Context as unknown as ReturnType<typeof useWeb3>);
  });

  it("does not render when isRpcModalOpen is false", () => {
    vi.mocked(useWeb3).mockReturnValue({
      ...baseWeb3Context,
      isRpcModalOpen: false,
    } as unknown as ReturnType<typeof useWeb3>);

    const html = renderToString(<RpcStatusModal />);
    expect(html).toBe("");
  });

  it("renders with role='dialog', aria-modal='true', and accessible title", () => {
    const html = renderToString(<RpcStatusModal />);

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="rpc-status-modal-title"');
    expect(html).toContain('id="rpc-status-modal-title"');
    expect(html).toContain("Soroban RPC Health");
  });

  it("provides accessible close button with type='button' and aria-label", () => {
    const html = renderToString(<RpcStatusModal />);

    // Verify type="button" and aria-label="Close RPC status" on the same button element
    expect(html).toMatch(/<button\b[^>]*\btype="button"[^>]*\baria-label="Close RPC status"[^>]*>/);
  });

  it("displays dynamic timeout from rpcTimeoutMs and active node status", () => {
    const html = renderToString(<RpcStatusModal />);

    expect(html).toContain("Timeout:");
    expect(html).toContain("3500");
    expect(html).toContain("Stellar SDF Testnet (Primary)");
    expect(html).toMatch(/42\s*(<!--.*?-->)?\s*ms/);
    expect(html).toContain("Silent Failover Active");
  });

  it("displays service interruption warning when all endpoints are unreachable", () => {
    const allUnreachableEndpoints: RpcEndpointStatus[] = mockEndpoints.map((ep) => ({
      ...ep,
      status: "unreachable",
    }));

    vi.mocked(useWeb3).mockReturnValue({
      ...baseWeb3Context,
      activeRpcEndpoint: allUnreachableEndpoints[0],
      rpcEndpoints: allUnreachableEndpoints,
    } as unknown as ReturnType<typeof useWeb3>);

    const html = renderToString(<RpcStatusModal />);

    expect(html).toContain("Infrastructure • Service Interrupted");
    expect(html).toContain("All RPC Nodes Unreachable");
  });

  it("triggers checkRpcHealth automatically when modal opens, displays latest ledger, and supports 1-click switch (#742)", async () => {
    const checkRpcHealth = vi.fn().mockResolvedValue(undefined);
    const switchRpcEndpoint = vi.fn();

    vi.mocked(useWeb3).mockReturnValue({
      ...baseWeb3Context,
      checkRpcHealth,
      switchRpcEndpoint,
    } as unknown as ReturnType<typeof useWeb3>);

    render(<RpcStatusModal />);

    await waitFor(() => {
      expect(checkRpcHealth).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByTestId("active-rpc-latest-ledger").textContent).toContain("1,234,567");
    expect(screen.getByTestId("rpc-ledger-sdf-testnet").textContent).toContain("1,234,567");

    const switchBtn = screen.getByRole("button", {
      name: /Switch active RPC to Local Node RPC/i,
    });
    fireEvent.click(switchBtn);
    expect(switchRpcEndpoint).toHaveBeenCalledWith("local-node");
  });

  it("records real getHealth latencyMs and latestLedger in RpcFallbackManager.checkAllHealth (#742)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "healthy", latestLedger: 987654 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const manager = new RpcFallbackManager([
      {
        id: "probe-node",
        name: "Probe Testnet Node",
        url: "https://soroban-testnet.stellar.org",
        type: "primary",
        isLocal: false,
        priority: 1,
      },
    ]);

    const results = await manager.checkAllHealth(2000);
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe("healthy");
    expect(typeof results[0].latencyMs).toBe("number");
    expect(results[0].latestLedger).toBe(987654);

    // Also cover degraded response carrying latestLedger
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "degraded", latestLedger: 987655 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const degradedResults = await manager.checkAllHealth(2000);
    expect(degradedResults[0].status).toBe("degraded");
    expect(degradedResults[0].latestLedger).toBe(987655);

    fetchSpy.mockRestore();
  });

  it("shows an error notice when automatic health probing rejects on modal open (#742)", async () => {
    const checkRpcHealth = vi.fn().mockRejectedValue(new Error("network offline"));
    vi.mocked(useWeb3).mockReturnValue({
      ...baseWeb3Context,
      checkRpcHealth,
    } as unknown as ReturnType<typeof useWeb3>);

    render(<RpcStatusModal />);

    await waitFor(() => {
      expect(screen.getByText("Failed to ping some RPC endpoints.")).toBeDefined();
    });
  });
});
