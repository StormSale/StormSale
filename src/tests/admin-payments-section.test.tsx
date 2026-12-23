// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = vi.hoisted(() => ({
  overview: vi.fn(),
  payments: vi.fn(),
  ramps: vi.fn(),
  retryPayment: vi.fn(),
}));
vi.mock("../features/admin/api/adminApi", async (orig) => {
  const actual = await orig<typeof import("../features/admin/api/adminApi")>();
  return { ...actual, adminApi: { ...actual.adminApi, ...api } };
});

import { PaymentsSection } from "../features/admin/sections/PaymentsSection";
import type { AdminAccess } from "../features/admin/hooks/useAdminAccess";

const USER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const now = new Date().toISOString();
const failed = {
  id: "po_0123456789abcdef0123",
  address: USER,
  campaignId: null,
  asset: "USDC",
  usd: 25,
  assetAmount: "24.6250000",
  rate: "1",
  feeBps: 150,
  status: "FAILED",
  checkoutUrl: null,
  txHash: null,
  failureReason: "Horizon timeout",
  expiresAt: now,
  paidAt: now,
  fulfilledAt: null,
  createdAt: now,
  checkoutId: "chk_1",
  providerOrderId: "ord_1",
  memo: "po_0123456789abcdef0123",
  updatedAt: now,
};

const access = (isAdmin = true) =>
  ({
    backend: {
      configured: true,
      session: { token: "t", address: USER, isAdmin },
      signIn: vi.fn(),
      isSigningIn: false,
      error: null,
    },
  }) as unknown as AdminAccess;

describe("Admin payments section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.overview.mockResolvedValue({
      counts: { paymentsNeedingAttention: 1, openRamps: 2 },
      payments: { cardEnabled: true, treasury: USER, byStatus: { FULFILLED: 7, FAILED: 1 } },
    });
    api.payments.mockResolvedValue({ items: [failed], nextCursor: null });
    api.ramps.mockResolvedValue({
      items: [
        {
          id: "r1",
          address: USER,
          anchorDomain: "testanchor.stellar.org",
          kind: "WITHDRAWAL",
          assetCode: "USDC",
          anchorTxId: "a1",
          status: "completed",
          amountIn: "10",
          anchorConfirmed: true,
          createdAt: now,
        },
      ],
      nextCursor: null,
    });
  });

  it("lists failed deliveries first and anchor-confirmed ramps", async () => {
    render(<PaymentsSection access={access()} userAddress={USER} signer="passkey" />);
    const row = await screen.findByTestId("admin-payment-row");
    expect(within(row).getByText("Horizon timeout")).toBeTruthy();
    expect(api.payments).toHaveBeenCalledWith({ status: "FAILED", limit: 50 });
    expect(await screen.findByText("completed ✓")).toBeTruthy();
  });

  it("requires a reason and retries through the audited endpoint", async () => {
    api.retryPayment.mockResolvedValue({
      ...failed,
      status: "FULFILLED",
      failureReason: null,
      txHash: "b".repeat(64),
    });
    render(<PaymentsSection access={access()} userAddress={USER} signer="passkey" />);
    fireEvent.click(await screen.findByRole("button", { name: /Retry/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/cannot|instead of paying twice/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Retry delivery" }));
    expect(await within(dialog).findByText(/at least 3 characters/)).toBeTruthy();
    expect(api.retryPayment).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByPlaceholderText(/e\.g\./), {
      target: { value: "Horizon recovered" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry delivery" }));
    await waitFor(() =>
      expect(api.retryPayment).toHaveBeenCalledWith(failed.id, "Horizon recovered"),
    );
    expect(await screen.findByText(`${failed.id}: FULFILLED`)).toBeTruthy();
  });

  it("loads nothing for a non-admin backend session", () => {
    render(<PaymentsSection access={access(false)} userAddress={USER} signer="passkey" />);
    expect(api.payments).not.toHaveBeenCalled();
    expect(screen.getAllByText("Not a backend admin").length).toBeGreaterThan(0);
  });
});
