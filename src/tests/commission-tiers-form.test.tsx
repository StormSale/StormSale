// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

interface Web3Fixture {
  createCampaignOnChain: Mock<
    (
      name: string,
      budget: number,
      rate: number,
      clearing: number,
      asset: string,
    ) => Promise<{ campaignId: number | null; txHash: string }>
  >;
  isConnected: boolean;
  userAddress: string;
  connectorType?: string;
  xlmBalance: string;
  tokenAllowance: number;
  refreshTokenAllowance: Mock<() => Promise<number>>;
  approveTokenAllowance: Mock<() => Promise<{ success: boolean; txHash: string }>>;
  assetBalances: { XLM: string; USDC: string; EURC: string };
  isMultiSigAccount: boolean;
  openMultiSigModal: Mock<() => void>;
}

interface ReserveFixture {
  spendableXlm: number;
  reserveXlm: number;
  balanceXlm: number;
  subentries: number;
  baseReserveXlm: number;
  isLoading: boolean;
  isReady: boolean;
  isFallback: boolean;
  isUnavailable: boolean;
  refresh: Mock<() => Promise<void>>;
}

const web3 = vi.hoisted(() => ({ current: {} as Web3Fixture }));
const notification = vi.hoisted(() => ({ showNotification: vi.fn() }));
const reserve = vi.hoisted(() => ({ current: {} as ReserveFixture }));

vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => web3.current }));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => notification,
}));
vi.mock("../hooks/useAccountReserve", () => ({
  useAccountReserve: () => reserve.current,
}));
// Signing-wallet creation publishes policy/metadata to the backend; stub
// those calls so the form flow completes without a network round-trip.
vi.mock("../lib/applicationsApi", () => ({
  publishCampaignPolicy: vi.fn(async () => undefined),
}));
const apiMock = vi.hoisted(() => ({ postCampaignMetadata: vi.fn(async () => undefined) }));
vi.mock("../lib/api", () => apiMock);
const stellarMock = vi.hoisted(() => ({
  verifyCampaignCreationTx: vi.fn(async () => ({ campaignId: 7 })),
}));
vi.mock("../lib/stellar", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/stellar")>();
  return { ...original, verifyCampaignCreationTx: stellarMock.verifyCampaignCreationTx };
});

import { CreateCampaignForm } from "../components/advertiser/CreateCampaignForm";
import {
  getAllPendingCommissionTiers,
  getCampaignCommissionTiers,
  savePendingCommissionTiers,
  type CommissionTierScope,
} from "../lib/commissionTiers";
import { STELLAR_CONFIG } from "../config/stellar";

// Campaign creation now requires a signing wallet, so the fixture connects
// via Freighter and tier records land in the live deployment scope.
const LIVE_SCOPE: CommissionTierScope = {
  kind: "live",
  network: STELLAR_CONFIG.network,
  contractId: STELLAR_CONFIG.contractId,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  apiMock.postCampaignMetadata.mockResolvedValue(undefined);
  stellarMock.verifyCampaignCreationTx.mockResolvedValue({ campaignId: 7 });
  localStorage.clear();
  web3.current = {
    createCampaignOnChain: vi.fn().mockResolvedValue({ campaignId: 7, txHash: "a".repeat(64) }),
    isConnected: true,
    userAddress: ADDRESS,
    connectorType: "passkey",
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
      expect.any(Function),
    );
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toMatchObject({
      advertiser: ADDRESS,
      baseRatePercent: 10,
      tiers: [{ minSales: 100, ratePercent: 15 }],
    });
    // The valid receipt hash lets metadata publishing run, carrying the
    // tier mapping to the backend.
    expect(apiMock.postCampaignMetadata).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: 7,
        txHash: "a".repeat(64),
        commissionTiers: expect.objectContaining({
          baseRatePercent: 10,
          tiers: [{ minSales: 100, ratePercent: 15 }],
          onChainMapping: [
            { minSales: 0, rateBasisPoints: 1000 },
            { minSales: 100, rateBasisPoints: 1500 },
          ],
        }),
      }),
    );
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

  it("discloses tiers are configuration-only and recovers them save-only", async () => {
    // Live receipt could not confirm the campaign id: tiers must be retained
    // for recovery, never saved against a guessed id.
    web3.current.createCampaignOnChain.mockResolvedValue({
      campaignId: null,
      txHash: "b".repeat(64),
    });
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    expect(container.textContent).toMatch(/do not affect payouts yet/);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();

    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toBeNull();
    const banner = container.querySelector('[data-testid="pending-commission-tiers"]');
    expect(banner?.textContent).toMatch(/waiting to be saved/);

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save tiers to existing campaign"),
    )!;
    // Wrong creation hash: attaching to a manually entered id is refused
    // and the pending record is retained.
    setInput(inputByLabel("Confirmed campaign id for tier recovery"), "7");
    setInput(inputByLabel("Creation transaction hash for tier recovery"), "0xwrong");
    await click(saveButton);
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toBeNull();
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).not.toBeNull();
    expect(getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE)).toHaveLength(1);

    // The hash recorded for this attempt verifies the recovery.
    setInput(inputByLabel("Creation transaction hash for tier recovery"), "b".repeat(64));
    await click(saveButton);

    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toMatchObject({
      advertiser: ADDRESS,
      tiers: [{ minSales: 100, ratePercent: 15 }],
    });
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).toBeNull();
    // Recovery is save-only: the campaign was created exactly once.
    expect(web3.current.createCampaignOnChain).toHaveBeenCalledTimes(1);
  });

  it("shows each pending attempt separately and discards only its own", async () => {
    const first = savePendingCommissionTiers({
      campaignId: "7",
      advertiser: ADDRESS,
      baseRatePercent: 10,
      tiers: [{ minSales: 100, ratePercent: 15 }],
      scope: LIVE_SCOPE,
      createdAt: 1,
    });
    const second = savePendingCommissionTiers({
      campaignId: "9",
      advertiser: ADDRESS,
      baseRatePercent: 12,
      tiers: [{ minSales: 50, ratePercent: 18 }],
      scope: LIVE_SCOPE,
      createdAt: 2,
    });
    await renderForm();

    const banners = container.querySelectorAll('[data-testid="pending-commission-tiers"]');
    expect(banners).toHaveLength(2);
    const discardButtons = Array.from(container.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === "Discard",
    );
    await click(discardButtons[0]);

    // Only the discarded attempt is gone; the newer one remains recoverable.
    expect(container.querySelectorAll('[data-testid="pending-commission-tiers"]')).toHaveLength(1);
    expect(getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE).map((r) => r.attemptId)).toEqual([
      second.attemptId,
    ]);
    expect(first.attemptId).not.toBe(second.attemptId);
  });

  it("keeps the in-memory recovery banner when storage cannot be read", async () => {
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    // Storage reads start failing after the form is up: the tier save
    // cannot complete, but the retained schedule must stay visible for
    // recovery instead of disappearing with the failed read.
    const getItem = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    try {
      await submitForm();
    } finally {
      getItem.mockRestore();
    }
    const banner = container.querySelector('[data-testid="pending-commission-tiers"]');
    expect(banner?.textContent).toMatch(/waiting to be saved for campaign #7/);
  });

  it("creates without tiers when the toggle stays off", async () => {
    await renderForm();
    fillValidForm();
    await submitForm();

    expect(web3.current.createCampaignOnChain).toHaveBeenCalled();
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toBeNull();
  });

  it("persists creation-hash evidence at submission, before confirmation resolves", async () => {
    let hashAtSubmit: string | null = null;
    web3.current.createCampaignOnChain.mockImplementation(
      async (
        _n: string,
        _b: number,
        _r: number,
        _c: number,
        _a: string,
        onSubmitted?: (h: string) => void,
      ) => {
        onSubmitted?.("0xsubmitted");
        // Evidence must already be in storage during the polling window,
        // not only after the receipt returns.
        hashAtSubmit = getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE)[0]?.creationTxHash ?? null;
        return { campaignId: null, txHash: "0xsubmitted" };
      },
    );
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    expect(hashAtSubmit).toBe("0xsubmitted");
  });

  it("retains no pending record when a pre-creation check blocks submission", async () => {
    reserve.current = { ...reserve.current, spendableXlm: 1 };
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    expect(web3.current.createCampaignOnChain).not.toHaveBeenCalled();
    expect(getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE)).toEqual([]);
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).toBeNull();
  });

  it("clears the pending attempt on definitive approval rejection, keeps it on unknown outcome", async () => {
    web3.current.tokenAllowance = 0;
    web3.current.refreshTokenAllowance.mockResolvedValue(0);
    web3.current.approveTokenAllowance.mockRejectedValue(
      Object.assign(new Error("User rejected the request"), { code: 4001 }),
    );
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    expect(getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE)).toEqual([]);

    web3.current.approveTokenAllowance.mockRejectedValue(new Error("network timeout"));
    await submitForm();
    expect(getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE)).toHaveLength(1);
  });

  it("scopes recovery banners to the current advertiser", async () => {
    savePendingCommissionTiers({
      campaignId: "7",
      advertiser: ADDRESS,
      baseRatePercent: 10,
      tiers: [{ minSales: 100, ratePercent: 15 }],
      scope: LIVE_SCOPE,
      createdAt: 1,
    });
    await renderForm();
    expect(container.querySelectorAll('[data-testid="pending-commission-tiers"]')).toHaveLength(1);
    // Wallet switches to a different advertiser: previous banners must go.
    web3.current = {
      ...web3.current,
      userAddress: "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    };
    await act(async () => {
      root.render(<CreateCampaignForm />);
    });
    expect(container.querySelectorAll('[data-testid="pending-commission-tiers"]')).toHaveLength(0);
  });

  it("keeps tiers pending when backend metadata save fails, retries save-only", async () => {
    apiMock.postCampaignMetadata.mockRejectedValueOnce(new Error("backend down"));
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    // Local save alone must not clear recovery while backend save failed.
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).not.toBeNull();
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toBeNull();
    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save tiers to existing campaign"),
    )!;
    await click(saveButton);
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).toBeNull();
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toMatchObject({ advertiser: ADDRESS });
    expect(web3.current.createCampaignOnChain).toHaveBeenCalledTimes(1);
  });

  it("clears pending attempt on definitive campaign-signing rejection", async () => {
    // Allowance already sufficient: approval step is skipped entirely.
    web3.current.createCampaignOnChain.mockRejectedValue(
      Object.assign(new Error("User rejected the request"), { code: 4001 }),
    );
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    expect(getAllPendingCommissionTiers(ADDRESS, LIVE_SCOPE)).toEqual([]);
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).toBeNull();
  });

  it("refuses manual recovery when creation tx created a different campaign", async () => {
    stellarMock.verifyCampaignCreationTx.mockResolvedValue({ campaignId: 9 });
    web3.current.createCampaignOnChain.mockResolvedValue({
      campaignId: null,
      txHash: "c".repeat(64),
    });
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    setInput(inputByLabel("Confirmed campaign id for tier recovery"), "7");
    setInput(inputByLabel("Creation transaction hash for tier recovery"), "c".repeat(64));
    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save tiers to existing campaign"),
    )!;
    await click(saveButton);
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toBeNull();
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).not.toBeNull();
  });

  it("normalizes entered creation hash for verification, backend save and restore", async () => {
    stellarMock.verifyCampaignCreationTx.mockResolvedValue({ campaignId: 7 });
    web3.current.createCampaignOnChain.mockResolvedValue({
      campaignId: null,
      txHash: "d".repeat(64),
    });
    await renderForm();
    fillValidForm();
    await click(container.querySelector('[data-testid="toggle-commission-tiers"]')!);
    setInput(inputByLabel("Tier 1 commission rate percent"), "15");
    await submitForm();
    setInput(inputByLabel("Confirmed campaign id for tier recovery"), "7");
    setInput(inputByLabel("Creation transaction hash for tier recovery"), `  ${"D".repeat(64)}  `);
    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save tiers to existing campaign"),
    )!;
    await click(saveButton);
    expect(stellarMock.verifyCampaignCreationTx).toHaveBeenCalledWith("d".repeat(64));
    expect(apiMock.postCampaignMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ campaignId: 7, txHash: "d".repeat(64) }),
    );
    expect(container.querySelector('[data-testid="pending-commission-tiers"]')).toBeNull();
    expect(getCampaignCommissionTiers(7, LIVE_SCOPE)).toMatchObject({ advertiser: ADDRESS });
  });
});
