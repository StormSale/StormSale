import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Web3Context } from "../context/Web3Context";
import {
  normalizeCampaignContractData,
  normalizeSaleContractData,
  type SaleContractData,
} from "../lib/stellar";
import { parseEventTopicName, type SorobanStreamEvent } from "../lib/sorobanEvents";

// Only the network/contract boundary is mocked: the get_campaign / get_sale
// simulation queries and the event-stream subscription.
const mocks = vi.hoisted(() => ({
  getCampaignContractQuery: vi.fn(),
  getSaleContractQuery: vi.fn(),
  listeners: new Map<string, Set<(event: SorobanStreamEvent) => void>>(),
}));

vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    getCampaignContractQuery: mocks.getCampaignContractQuery,
    getSaleContractQuery: mocks.getSaleContractQuery,
  };
});

vi.mock("../context/SorobanEventsContext", () => ({
  useSorobanEventsActions: () => ({
    reconnect: () => {},
    registerRevalidateListener: () => () => {},
    subscribeToTopic: (topic: string, cb: (event: SorobanStreamEvent) => void) => {
      if (!mocks.listeners.has(topic)) mocks.listeners.set(topic, new Set());
      mocks.listeners.get(topic)!.add(cb);
      return () => mocks.listeners.get(topic)?.delete(cb);
    },
  }),
}));

import { SalesList } from "../components/affiliate/SalesList";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OTHER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const CLEARING = 604800; // 7 days
const LOGGED_AT = Math.floor(Date.now() / 1000) - 86400; // 1 day ago, in clearing
const UNLOCK_AT = LOGGED_AT + CLEARING;

function campaign(id: number, active = true) {
  return normalizeCampaignContractData(
    {
      id,
      advertiser: OTHER,
      commission_rate: 1000,
      clearing_period: CLEARING,
      budget: 10_000_000_000n,
      active,
    },
    id,
  );
}

function sale(campaignId: number, overrides: Record<string, unknown> = {}): SaleContractData {
  const normalized = normalizeSaleContractData(
    {
      amount: 1_000_000_000n, // 100 XLM in stroops
      commission: 100_000_000n, // 10 XLM
      timestamp: LOGGED_AT,
      claimed: false,
      approved_by_auditor: false,
      ...overrides,
    },
    campaignId,
    AFFILIATE,
    CLEARING,
  );
  if (!normalized) throw new Error("fixture sale did not normalize");
  return normalized;
}

function renderLive(userAddress: string | null = AFFILIATE) {
  const web3 = {
    isConnected: Boolean(userAddress),
    userAddress,
  } as unknown as React.ContextType<typeof Web3Context>;
  return render(
    <Web3Context.Provider value={web3}>
      <SalesList />
    </Web3Context.Provider>,
  );
}

function emit(topic: string, event: Partial<SorobanStreamEvent>) {
  act(() => {
    mocks.listeners.get(topic)?.forEach((cb) =>
      cb({
        id: `ev-${topic}`,
        type: "contract",
        ledger: 123,
        ledgerClosedAt: new Date().toISOString(),
        contractId: "C",
        topic: topic === "sale_audited" ? ["sale", "audited"] : ["sale", "logged"],
        value: null,
        topicName: topic,
        ...event,
      }),
    );
  });
}

beforeEach(() => {
  mocks.getCampaignContractQuery.mockReset();
  mocks.getSaleContractQuery.mockReset();
  mocks.listeners.clear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("sale contract normalization (#709)", () => {
  it("normalizes the on-chain struct and derives the unlock timestamp", () => {
    const normalized = sale(3);
    expect(normalized).toMatchObject({
      campaignId: 3,
      affiliate: AFFILIATE,
      amountStroops: 1_000_000_000n,
      commissionStroops: 100_000_000n,
      timestamp: LOGGED_AT,
      unlockTimestamp: UNLOCK_AT,
      claimed: false,
      approvedByAuditor: false,
    });
    expect(sale(3, { approved_by_auditor: true }).approvedByAuditor).toBe(true);
    expect(normalizeSaleContractData(null, 3, AFFILIATE)).toBeNull();
    // Shared normalizer (#708/#709) is permissive; SalesList filters rows
    // lacking amount/commission/timestamp instead of displaying guesses.
    expect(normalizeSaleContractData({ amount: 5n }, 3, AFFILIATE)?.amountStroops).toBe(5n);
  });

  it("maps two-symbol sale topics to normalized names", () => {
    expect(parseEventTopicName(["sale", "logged"])).toBe("sale_logged");
    expect(parseEventTopicName(["sale", "audited"])).toBe("sale_audited");
    expect(parseEventTopicName(["log_sale"])).toBe("log_sale");
  });
});

describe("SalesList live get_sale rows (#709)", () => {
  it("discovers active campaigns, renders live rows with exact unlock + countdown, no mock rows", async () => {
    mocks.getCampaignContractQuery.mockImplementation(async (id: number) =>
      id === 1 ? campaign(1) : id === 2 ? campaign(2, false) : null,
    );
    mocks.getSaleContractQuery.mockImplementation(async (id: number) =>
      id === 1 ? sale(1) : null,
    );

    renderLive();

    expect(await screen.findByText("#1")).toBeTruthy();
    expect(screen.getByText("100.0 XLM")).toBeTruthy();
    expect(screen.getByText("10.0 XLM")).toBeTruthy();
    expect(mocks.getSaleContractQuery).toHaveBeenCalledWith(1, AFFILIATE, CLEARING);
    // Inactive campaign 2 is not queried for a sale.
    expect(mocks.getSaleContractQuery).not.toHaveBeenCalledWith(2, AFFILIATE, CLEARING);
    // Exact unlock timestamp (with seconds) and a live clearing countdown.
    const unlockUtc = new Date(UNLOCK_AT * 1000).toISOString().replace("T", " ").slice(0, 19);
    expect(screen.getByText(new RegExp(`Unlocks: ${unlockUtc} UTC`))).toBeTruthy();
    expect(screen.getByText(/5d 23h|6d 0h/)).toBeTruthy();
    // Pending-audit badge, unclaimed.
    expect(screen.getByTestId("audit-badge-1").textContent).toContain("Pending Audit");
    expect(screen.getAllByText("In Clearing").length).toBeGreaterThan(1);
    // None of the old hardcoded mock rows.
    expect(screen.queryByText("250.0 XLM")).toBeNull();
    expect(screen.queryByText("320.0 XLM")).toBeNull();
    expect(screen.queryByText("#5")).toBeNull();
  });

  it("flips Pending Audit to Approved on the ('sale','audited') event, ignoring other affiliates", async () => {
    mocks.getCampaignContractQuery.mockImplementation(async (id: number) =>
      id === 1 ? campaign(1) : null,
    );
    mocks.getSaleContractQuery.mockResolvedValue(sale(1));
    renderLive();
    expect(await screen.findByTestId("audit-badge-1")).toBeTruthy();
    expect(screen.getByTestId("audit-badge-1").textContent).toContain("Pending Audit");

    emit("sale_audited", { value: { campaign_id: 1, affiliate: OTHER } });
    expect(screen.getByTestId("audit-badge-1").textContent).toContain("Pending Audit");

    emit("sale_audited", { value: { campaign_id: 1, affiliate: AFFILIATE } });
    await waitFor(() =>
      expect(screen.getByTestId("audit-badge-1").textContent).toContain("Approved"),
    );
    expect(screen.getByTestId("audit-badge-1").textContent).not.toContain("Pending");
  });

  it("reloads from get_sale when a ('sale','logged') event arrives", async () => {
    mocks.getCampaignContractQuery.mockImplementation(async (id: number) =>
      id === 1 ? campaign(1) : null,
    );
    mocks.getSaleContractQuery.mockResolvedValueOnce(null).mockResolvedValue(sale(1));
    renderLive();
    expect(await screen.findByTestId("sales-empty-state")).toBeTruthy();
    expect(screen.getByText(/No on-chain sales found/)).toBeTruthy();

    emit("sale_logged", { value: { campaign_id: 1, affiliate: AFFILIATE } });
    expect(await screen.findByText("#1")).toBeTruthy();
    expect(screen.getByText("100.0 XLM")).toBeTruthy();
  });

  it("shows claimed + approved state from chain", async () => {
    mocks.getCampaignContractQuery.mockImplementation(async (id: number) =>
      id === 1 ? campaign(1) : null,
    );
    mocks.getSaleContractQuery.mockResolvedValue(
      sale(1, { claimed: true, approved_by_auditor: true, timestamp: LOGGED_AT - CLEARING * 2 }),
    );
    renderLive();
    expect(await screen.findByText("Claimed")).toBeTruthy();
    expect(screen.getByTestId("audit-badge-1").textContent).toContain("Approved");
  });

  it("shows an error state with retry instead of mock rows when queries fail", async () => {
    mocks.getCampaignContractQuery.mockRejectedValue(new Error("RPC unavailable"));
    renderLive();
    expect(await screen.findByTestId("sales-error")).toBeTruthy();
    expect(screen.getByText("RPC unavailable")).toBeTruthy();
    expect(screen.queryByText("100.0 XLM")).toBeNull();

    mocks.getCampaignContractQuery.mockImplementation(async (id: number) =>
      id === 1 ? campaign(1) : null,
    );
    mocks.getSaleContractQuery.mockResolvedValue(sale(1));
    fireEvent.click(screen.getByText("Retry"));
    expect(await screen.findByText("#1")).toBeTruthy();
  });

  it("shows a connect-wallet state and queries nothing when disconnected", async () => {
    renderLive(null);
    expect(await screen.findByTestId("sales-connect-wallet")).toBeTruthy();
    expect(mocks.getCampaignContractQuery).not.toHaveBeenCalled();
    expect(screen.queryByText("100.0 XLM")).toBeNull();
  });

  it("still renders demo rows only when allowDemoFallback is explicitly set", async () => {
    render(<SalesList allowDemoFallback />);
    expect(await screen.findByText("250.0 XLM")).toBeTruthy();
    expect(mocks.getCampaignContractQuery).not.toHaveBeenCalled();
  });
});
