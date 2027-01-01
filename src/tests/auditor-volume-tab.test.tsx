// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { Auditor } from "../pages/Auditor";
import { Web3Provider } from "../context/Web3Context";

const captured = vi.hoisted(() => ({
  onTabChange: undefined as undefined | ((tab: string) => void),
  onViewMerkleProof: undefined as undefined | ((saleId: string) => void),
}));

vi.mock("framer-motion", () => ({
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../components/shared/Sidebar", () => ({
  Sidebar: (props: { tabs: { id: string; label: string }[]; onTabChange: (t: string) => void }) => {
    captured.onTabChange = props.onTabChange;
    return (
      <nav>
        {props.tabs.map((t) => (
          <span key={t.id}>{t.label}</span>
        ))}
      </nav>
    );
  },
}));

vi.mock("../components/auditor/AuditHistory", () => ({
  AuditHistory: (props: { onViewMerkleProof: (id: string) => void }) => {
    captured.onViewMerkleProof = props.onViewMerkleProof;
    return <div>Audit history</div>;
  },
}));

const TAB_KEY = "stormsale.auditor.tab";

const renderAuditorOnTab = (tab: string) => {
  localStorage.setItem(TAB_KEY, JSON.stringify({ v: 1, value: tab }));
  return render(
    <Web3Provider>
      <Auditor onBack={() => {}} />
    </Web3Provider>,
  );
};

describe("Auditor page — Financial Volume tab (#61)", () => {
  beforeEach(() => {
    localStorage.clear();
    captured.onTabChange = undefined;
    captured.onViewMerkleProof = undefined;
  });

  afterEach(() => {
    cleanup();
  });

  it("lists the Financial Volume tab in the sidebar", () => {
    renderAuditorOnTab("overview");
    expect(screen.getByText("Financial Volume")).toBeTruthy();
    expect(screen.getByText("Organization scope")).toBeTruthy();
  });

  it("renders the platform volume widget on the volume tab", async () => {
    renderAuditorOnTab("volume");
    expect(await screen.findByText(/Platform Financial Volume/i)).toBeTruthy();
    expect(screen.getByText(/Total Escrow Volume/i)).toBeTruthy();
    expect(screen.getByText(/Volume growth trend/i)).toBeTruthy();
  });

  it.each(["verify", "history", "compliance", "network", "soc2", "privacy", "merkle"])(
    "still renders the %s tab",
    (tab) => {
      renderAuditorOnTab(tab);
      expect(screen.getByText("Organization scope")).toBeTruthy();
      expect(screen.queryByText(/Platform Financial Volume/i)).toBeNull();
    },
  );

  it("only switches to known tabs and opens merkle proofs from history", async () => {
    renderAuditorOnTab("history");
    await waitFor(() => {
      expect(captured.onTabChange).toBeTypeOf("function");
      expect(captured.onViewMerkleProof).toBeTypeOf("function");
    });
    expect(() => captured.onTabChange?.("not-a-tab")).not.toThrow();
    expect(() => captured.onTabChange?.("volume")).not.toThrow();
    expect(() => captured.onViewMerkleProof?.("SALE-1")).not.toThrow();
  });

  it("falls back to the overview for an unknown stored tab", () => {
    renderAuditorOnTab("does-not-exist");
    expect(screen.getByText("Organization scope")).toBeTruthy();
    expect(screen.queryByText(/Platform Financial Volume/i)).toBeNull();
  });
});
