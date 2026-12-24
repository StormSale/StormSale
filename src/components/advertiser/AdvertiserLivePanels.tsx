import { useState } from "react";
import { CheckCircle2, Copy, ExternalLink, ShieldAlert } from "lucide-react";
import {
  campaignShareLink,
  explorerTxUrl,
  isStellarTxHash,
  type FundingBreakdown,
  type OnChainRole,
} from "../../lib/advertiserLive";
import type { LiveStatus } from "../../hooks/useAdvertiserLive";

const formatXlm = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 7 });

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shown before the form when the wallet lacks the on-chain `Advertiser` (or
 * `Admin`) role that `create_campaign` requires (#694).
 */
export function AdvertiserRoleBanner({
  address,
  status,
  role,
  error,
  onRetry,
}: {
  address: string;
  status: LiveStatus;
  role: OnChainRole | null;
  error?: string;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (status === "error") {
    return (
      <div
        role="status"
        data-testid="advertiser-role-unverified"
        className="p-4 mb-6 rounded-2xl border border-slate-300 dark:border-zinc-700 text-xs flex items-center justify-between gap-3"
      >
        <span>Couldn't verify your on-chain Advertiser role: {error}</span>
        <button type="button" onClick={onRetry} className="underline font-semibold shrink-0">
          Retry
        </button>
      </div>
    );
  }
  if (status !== "ready" || !role || role === "Advertiser" || role === "Admin") return null;

  return (
    <div
      role="alert"
      data-testid="advertiser-role-banner"
      className="p-4 mb-6 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-start gap-3"
    >
      <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
      <div className="text-xs space-y-2 min-w-0">
        <div className="font-bold">Advertiser role required</div>
        <p>
          The StormSale contract only lets accounts with the <strong>Advertiser</strong> or{" "}
          <strong>Admin</strong> role create campaigns. This account's on-chain role is{" "}
          <strong>{role}</strong>, so signing <code>create_campaign</code> would fail. Send this
          address to a StormSale admin to request activation:
        </p>
        <div className="flex items-center gap-2">
          <code className="font-mono break-all" data-testid="advertiser-role-address">
            {address}
          </code>
          <button
            type="button"
            onClick={async () => setCopied(await copyText(address))}
            aria-label="Copy account address"
            className="shrink-0 inline-flex items-center gap-1 underline font-semibold"
          >
            <Copy className="w-3 h-3" />
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** `Budget + Estimated Fee = Total` from the live create_campaign dry run (#697). */
export function FundingBreakdownPanel({
  asset,
  status,
  breakdown,
  error,
}: {
  asset: string;
  status: LiveStatus;
  breakdown: FundingBreakdown | null;
  error?: string;
}) {
  if (status === "idle") return null;
  return (
    <div
      data-testid="funding-breakdown"
      className="p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 text-xs space-y-1"
    >
      <div className="font-bold">Pre-flight estimate (Soroban simulation)</div>
      {status === "loading" && <p>Simulating create_campaign…</p>}
      {status === "error" && (
        <p data-testid="funding-breakdown-error">Fee estimate unavailable: {error}</p>
      )}
      {status === "ready" && breakdown && (
        <>
          <p data-testid="funding-breakdown-sum" className="font-mono">
            {formatXlm(breakdown.budgetXlm)} {asset} budget + {formatXlm(breakdown.feeXlm)} XLM
            estimated fee
            {asset === "XLM" ? ` = ${formatXlm(breakdown.totalXlm)} XLM total` : ""}
          </p>
          {!breakdown.sufficient && (
            <p role="alert" data-testid="funding-breakdown-shortfall" className="text-red-600">
              Spendable XLM is {formatXlm(breakdown.shortfallXlm)} XLM short of this total after the
              minimum reserve. Top up before signing.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Persistent receipt for a campaign just created on-chain (#698). */
export function CampaignReceiptCard({
  campaignId,
  txHash,
  advertiser,
  asset,
  onDismiss,
}: {
  campaignId: number | null;
  txHash?: string | null;
  advertiser: string | null | undefined;
  asset: string;
  onDismiss?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const link = campaignId !== null ? campaignShareLink(campaignId, advertiser) : null;
  const hasRealHash = isStellarTxHash(txHash);

  return (
    <div
      data-testid="campaign-receipt"
      className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-start justify-between gap-3"
    >
      <div className="flex items-start gap-3 min-w-0">
        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
        <div className="text-xs space-y-1.5 min-w-0">
          <h5 className="font-bold text-sm">
            {campaignId !== null
              ? `Campaign #${campaignId} Successfully Initialized`
              : "Campaign Successfully Initialized"}
          </h5>
          <p>On-chain escrow is funded on Stellar in {asset}.</p>
          {hasRealHash ? (
            <a
              href={explorerTxUrl(txHash)}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="campaign-receipt-tx"
              className="inline-flex items-center gap-1 font-mono underline break-all"
            >
              View transaction on Stellar Expert <ExternalLink className="w-3 h-3" />
            </a>
          ) : (
            <p data-testid="campaign-receipt-no-tx">
              No Stellar transaction hash was returned for this campaign.
            </p>
          )}
          {link ? (
            <div className="flex items-center gap-2">
              <code className="font-mono break-all" data-testid="campaign-receipt-link">
                {link}
              </code>
              <button
                type="button"
                onClick={async () => setCopied(await copyText(link))}
                className="shrink-0 inline-flex items-center gap-1 underline font-semibold"
              >
                <Copy className="w-3 h-3" />
                {copied ? "Copied" : "Copy Campaign Link"}
              </button>
            </div>
          ) : (
            <p data-testid="campaign-receipt-no-id">
              The contract did not report the campaign id, so no share link can be built yet. Check
              the transaction above instead of creating the campaign again.
            </p>
          )}
        </div>
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="text-xs underline shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}
