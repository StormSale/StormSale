import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import { RpcStatusModal } from "../components/shared/RpcStatusModal";
import * as stellarConfig from "../config/stellar";

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({
    isRpcModalOpen: true,
    closeRpcModal: vi.fn(),
    activeRpcEndpoint: { id: "test-ep", name: "Test Node", url: "https://soroban-testnet.stellar.org", type: "primary", isLocal: false, status: "healthy" },
    rpcEndpoints: [
      { id: "test-ep", name: "Test Node", url: "https://soroban-testnet.stellar.org", type: "primary", isLocal: false, status: "healthy", latencyMs: 42, consecutiveFailures: 0, totalRequests: 10, failedRequests: 0, priority: 1 }
    ],
    rpcFailoverHistory: [],
    rpcTimeoutMs: 4000,
    switchRpcEndpoint: vi.fn(),
    simulateRpcFailover: vi.fn(),
    checkRpcHealth: vi.fn(),
    addCustomRpcEndpoint: vi.fn(),
  }),
}));

describe("RpcStatusModal Contract Health Banner", () => {
  it("renders healthy contract status when contract ID is valid", () => {
    vi.spyOn(stellarConfig, "isSorobanContractHealthy").mockReturnValue(true);
    render(<RpcStatusModal />);
    expect(screen.getByText(/Valid Contract ID Configured/i)).toBeDefined();
  });

  it("renders missing or invalid contract status when contract ID is invalid", () => {
    vi.spyOn(stellarConfig, "isSorobanContractHealthy").mockReturnValue(false);
    render(<RpcStatusModal />);
    expect(screen.getByText(/Missing or Invalid Contract ID/i)).toBeDefined();
  });
});
