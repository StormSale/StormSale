// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

/**
 * Auditor page wiring: every sidebar tab renders its lazy-loaded panel (#748),
 * the enterprise compliance checklist tab (#64) is reachable, and the Audit
 * History panel keeps its navigation callbacks (tab change + "view Merkle proof").
 */

vi.mock("framer-motion", () => ({
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../components/shared/Sidebar", () => ({
  Sidebar: ({
    tabs,
    activeTab,
    onTabChange,
    onBack,
  }: {
    tabs: { id: string; label: string }[];
    activeTab: string;
    onTabChange: (tab: string) => void;
    onBack?: () => void;
  }) => (
    <nav>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-current={activeTab === tab.id ? "page" : undefined}
          onClick={() => onTabChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
      <button type="button" onClick={() => onTabChange("not-a-tab")}>
        Unknown tab
      </button>
      <button type="button" onClick={onBack}>
        Back
      </button>
    </nav>
  ),
}));

vi.mock("../components/auditor/AuditorOverview", () => ({
  AuditorOverview: ({ onTabChange }: { onTabChange: (tab: string) => void }) => (
    <div>
      Overview panel
      <button type="button" onClick={() => onTabChange("checklist")}>
        Overview to checklist
      </button>
    </div>
  ),
}));
vi.mock("../components/auditor/VerifyAccess", () => ({
  VerifyAccess: () => <div>Verify panel</div>,
}));
vi.mock("../components/auditor/AuditHistory", () => ({
  AuditHistory: ({
    onTabChange,
    onViewMerkleProof,
  }: {
    onTabChange?: (tab: string) => void;
    onViewMerkleProof?: (saleId: string, campaign: string) => void;
  }) => (
    <div>
      History panel
      <button type="button" disabled={!onTabChange} onClick={() => onTabChange?.("compliance")}>
        History to compliance
      </button>
      <button
        type="button"
        disabled={!onViewMerkleProof}
        onClick={() => onViewMerkleProof?.("988", "Web3 Masterclass")}
      >
        History view proof
      </button>
    </div>
  ),
}));
vi.mock("../components/auditor/ComplianceReport", () => ({
  ComplianceReport: () => <div>Compliance report panel</div>,
}));
vi.mock("../components/auditor/ComplianceChecklist", () => ({
  ComplianceChecklist: () => <div>Checklist panel</div>,
}));
vi.mock("../components/auditor/MerkleTreeVisualizer", () => ({
  MerkleTreeVisualizer: ({ initialSaleId }: { initialSaleId?: string }) => (
    <div>Merkle panel sale:{initialSaleId ?? "none"}</div>
  ),
}));
vi.mock("../components/auditor/Soc2EvidenceExport", () => ({
  Soc2EvidenceExport: () => <div>SOC2 panel</div>,
}));
vi.mock("../components/auditor/NetworkRiskVisualizer", () => ({
  NetworkRiskVisualizer: () => <div>Network panel</div>,
}));
vi.mock("../components/auditor/FraudScoreDashboard", () => ({
  FraudScoreDashboard: () => <div>Fraud score panel</div>,
}));
vi.mock("../components/auditor/PlatformVolumeWidget", () => ({
  default: () => <div>Volume panel</div>,
}));
vi.mock("../components/auditor/CryptoPlayground", () => ({
  CryptoPlayground: () => <div>Crypto playground panel</div>,
}));
vi.mock("../components/auditor/ClearingComplianceLog", () => ({
  ClearingComplianceLog: () => <div>Clearing SLA panel</div>,
}));
vi.mock("../components/auditor/PrivacyVerification", () => ({
  PrivacyVerification: () => <div>Privacy panel</div>,
}));
vi.mock("../components/auditor/SolvencyHUD", () => ({
  SolvencyHUD: () => <div>Solvency panel</div>,
}));

import { Auditor, AuditorTabErrorBoundary, AuditorTabLoader } from "../pages/Auditor";

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => cleanup());

const openTab = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));

describe("Auditor page", () => {
  it("renders every tab's lazy-loaded panel from the sidebar", async () => {
    render(<Auditor onBack={() => {}} />);
    expect(screen.getByText("Overview panel")).toBeTruthy();
    expect(screen.getByText("Organization scope")).toBeTruthy();

    const panels: Array<[string, string | RegExp]> = [
      ["Protocol Solvency & TVL", "Solvency panel"],
      ["Financial Volume", "Volume panel"],
      ["Merkle Tree Proofs", /Merkle panel sale:none/],
      ["Verify Access", "Verify panel"],
      ["Audit History", "History panel"],
      ["Audit Checklist", "Checklist panel"],
      ["Compliance Report", "Compliance report panel"],
      ["Transaction Network", "Network panel"],
      ["Platform Health Score", "Fraud score panel"],
      ["SOC 2 Evidence", "SOC2 panel"],
      ["Privacy", "Privacy panel"],
      ["Crypto Playground", "Crypto playground panel"],
      ["Clearing SLA Log", "Clearing SLA panel"],
      ["Dashboard Overview", "Overview panel"],
    ];
    for (const [label, panel] of panels) {
      openTab(label);
      expect(await screen.findByText(panel)).toBeTruthy();
    }
  });

  it("opens the compliance checklist and remembers it as the active tab", async () => {
    render(<Auditor onBack={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Overview to checklist" }));
    expect(await screen.findByText("Checklist panel")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Audit Checklist" }).getAttribute("aria-current"),
    ).toBe("page");

    cleanup();
    render(<Auditor onBack={() => {}} />);
    expect(await screen.findByText("Checklist panel")).toBeTruthy();
  });

  it("passes navigation callbacks to Audit History", async () => {
    render(<Auditor onBack={() => {}} />);
    openTab("Audit History");

    const toCompliance = await screen.findByRole("button", { name: "History to compliance" });
    const viewProof = screen.getByRole("button", { name: "History view proof" });
    expect((toCompliance as HTMLButtonElement).disabled).toBe(false);
    expect((viewProof as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(viewProof);
    expect(await screen.findByText("Merkle panel sale:988")).toBeTruthy();

    openTab("Audit History");
    fireEvent.click(await screen.findByRole("button", { name: "History to compliance" }));
    expect(await screen.findByText("Compliance report panel")).toBeTruthy();
  });

  it("ignores unknown tabs and forwards the back action", () => {
    const onBack = vi.fn();
    render(<Auditor onBack={onBack} />);
    openTab("Unknown tab");
    expect(screen.getByText("Overview panel")).toBeTruthy();
    openTab("Back");
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("renders accessible AuditorTabLoader suspense fallback", () => {
    render(<AuditorTabLoader />);
    expect(screen.getByRole("status", { name: "Loading auditor panel" })).toBeTruthy();
  });

  it("isolates lazy panel errors in AuditorTabErrorBoundary and recovers on retry or tab change", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    const FlakyPanel = () => {
      if (shouldThrow) {
        throw new Error("Chunk load failed");
      }
      return <div>Recovered panel</div>;
    };

    const { rerender } = render(
      <AuditorTabErrorBoundary resetKey="compliance">
        <FlakyPanel />
      </AuditorTabErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Unable to load this auditor panel/i)).toBeTruthy();

    // Retry recovers when chunk succeeds
    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: /Retry panel/i }));
    expect(screen.getByText("Recovered panel")).toBeTruthy();

    // Tab change resets an errored boundary
    shouldThrow = true;
    rerender(
      <AuditorTabErrorBoundary resetKey="soc2">
        <FlakyPanel />
      </AuditorTabErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();

    shouldThrow = false;
    rerender(
      <AuditorTabErrorBoundary resetKey="overview">
        <FlakyPanel />
      </AuditorTabErrorBoundary>,
    );
    expect(screen.getByText("Recovered panel")).toBeTruthy();
    errorSpy.mockRestore();
  });
});
