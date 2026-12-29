// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Layers } from "lucide-react";
import { Sidebar } from "./Sidebar";

const mockUseWeb3 = vi.fn();

vi.mock("../../hooks/useWeb3", () => ({
  useWeb3: () => mockUseWeb3(),
}));

vi.mock("./ThemeToggle", () => ({
  ThemeToggle: () => <div data-testid="theme-toggle" />,
}));

vi.mock("./UserMenu", () => ({
  UserMenu: () => <div data-testid="user-menu-stub" />,
}));

const DEMO_ADDRESS = "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
const LIVE_ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";

const TABS = [{ id: "overview", label: "Overview", icon: Layers, core: true }];

beforeEach(() => {
  mockUseWeb3.mockReset();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("Sidebar — Demo Sandbox badge & live Testnet link (#651)", () => {
  it("displays Demo Sandbox badge in desktop and mobile views when connectorType is mock", () => {
    mockUseWeb3.mockReturnValue({
      disconnectWallet: vi.fn(),
      isConnected: true,
      connectorType: "mock",
      userAddress: DEMO_ADDRESS,
      network: "TESTNET",
    });

    render(
      <Sidebar activeTab="overview" onTabChange={vi.fn()} tabs={TABS} roleName="Advertiser" />,
    );

    const desktopBadge = screen.getByTestId("sidebar-sandbox-badge");
    expect(desktopBadge.textContent).toContain("Demo Sandbox");
    expect(desktopBadge.textContent).toContain("Simulated funds");

    const mobileBadge = screen.getByTestId("sidebar-mobile-sandbox-badge");
    expect(mobileBadge.textContent).toContain("Demo Sandbox");

    expect(screen.queryByTestId("sidebar-live-network-badge")).toBeNull();
    expect(screen.queryByTestId("sidebar-stellar-expert-link")).toBeNull();
  });

  it("displays Demo Sandbox badge when connectorType is demo and keeps an accessible badge when collapsed", () => {
    mockUseWeb3.mockReturnValue({
      disconnectWallet: vi.fn(),
      isConnected: true,
      connectorType: "demo",
      userAddress: DEMO_ADDRESS,
      network: "TESTNET",
    });

    render(
      <Sidebar activeTab="overview" onTabChange={vi.fn()} tabs={TABS} roleName="Affiliate" />,
    );

    expect(screen.getByTestId("sidebar-sandbox-badge").textContent).toContain("Demo Sandbox");

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    const collapsedBadge = screen.getByTestId("sidebar-sandbox-badge");
    expect(collapsedBadge.getAttribute("role")).toBe("img");
    expect(collapsedBadge.getAttribute("aria-label")).toBe("Demo Sandbox mode");
    expect(collapsedBadge.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("displays Stellar Testnet (Live) and direct Stellar Expert account link for live Testnet sessions", () => {
    mockUseWeb3.mockReturnValue({
      disconnectWallet: vi.fn(),
      isConnected: true,
      connectorType: "passkey",
      userAddress: LIVE_ADDRESS,
      network: "TESTNET",
    });

    render(
      <Sidebar activeTab="overview" onTabChange={vi.fn()} tabs={TABS} roleName="Advertiser" />,
    );

    expect(screen.queryByTestId("sidebar-sandbox-badge")).toBeNull();
    expect(screen.queryByTestId("sidebar-mobile-sandbox-badge")).toBeNull();

    const liveBadge = screen.getByTestId("sidebar-live-network-badge");
    expect(liveBadge.textContent).toContain("Stellar Testnet (Live)");

    const explorerLink = screen.getByTestId("sidebar-stellar-expert-link") as HTMLAnchorElement;
    expect(explorerLink.href).toBe(
      `https://stellar.expert/explorer/testnet/account/${LIVE_ADDRESS}`,
    );
    expect(explorerLink.target).toBe("_blank");
    expect(explorerLink.rel).toContain("noopener");
  });

  it("renders neither Demo Sandbox nor Stellar Expert link when disconnected", () => {
    mockUseWeb3.mockReturnValue({
      disconnectWallet: vi.fn(),
      isConnected: false,
      connectorType: null,
      userAddress: null,
      network: "TESTNET",
    });

    render(
      <Sidebar activeTab="overview" onTabChange={vi.fn()} tabs={TABS} roleName="Advertiser" />,
    );

    expect(screen.queryByTestId("sidebar-sandbox-badge")).toBeNull();
    expect(screen.queryByTestId("sidebar-live-network-badge")).toBeNull();
    expect(screen.queryByTestId("sidebar-stellar-expert-link")).toBeNull();
  });
});
