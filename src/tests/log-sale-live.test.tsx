// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * LogSaleForm live wiring (#708): the campaign selector comes from on-chain
 * campaigns where the wallet is Advertiser or Operator, the accumulated
 * preview reads get_sale before submitting, and a confirmed sale links to
 * Stellar Expert. Only the network/contract boundary is mocked.
 */

const mocks = vi.hoisted(() => ({
  listCampaignsForAdvertiser: vi.fn(),
  getSaleContractQuery: vi.fn(),
  resolveRecipient: vi.fn(),
  fetchCampaign: vi.fn(),
  showNotification: vi.fn(),
  logSaleOnChain: vi.fn(),
}));

const web3 = vi.hoisted(() => ({
  userAddress: null as string | null,
  connectorType: "freighter" as string | null,
  isConnected: true,
  logSaleOnChain: vi.fn(),
}));

vi.mock("../hooks/useWeb3", () => ({ useWeb3: () => web3 }));
vi.mock("../context/NotificationContext", () => ({
  useNotification: () => ({ showNotification: mocks.showNotification }),
}));
vi.mock("../hooks/useOrganization", () => ({
  useOrganization: () => ({ hasCapability: () => true, currentRole: "Admin" }),
}));
vi.mock("../lib/crypto", () => ({
  generateAESKey: vi.fn(async () => "aes"),
  encryptPayload: vi.fn(async () => "cipher"),
  wrapAESKey: vi.fn(async () => "wrapped"),
  getPublicKeyForAddress: vi.fn(async () => "pub"),
}));
vi.mock("../lib/webhookEngine", () => ({
  dispatchWebhookEvent: vi.fn(),
  triggerConversionPostback: vi.fn(async () => []),
}));
vi.mock("../lib/telegramClient", () => ({
  notifyTelegramConversion: vi.fn(async () => "sent"),
}));
vi.mock("../utils/api", () => ({ fetchCampaign: mocks.fetchCampaign }));
vi.mock("../lib/priceOracle", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/priceOracle")>();
  return {
    ...actual,
    fetchLiveOracleRates: vi.fn(async () => ({
      rates: { USD: 0.125, EUR: 0.1, USDC: 0.125 },
      source: "CoinGecko",
      updatedAt: Date.now(),
      isStale: false,
      cached: false,
    })),
  };
});
vi.mock("../lib/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/stellar")>();
  return {
    ...actual,
    listCampaignsForAdvertiser: mocks.listCampaignsForAdvertiser,
    getSaleContractQuery: mocks.getSaleContractQuery,
    resolveRecipient: mocks.resolveRecipient,
    // The real enumeration helper, for the filtering unit test below.
    __actualListCampaignsForAdvertiser: actual.listCampaignsForAdvertiser,
  };
});

import { LogSaleForm } from "../components/advertiser/LogSaleForm";
import {
  calculateSaleCommissionStroops,
  existingUnpaidCommissionStroops,
  normalizeCampaignContractData,
  normalizeSaleContractData,
  type AdvertiserCampaign,
} from "../lib/stellar";
import * as stellarModule from "../lib/stellar";

// Checksum-valid Stellar public keys (Circle issuer accounts from config).
const ADVERTISER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const OTHER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const AFFILIATE = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const TX_HASH = "ab".repeat(32);

function liveCampaign(
  overrides: Record<string, unknown> = {},
  role: "advertiser" | "operator" = "advertiser",
): AdvertiserCampaign {
  const normalized = normalizeCampaignContractData(
    {
      id: 7,
      advertiser: ADVERTISER,
      commission_rate: 2500,
      clearing_period: 604800,
      budget: 50_000_000_000n, // 5,000 XLM escrow
      active: true,
      ...overrides,
    },
    typeof overrides.id === "number" ? overrides.id : 7,
  );
  if (!normalized) throw new Error("fixture campaign did not normalize");
  return { ...normalized, role };
}

async function renderForm() {
  render(<LogSaleForm />);
  await waitFor(() => expect(screen.getByTestId("select-campaign")).toBeTruthy());
}

function fillSale(amount = "100") {
  fireEvent.change(screen.getByPlaceholderText(/GAFFILIATE/), {
    target: { value: AFFILIATE },
  });
  fireEvent.change(screen.getByPlaceholderText("e.g., 100.50"), {
    target: { value: amount },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  web3.userAddress = ADVERTISER;
  web3.connectorType = "freighter";
  web3.logSaleOnChain = mocks.logSaleOnChain;
  mocks.logSaleOnChain.mockResolvedValue({ success: true, txHash: TX_HASH });
  mocks.resolveRecipient.mockImplementation(async (value: string) => ({
    status: "raw",
    address: value.trim(),
  }));
  mocks.fetchCampaign.mockImplementation(async (id: string) =>
    id === "7" ? { id: "7", name: "Alpha Launch" } : null,
  );
  mocks.getSaleContractQuery.mockResolvedValue(null);
  mocks.listCampaignsForAdvertiser.mockResolvedValue([
    liveCampaign(),
    liveCampaign(
      { id: 9, advertiser: OTHER, operator: ADVERTISER, commission_rate: 1000 },
      "operator",
    ),
    liveCampaign({ id: 11, active: false }),
  ]);
});

afterEach(() => {
  cleanup();
});

describe("campaign enumeration filtering (#708)", () => {
  it("keeps only campaigns where the wallet is Advertiser or Operator", async () => {
    const actualList = (
      stellarModule as unknown as {
        __actualListCampaignsForAdvertiser: typeof import("../lib/stellar").listCampaignsForAdvertiser;
      }
    ).__actualListCampaignsForAdvertiser;
    const byId = new Map<number, ReturnType<typeof normalizeCampaignContractData>>([
      [
        1,
        normalizeCampaignContractData(
          {
            id: 1,
            advertiser: ADVERTISER,
            commission_rate: 1000,
            clearing_period: 60,
            budget: 100_000_000n,
            active: true,
          },
          1,
        ),
      ],
      [
        2,
        normalizeCampaignContractData(
          {
            id: 2,
            advertiser: OTHER,
            commission_rate: 1000,
            clearing_period: 60,
            budget: 100_000_000n,
            active: true,
          },
          2,
        ),
      ],
      [
        3,
        normalizeCampaignContractData(
          {
            id: 3,
            advertiser: OTHER,
            operator: ADVERTISER,
            commission_rate: 500,
            clearing_period: 60,
            budget: 100_000_000n,
            active: true,
          },
          3,
        ),
      ],
    ]);

    const campaigns = await actualList(ADVERTISER, {
      batchSize: 2,
      missLimit: 2,
      maxCampaignId: 20,
      queryCampaign: async (id) => byId.get(id) ?? null,
    });

    expect(campaigns.map((c) => [c.id, c.role])).toEqual([
      [1, "advertiser"],
      [3, "operator"],
    ]);
  });
});

describe("get_sale normalization and commission math (#708)", () => {
  it("derives unpaid commission from the accumulated amount when no commission field exists", () => {
    const sale = normalizeSaleContractData(
      { amount: 1_000_000_000n, claimed: false },
      7,
      AFFILIATE,
    );
    // 100 XLM accumulated at 25% = 25 XLM unpaid.
    expect(existingUnpaidCommissionStroops(sale, 2500)).toBe(250_000_000n);
  });

  it("treats a claimed sale and a missing sale as zero unpaid", () => {
    const claimed = normalizeSaleContractData(
      { amount: 1_000_000_000n, commission: 250_000_000n, claimed: true },
      7,
    );
    expect(existingUnpaidCommissionStroops(claimed, 2500)).toBe(0n);
    expect(existingUnpaidCommissionStroops(null, 2500)).toBe(0n);
    expect(normalizeSaleContractData(null, 7)).toBeNull();
  });

  it("refuses to guess when the record carries neither amount nor commission", () => {
    const sale = normalizeSaleContractData({ approved: true }, 7);
    expect(existingUnpaidCommissionStroops(sale, 2500)).toBeNull();
  });

  it("calculates the exact escrow deduction in stroops", () => {
    // 100.5 XLM at 12.5% = 12.5625 XLM exactly.
    expect(calculateSaleCommissionStroops(1_005_000_000n, 1250)).toBe(125_625_000n);
  });
});

describe("LogSaleForm live campaign dropdown (#708)", () => {
  it("populates the selector from live campaigns with role, rate and escrow", async () => {
    await renderForm();

    const select = screen.getByTestId("select-campaign") as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(3));
    const labels = Array.from(select.options).map((option) => option.textContent);
    expect(labels[0]).toContain("Alpha Launch (#7)");
    expect(labels[0]).toContain("25% commission");
    expect(labels[0]).toContain("5,000 XLM escrow left");
    expect(labels[0]).toContain("Advertiser");
    expect(labels[1]).toContain("Campaign #9");
    expect(labels[1]).toContain("Operator");
    expect(labels[2]).toContain("Closed");
    expect(select.options[2].disabled).toBe(true);
    // First usable campaign is pre-selected; no demo campaign leaks in.
    expect(select.value).toBe("7");
    expect(screen.queryByText(/Tech Gadgets Pro/)).toBeNull();
    expect(mocks.listCampaignsForAdvertiser).toHaveBeenCalledWith(ADVERTISER);
  });

  it("shows an empty state with no mock fallback for a live wallet without campaigns", async () => {
    mocks.listCampaignsForAdvertiser.mockResolvedValue([]);
    await renderForm();

    await screen.findByText(/No live campaigns found for this wallet/);
    expect(screen.queryByText(/Tech Gadgets Pro/)).toBeNull();

    fillSale();
    fireEvent.submit(screen.getByPlaceholderText(/GAFFILIATE/).closest("form")!);
    await waitFor(() =>
      expect(screen.getByText(/Campaign ID must be a whole number/)).toBeTruthy(),
    );
    expect(mocks.logSaleOnChain).not.toHaveBeenCalled();
  });

  it("only shows demo campaigns for an explicitly mock wallet", async () => {
    web3.userAddress = "GASTORMSALE7TESTNET7AFFILIATE7MERCHANT7ESCROW7XLM77777";
    web3.connectorType = "mock";
    await renderForm();

    const select = screen.getByTestId("select-campaign") as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(0));
    expect(select.options[0].textContent).toContain("demo");
    expect(mocks.listCampaignsForAdvertiser).not.toHaveBeenCalled();
    expect(mocks.getSaleContractQuery).not.toHaveBeenCalled();
  });
});

describe("LogSaleForm accumulated preview and submission (#708)", () => {
  it("previews existing unpaid + this sale commission = new total for a second sale", async () => {
    // First sale already accumulated 25 XLM unpaid commission on-chain.
    mocks.getSaleContractQuery.mockResolvedValue(
      normalizeSaleContractData(
        { amount: 1_000_000_000n, commission: 250_000_000n, claimed: false },
        7,
        AFFILIATE,
      ),
    );
    await renderForm();
    const select = screen.getByTestId("select-campaign") as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("7"));

    fillSale("100");

    const preview = await screen.findByTestId("accumulated-sale-preview");
    await waitFor(() => {
      expect(preview.textContent).toContain("Existing unpaid commission:");
      expect(preview.textContent).toContain("25 XLM");
      expect(preview.textContent).toContain("+ 25 XLM");
      expect(preview.textContent).toContain("deducted from campaign escrow");
      expect(preview.textContent).toContain("New accumulated unpaid total:");
      expect(preview.textContent).toContain("50 XLM");
    });
    expect(mocks.getSaleContractQuery).toHaveBeenCalledWith(7, AFFILIATE);
  });

  it("submits live log_sale and shows the confirmed Stellar Expert link", async () => {
    await renderForm();
    const select = screen.getByTestId("select-campaign") as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("7"));
    fillSale("100");
    await screen.findByText(/New accumulated unpaid total:/);

    fireEvent.submit(screen.getByPlaceholderText(/GAFFILIATE/).closest("form")!);

    await waitFor(() =>
      expect(mocks.logSaleOnChain).toHaveBeenCalledWith(7, AFFILIATE, 100, undefined, 25),
    );
    // get_sale is re-read before submitting, not only for the preview.
    expect(mocks.getSaleContractQuery.mock.calls.length).toBeGreaterThanOrEqual(2);

    const link = await screen.findByRole("link", { name: /View transaction on Stellar Expert/ });
    expect(link.getAttribute("href")).toBe(`https://stellar.expert/explorer/testnet/tx/${TX_HASH}`);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Sale Logged Successfully!",
        actionUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
      }),
    );
  });

  it("blocks submission when the commission exceeds remaining escrow", async () => {
    mocks.listCampaignsForAdvertiser.mockResolvedValue([
      liveCampaign({ budget: 100_000_000n }), // 10 XLM escrow, 25% of 100 = 25 XLM
    ]);
    await renderForm();
    const select = screen.getByTestId("select-campaign") as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("7"));
    fillSale("100");
    await screen.findByText(/exceeds the campaign's remaining escrow/);

    fireEvent.submit(screen.getByPlaceholderText(/GAFFILIATE/).closest("form")!);

    await waitFor(() =>
      expect(screen.getByText(/exceeds the campaign's remaining escrow of 10 XLM/)).toBeTruthy(),
    );
    expect(mocks.logSaleOnChain).not.toHaveBeenCalled();
  });
});
