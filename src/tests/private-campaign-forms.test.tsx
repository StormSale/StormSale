// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Create Campaign (visibility toggle and the save that follows the on-chain
 * create) and Log Sale (the private-campaign gate) driven through their UI
 * (#147).
 */

const web3 = vi.hoisted(() => ({
  userAddress: null as string | null,
  isConnected: false,
  isMultiSigAccount: false,
  openMultiSigModal: vi.fn(),
  createCampaignOnChain: vi.fn(),
  refreshTokenAllowance: vi.fn(),
  approveTokenAllowance: vi.fn(),
  getCampaignContract: vi.fn(),
  logSaleOnChain: vi.fn(),
  connectorType: "passkey",
  tokenAllowance: 0,
  // Native balance must clear the 100 XLM budget plus the minimum reserve for
  // the reserve-aware submit guard to allow the campaign.
  xlmBalance: "500.00",
  assetBalances: { XLM: "500.00", USDC: "50.00", EURC: "0.00" },
}));
const notify = vi.hoisted(() => vi.fn());
const crypto = vi.hoisted(() => ({
  generateAESKey: vi.fn(async () => "aes"),
  encryptPayload: vi.fn(async () => "cipher"),
  wrapAESKey: vi.fn(async () => "wrapped"),
  getPublicKeyForAddress: vi.fn(async () => "pub"),
}));
const webhooks = vi.hoisted(() => ({
  dispatchWebhookEvent: vi.fn(async () => undefined),
  triggerConversionPostback: vi.fn(async () => [] as unknown[]),
}));

vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => web3 }));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: notify }),
}));
// config/stellar builds Stellar asset ids at import time, which jsdom's
// Uint8Array cannot do; the form only reads names, decimals and addresses.
vi.mock("../config/stellar", () => {
  const asset = (code: string, name: string) => ({
    code,
    name,
    decimals: 7,
    contractAddress: `C${code}${"A".repeat(50)}`,
  });
  return {
    STELLAR_CONFIG: { network: "TESTNET", contractId: "CCONTRACT" },
    SUPPORTED_ESCROW_ASSETS: {
      XLM: asset("XLM", "Stellar Lumens"),
      USDC: asset("USDC", "USD Coin (Circle SAC)"),
      EURC: asset("EURC", "Euro Coin (Circle SAC)"),
    },
  };
});
vi.mock("../config/contracts", () => ({
  CONTRACT_ADDRESSES: { CAMPAIGN_ESCROW: `CESCROW${"B".repeat(49)}` },
}));
vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    decodeSorobanContractError: actual.decodeSorobanContractError,
    // Merged mock: HEAD's (number | string, decimals) signature with
    // upstream's exact decimal-string parsing (no float rounding), so
    // CreateCampaignForm's budget stroops and LogSaleForm's sale-amount
    // preview both compute identically to lib/stellar.
    parseUnitsToBigInt: (amount: number | string, decimals = 7) => {
      const str =
        typeof amount === "number"
          ? amount.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
          : amount.trim();
      if (!/^-?\d*(\.\d*)?$/.test(str) || str === "" || str === ".") {
        throw new Error(`Invalid token amount: ${amount}`);
      }
      const [whole, frac = ""] = str.split(".");
      return BigInt(`${whole || "0"}${frac.padEnd(decimals, "0").slice(0, decimals)}`);
    },
    formatStellarAddress: (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`,
    // FederatedAddressInput reads these helpers; raw keys resolve without a fetch.
    isValidStellarAccount: (value: string) => /^G[A-Z2-7]{55}$/.test(value?.trim() ?? ""),
    isFederatedAddress: (value: string) => /^[^*\s]+\*[^*\s]+\.[^*\s]+$/.test(value?.trim() ?? ""),
    resolveFederatedAddress: vi.fn(async () => {
      throw new Error("Federation lookups are not exercised in this suite.");
    }),
    resolveRecipient: vi.fn(async (value: string) => {
      const trimmed = value?.trim() ?? "";
      if (/^G[A-Z2-7]{55}$/.test(trimmed)) {
        return { status: "raw", address: trimmed };
      }
      return {
        status: "invalid",
        error: "Enter a valid G... public key or name*domain.com federation address.",
      };
    }),
    // useAccountReserve needs the reserve math; Horizon is unavailable here, so
    // the hook falls back to the wallet balance exposed by the mocked context.
    calculateReserveBreakdown: (balanceXlm: number | string, subentries: number) => {
      const parsed = typeof balanceXlm === "number" ? balanceXlm : parseFloat(balanceXlm);
      const balance = Number.isFinite(parsed) ? parsed : 0;
      const baseReserveXlm = 0.5;
      const reserveXlm = (2 + Math.max(0, subentries)) * baseReserveXlm;
      return {
        balanceXlm: balance,
        subentries,
        baseReserveXlm,
        reserveXlm,
        spendableXlm: Math.max(0, balance - reserveXlm),
        numSponsoring: 0,
        numSponsored: 0,
      };
    },
    fetchStellarAccountDetails: vi.fn(async (addr: string) => ({
      address: addr,
      exists: true,
      status: "active",
      balanceXlm: 500,
      subentries: 0,
      trustlineCount: 0,
      numSponsoring: 0,
      numSponsored: 0,
      sellingLiabilitiesXlm: 0,
      reserveXlm: 1,
      spendableXlm: 499,
    })),
    // LogSaleForm live campaign selector + accumulated preview (#708). The
    // advertiser's live campaign is #7 at 10% with ample escrow; no prior
    // accumulated sale exists for the affiliate.
    listCampaignsForAdvertiser: vi.fn(async () => [
      {
        id: 7,
        advertiser: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
        commission_rate: 1000,
        commissionRatePercent: 10,
        clearing_period: 604800,
        remaining_budget: 50_000_000_000n,
        remainingBudgetStroops: 50_000_000_000n,
        active: true,
        raw: {},
        role: "advertiser",
      },
    ]),
    getSaleContractQuery: vi.fn(async () => null),
    calculateSaleCommissionStroops: (amount: bigint, bps: number) =>
      amount <= 0n || bps <= 0 ? 0n : (amount * BigInt(Math.floor(bps))) / 10_000n,
    existingUnpaidCommissionStroops: (
      sale: { claimed: boolean; commissionStroops?: bigint } | null,
    ) => (!sale || sale.claimed ? 0n : (sale.commissionStroops ?? null)),
    formatStroopsAsXlm: (stroops: bigint) => `${Number(stroops) / 10_000_000} XLM`,
  };
});
vi.mock("../lib/crypto", () => crypto);
// applicationsApi (#716) reads API_URL from this module to publish the
// campaign policy; the mock must export it or publishCampaignPolicy throws
// before fetch, and the private-campaign success title is never shown.
vi.mock("../utils/api", () => ({
  API_URL: "/api",
  fetchCampaign: vi.fn(async () => null),
}));
vi.mock("../lib/webhookEngine", () => webhooks);

import { CreateCampaignForm } from "../components/advertiser/CreateCampaignForm";
import { LogSaleForm } from "../components/advertiser/LogSaleForm";
import {
  getCampaignPolicy,
  reviewApplication,
  setCampaignVisibility,
  submitApplication,
} from "../lib/campaignAccess";
import { getLocalStorage } from "../lib/storage";

const ADVERTISER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const AFFILIATE = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

const titles = () => notify.mock.calls.map(([n]) => (n as { title: string }).title);

beforeEach(() => {
  // Campaign metadata POST (#702) goes to the live backend; stub it here.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) =>
      String(url).includes("/applications/policies/")
        ? new Response(
            JSON.stringify({
              campaignId: "7",
              advertiser: ADVERTISER,
              visibility: JSON.parse(String(init?.body ?? "{}")).visibility ?? "private",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )
        : new Response(JSON.stringify({ campaignId: 7 }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          }),
    ),
  );
  getLocalStorage().clear();
  notify.mockReset();
  Object.assign(web3, {
    userAddress: ADVERTISER,
    isConnected: true,
    connectorType: "passkey",
    isMultiSigAccount: false,
    tokenAllowance: 0,
  });
  web3.refreshTokenAllowance.mockReset().mockResolvedValue(0);
  web3.approveTokenAllowance.mockReset().mockResolvedValue({ txHash: "approvetx123456" });
  web3.createCampaignOnChain.mockReset().mockResolvedValue({
    campaignId: 7,
    txHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });
  web3.openMultiSigModal.mockReset();
  web3.getCampaignContract.mockReset();
  web3.logSaleOnChain.mockReset();
  webhooks.triggerConversionPostback.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/* ─────────────────────────────── Create Campaign ─────────────────────────────── */

function fillCampaign({ budget = "100" } = {}) {
  fireEvent.change(screen.getByPlaceholderText("e.g., Summer Sale 2024"), {
    target: { value: "Launch Week" },
  });
  fireEvent.change(screen.getByPlaceholderText("e.g., 15 for 15%"), { target: { value: "10" } });
  fireEvent.change(screen.getByPlaceholderText("e.g., 1000"), { target: { value: budget } });
  fireEvent.click(screen.getByRole("button", { name: "1 day" }));
}

// The reserve-aware submit guard waits for the account reserve lookup to settle,
// which the Max control signals by becoming enabled.
const submitCampaign = async () => {
  if (web3.isConnected) {
    try {
      await waitFor(
        () =>
          expect(screen.getByRole("button", { name: "Max" }).hasAttribute("disabled")).toBe(false),
        { timeout: 5000 },
      );
    } catch {
      // Proceed to submit to trigger form validation
    }
  }
  fireEvent.submit(screen.getByPlaceholderText("e.g., Summer Sale 2024").closest("form")!);
};

describe("CreateCampaignForm", () => {
  it("reports validation errors without touching the chain", async () => {
    render(<CreateCampaignForm />);
    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Validation Error"));
    expect(web3.createCampaignOnChain).not.toHaveBeenCalled();
  });

  it("asks for a wallet before creating", async () => {
    Object.assign(web3, { isConnected: false, userAddress: null });
    render(<CreateCampaignForm />);
    fillCampaign();
    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Not Signed In"));
  });

  it("approves, creates, and records a private campaign against its advertiser", async () => {
    render(<CreateCampaignForm />);
    fillCampaign();
    const toggle = screen.getByRole("switch", { name: "Private / Application Required" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Private Campaign Live on Stellar!"));
    expect(web3.approveTokenAllowance).toHaveBeenCalledWith(100, undefined, "XLM");
    expect(web3.createCampaignOnChain).toHaveBeenCalledWith(
      "Launch Week",
      100,
      10,
      86400,
      "XLM",
      expect.any(Function),
    );
    expect(getCampaignPolicy(7)).toMatchObject({ visibility: "private", advertiser: ADVERTISER });

    // The receipt, and the form reset to public. The confirmed 64-hex hash
    // gets an explorer link on the receipt (#698).
    expect(screen.getByTestId("campaign-receipt")).toBeTruthy();
    expect(screen.getByTestId("campaign-receipt-tx").getAttribute("href")).toContain(
      "/tx/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    expect(screen.getByTestId("campaign-receipt-link").textContent).toContain("/c/7");
    expect(
      screen
        .getByRole("switch", { name: "Private / Application Required" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("campaign-receipt")).toBeNull();
  });

  it("publishes the private setting to the backend for a live wallet (#716)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ campaignId: "7", advertiser: ADVERTISER, visibility: "private" }),
    } as Response);
    Object.assign(web3, { connectorType: "passkey" });
    try {
      render(<CreateCampaignForm />);
      fillCampaign();
      fireEvent.click(screen.getByRole("switch", { name: "Private / Application Required" }));
      await submitCampaign();
      await waitFor(() => expect(titles()).toContain("Private Campaign Live on Stellar!"));
      const [url, init] = fetchSpy.mock.calls[0];
      expect(String(url)).toMatch(/\/applications\/policies\/7$/);
      expect(init?.method).toBe("PUT");
      expect(JSON.parse(String(init?.body))).toEqual({
        advertiser: ADVERTISER,
        visibility: "private",
      });
    } finally {
      Object.assign(web3, { connectorType: "passkey" });
      fetchSpy.mockRestore();
    }
  });

  it("records a public campaign when the toggle is left off", async () => {
    render(<CreateCampaignForm />);
    fillCampaign();
    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Campaign Escrow Live on Stellar!"));
    expect(getCampaignPolicy(7)).toMatchObject({ visibility: "public" });
  });

  it("warns, rather than reporting a failed creation, when only the access setting fails to save", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      render(<CreateCampaignForm />);
      fillCampaign();
      fireEvent.click(screen.getByRole("switch", { name: "Private / Application Required" }));
      await submitCampaign();

      await waitFor(() =>
        expect(titles()).toContain("Campaign Created — Access Setting Not Saved"),
      );
      expect(titles()).toContain("Campaign Escrow Live on Stellar!");
      expect(titles()).not.toContain("Failed to Create Campaign");
      expect(web3.createCampaignOnChain).toHaveBeenCalledTimes(1);
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("stops after a failed approval and never creates", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    web3.approveTokenAllowance.mockRejectedValue(new Error("user declined"));
    render(<CreateCampaignForm />);
    fillCampaign();
    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Step 1 Failed (Approval)"));
    expect(web3.createCampaignOnChain).not.toHaveBeenCalled();
  });

  it("reports a failed on-chain create", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    web3.createCampaignOnChain.mockRejectedValue(new Error("simulation failed"));
    render(<CreateCampaignForm />);
    fillCampaign();
    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Failed to Create Campaign"));
    expect(getCampaignPolicy(7)).toBeNull();
  });

  it("skips the approval when the allowance already covers the budget", async () => {
    web3.refreshTokenAllowance.mockResolvedValue(500);
    render(<CreateCampaignForm />);
    await waitFor(() => expect(web3.refreshTokenAllowance).toHaveBeenCalled());
    fillCampaign();
    await screen.findByText(/one signature launches it/);
    await submitCampaign();
    await waitFor(() => expect(titles()).toContain("Campaign Escrow Live on Stellar!"));
    expect(web3.approveTokenAllowance).not.toHaveBeenCalled();
  });

  it("approves the allowance on its own, and reports its failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<CreateCampaignForm />);
    fillCampaign();
    fireEvent.click(screen.getByRole("button", { name: /Approve Allowance Only/ }));
    await waitFor(() => expect(titles()).toContain("Allowance Approved!"));

    web3.approveTokenAllowance.mockRejectedValueOnce(new Error("rejected"));
    fireEvent.change(screen.getByPlaceholderText("e.g., 1000"), { target: { value: "900" } });
    fireEvent.click(await screen.findByRole("button", { name: /Approve Allowance Only/ }));
    await waitFor(() => expect(titles()).toContain("Approval Failed"));
  });

  it("refuses an allowance approval without a wallet", async () => {
    render(<CreateCampaignForm />);
    fillCampaign();
    Object.assign(web3, { isConnected: false });
    // Re-render so the form reads the disconnected wallet.
    fireEvent.change(screen.getByPlaceholderText("e.g., 1000"), { target: { value: "101" } });
    fireEvent.click(screen.getByRole("button", { name: /Approve Allowance Only/ }));
    await waitFor(() => expect(titles()).toContain("Not Signed In"));
  });

  it("refreshes the allowance on request and switches the escrow asset", async () => {
    web3.refreshTokenAllowance.mockResolvedValue(42);
    render(<CreateCampaignForm />);
    fireEvent.change(screen.getByPlaceholderText("e.g., 1000"), { target: { value: "10" } });
    fireEvent.click(screen.getByTitle("Refresh token allowance"));
    await waitFor(() => expect(titles()).toContain("Allowance Refreshed"));

    fireEvent.click(screen.getByRole("radio", { name: /USDC/ }));
    await waitFor(() =>
      expect(web3.refreshTokenAllowance).toHaveBeenLastCalledWith(undefined, "USDC"),
    );
    expect(screen.getByText("USD Coin (Circle SAC)")).toBeTruthy();
  });

  it("opens the multi-sig console for a multi-signature account", () => {
    Object.assign(web3, { isMultiSigAccount: true });
    render(<CreateCampaignForm />);
    fillCampaign();
    fireEvent.click(screen.getByRole("button", { name: "Multi-Sig Console" }));
    expect(web3.openMultiSigModal).toHaveBeenCalled();
  });
});

/* ─────────────────────────────── Log Sale ─────────────────────────────── */

async function fillSale(campaign: string, customer = "") {
  const select = screen.getByTestId("select-campaign") as HTMLSelectElement;
  await waitFor(() => expect(select.options.length).toBeGreaterThan(0));
  fireEvent.change(select, { target: { value: campaign } });
  fireEvent.change(screen.getByPlaceholderText(/GAFFILIATE/), { target: { value: AFFILIATE } });
  fireEvent.change(screen.getByPlaceholderText("e.g., 100.50"), { target: { value: "25" } });
  if (customer) {
    fireEvent.change(screen.getByPlaceholderText(/Customer name/), { target: { value: customer } });
  }
}

const submitSale = () =>
  fireEvent.submit(screen.getByPlaceholderText(/GAFFILIATE/).closest("form")!);

function contract(
  result: () => Promise<unknown> = async () => ({ success: true, txHash: "saletx" }),
) {
  const logSaleOnChain = vi.fn(result);
  web3.logSaleOnChain.mockImplementation(logSaleOnChain);
  return logSaleOnChain;
}

describe("LogSaleForm", () => {
  it("shows field errors and logs nothing for an invalid form", async () => {
    render(<LogSaleForm />);
    submitSale();
    await screen.findAllByText(/./);
    expect(web3.logSaleOnChain).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("asks for a wallet first", async () => {
    Object.assign(web3, { userAddress: null });
    render(<LogSaleForm />);
    await fillSale("7");
    submitSale();
    await waitFor(() => expect(titles()).toContain("Not Signed In"));
  });

  it("refuses a sale for an affiliate the advertiser rejected on a private campaign", async () => {
    setCampaignVisibility(7, ADVERTISER, "private");
    const app = submitApplication({
      campaignId: 7,
      affiliate: AFFILIATE,
      channels: ["https://x.io"],
    });
    reviewApplication(app.id, ADVERTISER, "rejected");
    const logSale = contract();
    render(<LogSaleForm />);
    await fillSale("7");
    submitSale();
    await waitFor(() => expect(titles()).toContain("Affiliate Not Approved"));
    expect(logSale).not.toHaveBeenCalled();
    expect(crypto.generateAESKey).not.toHaveBeenCalled();
  });

  it("logs an encrypted sale for an approved affiliate and dispatches postbacks", async () => {
    setCampaignVisibility(7, ADVERTISER, "private");
    const app = submitApplication({
      campaignId: 7,
      affiliate: AFFILIATE,
      channels: ["https://x.io"],
    });
    reviewApplication(app.id, ADVERTISER, "approved");
    webhooks.triggerConversionPostback.mockResolvedValue([{}]);
    const logSale = contract();
    render(<LogSaleForm />);
    await fillSale("7", "jane@example.com");
    submitSale();

    await waitFor(() => expect(titles()).toContain("Sale Logged Successfully!"));
    expect(logSale).toHaveBeenCalledWith(7, AFFILIATE, 25, undefined, 10);
    expect(titles()).toContain("Webhooks Dispatched");
    expect(webhooks.dispatchWebhookEvent).toHaveBeenCalledWith(
      "conversion.created",
      expect.objectContaining({ campaign_id: "7", tx_hash: "saletx" }),
    );
  });

  it("still confirms the sale when the postback fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    webhooks.triggerConversionPostback.mockRejectedValue(new Error("endpoint down"));
    contract();
    render(<LogSaleForm />);
    await fillSale("7");
    submitSale();
    await waitFor(() => expect(titles()).toContain("Sale Logged Successfully!"));
    expect(titles()).toContain("Postback Notice");
  });

  it("reports a failed submission", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    contract(async () => {
      throw new Error("tx failed");
    });
    render(<LogSaleForm />);
    await fillSale("7");
    await act(async () => {
      submitSale();
    });
    await waitFor(() => expect(titles()).toContain("Logging Failed"));
  });
});
