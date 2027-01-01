// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPortfolioPerformance,
  estimateHistoricalXlmRate,
  generateDemoPortfolioClaims,
  getRateForCurrency,
  type PortfolioClaim,
} from "../lib/affiliatePortfolioPerformance";
import { FALLBACK_RATES, type OracleRates } from "../lib/priceOracle";
import { PortfolioPerformance } from "../components/affiliate/PortfolioPerformance";

const RATES: OracleRates = { USD: 0.2, EUR: 0.18, USDC: 0.2 };
const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const CLAIMS: PortfolioClaim[] = [
  {
    id: "claim-1",
    timestamp: NOW - 100 * DAY,
    amountXlm: 1000,
    campaignName: "Alpha Campaign",
    amountUsdAtClaim: 100,
  },
  {
    id: "claim-2",
    timestamp: NOW - 30 * DAY,
    amountXlm: 500,
    campaignName: "Beta Campaign",
  },
];

describe("Affiliate portfolio performance engine (#172)", () => {
  it("resolves reference rates for USD, EUR, USDC, and native XLM", () => {
    expect(getRateForCurrency("XLM", RATES)).toBe(1);
    expect(getRateForCurrency("USD", RATES)).toBe(0.2);
    expect(getRateForCurrency("USDC", RATES)).toBe(0.2);
    expect(getRateForCurrency("EUR", RATES)).toBe(0.18);
    // Falls back to authoritative defaults when a rate is missing.
    expect(getRateForCurrency("USD", {} as OracleRates)).toBe(FALLBACK_RATES.USD);
  });

  it("estimates progressively lower historical rates for older claims", () => {
    const oldRate = estimateHistoricalXlmRate(NOW - 200 * DAY, "USD", RATES, NOW);
    const recentRate = estimateHistoricalXlmRate(NOW - 5 * DAY, "USD", RATES, NOW);
    expect(oldRate).toBeLessThanOrEqual(recentRate);
    expect(recentRate).toBeLessThanOrEqual(RATES.USD);
  });

  it("compares historical claim value against current portfolio value", () => {
    const summary = buildPortfolioPerformance({
      claims: CLAIMS,
      rates: RATES,
      currency: "USD",
      nowMs: NOW,
      chartPoints: 10,
    });

    expect(summary.totalXlm).toBe(1500);
    expect(summary.totalClaimedValue).toBeGreaterThan(0);
    expect(summary.currentPortfolioValue).toBe(300);
    expect(summary.gainLoss).toBeCloseTo(
      summary.currentPortfolioValue - summary.totalClaimedValue,
      1,
    );
    expect(summary.gainLossPercent).toBeGreaterThan(0);
    expect(summary.claims).toHaveLength(2);
    expect(summary.claims[0].historicalRate).toBe(0.1);
    expect(summary.claims[0].currentValue).toBe(200);
    expect(summary.chart).toHaveLength(10);
    expect(summary.chart[summary.chart.length - 1].currentValue).toBe(300);
    expect(summary.stablecoinComparisonValue).toBe(summary.totalClaimedValue);
  });

  it("switches reference currency between XLM, USDC, USD, and EUR", () => {
    const usd = buildPortfolioPerformance({ claims: CLAIMS, rates: RATES, currency: "USD", nowMs: NOW });
    const eur = buildPortfolioPerformance({ claims: CLAIMS, rates: RATES, currency: "EUR", nowMs: NOW });
    const usdc = buildPortfolioPerformance({ claims: CLAIMS, rates: RATES, currency: "USDC", nowMs: NOW });
    const xlm = buildPortfolioPerformance({ claims: CLAIMS, rates: RATES, currency: "XLM", nowMs: NOW });

    expect(usdc.currentPortfolioValue).toBe(usd.currentPortfolioValue);
    expect(eur.currentPortfolioValue).toBe(270);
    expect(eur.totalClaimedValue).toBeLessThan(usd.totalClaimedValue);
    expect(xlm.currentPortfolioValue).toBe(1500);
    expect(xlm.gainLossPercent).toBe(0);
    expect(xlm.claims[0].historicalRate).toBe(1);
  });

  it("handles empty claims and generates deterministic demo claims", () => {
    const empty = buildPortfolioPerformance({ claims: [], rates: RATES, currency: "USD", nowMs: NOW });
    expect(empty.totalXlm).toBe(0);
    expect(empty.totalClaimedValue).toBe(0);
    expect(empty.gainLossPercent).toBe(0);
    expect(empty.chart).toHaveLength(0);

    const demoA = generateDemoPortfolioClaims(NOW);
    const demoB = generateDemoPortfolioClaims(NOW);
    expect(demoA.length).toBeGreaterThan(0);
    expect(demoA).toEqual(demoB);
  });
});

describe("PortfolioPerformance UI (#172)", () => {
  afterEach(cleanup);

  it("shows total claimed value, current portfolio value, and cumulative gain/loss", () => {
    render(<PortfolioPerformance claims={CLAIMS} rates={RATES} />);

    expect(screen.getByTestId("portfolio-performance-view")).toBeTruthy();
    expect(screen.getByText(/Total Claimed Value/i)).toBeTruthy();
    expect(screen.getByText(/Current Portfolio Value/i)).toBeTruthy();
    expect(screen.getByText(/Cumulative Gain \/ Loss/i)).toBeTruthy();
    expect(screen.getByTestId("portfolio-total-claimed").textContent).toContain("$");
    expect(screen.getByTestId("portfolio-current-value").textContent).toContain("$300.00");
    expect(screen.getByTestId("portfolio-gain-loss").textContent).toContain("+");
    expect(screen.getByTestId("portfolio-performance-chart")).toBeTruthy();
  });

  it("toggles the reference currency across XLM, USDC, USD, and EUR", async () => {
    render(<PortfolioPerformance claims={CLAIMS} rates={RATES} />);

    expect(screen.getByTestId("portfolio-current-value").textContent).toContain("$300.00");

    fireEvent.click(screen.getByTestId("currency-toggle-EUR"));
    await waitFor(() => {
      expect(screen.getByTestId("portfolio-current-value").textContent).toContain("€270.00");
    });

    fireEvent.click(screen.getByTestId("currency-toggle-USDC"));
    await waitFor(() => {
      expect(screen.getByTestId("portfolio-current-value").textContent).toContain("300.00 USDC");
    });

    fireEvent.click(screen.getByTestId("currency-toggle-XLM"));
    await waitFor(() => {
      expect(screen.getByTestId("portfolio-current-value").textContent).toContain("1,500.00 XLM");
    });
  });

  it("lists historical claims with claim-time and current values", () => {
    render(<PortfolioPerformance claims={CLAIMS} rates={RATES} />);
    expect(screen.getByTestId("portfolio-claims-table").textContent).toContain("Alpha Campaign");
    expect(screen.getByTestId("portfolio-claims-table").textContent).toContain("Beta Campaign");
    expect(screen.getByTestId("portfolio-claims-table").textContent).toContain("1,000.00 XLM");
  });
});
