// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  AdvertiserRoleBanner,
  CampaignReceiptCard,
  FundingBreakdownPanel,
} from "./AdvertiserLivePanels";
import { AdvertiserEventLedger, AdvertiserKpiCards } from "./AdvertiserLiveKpis";
import type { AdvertiserKpis } from "../../lib/advertiserLive";

const ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";
const HASH = "b".repeat(64);
const writeText = vi.fn();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(cleanup);

describe("AdvertiserRoleBanner (#694)", () => {
  const banner = (props: Partial<Parameters<typeof AdvertiserRoleBanner>[0]>) =>
    render(
      <AdvertiserRoleBanner
        address={ADDRESS}
        status="ready"
        role="Affiliate"
        onRetry={vi.fn()}
        {...props}
      />,
    );

  it("shows the requirement, the wallet address and a copy button to unauthorized roles", async () => {
    banner({ role: "Auditor" });
    expect(screen.getByRole("alert").textContent).toContain("Advertiser role required");
    expect(screen.getByRole("alert").textContent).toContain("Auditor");
    expect(screen.getByTestId("advertiser-role-address").textContent).toBe(ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Copy account address" }));
    await waitFor(() => expect(screen.getByText("Copied")).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
  });

  it("does not claim a copy that the browser blocked", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    banner({});
    fireEvent.click(screen.getByRole("button", { name: "Copy account address" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("stays out of the way for Advertisers, Admins and while loading", () => {
    for (const props of [
      { role: "Advertiser" as const },
      { role: "Admin" as const },
      { status: "loading" as const, role: null },
      { status: "idle" as const, role: null },
    ]) {
      const { container, unmount } = banner(props);
      expect(container.textContent).toBe("");
      unmount();
    }
  });

  it("offers a retry when the role could not be read", () => {
    const onRetry = vi.fn();
    banner({ status: "error", role: null, error: "rpc down", onRetry });
    expect(screen.getByTestId("advertiser-role-unverified").textContent).toContain("rpc down");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("FundingBreakdownPanel (#697)", () => {
  const breakdown = {
    budgetXlm: 5,
    feeXlm: 0.0054421,
    totalXlm: 5.0054421,
    sufficient: true,
    shortfallXlm: 0,
  };

  it("renders Budget + Estimated Fee = Total in XLM", () => {
    render(<FundingBreakdownPanel asset="XLM" status="ready" breakdown={breakdown} />);
    expect(screen.getByTestId("funding-breakdown-sum").textContent).toBe(
      "5 XLM budget + 0.0054421 XLM estimated fee = 5.0054421 XLM total",
    );
    expect(screen.queryByTestId("funding-breakdown-shortfall")).toBeNull();
  });

  it("flags a shortfall, and omits the XLM total for other assets", () => {
    render(
      <FundingBreakdownPanel
        asset="USDC"
        status="ready"
        breakdown={{ ...breakdown, sufficient: false, shortfallXlm: 0.25 }}
      />,
    );
    expect(screen.getByTestId("funding-breakdown-sum").textContent).toBe(
      "5 USDC budget + 0.0054421 XLM estimated fee",
    );
    expect(screen.getByRole("alert").textContent).toContain("0.25 XLM short");
  });

  it("shows progress, failures, and nothing when idle", () => {
    const { rerender, container } = render(
      <FundingBreakdownPanel asset="XLM" status="loading" breakdown={null} />,
    );
    expect(container.textContent).toContain("Simulating create_campaign");
    rerender(
      <FundingBreakdownPanel asset="XLM" status="error" breakdown={null} error="HostError" />,
    );
    expect(screen.getByTestId("funding-breakdown-error").textContent).toBe(
      "Fee estimate unavailable: HostError",
    );
    rerender(<FundingBreakdownPanel asset="XLM" status="idle" breakdown={null} />);
    expect(container.textContent).toBe("");
  });
});

describe("CampaignReceiptCard (#698)", () => {
  it("links the real transaction and copies the campaign link", async () => {
    const onDismiss = vi.fn();
    render(
      <CampaignReceiptCard
        campaignId={42}
        txHash={HASH}
        advertiser={ADDRESS}
        asset="XLM"
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByText("Campaign #42 Successfully Initialized")).toBeTruthy();
    expect(screen.getByTestId("campaign-receipt-tx").getAttribute("href")).toBe(
      `https://stellar.expert/explorer/testnet/tx/${HASH}`,
    );
    const link = `${window.location.origin}/c/42?ref=${ADDRESS}`;
    expect(screen.getByTestId("campaign-receipt-link").textContent).toBe(link);

    fireEvent.click(screen.getByRole("button", { name: /Copy Campaign Link/ }));
    await waitFor(() => expect(screen.getByText("Copied")).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(link);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it("never presents a fake hash or an invented campaign id", () => {
    render(
      <CampaignReceiptCard
        campaignId={null}
        txHash={`0x${"a".repeat(64)}`}
        advertiser={ADDRESS}
        asset="USDC"
      />,
    );
    expect(screen.getByText("Campaign Successfully Initialized")).toBeTruthy();
    expect(screen.getByTestId("campaign-receipt-no-tx")).toBeTruthy();
    expect(screen.getByTestId("campaign-receipt-no-id")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });
});

const liveKpis: AdvertiserKpis = {
  activeCampaigns: 2,
  totalCampaigns: 3,
  totalLockedEscrowXlm: 1234.5,
  verifiedSales: 7,
  paidCommissionsXlm: 12.25,
  escrowByCampaign: [
    { id: 4, lockedXlm: 1000 },
    { id: 1, lockedXlm: 234.5 },
  ],
  recentEvents: [
    {
      topics: ["payout", "claimed"],
      value: [4, ADDRESS, 1n],
      txHash: HASH,
      ledgerClosedAt: "2026-12-01T00:00:00Z",
    },
    { topics: ["mystery", "thing"], value: "not-a-tuple" },
  ],
};

describe("AdvertiserKpiCards (#699)", () => {
  it("renders live figures with no placeholder numbers", () => {
    render(
      <AdvertiserKpiCards state={{ status: "ready", kpis: liveKpis }} onCreateCampaign={vi.fn()} />,
    );
    expect(screen.getByTestId("kpi-locked-escrow").textContent).toBe("1,234.5 XLM");
    expect(screen.getByTestId("kpi-active-campaigns").textContent).toBe("2");
    expect(screen.getByTestId("kpi-verified-sales").textContent).toBe("7");
    expect(screen.getByTestId("kpi-paid-commissions").textContent).toBe("12.25 XLM paid out");
    expect(screen.getByTestId("kpi-escrow-bars").children).toHaveLength(2);
    expect(screen.queryByTestId("advertiser-kpi-onboarding")).toBeNull();
    expect(screen.getByTestId("advertiser-kpi-source").textContent).toContain(
      "Read live from the StormSale contract",
    );
    expect(document.body.textContent).not.toMatch(/124,500|\b89\b/);
  });

  it("shows zeros and an onboarding prompt when there are no campaigns", () => {
    const onCreateCampaign = vi.fn();
    render(
      <AdvertiserKpiCards
        state={{ status: "idle", kpis: null }}
        onCreateCampaign={onCreateCampaign}
      />,
    );
    expect(screen.getByTestId("kpi-locked-escrow").textContent).toBe("0 XLM");
    expect(screen.getByTestId("kpi-active-campaigns").textContent).toBe("0");
    expect(screen.getByTestId("kpi-verified-sales").textContent).toBe("0");
    expect(screen.getByText("No escrow is locked in an active campaign.")).toBeTruthy();
    expect(screen.getByTestId("advertiser-kpi-source").textContent).toContain(
      "once you're signed in",
    );
    fireEvent.click(screen.getByRole("button", { name: /Create your first campaign/ }));
    expect(onCreateCampaign).toHaveBeenCalled();
  });

  it("explains loading and failed refreshes", () => {
    const { rerender } = render(
      <AdvertiserKpiCards state={{ status: "loading", kpis: null }} onCreateCampaign={vi.fn()} />,
    );
    expect(screen.getByTestId("advertiser-kpi-source").textContent).toContain("Reading campaigns");
    expect(screen.queryByTestId("advertiser-kpi-onboarding")).toBeNull();

    rerender(
      <AdvertiserKpiCards
        state={{ status: "error", kpis: liveKpis, error: "rpc down" }}
        onCreateCampaign={vi.fn()}
      />,
    );
    expect(screen.getByTestId("advertiser-kpi-source").textContent).toContain(
      "Could not refresh from Stellar Testnet: rpc down. Showing the last figures read.",
    );
    rerender(
      <AdvertiserKpiCards
        state={{ status: "error", kpis: null, error: "x" }}
        onCreateCampaign={vi.fn()}
      />,
    );
    expect(screen.getByTestId("advertiser-kpi-source").textContent).not.toContain("last figures");
  });

  it("keeps a sliver of bar for an empty active campaign", () => {
    render(
      <AdvertiserKpiCards
        state={{
          status: "ready",
          kpis: { ...liveKpis, escrowByCampaign: [{ id: 9, lockedXlm: 0 }] },
        }}
        onCreateCampaign={vi.fn()}
      />,
    );
    const bar = screen.getByTestId("kpi-escrow-bars").children[0] as HTMLElement;
    expect(bar.style.height).toBe("4%");
  });
});

describe("AdvertiserEventLedger (#699)", () => {
  it("lists the advertiser's events with explorer links", () => {
    render(<AdvertiserEventLedger state={{ status: "ready", kpis: liveKpis }} />);
    const items = screen.getByTestId("event-ledger").querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("Commission Paid");
    expect(items[0].textContent).toContain("Campaign #4");
    expect(items[0].querySelector("a")?.getAttribute("href")).toBe(
      `https://stellar.expert/explorer/testnet/tx/${HASH}`,
    );
    expect(items[1].textContent).toContain("mystery/thing");
    expect(items[1].textContent).toContain("Campaign #?");
    expect(screen.getByRole("link", { name: /View Contract on Explorer/ })).toBeTruthy();
  });

  it("says so when there are no events", () => {
    render(<AdvertiserEventLedger state={{ status: "idle", kpis: null }} />);
    expect(screen.getByTestId("event-ledger-empty")).toBeTruthy();
  });
});
