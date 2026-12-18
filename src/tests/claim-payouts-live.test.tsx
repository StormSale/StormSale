// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

const AFFILIATE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const claims = vi.hoisted(() => ({ fetch: vi.fn() }));

const mockWeb3 = {
  userAddress: AFFILIATE,
  isConnected: true,
  connectorType: "freighter",
  claimPayoutOnChain: vi.fn(),
  batchClaimPayoutsOnChain: vi.fn(),
};

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => mockWeb3,
  useSafeWeb3: () => mockWeb3,
}));
vi.mock("../lib/batchClaim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/batchClaim")>()),
  fetchAffiliateMaturedClaims: claims.fetch,
}));

import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";
import { NotificationProvider } from "../context/NotificationContext";

const item = (campaignId: number, status: string, claimableXlm = 45) => ({
  campaignId,
  campaignName: `Campaign #${campaignId}`,
  advertiserAddress: "GADV",
  maturedSalesCount: 1,
  claimableXlm,
  clearingPeriodDays: 1,
  lastSaleDate: "2026-12-01",
  status,
});

const renderClaims = () =>
  render(
    <NotificationProvider>
      <ClaimPayouts />
    </NotificationProvider>,
  );

beforeEach(() => {
  localStorage.clear();
  claims.fetch.mockReset();
});
afterEach(cleanup);

describe("ClaimPayouts live mode (#721)", () => {
  it("asks for live on-chain claims and shows unaudited sales as awaiting approval", async () => {
    claims.fetch.mockResolvedValue([
      item(1, "matured"),
      item(2, "pending_audit", 30),
      item(3, "in_clearing", 10),
    ]);
    renderClaims();

    expect(await screen.findByText("Awaiting Auditor Approval")).toBeTruthy();
    expect(claims.fetch).toHaveBeenCalledWith(AFFILIATE, { connectorType: "freighter" });
    expect(screen.getByText("Matured • Cleared")).toBeTruthy();
    expect(screen.getByText("In Clearing")).toBeTruthy();
    expect((screen.getByTestId("btn-claim-single-2") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("btn-claim-single-3") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("btn-claim-single-1") as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a load error with retry instead of fixtures", async () => {
    claims.fetch.mockRejectedValueOnce(new Error("get_sale(1) failed on Soroban RPC."));
    claims.fetch.mockResolvedValueOnce([]);
    renderClaims();

    expect((await screen.findByTestId("claims-load-error")).textContent).toMatch(/get_sale\(1\)/);
    expect(screen.queryByText(/Apex Alpha/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("claims-empty")).toBeTruthy();
    await waitFor(() => expect(claims.fetch).toHaveBeenCalledTimes(2));
  });
});
