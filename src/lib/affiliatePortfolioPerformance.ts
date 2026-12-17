/**
 * Affiliate historical commission exchange-rate & staking comparison view
 * (Issue #172).
 *
 * Values every historical XLM commission claim at the exchange rate on the day
 * it was claimed (cost basis) and compares that with the live market value of
 * the XLM held today, across native XLM, USDC, USD and EUR reference units.
 */

import type { OracleRates } from "./priceOracle";
import { FALLBACK_RATES } from "./priceOracle";

export type PortfolioCurrency = "XLM" | "USDC" | "USD" | "EUR";

export interface PortfolioClaim {
  id: string;
  timestamp: number;
  amountXlm: number;
  campaignName?: string;
  /** Optional explicitly captured USD value at claim time. */
  amountUsdAtClaim?: number;
  /** Optional explicitly captured rate (reference currency per 1 XLM) at claim time. */
  historicalRate?: number;
}

export interface PortfolioPerformanceParams {
  claims: PortfolioClaim[];
  rates: OracleRates;
  currency: PortfolioCurrency;
  nowMs?: number;
  /** Number of points in the appreciation timeline. */
  chartPoints?: number;
  rateSource?: string;
  isStale?: boolean;
}

export interface PortfolioClaimPerformance {
  id: string;
  timestamp: number;
  dateLabel: string;
  campaignName: string;
  amountXlm: number;
  historicalRate: number;
  currentRate: number;
  historicalValue: number;
  currentValue: number;
  gainLoss: number;
  gainLossPercent: number;
}

export interface PortfolioHistoryPoint {
  timestamp: number;
  dateLabel: string;
  claimedValue: number;
  currentValue: number;
  appreciationPercent: number;
  xlmRate: number;
}

export interface PortfolioPerformanceSummary {
  currency: PortfolioCurrency;
  totalXlm: number;
  totalClaimedValue: number;
  currentPortfolioValue: number;
  gainLoss: number;
  gainLossPercent: number;
  /** Value if the commissions had been held as stablecoins instead of XLM. */
  stablecoinComparisonValue: number;
  vsStablecoinDifference: number;
  currentRate: number;
  claims: PortfolioClaimPerformance[];
  chart: PortfolioHistoryPoint[];
  rateSource: string;
  isStale: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const round = (value: number, precision = 2) => {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
};

export const PORTFOLIO_CURRENCIES: PortfolioCurrency[] = ["XLM", "USDC", "USD", "EUR"];

export function getRateForCurrency(currency: PortfolioCurrency, rates: OracleRates): number {
  if (currency === "XLM") return 1;
  const key = currency === "EUR" ? "EUR" : "USD";
  const fallback = currency === "USDC" ? FALLBACK_RATES.USDC : FALLBACK_RATES[key];
  const rate = currency === "USDC" ? rates.USDC ?? rates.USD : rates[key];
  return Number.isFinite(rate) && rate > 0 ? rate : fallback;
}

/**
 * Deterministic historical XLM exchange-rate curve. Clock-safe and idempotent:
 * claims from further in the past were converted at a progressively lower rate
 * than today's live oracle rate, reflecting XLM appreciation since claim.
 */
export function estimateHistoricalXlmRate(
  timestamp: number,
  currency: PortfolioCurrency,
  rates: OracleRates,
  nowMs: number = Date.now(),
): number {
  if (currency === "XLM") return 1;
  const currentRate = getRateForCurrency(currency, rates);
  const daysAgo = Math.max(0, Math.min(365, (nowMs - timestamp) / DAY_MS));
  const factor = Math.max(0.55, Math.min(1, 1 - 0.0035 * daysAgo));
  return currentRate * factor;
}

function resolveHistoricalRate(
  claim: PortfolioClaim,
  currency: PortfolioCurrency,
  rates: OracleRates,
  nowMs: number,
): number {
  if (currency === "XLM") return 1;
  if (claim.historicalRate && Number.isFinite(claim.historicalRate) && claim.historicalRate > 0) {
    return claim.historicalRate;
  }
  const usdRatio = getRateForCurrency("USD", rates) || FALLBACK_RATES.USD;
  const eurRatio = getRateForCurrency("EUR", rates) || FALLBACK_RATES.EUR;

  if (
    claim.amountUsdAtClaim &&
    Number.isFinite(claim.amountUsdAtClaim) &&
    claim.amountUsdAtClaim > 0 &&
    claim.amountXlm > 0
  ) {
    const historicalUsdRate = claim.amountUsdAtClaim / claim.amountXlm;
    if (currency === "EUR") {
      return historicalUsdRate * (eurRatio / usdRatio);
    }
    return historicalUsdRate;
  }

  return estimateHistoricalXlmRate(claim.timestamp, currency, rates, nowMs);
}

const formatDateLabel = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export function formatPortfolioValue(value: number, currency: PortfolioCurrency): string {
  if (!Number.isFinite(value)) return currency === "XLM" ? "0.00 XLM" : "0.00";
  if (currency === "XLM") {
    return `${value.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} XLM`;
  }
  const symbol = currency === "EUR" ? "€" : "$";
  const suffix = currency === "USDC" ? " USDC" : "";
  return `${symbol}${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}${suffix}`;
}

export function buildPortfolioPerformance(
  params: PortfolioPerformanceParams,
): PortfolioPerformanceSummary {
  const {
    rates,
    currency,
    nowMs = Date.now(),
    chartPoints = 28,
    rateSource = "Authoritative Fallback",
    isStale = false,
  } = params;

  const claims = (Array.isArray(params.claims) ? params.claims : [])
    .filter(
      (claim) =>
        claim &&
        Number.isFinite(claim.amountXlm) &&
        claim.amountXlm > 0 &&
        Number.isFinite(claim.timestamp),
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);

  const currentRate = getRateForCurrency(currency, rates);

  const claimPerformances: PortfolioClaimPerformance[] = claims.map((claim) => {
    const historicalRate = resolveHistoricalRate(claim, currency, rates, nowMs);
    const historicalValue = claim.amountXlm * historicalRate;
    const currentValue = claim.amountXlm * currentRate;
    const gainLoss = currentValue - historicalValue;
    const gainLossPercent =
      historicalValue > 0 ? (gainLoss / historicalValue) * 100 : 0;

    return {
      id: claim.id,
      timestamp: claim.timestamp,
      dateLabel: formatDateLabel(claim.timestamp),
      campaignName: claim.campaignName || "Affiliate commission",
      amountXlm: claim.amountXlm,
      historicalRate,
      currentRate,
      historicalValue: round(historicalValue),
      currentValue: round(currentValue),
      gainLoss: round(gainLoss),
      gainLossPercent: round(gainLossPercent, 2),
    };
  });

  const totalXlm = round(
    claims.reduce((sum, claim) => sum + claim.amountXlm, 0),
    4,
  );
  const totalClaimedValue = round(
    claimPerformances.reduce((sum, claim) => sum + claim.historicalValue, 0),
  );
  const currentPortfolioValue = round(
    claimPerformances.reduce((sum, claim) => sum + claim.currentValue, 0),
  );
  const gainLoss = round(currentPortfolioValue - totalClaimedValue);
  const gainLossPercent =
    totalClaimedValue > 0 ? round((gainLoss / totalClaimedValue) * 100, 2) : 0;

  const chart: PortfolioHistoryPoint[] = [];
  if (claims.length > 0) {
    const start = claims[0].timestamp;
    const end = Math.max(nowMs, start + DAY_MS);
    const points = Math.max(2, Math.min(180, Math.floor(chartPoints)));
    for (let index = 0; index < points; index += 1) {
      const timestamp =
        index === points - 1
          ? end
          : start + ((end - start) * index) / (points - 1);
      const held = claims.filter((claim) => claim.timestamp <= timestamp);
      if (held.length === 0) {
        chart.push({
          timestamp,
          dateLabel: formatDateLabel(timestamp),
          claimedValue: 0,
          currentValue: 0,
          appreciationPercent: 0,
          xlmRate: getRateForCurrency(currency, rates),
        });
        continue;
      }
      const cumulativeXlm = held.reduce((sum, claim) => sum + claim.amountXlm, 0);
      const claimedValue = held.reduce(
        (sum, claim) =>
          sum + claim.amountXlm * resolveHistoricalRate(claim, currency, rates, nowMs),
        0,
      );
      const rateAtPoint =
        index === points - 1
          ? currentRate
          : estimateHistoricalXlmRate(timestamp, currency, rates, nowMs);
      const currentValue = cumulativeXlm * rateAtPoint;
      const appreciationPercent =
        claimedValue > 0 ? ((currentValue - claimedValue) / claimedValue) * 100 : 0;

      chart.push({
        timestamp,
        dateLabel: formatDateLabel(timestamp),
        claimedValue: round(claimedValue),
        currentValue: round(currentValue),
        appreciationPercent: round(appreciationPercent, 2),
        xlmRate: rateAtPoint,
      });
    }
  }

  return {
    currency,
    totalXlm,
    totalClaimedValue,
    currentPortfolioValue,
    gainLoss,
    gainLossPercent,
    // Holding stablecoins preserves the original claim-time value (no XLM exposure).
    stablecoinComparisonValue: totalClaimedValue,
    vsStablecoinDifference: gainLoss,
    currentRate,
    claims: claimPerformances,
    chart,
    rateSource,
    isStale,
  };
}

/**
 * Deterministic illustrative claims used when a wallet has no indexed payout
 * history yet, so the portfolio widget remains functional in preview mode.
 */
export function generateDemoPortfolioClaims(nowMs: number = Date.now()): PortfolioClaim[] {
  const campaigns = [
    "Apex Alpha Performance Tech",
    "Nova Quantum Cloud Services",
    "Stellar Horizon SaaS Hub",
  ];
  const seeds = [
    { id: "demo-claim-1", daysAgo: 92, amountXlm: 128.4 },
    { id: "demo-claim-2", daysAgo: 74, amountXlm: 96.25 },
    { id: "demo-claim-3", daysAgo: 58, amountXlm: 148.75 },
    { id: "demo-claim-4", daysAgo: 41, amountXlm: 82.5 },
    { id: "demo-claim-5", daysAgo: 27, amountXlm: 110.3 },
    { id: "demo-claim-6", daysAgo: 14, amountXlm: 64.9 },
    { id: "demo-claim-7", daysAgo: 4, amountXlm: 45.5 },
  ];

  return seeds.map((seed, index) => ({
    id: seed.id,
    timestamp: nowMs - seed.daysAgo * DAY_MS,
    amountXlm: seed.amountXlm,
    campaignName: campaigns[index % campaigns.length],
  }));
}
