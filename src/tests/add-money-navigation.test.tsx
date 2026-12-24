// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LayoutDashboard } from "lucide-react";

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => ({ isConnected: true, userAddress: null, disconnectWallet: vi.fn() }),
}));

import { NAVIGATE_EVENT, navigateTo } from "../lib/appNavigation";
import { Sidebar } from "../components/shared/Sidebar";

describe("Add money navigation", () => {
  const seen: string[] = [];
  const listener = (e: Event) => seen.push((e as CustomEvent<string>).detail);
  window.addEventListener(NAVIGATE_EVENT, listener);
  afterEach(() => {
    seen.length = 0;
  });

  it("navigateTo announces the page for App to switch to", () => {
    navigateTo("funds");
    expect(seen).toEqual(["funds"]);
  });

  it("the dashboard sidebar opens the Funds page", () => {
    render(
      <Sidebar
        activeTab="overview"
        onTabChange={vi.fn()}
        tabs={[{ id: "overview", label: "Overview", icon: LayoutDashboard }]}
        roleName="Advertiser"
      />,
    );
    // Desktop sidebar footer and the mobile top bar both offer it.
    const buttons = screen.getAllByRole("button", { name: "Add money" });
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => fireEvent.click(b));
    expect(seen).toEqual(["funds", "funds"]);
  });
});
