// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { waitFor } from "@testing-library/react";

const web3 = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const notification = vi.hoisted(() => ({ showNotification: vi.fn() }));
const reserve = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const live = vi.hoisted(() => ({ role: vi.fn(), fee: vi.fn() }));
const VALID_CONTRACT = vi.hoisted(() => "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR");

vi.mock("../hooks/useWeb3", () => ({
  useWeb3: () => web3.current,
  useSafeWeb3: () => web3.current,
}));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => notification,
}));
vi.mock("../hooks/useAccountReserve", () => ({
  useAccountReserve: () => reserve.current,
}));
vi.mock("../config/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/stellar")>();
  return { ...actual, STELLAR_CONFIG: { ...actual.STELLAR_CONFIG, contractId: VALID_CONTRACT } };
});
vi.mock("../lib/advertiserLive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/advertiserLive")>();
  return {
    ...actual,
    fetchOnChainRole: live.role,
    simulateCreateCampaignFee: live.fee,
  };
});

import { CreateCampaignWizard } from "../components/advertiser/CreateCampaignWizard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";

function makeWeb3(overrides: Record<string, unknown> = {}) {
  return {
    createCampaignOnChain: vi.fn(),
    isConnected: true,
    isContractPaused: false,
    connectorType: "freighter",
    userAddress: ADDRESS,
    xlmBalance: "100",
    tokenAllowance: 0,
    refreshTokenAllowance: vi.fn().mockResolvedValue(1000),
    approveTokenAllowance: vi.fn().mockResolvedValue({ success: true, txHash: "a".repeat(64) }),
    assetBalances: { XLM: "100", USDC: "50", EURC: "20" },
    isMultiSigAccount: false,
    openMultiSigModal: vi.fn(),
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

async function mount(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
}

const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function goToEscrowStep(onCampaignCreated = vi.fn()) {
  await mount(<CreateCampaignWizard onCampaignCreated={onCampaignCreated} />);
  await act(async () => byTestId("wizard-next-step-1")!.click());
  await act(async () => byTestId("wizard-next-step-2")!.click());
  await waitFor(() => expect(byTestId("funding-breakdown-sum")).not.toBeNull(), { timeout: 2000 });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ campaignId: 7 }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  web3.current = makeWeb3();
  reserve.current = {
    spendableXlm: 100,
    reserveXlm: 1,
    balanceXlm: 101,
    subentries: 0,
    baseReserveXlm: 0.5,
    isLoading: false,
    isReady: true,
    isFallback: false,
    isUnavailable: false,
    sellingLiabilitiesXlm: 0,
    refresh: vi.fn().mockResolvedValue(undefined),
  };
  live.role.mockResolvedValue("Advertiser");
  live.fee.mockResolvedValue(54_421n);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
});

describe("CreateCampaignWizard error handling (#762)", () => {
  it("surfaces real Soroban errors and never renders Escrow Deposit Confirmed when createCampaignOnChain rejects", async () => {
    const onCampaignCreated = vi.fn();
    const rejectMock = vi
      .fn()
      .mockRejectedValue(new Error("HostError: Error(Contract, #4) insufficient balance"));
    web3.current = makeWeb3({ createCampaignOnChain: rejectMock });

    await goToEscrowStep(onCampaignCreated);
    await act(async () => byTestId("wizard-sign-escrow")!.click());

    expect(rejectMock).toHaveBeenCalledTimes(1);
    const calls = notification.showNotification.mock.calls.map(([arg]) => arg);
    expect(calls.some((n) => n.type === "error" && n.title === "Signature or Escrow Failed")).toBe(
      true,
    );
    expect(calls.some((n) => n.title === "Escrow Deposit Confirmed")).toBe(false);
    expect(container.textContent).not.toContain("Escrow Deposit Confirmed");
    expect(byTestId("escrow-confirmed-box")).toBeNull();
    expect((byTestId("wizard-next-step-3") as HTMLButtonElement).disabled).toBe(true);
    expect(onCampaignCreated).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("keeps deposit unconfirmed when the wallet rejects the signature", async () => {
    const rejectMock = vi.fn().mockRejectedValue(new Error("User declined access"));
    web3.current = makeWeb3({ createCampaignOnChain: rejectMock });

    await goToEscrowStep();
    await act(async () => byTestId("wizard-sign-escrow")!.click());

    expect(notification.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        title: "Signature or Escrow Failed",
      }),
    );
    expect(container.textContent).not.toContain("Escrow Deposit Confirmed");
    expect(byTestId("escrow-confirmed-box")).toBeNull();
    expect((byTestId("wizard-next-step-3") as HTMLButtonElement).disabled).toBe(true);
  });
});
