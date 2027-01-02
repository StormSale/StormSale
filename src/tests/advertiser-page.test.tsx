// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("framer-motion", () => {
  const MotionComponent = (props: any) => {
    const { initial, animate, exit, transition, ...rest } = props;
    return React.createElement("div", rest);
  };
  return {
    motion: new Proxy({}, { get: () => MotionComponent }),
    AnimatePresence: ({ children }: any) => React.createElement(React.Fragment, null, children),
    // Balance card plate (tilt/sheen) hooks.
    useReducedMotion: () => true,
    useMotionValue: (v: unknown) => ({ set: () => {}, get: () => v }),
    useSpring: (v: unknown) => v,
    useTransform: () => 0,
    useMotionTemplate: () => "",
  };
});

vi.mock("../config/stellar", () => ({
  STELLAR_CONFIG: { contractId: "CCONTRACT", network: "TESTNET" },
}));
vi.mock("../components/shared/Sidebar", () => ({
  Sidebar: ({
    tabs,
    onTabChange,
    onBack,
  }: {
    tabs: Array<{ id: string; label: string }>;
    onTabChange: (tab: string) => void;
    onBack: () => void;
  }) => (
    <nav>
      {tabs.map((tab) => (
        <button key={tab.id} onClick={() => onTabChange(tab.id)}>
          {`tab:${tab.label}`}
        </button>
      ))}
      <button onClick={onBack}>Go back</button>
    </nav>
  ),
}));
vi.mock("../context/NotificationContext", () => ({
  NotificationProvider: ({ children }: { children: React.ReactNode }) => children,
  useNotification: () => ({ showNotification: () => "", dismissNotification: () => {} }),
}));
vi.mock("../components/advertiser/ContractTTLRestorer", () => ({
  ContractTTLRestorer: () => <div>TTL restorer</div>,
}));

const { stub } = vi.hoisted(() => ({
  stub: (name: string) => () => <div>{`${name} content`}</div>,
}));
vi.mock("../components/advertiser/CreateCampaignForm", () => ({
  CreateCampaignForm: stub("Create"),
}));
vi.mock("../components/advertiser/LogSaleForm", () => ({ LogSaleForm: stub("Log sale") }));
vi.mock("../components/advertiser/GrantAccessForm", () => ({ GrantAccessForm: stub("Grant") }));
vi.mock("../components/advertiser/CampaignAnalytics", () => ({
  CampaignAnalytics: stub("Analytics"),
}));
vi.mock("../components/advertiser/MyCampaignsList", () => ({
  MyCampaignsList: stub("My campaigns"),
}));
vi.mock("../components/advertiser/WebhookManager", () => ({ WebhookManager: stub("Webhooks") }));
vi.mock("../components/advertiser/BrandCustomizer", () => ({ BrandCustomizer: stub("Branding") }));
vi.mock("../components/advertiser/AuditAccessPortal", () => ({
  AuditAccessPortal: stub("Audit logs"),
}));
vi.mock("../components/advertiser/CohortVisualizer", () => ({ CohortVisualizer: stub("Cohort") }));
vi.mock("../components/advertiser/AffiliateApplicationsQueue", () => ({
  AffiliateApplicationsQueue: stub("Applications"),
}));
vi.mock("../components/advertiser/BatchSaleUploader", () => ({
  BatchSaleUploader: stub("Batch sales"),
}));
vi.mock("../components/advertiser/OrganizationManagement", () => ({
  OrganizationManagement: stub("Team"),
}));
vi.mock("../components/advertiser/FraudRiskPartnerTable", () => ({
  FraudRiskPartnerTable: stub("Fraud risk"),
}));

const web3 = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));
vi.mock("../hooks/useWeb3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/useWeb3")>()),
  useSafeWeb3: () => web3.value,
}));
vi.mock("../components/advertiser/LiveDisputeQueue", () => ({
  LiveDisputeQueue: ({ advertiser }: { advertiser: string }) => (
    <div>{`Live disputes for ${advertiser}`}</div>
  ),
}));

import { Advertiser } from "../pages/Advertiser";

describe("Advertiser page navigation", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => cleanup());

  it("opens every section from the sidebar, including Affiliate Applications", async () => {
    const onBack = vi.fn();
    render(<Advertiser onBack={onBack} />);
    expect(screen.getByText("Advertiser Command Center")).toBeTruthy();

    const sections: Array<[string, string]> = [
      ["Create Campaign", "Create content"],
      ["My Campaigns", "My campaigns content"],
      ["Affiliate Applications", "Applications content"],
      ["Storefront & Branding", "Branding content"],
      ["Log Encrypted Sale", "Log sale content"],
      ["Cohort & LTV Analysis", "Cohort content"],
      ["Postback Webhooks", "Webhooks content"],
      ["Grant Audit Access", "Grant content"],
      ["Audit Access Logs", "Audit logs content"],
      ["Campaign Analytics", "Analytics content"],
    ];
    for (const [tab, content] of sections) {
      fireEvent.click(screen.getByRole("button", { name: `tab:${tab}` }));
      expect(await screen.findByText(content)).toBeTruthy();
    }

    fireEvent.click(screen.getByRole("button", { name: "tab:Dashboard Overview" }));
    expect(await screen.findByText("Advertiser Command Center")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("remembers the Affiliate Applications tab across reloads", async () => {
    render(<Advertiser onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "tab:Affiliate Applications" }));
    expect(await screen.findByText("Applications content")).toBeTruthy();
    cleanup();

    render(<Advertiser onBack={vi.fn()} />);
    expect(await screen.findByText("Applications content")).toBeTruthy();
  });

  it("navigates from the overview's shortcuts", async () => {
    render(<Advertiser onBack={vi.fn()} />);
    const shortcuts = () =>
      screen
        .getAllByRole("button")
        .filter(
          (b) =>
            !b.textContent?.startsWith("tab:") &&
            b.textContent !== "Go back" &&
            !b.textContent?.includes("system & reserve health"),
        );
    const count = shortcuts().length;
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      fireEvent.click(shortcuts()[i]);
      // Each shortcut leaves the overview for a section; return to try the next.
      fireEvent.click(screen.getByRole("button", { name: "tab:Dashboard Overview" }));
      await screen.findByText("Advertiser Command Center");
    }
  });

  it("shows backend disputes for a live advertiser wallet (#717)", async () => {
    web3.value = { isConnected: true, userAddress: "GLIVE", connectorType: "passkey" };
    render(<Advertiser onBack={vi.fn()} />);
    expect(await screen.findByText("Live disputes for GLIVE")).toBeTruthy();
    expect(screen.queryByTestId("dispute-badge")).toBeNull();
    web3.value = null;
  });
});
