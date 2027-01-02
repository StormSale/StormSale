// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const USER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

const mockWeb3 = { userAddress: USER as string | null, connectorType: "passkey" as string | null };
vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => mockWeb3, useSafeWeb3: () => mockWeb3 }));

const session = vi.hoisted(() => ({
  current: null as null | { token: string; address: string; isAdmin: boolean },
}));
vi.mock("../hooks/useBackendSession", () => ({
  useBackendSession: () => ({
    session: session.current,
    signIn: vi.fn(),
    isSigningIn: false,
    error: null,
    configured: true,
  }),
}));

const backend = vi.hoisted(() => ({
  ensureBackendSession: vi.fn(),
  isBackendConfigured: vi.fn(() => true),
}));
vi.mock("../lib/backendSession", async (orig) => ({
  ...(await orig<typeof import("../lib/backendSession")>()),
  ...backend,
}));

const api = vi.hoisted(() => ({
  fetchPaymentsConfig: vi.fn(),
  quoteCardTopUp: vi.fn(),
  startCardTopUp: vi.fn(),
  listTopUps: vi.fn(),
  listRampRecords: vi.fn(),
  retryTopUp: vi.fn(),
}));
vi.mock("../lib/paymentsApi", async (orig) => ({
  ...(await orig<typeof import("../lib/paymentsApi")>()),
  ...api,
}));

import { FundsPage } from "../features/funds";

const enabledConfig = {
  card: {
    enabled: true,
    provider: "polar",
    sandbox: true,
    minUsd: 5,
    maxUsd: 1000,
    feeBps: 150,
    assets: ["USDC", "XLM"],
  },
  network: "TESTNET",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  anchorCallbacks: true,
};

describe("Funds page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWeb3.userAddress = USER;
    mockWeb3.connectorType = "passkey";
    session.current = null;
    api.fetchPaymentsConfig.mockResolvedValue(enabledConfig);
    api.quoteCardTopUp.mockResolvedValue({
      asset: "USDC",
      usd: 25,
      feeBps: 150,
      assetAmount: "24.6250000",
      rate: "1",
      quotedAt: "",
    });
    api.listTopUps.mockResolvedValue({ items: [], nextCursor: null });
    api.listRampRecords.mockResolvedValue({ items: [], nextCursor: null });
  });

  it("quotes a card top-up and sends the user to the Polar checkout", async () => {
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign, href: "http://localhost/" },
      writable: true,
    });
    api.startCardTopUp.mockResolvedValue({
      order: { id: "po_x" },
      checkoutUrl: "https://sandbox.polar.sh/checkout/abc",
    });
    render(<FundsPage />);
    expect(await screen.findByText(/sandbox: use a test card/)).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId("card-quote").textContent).toContain("24.6250000 USDC"),
    );
    fireEvent.click(screen.getByTestId("card-pay"));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://sandbox.polar.sh/checkout/abc"),
    );
    expect(backend.ensureBackendSession).toHaveBeenCalledWith(USER);
    expect(api.startCardTopUp).toHaveBeenCalledWith({ usd: 25, asset: "USDC" });
  });

  it("explains when card top-ups are off", async () => {
    api.fetchPaymentsConfig.mockResolvedValue({
      ...enabledConfig,
      card: { ...enabledConfig.card, enabled: false },
    });
    render(<FundsPage />);
    expect(await screen.findByText(/not enabled on this server/)).toBeTruthy();
  });

  it("tells demo sessions they cannot move real funds", async () => {
    mockWeb3.connectorType = "demo";
    render(<FundsPage />);
    expect(screen.getByText(/cannot sign transactions/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Swap/ }));
    expect(screen.getByText(/to swap real assets/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Cash out/ }));
    expect(screen.getByText("Cash out to bank (off-ramp)")).toBeTruthy();
    expect(screen.getAllByText(/recovery passphrase to move real funds\./)).toHaveLength(2);
  });

  it("offers only configured anchors for bank deposits and cash-outs", async () => {
    render(<FundsPage />);
    fireEvent.click(screen.getByRole("tab", { name: /Cash out/ }));
    const select = screen.getByTestId("withdrawal-anchor-domain") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(["testanchor.stellar.org"]);
  });

  it("shows history with delivery status once verified", async () => {
    session.current = { token: "t", address: USER, isAdmin: false };
    api.listTopUps.mockResolvedValue({
      items: [
        {
          id: "po_1",
          address: USER,
          campaignId: null,
          asset: "USDC",
          usd: 25,
          assetAmount: "24.6250000",
          rate: "1",
          feeBps: 150,
          status: "AWAITING_TRUSTLINE",
          checkoutUrl: null,
          txHash: null,
          failureReason: "The account cannot hold USDC yet.",
          expiresAt: new Date().toISOString(),
          paidAt: new Date().toISOString(),
          fulfilledAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
      nextCursor: null,
    });
    render(<FundsPage />);
    fireEvent.click(screen.getByRole("tab", { name: /History/ }));
    expect(await screen.findByText("Paid · needs trustline")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add USDC & deliver/ })).toBeTruthy();
  });
});
