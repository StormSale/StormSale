import { useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gauge,
  ShieldCheck,
  TrendingDown,
} from "lucide-react";
import {
  buildClearingComplianceSummary,
  formatDurationHours,
  formatPromisedSla,
  generateDefaultClearingRecords,
  getClearingSettlementLog,
  type ClearingSettlementRecord,
  type ClearingStatus,
} from "../../lib/clearingCompliance";

export interface ClearingComplianceLogProps {
  /** Optional external dataset; defaults to the deterministic 1,000-settlement history. */
  records?: ClearingSettlementRecord[];
}

const statusStyles: Record<
  ClearingStatus,
  { label: string; badge: string; row: string }
> = {
  "on-time": {
    label: "On time",
    badge:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30",
    row: "",
  },
  delayed: {
    label: "SLA breached",
    badge:
      "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30",
    row: "bg-amber-50/60 dark:bg-amber-500/5",
  },
  critical: {
    label: "Critical delay",
    badge:
      "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30",
    row: "bg-rose-50/60 dark:bg-rose-500/5",
  },
};

const formatSignedHours = (hours: number, compact = false) => {
  const prefix = hours > 0 ? "+" : hours < 0 ? "−" : "";
  return `${prefix}${compact ? Math.abs(hours).toFixed(1) : formatDurationHours(Math.abs(hours))}${
    compact ? "h" : ""
  }`;
};

const formatTimestamp = (value: string | number) => {
  const timestamp = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(timestamp)) return "—";
  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

export const ClearingComplianceLog = ({ records }: ClearingComplianceLogProps) => {
  const [filter, setFilter] = useState<"all" | "delayed">("all");
  const dataset = useMemo(
    () => records ?? generateDefaultClearingRecords(),
    [records],
  );
  const summary = useMemo(() => buildClearingComplianceSummary(dataset), [dataset]);
  const log = useMemo(() => getClearingSettlementLog(dataset, 12), [dataset]);

  const visibleRows = useMemo(
    () =>
      filter === "delayed"
        ? summary.rows.filter((row) => row.slaBreached)
        : summary.rows,
    [filter, summary.rows],
  );

  const delayedRows = summary.rows.filter((row) => row.slaBreached);

  return (
    <div className="space-y-6" data-testid="clearing-compliance-log">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <span className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
            <Clock className="h-3 w-3" />
            Historical Clearing Compliance
          </span>
          <h2 className="text-3xl font-extrabold tracking-tight text-zinc-900 dark:text-white">
            Clearing Period SLA Compliance Log
          </h2>
          <p className="mt-2 max-w-3xl text-sm font-medium text-zinc-500 dark:text-zinc-400">
            Tracks each campaign&apos;s configured clearing window against actual payout settlement
            timestamps, flags merchants with SLA deviations, and reports platform-wide settlement
            velocity.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setFilter("all")}
            aria-pressed={filter === "all"}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              filter === "all"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
            }`}
          >
            All campaigns ({summary.rows.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter("delayed")}
            aria-pressed={filter === "delayed"}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              filter === "delayed"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
            }`}
          >
            SLA deviations ({summary.delayedCampaignCount})
          </button>
        </div>
      </div>

      {delayedRows.length > 0 && (
        <div
          role="alert"
          data-testid="sla-deviation-alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-bold">
              SLA deviation alert: {delayedRows.length}{" "}
              {delayedRows.length === 1 ? "campaign exceeded" : "campaigns exceeded"} its advertised
              clearing window
            </p>
            <p className="mt-0.5 text-amber-700/90 dark:text-amber-300/90">
              {delayedRows
                .map(
                  (row) =>
                    `${row.campaignName} (${row.delayedCount} late · max +${row.maxDeviationHours.toFixed(1)}h)`,
                )
                .join(" · ")}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="rounded-2xl border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/20 dark:bg-emerald-500/5">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                On-Time Settlement Score
              </span>
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p
              data-testid="platform-on-time-score"
              className="mt-2 text-3xl font-black text-emerald-700 dark:text-emerald-300"
            >
              {summary.onTimePercent.toFixed(1)}%
            </p>
            <p className="mt-1 text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
              Platform-wide 99.8% on-time settlement target · {summary.onTimeSettlements} of{" "}
              {summary.totalSettlements} settlements on time
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Avg Settlement Velocity
              </span>
              <Gauge className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <p
              data-testid="platform-avg-velocity"
              className="mt-2 text-3xl font-black text-zinc-900 dark:text-white"
            >
              {formatDurationHours(summary.averageSettlementVelocityHours)}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Average time from logged sale to settled payout across all clearing windows
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Delayed Campaigns
              </span>
              <TrendingDown className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            </div>
            <p className="mt-2 text-3xl font-black text-zinc-900 dark:text-white">
              {summary.delayedCampaignCount}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              {summary.delayedSettlements} late settlement
              {summary.delayedSettlements === 1 ? "" : "s"} flagged across{" "}
              {summary.rows.length} campaigns
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Avg SLA Deviation
              </span>
              <CheckCircle2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <p className="mt-2 text-3xl font-black text-zinc-900 dark:text-white">
              {formatSignedHours(summary.averageDeviationHours, true)}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Negative values settle ahead of the promised clearing SLA
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
        <CardHeader>
          <CardTitle className="text-lg">Campaign SLA Scorecard</CardTitle>
          <CardDescription>
            Promised Clearing SLA versus actual settlement time. Campaigns exceeding their SLA are
            highlighted with a warning icon.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0 pb-2">
          <Table data-testid="clearing-scorecard-table">
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Promised Clearing SLA</TableHead>
                <TableHead>Actual Settlement Time</TableHead>
                <TableHead>Deviation</TableHead>
                <TableHead>On-Time Rate</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map((row) => {
                const style = statusStyles[row.status];
                return (
                  <TableRow
                    key={row.campaignId}
                    data-testid={`clearing-row-${row.campaignId}`}
                    className={row.slaBreached ? statusStyles.delayed.row : undefined}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {row.slaBreached && (
                          <AlertTriangle
                            className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                            aria-label="Exceeded SLA"
                          />
                        )}
                        <div>
                          <div className="font-semibold text-zinc-900 dark:text-white">
                            {row.campaignName}
                          </div>
                          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            {row.merchant} · {row.settlementCount} settlements
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="font-semibold text-zinc-800 dark:text-zinc-200">
                      {formatPromisedSla(row.promisedClearingHours)}
                      <span className="ml-1 text-[10px] font-normal text-zinc-400">
                        ({row.promisedClearingHours}h)
                      </span>
                    </TableCell>
                    <TableCell className="font-semibold text-zinc-800 dark:text-zinc-200">
                      {formatDurationHours(row.averageActualHours)}
                      <span className="ml-1 text-[10px] font-normal text-zinc-400">
                        avg
                      </span>
                    </TableCell>
                    <TableCell>
                      <span
                        className={`font-semibold ${
                          row.averageDeviationHours > 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }`}
                      >
                        {formatSignedHours(row.averageDeviationHours, true)}
                      </span>
                      {row.delayedCount > 0 && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400">
                          {row.delayedCount} late · max +{row.maxDeviationHours.toFixed(1)}h
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="font-semibold text-zinc-800 dark:text-zinc-200">
                      {row.onTimeRate.toFixed(1)}%
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${style.badge}`}
                      >
                        {row.slaBreached ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : (
                          <CheckCircle2 className="h-3 w-3" />
                        )}
                        {row.slaBreached ? style.label : "On time"}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
              {visibleRows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-zinc-500">
                    No campaigns match this filter.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="rounded-2xl border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/50">
        <CardHeader>
          <CardTitle className="text-lg">Historical Clearing Period Log</CardTitle>
          <CardDescription>
            Most recent payout settlements with their actual settlement times and SLA deviation.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0 pb-2">
          <Table data-testid="clearing-history-table">
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Sale Date</TableHead>
                <TableHead>Settlement Date</TableHead>
                <TableHead>Promised SLA</TableHead>
                <TableHead>Actual Settlement Time</TableHead>
                <TableHead>Deviation</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.map(({ record, onTime, status, actualHours, deviationHours }) => (
                <TableRow key={record.id} className={!onTime ? statusStyles.delayed.row : undefined}>
                  <TableCell>
                    <div className="flex items-center gap-2 font-medium text-zinc-900 dark:text-white">
                      {!onTime && (
                        <AlertTriangle
                          className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-label="Exceeded SLA"
                        />
                      )}
                      {record.campaignName}
                    </div>
                  </TableCell>
                  <TableCell className="text-zinc-600 dark:text-zinc-300">
                    {formatTimestamp(record.saleAt)}
                  </TableCell>
                  <TableCell className="text-zinc-600 dark:text-zinc-300">
                    {formatTimestamp(record.settledAt)}
                  </TableCell>
                  <TableCell className="text-zinc-600 dark:text-zinc-300">
                    {formatPromisedSla(record.promisedClearingHours)}
                  </TableCell>
                  <TableCell className="text-zinc-600 dark:text-zinc-300">
                    {formatDurationHours(actualHours)}
                  </TableCell>
                  <TableCell
                    className={
                      deviationHours > 0
                        ? "font-semibold text-rose-600 dark:text-rose-400"
                        : "font-semibold text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {formatSignedHours(deviationHours, true)}
                  </TableCell>
                  <TableCell>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${statusStyles[status].badge}`}
                    >
                      {onTime ? "On time" : "Delayed"}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default ClearingComplianceLog;
