import { RefreshCw, Webhook } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { adminApi } from "../api/adminApi";
import { Address, BackendGate, Notice, SectionCard } from "../components/AdminUi";
import { useAdminQuery } from "../hooks/useAdminQuery";
import type { AdminSectionProps } from "./types";

export function OperationsSection({ access }: AdminSectionProps) {
  const enabled = Boolean(access.backend.session?.isAdmin);
  const failures = useAdminQuery(() => adminApi.webhookFailures({ limit: 50 }), enabled);

  return (
    <SectionCard
      title="Webhook delivery failures"
      icon={Webhook}
      requirement="backend"
      description="Recent deliveries to advertiser endpoints that did not succeed (test deliveries excluded)."
      actions={
        enabled ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void failures.reload()}
            disabled={failures.isLoading}
          >
            <RefreshCw
              className={`mr-1.5 h-3.5 w-3.5 ${failures.isLoading ? "animate-spin" : ""}`}
            />{" "}
            Refresh
          </Button>
        ) : undefined
      }
    >
      <BackendGate access={access}>
        {failures.error && <Notice tone="error">{failures.error}</Notice>}
        {failures.data && failures.data.items.length === 0 && (
          <p className="py-6 text-center text-sm text-zinc-500">No failed deliveries.</p>
        )}
        {failures.data && failures.data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-zinc-500">
                <tr className="border-b border-slate-100 dark:border-zinc-800">
                  <th className="py-2 pr-3 font-medium">When</th>
                  <th className="py-2 pr-3 font-medium">Endpoint</th>
                  <th className="py-2 pr-3 font-medium">Event</th>
                  <th className="py-2 pr-3 font-medium">Result</th>
                  <th className="py-2 font-medium">Owner</th>
                </tr>
              </thead>
              <tbody>
                {failures.data.items.map((d) => (
                  <tr
                    key={d.id}
                    className="border-b border-slate-100 dark:border-zinc-800/60 last:border-0"
                  >
                    <td className="py-2.5 pr-3 whitespace-nowrap text-zinc-500">
                      {new Date(d.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-zinc-900 dark:text-white">
                        {d.webhook.name}
                      </div>
                      <div className="font-mono text-xs text-zinc-500">
                        {d.webhook.host}
                        {!d.webhook.isActive && " · disabled"}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs">{d.event}</td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-md bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                        {d.httpStatus === 0 ? "No response" : `HTTP ${d.httpStatus}`}
                      </span>
                    </td>
                    <td className="py-2.5 text-xs">
                      {d.webhook.ownerAddress ? (
                        <Address value={d.webhook.ownerAddress} />
                      ) : d.webhook.organizationId ? (
                        "Organization"
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </BackendGate>
    </SectionCard>
  );
}
