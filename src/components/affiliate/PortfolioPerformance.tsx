import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Button } from "../ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";
import {
  ArrowDownRight,
  ArrowUpRight,
  Coins,
  DollarSign,
  Euro,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useSafeWeb3 } from "../../hooks/useWeb3";
import { fetchAffiliateEarningsReport } from "../../lib/affiliateEarningsData";
import {
  FALLBACK_RATES,
  fetchLiveOracleRates,
  type OracleRates,
} from "../../lib/priceOracle";
import {
  PORTFOLIO_CURRENCIES,
  buildPortfolioPerformance,
  formatPortfolioValue,
  generateDemoPortfolioClaims,
  type PortfolioClaim,
  type PortfolioCurrency,
} from "../../lib/affiliatePortfolioPerformance";

const currencyIcons: Record<PortfolioCurrency, typeof Coins> = {
  XLM: Coins,
  USDC: DollarSign,
  USD: DollarSign,
  EUR: Euro,
};

export interface PortfolioPerformanceProps {
  /** Optional override for deterministic tests / previews. */
  claims?: PortfolioClaim[];
  /** Optional oracle rates override. */
  rates?: OracleRates;
}

export const PortfolioPerformance = ({ claims: claimsOverride, rates: ratesOverride }: PortfolioPerformanceProps) => {
  const web3 = useSafeWeb3();
  const userAddress = web3?.userAddress ?? "";
  const connectorType = web3?.connectorType ?? null;

  const [claims, setClaims] = useState<PortfolioClaim[]>(
    () => claimsOverride ?? generateDemoPortfolioClaims(),
  );
  const [rates, setRates] = useState<OracleRates>(ratesOverride ?? FALLBACK_RATES);
  const [rateSource, setRateSource] = useState("Authoritative Fallback");
  const [isStale, setIsStale] = useState(true);
  const [currency, setCurrency] = useState<PortfolioCurrency>("USD");
  const [isDemoData, setIsDemoData] = useState(claimsOverride === undefined);
  const [loading, setLoading] = useState(claimsOverride === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (claimsOverride !== undefined && ratesOverride !== undefined) {
        setClaims(claimsOverride);
        setRates(ratesOverride);
        setLoading(false);
        return;
      }

      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const [reportResult, oracleResult] = await Promise.allSettled([
          fetchAffiliateEarningsReport(userAddress, connectorType),
          fetchLiveOracleRates(forceRefresh),
        ]);

        if (oracleResult.status === "fulfilled") {
          setRates(oracleResult.value.rates);
          setRateSource(oracleResult.value.source);
          setIsStale(oracleResult.value.isStale);
        } else if (!ratesOverride) {
          setRates(FALLBACK_RATES);
          setRateSource("Authoritative Fallback");
          setIsStale(true);
        }

        if (claimsOverride !== undefined) {
          setClaims(claimsOverride);
          setIsDemoData(false);
        } else if (reportResult.status === "fulfilled" && reportResult.value.payouts.length > 0) {
          setClaims(
            reportResult.value.payouts
              .filter((payout) => payout.amountXlm > 0)
              .map((payout) => ({
                id: payout.id,
                timestamp: payout.timestamp,
                amountXlm: payout.amountXlm,
                campaignName: payout.campaignName,
                // Omit amountUsdAtClaim so the historical exchange-rate curve is used
                // instead of today's rate baked into the payout summary.
              })),
          );
          setIsDemoData(false);
        } else {
          setClaims(generateDemoPortfolioClaims());
          setIsDemoData(true);
        }
      } catch (err) {
        if (!ratesOverride) {
          setRates(FALLBACK_RATES);
          setRateSource("Authoritative Fallback");
          setIsStale(true);
        }
        if (claimsOverride === undefined) {
          setClaims(generateDemoPortfolioClaims());
          setIsDemoData(true);
        }
        setError(err instanceof Error ? err.message : "Unable to refresh portfolio performance.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [claimsOverride, ratesOverride, userAddress, connectorType],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const effectiveRates = ratesOverride ?? rates;

  const summary = useMemo(
    () =>
      buildPortfolioPerformance({
        claims: claimsOverride ?? claims,
        rates: effectiveRates,
        currency,
        rateSource,
        isStale,
      }),
    [claims, claimsOverride, currency, effectiveRates, isStale, rateSource],
  );

  const positive = summary.gainLoss >= 0;

  const chartGeometry = useMemo(() => {
    const points = summary.chart;
    if (points.length < 2) return null;
    const width = 640;
    const height = 190;
    const padding = { top: 18, right: 16, bottom: 28, left: 42 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const values = points.map((point) => point.appreciationPercent);
    const rawMin = Math.min(0, ...values);
    const rawMax = Math.max(0, ...values);
    const span = rawMax - rawMin || 1;
    const min = rawMin - span * 0.12;
    const max = rawMax + span * 0.12;
    const toX = (index: number) =>
      padding.left + (index / (points.length - 1)) * plotWidth;
    const toY = (value: number) =>
      padding.top + ((max - value) / (max - min)) * plotHeight;

    const linePoints = points
      .map((point, index) => `${toX(index).toFixed(2)},${toY(point.appreciationPercent).toFixed(2)}`)
      .join(" ");
    const zeroY = toY(0);
    const areaPath = [
      `M ${toX(0).toFixed(2)} ${zeroY.toFixed(2)}`,
      ...points.map(
        (point, index) =>
          `L ${toX(index).toFixed(2)} ${toY(point.appreciationPercent).toFixed(2)}`,
      ),
      `L ${toX(points.length - 1).toFixed(2)} ${zeroY.toFixed(2)}`,
      "Z",
    ].join(" ");

    return {
      width,
      height,
      padding,
      min,
      max,
      linePoints,
      areaPath,
      zeroY,
      startLabel: points[0].dateLabel,
      endLabel: points[points.length - 1].dateLabel,
      lastValue: points[points.length - 1].appreciationPercent,
      toX,
      toY,
    };
  }, [summary.chart]);

  return (
    <div className="space-y-6" data-testid="portfolio-performance-view">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
              <TrendingUp className="h-3 w-3" />
              Historical Commissions
            </span>
            <span
              data-testid="portfolio-rate-source"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                isStale
                  ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                  : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isStale ? "bg-amber-500" : "bg-emerald-500"}`}
              />
              {rateSource} {isStale ? "(fallback)" : "(live)"}
            </span>
            {isDemoData && (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
                <Sparkles className="h-3 w-3" />
                Sample payouts
              </span>
            )}
          </div>
          <h2 className="text-3xl font-extrabold tracking-tight text-zinc-900 dark:text-white">
            Commission Exchange Rate &amp; Staking Comparison
          </h2>
          <p className="mt-2 max-w-3xl text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Compare what your claimed XLM commissions were worth at claim time against the live
            market value of holding that XLM versus stablecoins. Switch reference currency between
            native XLM, USDC, USD and EUR.
          </p>
        </div>

        <div className="flex flex-col items-end gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-900">
            {PORTFOLIO_CURRENCIES.map((option) => {
              const Icon = currencyIcons[option];
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setCurrency(option)}
                  aria-pressed={currency === option}
                  data-testid={`currency-toggle-${option}`}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                    currency === option
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {option === "XLM" ? "Native XLM" : option}
                </button>
              );
            })}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadData(true)}
            disabled={refreshing || loading}
            className="rounded-xl"
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing…" : "Refresh live rates"}
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Total Claimed Value
              </span>
              <Wallet className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <p
              data-testid="portfolio-total-claimed"
              className="mt-2 text-2xl font-black text-zinc-900 dark:text-white"
            >
              {loading ? "…" : formatPortfolioValue(summary.totalClaimedValue, currency)}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              {summary.claims.length} historical claim{summary.claims.length === 1 ? "" : "s"} ·{" "}
              {summary.totalXlm.toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM at
              claim-time exchange rate
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Current Portfolio Value
              </span>
              <Coins className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p
              data-testid="portfolio-current-value"
              className="mt-2 text-2xl font-black text-zinc-900 dark:text-white"
            >
              {loading ? "…" : formatPortfolioValue(summary.currentPortfolioValue, currency)}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Live market value of the held XLM in {currency === "XLM" ? "XLM" : currency}
            </p>
          </CardContent>
        </Card>

        <Card
          className={`rounded-2xl ${
            positive
              ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-emerald-500/5"
              : "border-rose-200 bg-rose-50/60 dark:border-rose-500/25 dark:bg-rose-500/5"
          }`}
        >
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                Cumulative Gain / Loss
              </span>
              {positive ? (
                <ArrowUpRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ArrowDownRight className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              )}
            </div>
            <p
              data-testid="portfolio-gain-loss"
              className={`mt-2 text-2xl font-black ${
                positive
                  ? "text-emerald-700 dark:text-emerald-300"
                  : "text-rose-700 dark:text-rose-300"
              }`}
            >
              {loading
                ? "…"
                : `${positive ? "+" : ""}${formatPortfolioValue(summary.gainLoss, currency)}`}
            </p>
            <p
              className={`mt-1 text-[11px] font-semibold ${
                positive
                  ? "text-emerald-700/80 dark:text-emerald-300/80"
                  : "text-rose-700/80 dark:text-rose-300/80"
              }`}
            >
              {positive ? "+" : ""}
              {summary.gainLossPercent.toFixed(2)}% versus holding stablecoins
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
        <CardHeader>
          <CardTitle className="text-lg">Appreciation Performance Over Time</CardTitle>
          <CardDescription>
            Cumulative percentage gain/loss of the claimed XLM portfolio in {currency} since the
            first claim.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {chartGeometry ? (
            <div className="overflow-x-auto">
              <svg
                data-testid="portfolio-performance-chart"
                role="img"
                aria-label={`Portfolio appreciation over time in ${currency}`}
                viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                className="h-56 w-full min-w-[520px]"
              >
                <defs>
                  <linearGradient id="portfolioAreaGradient" x1="0" x2="0" y1="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={positive ? "#10b981" : "#f43f5e"}
                      stopOpacity="0.28"
                    />
                    <stop offset="100%" stopColor={positive ? "#10b981" : "#f43f5e"} stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[chartGeometry.max, (chartGeometry.max + chartGeometry.min) / 2, chartGeometry.min].map(
                  (value) => (
                    <g key={value}>
                      <line
                        x1={chartGeometry.padding.left}
                        x2={chartGeometry.width - chartGeometry.padding.right}
                        y1={chartGeometry.toY(value)}
                        y2={chartGeometry.toY(value)}
                        stroke="currentColor"
                        className="text-slate-200 dark:text-zinc-800"
                        strokeDasharray="4 4"
                      />
                      <text
                        x={chartGeometry.padding.left - 6}
                        y={chartGeometry.toY(value) + 3}
                        textAnchor="end"
                        className="fill-slate-400 text-[9px] dark:fill-zinc-500"
                      >
                        {value.toFixed(1)}%
                      </text>
                    </g>
                  ),
                )}
                <line
                  x1={chartGeometry.padding.left}
                  x2={chartGeometry.width - chartGeometry.padding.right}
                  y1={chartGeometry.zeroY}
                  y2={chartGeometry.zeroY}
                  stroke="currentColor"
                  className="text-slate-400 dark:text-zinc-600"
                  strokeWidth="1"
                />
                <path d={chartGeometry.areaPath} fill="url(#portfolioAreaGradient)" />
                <polyline
                  fill="none"
                  stroke={positive ? "#10b981" : "#f43f5e"}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={chartGeometry.linePoints}
                />
                <text
                  x={chartGeometry.padding.left}
                  y={chartGeometry.height - 8}
                  className="fill-slate-400 text-[9px] dark:fill-zinc-500"
                >
                  {chartGeometry.startLabel}
                </text>
                <text
                  x={chartGeometry.width - chartGeometry.padding.right}
                  y={chartGeometry.height - 8}
                  textAnchor="end"
                  className="fill-slate-400 text-[9px] dark:fill-zinc-500"
                >
                  {chartGeometry.endLabel}
                </text>
                <circle
                  cx={chartGeometry.toX(summary.chart.length - 1)}
                  cy={chartGeometry.toY(chartGeometry.lastValue)}
                  r="4"
                  fill={positive ? "#10b981" : "#f43f5e"}
                />
              </svg>
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
              No historical claims to chart yet.
            </p>
          )}
          <div className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Current XLM Rate
              </div>
              <div className="mt-1 font-mono font-bold text-zinc-900 dark:text-white">
                {currency === "XLM"
                  ? "1.000000 XLM"
                  : `1 XLM = ${
                      summary.currentRate < 0.01
                        ? summary.currentRate.toPrecision(4)
                        : summary.currentRate.toFixed(4)
                    } ${currency}`}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Stablecoin Alternative
              </div>
              <div className="mt-1 font-mono font-bold text-zinc-900 dark:text-white">
                {formatPortfolioValue(summary.stablecoinComparisonValue, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                XLM Outperformance vs Stablecoins
              </div>
              <div
                className={`mt-1 font-mono font-bold ${
                  summary.vsStablecoinDifference >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {summary.vsStablecoinDifference >= 0 ? "+" : ""}
                {formatPortfolioValue(summary.vsStablecoinDifference, currency)}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
        <CardHeader>
          <CardTitle className="text-lg">Historical Claim Breakdown</CardTitle>
          <CardDescription>
            Each commission claim valued at its claim-time exchange rate versus the current market
            value in {currency}.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0 pb-2">
          <Table data-testid="portfolio-claims-table">
            <TableHeader>
              <TableRow>
                <TableHead>Claim Date</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>XLM Claimed</TableHead>
                <TableHead>Claim-Time Value</TableHead>
                <TableHead>Current Value</TableHead>
                <TableHead>Gain / Loss</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.claims
                .slice()
                .reverse()
                .map((claim) => (
                  <TableRow key={claim.id}>
                    <TableCell className="text-zinc-600 dark:text-zinc-300">
                      {claim.dateLabel}
                    </TableCell>
                    <TableCell className="font-medium text-zinc-900 dark:text-white">
                      {claim.campaignName}
                    </TableCell>
                    <TableCell className="font-mono text-zinc-700 dark:text-zinc-300">
                      {claim.amountXlm.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      XLM
                    </TableCell>
                    <TableCell className="font-mono text-zinc-700 dark:text-zinc-300">
                      {formatPortfolioValue(claim.historicalValue, currency)}
                    </TableCell>
                    <TableCell className="font-mono text-zinc-700 dark:text-zinc-300">
                      {formatPortfolioValue(claim.currentValue, currency)}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`font-mono font-semibold ${
                          claim.gainLoss >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {claim.gainLoss >= 0 ? "+" : ""}
                        {formatPortfolioValue(claim.gainLoss, currency)} (
                        {claim.gainLossPercent >= 0 ? "+" : ""}
                        {claim.gainLossPercent.toFixed(2)}%)
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              {summary.claims.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-zinc-500">
                    Claim commissions to track their exchange-rate performance here.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default PortfolioPerformance;
