import { Activity, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { STELLAR_CONFIG } from "../../../config/stellar";
import { useWeb3 } from "../../../hooks/useWeb3";
import { adminApi } from "../api/adminApi";
import { explorerContractUrl } from "../api/contractActions";
import { Address, BackendGate, Notice, SectionCard, StatTile } from "../components/AdminUi";
import { useAdminQuery } from "../hooks/useAdminQuery";
import type { AdminSectionProps } from "./types";

export function OverviewSection({ access }: AdminSectionProps) {
  const { isContractPaused } = useWeb3();
  const backendReady = Boolean(access.backend.session?.isAdmin);
  const overview = useAdminQuery(() => adminApi.overview(), backendReady);
  const o = overview.data;

  return (
    <div className="space-y-6">
      <SectionCard
        title="Protocol status"
        icon={Activity}
        description="Read live from the StormSale contract."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatTile
            label="Contract"
            value={isContractPaused ? "Paused" : "Operational"}
            tone={isContractPaused ? "bad" : "good"}
            hint={
              isContractPaused ? "State-changing calls are rejected" : "All operations accepted"
            }
          />
          <StatTile
            label="Network"
            value={STELLAR_CONFIG.network === "PUBLIC" ? "Mainnet" : "Testnet"}
          />
          <StatTile
            label="Your contract role"
            value={access.onChainRole ?? "—"}
            tone={access.isOnChainAdmin ? "good" : "warn"}
            hint={access.isBackendAdmin ? "Backend admin: yes" : "Backend admin: not verified"}
          />
        </div>
        {STELLAR_CONFIG.contractId && (
          <a
            href={explorerContractUrl(STELLAR_CONFIG.contractId)}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline dark:text-indigo-400"
          >
            Contract <Address value={STELLAR_CONFIG.contractId} />{" "}
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </SectionCard>

      <SectionCard
        title="Platform activity"
        requirement="backend"
        description="Off-chain records kept by the StormSale backend."
        actions={
          backendReady ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void overview.reload()}
              disabled={overview.isLoading}
            >
              <RefreshCw
                className={`mr-1.5 h-3.5 w-3.5 ${overview.isLoading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          ) : undefined
        }
      >
        <BackendGate access={access}>
          {overview.error && <Notice tone="error">{overview.error}</Notice>}
          {o && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile
                  label="Users"
                  value={o.counts.users}
                  hint={`+${o.counts.newUsers7d} in 7 days`}
                />
                <StatTile
                  label="Campaigns"
                  value={o.counts.campaigns}
                  hint={`${o.counts.organizations} organizations`}
                />
                <StatTile label="Linked passkeys" value={o.counts.activePasskeys} />
                <StatTile label="Active webhooks" value={o.counts.activeWebhooks} />
                <StatTile
                  label="Flagged affiliates"
                  value={o.counts.flaggedAffiliates}
                  tone={o.counts.flaggedAffiliates > 0 ? "warn" : "default"}
                  hint={`${o.counts.pausedAffiliates} paused`}
                />
                <StatTile
                  label="Failed deliveries (24h)"
                  value={o.counts.failedDeliveries24h}
                  tone={o.counts.failedDeliveries24h > 0 ? "warn" : "default"}
                />
                <StatTile
                  label="Backend → Soroban RPC"
                  value={
                    o.chain.rpcReachable === null
                      ? "Not set"
                      : o.chain.rpcReachable
                        ? "Reachable"
                        : "Down"
                  }
                  tone={
                    o.chain.rpcReachable === false ? "bad" : o.chain.rpcReachable ? "good" : "warn"
                  }
                />
                <StatTile
                  label="Passkey domain"
                  value={<span className="text-base">{o.auth.passkeyRpId || "—"}</span>}
                />
              </div>
              {o.chain.configured && o.chain.contractId !== STELLAR_CONFIG.contractId && (
                <Notice tone="error" title="Contract mismatch">
                  The backend verifies against <Address value={o.chain.contractId} />, but this app
                  uses <Address value={STELLAR_CONFIG.contractId} />. Campaign verification will
                  fail until they match.
                </Notice>
              )}
            </div>
          )}
        </BackendGate>
      </SectionCard>
    </div>
  );
}
