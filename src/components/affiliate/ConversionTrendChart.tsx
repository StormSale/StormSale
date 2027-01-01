import { useId } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import type { ConversionSeriesPoint } from "../../lib/conversionAnalytics";

export type ConversionChartState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; series: ConversionSeriesPoint[] };

interface ConversionTrendChartProps {
  state: ConversionChartState;
  onRetry: () => void;
}

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/**
 * Daily conversions for the connected affiliate, from `/api/conversions` (#720).
 * Bars are drawn only from backend records; with none, an empty state says so.
 */
export function ConversionTrendChart({ state, onRetry }: ConversionTrendChartProps) {
  const titleId = useId();
  const total = state.status === "ready" ? state.series.reduce((n, p) => n + p.conversions, 0) : 0;
  const max = state.status === "ready" ? Math.max(1, ...state.series.map((p) => p.conversions)) : 1;

  return (
    <Card
      data-testid="conversion-trend-chart"
      aria-labelledby={titleId}
      className="bg-white dark:bg-zinc-900/80 shadow-sm border border-slate-200 dark:border-zinc-800 rounded-2xl"
    >
      <CardHeader className="pb-2">
        <CardTitle id={titleId} className="text-base font-bold flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-indigo-500" />
          Conversions (last 14 days)
        </CardTitle>
      </CardHeader>
      <CardContent>
        {state.status === "loading" && (
          <p role="status" className="text-sm text-zinc-500 py-8 text-center">
            Loading live conversions…
          </p>
        )}

        {state.status === "error" && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4 text-sm text-red-700 dark:text-red-300"
          >
            <span>Live conversions could not be loaded: {state.message}</span>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              Retry
            </Button>
          </div>
        )}

        {state.status === "ready" && total === 0 && (
          <p className="text-sm text-zinc-500 py-8 text-center">No conversions recorded yet</p>
        )}

        {state.status === "ready" && total > 0 && (
          <>
            <p className="sr-only">
              {total} conversion{total === 1 ? "" : "s"} in the last {state.series.length} days.
            </p>
            <ol className="flex items-end gap-1 h-32" aria-label="Conversions per day">
              {state.series.map((point) => (
                <li
                  key={point.date}
                  className="flex-1 flex flex-col items-center justify-end h-full"
                  title={`${formatDay(point.date)}: ${point.conversions} conversion${
                    point.conversions === 1 ? "" : "s"
                  }`}
                >
                  <span className="sr-only">
                    {formatDay(point.date)}: {point.conversions}
                  </span>
                  <span
                    data-testid={`conversion-bar-${point.date}`}
                    data-count={point.conversions}
                    className="w-full rounded-t bg-indigo-500/80"
                    style={{ height: `${(point.conversions / max) * 100}%` }}
                  />
                </li>
              ))}
            </ol>
            <div className="mt-2 flex justify-between text-[11px] text-zinc-400">
              <span>{formatDay(state.series[0].date)}</span>
              <span>{formatDay(state.series[state.series.length - 1].date)}</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
