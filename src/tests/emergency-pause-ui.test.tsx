// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";

const web3Mock = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const isPausedQueryMock = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const notificationMock = vi.hoisted(() => ({ showNotification: vi.fn() }));
const liveMock = vi.hoisted(() => ({ role: vi.fn(), fee: vi.fn() }));

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => web3Mock.current,
  useSafeWeb3: () => web3Mock.current,
}));
vi.mock("../context/Web3Context", () => ({
  useWeb3: () => web3Mock.current,
  useSafeWeb3: () => web3Mock.current,
}));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => notificationMock,
}));
vi.mock("../hooks/useOrganization", () => ({
  useOrganization: () => ({
    hasCapability: () => true,
    currentRole: "ADMIN",
  }),
}));
vi.mock("../hooks/useAccountReserve", () => ({
  useAccountReserve: () => ({
    spendableXlm: 1000,
    reserveXlm: 1,
    balanceXlm: 1001,
    subentries: 0,
    baseReserveXlm: 0.5,
    isLoading: false,
    isReady: true,
    isFallback: false,
    isUnavailable: false,
    sellingLiabilitiesXlm: 0,
    refresh: vi.fn(),
  }),
}));
vi.mock("../lib/advertiserLive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/advertiserLive")>();
  return {
    ...actual,
    fetchOnChainRole: liveMock.role,
    simulateCreateCampaignFee: liveMock.fee,
  };
});
vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    isPausedContractQuery: isPausedQueryMock,
    listCampaignsForAdvertiser: vi.fn().mockResolvedValue([]),
  };
});
vi.mock("../lib/batchClaim", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/batchClaim")>();
  return {
    ...actual,
    fetchAffiliateMaturedClaims: vi.fn().mockResolvedValue([
      {
        campaignId: 1,
        campaignName: "Paused Test Campaign",
        clearingPeriodDays: 1,
        maturedSalesCount: 2,
        claimableXlm: 50,
        status: "matured",
        assetCode: "XLM",
      },
    ]),
  };
});
vi.mock("../lib/priceOracle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/priceOracle")>();
  return {
    ...actual,
    fetchLiveOracleRates: vi.fn().mockResolvedValue({
      rates: { USD: 0.12, EUR: 0.11, USDC: 0.12 },
      source: "mock",
      updatedAt: Date.now(),
      isStale: false,
    }),
  };
});
vi.mock("../lib/fraudRiskEngine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/fraudRiskEngine")>();
  return {
    ...actual,
    isAffiliatePaused: () => false,
    fetchAuthoritativeAffiliatePauseState: vi.fn().mockResolvedValue(false),
  };
});

import { CreateCampaignWizard } from "../components/advertiser/CreateCampaignWizard";
import { LogSaleForm } from "../components/advertiser/LogSaleForm";
import { ClaimPayouts } from "../components/affiliate/ClaimPayouts";
import { SplitPay } from "../pages/SplitPay";
import { BatchCancelConfirmationModal } from "../components/advertiser/BatchCancelConfirmationModal";
import { fireEvent } from "@testing-library/react";

const ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";

describe("Emergency pause UI enforcement (#763)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isPausedQueryMock.mockResolvedValue(true);
    liveMock.role.mockResolvedValue("Advertiser");
    liveMock.fee.mockResolvedValue(50_000n);
    web3Mock.current = {
      userAddress: ADDRESS,
      userRole: "ADMIN",
      isConnected: true,
      isContractPaused: true,
      connectorType: "freighter",
      xlmBalance: "1000",
      assetBalances: { XLM: "1000", USDC: "1000", EURC: "1000" },
      tokenAllowance: 1000,
      refreshBalances: vi.fn(),
      createCampaignOnChain: vi.fn(),
      logSaleOnChain: vi.fn(),
      claimPayoutOnChain: vi.fn(),
      batchClaimPayoutsOnChain: vi.fn(),
      refundCampaignEscrow: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
  });

  it("disables Create Campaign escrow signing when isContractPaused is true", async () => {
    render(<CreateCampaignWizard />);
    fireEvent.click(screen.getByTestId("wizard-next-step-1"));
    fireEvent.click(screen.getByTestId("wizard-next-step-2"));
    const signBtn = (await screen.findByTestId("wizard-sign-escrow")) as HTMLButtonElement;
    expect(signBtn.disabled).toBe(true);
    expect(signBtn.textContent).toMatch(/Paused/i);
  });

  it("disables Log Sale submission when isContractPaused is true", async () => {
    render(<LogSaleForm />);
    const submitBtn = (await screen.findByTestId("btn-log-sale")) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(submitBtn.textContent).toMatch(/Paused/i);
  });

  it("disables Claim Payout actions when isContractPaused is true", async () => {
    render(<ClaimPayouts />);
    await waitFor(() => {
      expect(screen.getByTestId("btn-batch-claim")).toBeDefined();
    });
    const batchClaimBtn = screen.getByTestId("btn-batch-claim") as HTMLButtonElement;
    expect(batchClaimBtn.disabled).toBe(true);
    const singleClaimBtn = screen.queryByTestId("btn-claim-single-1") as HTMLButtonElement | null;
    if (singleClaimBtn) {
      expect(singleClaimBtn.disabled).toBe(true);
    }
  });

  it("disables Split Pay execution when isContractPaused is true", async () => {
    render(<SplitPay />);
    const reviewBtn = await screen.findByRole("button", { name: /Review Split/i });
    await waitFor(() => {
      expect((reviewBtn as HTMLButtonElement).disabled).toBe(true);
    });
    expect(screen.getByText(/Maintenance Mode Active/i)).toBeDefined();
  });

  it("keeps Refund Escrow enabled while isContractPaused is true", () => {
    render(
      <BatchCancelConfirmationModal
        isOpen={true}
        batch={{
          batchId: "batch-1",
          campaignId: 1,
          campaignName: "Summer Promo",
          advertiserAddress: ADDRESS,
          totalTokens: 100,
          soldTokens: 20,
          escrowDepositXlm: 1000,
          spentEscrowXlm: 200,
          status: "active",
        }}
        onClose={vi.fn()}
        onConfirmCancel={vi.fn()}
      />,
    );
    const input = screen.getByPlaceholderText("Summer Promo");
    fireEvent.change(input, { target: { value: "Summer Promo" } });
    const refundBtn = screen.getByRole("button", {
      name: /Confirm & Refund Escrow/i,
    }) as HTMLButtonElement;
    expect(refundBtn.disabled).toBe(false);
  });
});
