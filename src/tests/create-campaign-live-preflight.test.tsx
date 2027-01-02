// @vitest-environment happy-dom
/**
 * CreateCampaignForm against a configured contract:
 * the on-chain role check (#694), the simulated fee (#697) and the receipt
 * (#698). The RPC reads are stubbed at the advertiserLive boundary.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { waitFor } from "@testing-library/react";

const web3 = vi.hoisted(() => ({ current: {} as any }));
const notification = vi.hoisted(() => ({ showNotification: vi.fn() }));
const reserve = vi.hoisted(() => ({ current: {} as any }));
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

import { CreateCampaignForm } from "../components/advertiser/CreateCampaignForm";
import { CAMPAIGNS_CHANGED_EVENT } from "../lib/advertiserLive";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = "GBXR5TLJDDIYWPEQE4Q3JXH72C7IVIRL3I6S2AWS4EPSE5AEQHG7SMLS";
const HASH = "c".repeat(64);

function makeWeb3(overrides: Record<string, unknown> = {}) {
  return {
    createCampaignOnChain: vi.fn().mockResolvedValue({ campaignId: 7, txHash: HASH }),
    isConnected: true,
    // Live creation requires a signing wallet; read-only/demo connectors
    // must never create a campaign or POST metadata for one (#702).
    connectorType: "passkey",
    userAddress: ADDRESS,
    xlmBalance: "100",
    tokenAllowance: 0,
    refreshTokenAllowance: vi.fn().mockResolvedValue(1000),
    approveTokenAllowance: vi.fn().mockResolvedValue({ success: true, txHash: HASH }),
    assetBalances: { XLM: "100", USDC: "50", EURC: "20" },
    isMultiSigAccount: false,
    openMultiSigModal: vi.fn(),
    ...overrides,
  };
}

function makeReserve(spendableXlm = 10) {
  return {
    spendableXlm,
    reserveXlm: 1,
    balanceXlm: spendableXlm + 1,
    subentries: 0,
    baseReserveXlm: 0.5,
    isLoading: false,
    isReady: true,
    isFallback: false,
    isUnavailable: false,
    sellingLiabilitiesXlm: 0,
    refresh: vi.fn().mockResolvedValue(undefined),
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

const byPlaceholder = (placeholder: string) =>
  container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const buttonByText = (text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes(text))!;

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function fillForm(budget = "5") {
  setInput(byPlaceholder("e.g., Summer Sale 2024"), "Launch Campaign");
  setInput(byPlaceholder("e.g., 15 for 15%"), "12");
  setInput(byPlaceholder("e.g., 1000"), budget);
  setInput(byPlaceholder("Or enter custom period in seconds"), "86400");
}

async function submit() {
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

const titles = () => notification.showNotification.mock.calls.map(([n]) => n.title);

const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
  String(url).includes("/applications/policies/")
    ? new Response(
        JSON.stringify({
          campaignId: "7",
          advertiser: ADDRESS,
          visibility: JSON.parse(String(init?.body ?? "{}")).visibility ?? "public",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    : new Response(JSON.stringify({ campaignId: 7 }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
);

beforeEach(() => {
  vi.clearAllMocks();
  // Campaign metadata POST (#702) goes to the live backend; stub it here.
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  web3.current = makeWeb3();
  reserve.current = makeReserve();
  live.role.mockResolvedValue("Advertiser");
  live.fee.mockResolvedValue(54_421n);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
});

describe("CreateCampaignForm live pre-flight", () => {
  it("shows the role banner upfront and refuses to sign for a non-Advertiser (#694)", async () => {
    live.role.mockResolvedValue("Affiliate");
    await mount(<CreateCampaignForm />);
    await waitFor(() => expect(byTestId("advertiser-role-banner")).not.toBeNull());
    expect(live.role).toHaveBeenCalledWith(ADDRESS);
    expect(byTestId("advertiser-role-address")!.textContent).toBe(ADDRESS);

    fillForm();
    expect(buttonByText("Launch XLM Campaign").hasAttribute("disabled")).toBe(true);
    await submit();
    expect(titles()).toContain("Advertiser Role Required");
    expect(web3.current.createCampaignOnChain).not.toHaveBeenCalled();
    // No fee is simulated for a transaction the contract would reject.
    expect(live.fee).not.toHaveBeenCalled();
  });

  it("lets Advertisers through with the live fee breakdown, then shows the receipt (#697, #698)", async () => {
    const changed = vi.fn();
    window.addEventListener(CAMPAIGNS_CHANGED_EVENT, changed);
    await mount(<CreateCampaignForm />);
    fillForm("5");
    await waitFor(
      () =>
        expect(byTestId("funding-breakdown-sum")?.textContent).toBe(
          "5 XLM budget + 0.0054421 XLM estimated fee = 5.0054421 XLM total",
        ),
      { timeout: 2000 },
    );
    expect(live.fee).toHaveBeenLastCalledWith({
      advertiser: ADDRESS,
      commissionRatePercent: 12,
      clearingPeriodSecs: 86400,
      budgetStroops: 50_000_000n,
      audience: "B2C",
    });
    expect(byTestId("advertiser-role-banner")).toBeNull();

    await submit();
    expect(web3.current.createCampaignOnChain).toHaveBeenCalledWith(
      "Launch Campaign",
      5,
      12,
      86400,
      "XLM",
      expect.any(Function),
    );
    expect(byTestId("campaign-receipt-tx")!.getAttribute("href")).toBe(
      `https://stellar.expert/explorer/testnet/tx/${HASH}`,
    );
    expect(byTestId("campaign-receipt-link")!.textContent).toContain(`/c/7?ref=${ADDRESS}`);
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener(CAMPAIGNS_CHANGED_EVENT, changed);

    // The receipt persists while the form is reused for another campaign.
    fillForm("2");
    expect(byTestId("campaign-receipt")).not.toBeNull();
  });

  it("blocks signing when spendable XLM cannot cover budget + fee (#697)", async () => {
    reserve.current = makeReserve(5);
    await mount(<CreateCampaignForm />);
    fillForm("5");
    await waitFor(() => expect(byTestId("funding-breakdown-shortfall")).not.toBeNull(), {
      timeout: 2000,
    });
    expect(byTestId("funding-breakdown-shortfall")!.textContent).toContain("0.0054421 XLM short");
    expect(buttonByText("Launch XLM Campaign").hasAttribute("disabled")).toBe(true);

    await submit();
    expect(titles()).toContain("Insufficient XLM for Budget + Fee");
    expect(web3.current.createCampaignOnChain).not.toHaveBeenCalled();
  });

  it("reports an unavailable estimate without inventing a fee", async () => {
    live.fee.mockRejectedValue(new Error("RPC timeout"));
    await mount(<CreateCampaignForm />);
    fillForm("5");
    await waitFor(() => expect(byTestId("funding-breakdown-error")).not.toBeNull(), {
      timeout: 2000,
    });
    expect(byTestId("funding-breakdown-error")!.textContent).toBe(
      "Fee estimate unavailable: RPC timeout",
    );
    expect(byTestId("funding-breakdown-sum")).toBeNull();
  });

  it("does not record an access policy under an unknown campaign id (#698)", async () => {
    web3.current = makeWeb3({
      createCampaignOnChain: vi.fn().mockResolvedValue({ campaignId: null, txHash: HASH }),
    });
    await mount(<CreateCampaignForm />);
    fillForm("5");
    await waitFor(() => expect(byTestId("funding-breakdown-sum")).not.toBeNull(), {
      timeout: 2000,
    });
    await submit();

    const warning = notification.showNotification.mock.calls.find(
      ([n]) => n.title === "Campaign Created — Access Setting Not Saved",
    )?.[0];
    expect(warning.message).toContain("Campaign is live on-chain");
    expect(warning.message).toContain("did not report the new campaign id");
    expect(titles()).toContain("Campaign Escrow Live on Stellar!");
    expect(byTestId("campaign-receipt-no-id")).not.toBeNull();
    expect(byTestId("campaign-receipt-link")).toBeNull();
    // No confirmed live id, so no metadata may be POSTed for it (#702).
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
