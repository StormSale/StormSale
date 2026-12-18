// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const web3 = vi.hoisted(() => ({ current: {} as any }));
const notification = vi.hoisted(() => ({ showNotification: vi.fn() }));
const reserve = vi.hoisted(() => ({ current: {} as any }));

vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => web3.current }));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => notification,
}));
vi.mock("../hooks/useAccountReserve", () => ({
  useAccountReserve: () => reserve.current,
}));

import { CreateCampaignForm } from "../components/advertiser/CreateCampaignForm";
import { getCampaignCommissionTiers } from "../lib/commissionTiers";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

let container: HTMLDivElement;
let root: Root;

async function renderForm() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<CreateCampaignForm />);
  });
}

function inputByPlaceholder(placeholder: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
  if (!input) throw new Error(`Missing input: ${placeholder}`);
  return input;
}

function inputByLabel(label: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`Missing input: ${label}`);
  return input;
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

async function submitForm() {
  const form = container.querySelector("form");
  if (!form) throw new Error("Missing form");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function fillValidForm() {
  setInput(inputByPlaceholder("e.g., Summer Sale 2024"), "Launch Campaign");
  setInput(inputByPlaceholder("e.g., 15 for 15%"), "10");
  setInput(inputByPlaceholder("e.g., 1000"), "5");
  setInput(inputByPlaceholder("Or enter custom period in seconds"), "86400");
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  web3.current = {
    createCampaignOnChain: vi.fn().mockResolvedValue({ campaignId: 7, txHash: "0xabc" }),
    isConnected: true,
    userAddress: ADDRESS,
    xlmBalance: "100",
    tokenAllowance: 100,
    refreshTokenAllowance: vi.fn().mockResolvedValue(100),
    approveTokenAllowance: vi.fn().mockResolvedValue({ success: true, txHash: "approve-hash" }),
    assetBalances: { XLM: "100", USDC: "50", EURC: "20" },
    isMultiSigAccount: false,
    openMultiSigModal: vi.fn(),
  };
  reserve.current = {
    spendableXlm: 10,
    reserveXlm: 1,
    balanceXlm: 11,
    subentries: 0,
    baseReserveXlm: 0.5,
    isLoading: false,
    isReady: true,
    isFallback: false,
    isUnavailable: false,
    refresh: vi.fn().mockResolvedValue(undefined),
  };
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
});

describe("CreateCampaignForm tiered commissions (#102)", () => {
  it("saves the tier table against the created campaign", async () => {
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    // Default first row is prefilled with a 100-sales threshold.
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();

    expect(web3.current.createCampaignOnChain).toHaveBeenCalledWith(
      "Launch Campaign",
      5,
      10,
      86400,
      "XLM",
    );
    expect(getCampaignCommissionTiers(7)).toMatchObject({
      advertiser: ADDRESS,
      baseRatePercent: 10,
      tiers: [{ minSales: 100, ratePercent: 15 }],
    });
  });

  it("blocks submission when a tier pays below the base rate", async () => {
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "5");
    await submitForm();

    expect(web3.current.createCampaignOnChain).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="commission-tiers-error"]')?.textContent).toMatch(
      /below the previous level/,
    );
  });

  it("blocks submission when thresholds do not increase", async () => {
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    const addTier = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add tier"),
    )!;
    await click(addTier);
    setInput(inputByLabel("Tier 2 sales threshold"), "50");
    setInput(inputByLabel("Tier 2 commission rate percent"), "20");
    await submitForm();

    expect(web3.current.createCampaignOnChain).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="commission-tiers-error"]')?.textContent).toMatch(
      /greater than the previous tier/,
    );
  });

  it("creates without tiers when the toggle stays off", async () => {
    await renderForm();
    fillValidForm();
    await submitForm();

    expect(web3.current.createCampaignOnChain).toHaveBeenCalled();
    expect(getCampaignCommissionTiers(7)).toBeNull();
  });
});
