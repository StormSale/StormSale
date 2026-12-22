import { useState } from "react";
import { BadgeCheck, Search } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { getSaleContractQuery, type SaleContractData } from "../../../lib/stellar";
import { contractActions, type ContractActionResult } from "../api/contractActions";
import {
  Address,
  ChainGate,
  ConfirmActionDialog,
  Notice,
  SectionCard,
  TxResult,
  isStellarAccount,
} from "../components/AdminUi";
import type { AdminSectionProps } from "./types";

const xlm = (stroops?: bigint) =>
  stroops === undefined
    ? "—"
    : `${(Number(stroops) / 10_000_000).toLocaleString(undefined, { maximumFractionDigits: 7 })} XLM`;

export function SalesSection({ access, userAddress, signer }: AdminSectionProps) {
  const [campaignId, setCampaignId] = useState("");
  const [affiliate, setAffiliate] = useState("");
  const [sale, setSale] = useState<SaleContractData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<ContractActionResult | null>(null);

  const id = Number(campaignId);
  const account = affiliate.trim().toUpperCase();

  const lookup = async () => {
    setError(null);
    setSale(null);
    setResult(null);
    if (!Number.isInteger(id) || id <= 0)
      return setError("Enter a campaign id (a positive whole number).");
    if (!isStellarAccount(account)) return setError("Enter the affiliate's Stellar account (G…).");
    setLoading(true);
    try {
      const found = await getSaleContractQuery(id, account);
      if (!found) setError("No sale recorded for this affiliate on this campaign.");
      setSale(found);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lookup failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SectionCard
      title="Sale approvals"
      icon={BadgeCheck}
      requirement="on-chain"
      description="Commissions are claimable only after a sale is approved. Admins can approve when no auditor is available."
    >
      <ChainGate access={access}>
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-[140px_1fr_auto]">
            <input
              value={campaignId}
              onChange={(e) => setCampaignId(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="Campaign id"
              aria-label="Campaign id"
              inputMode="numeric"
              className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <input
              value={affiliate}
              onChange={(e) => setAffiliate(e.target.value)}
              placeholder="Affiliate address (G…)"
              aria-label="Affiliate address"
              spellCheck={false}
              className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <Button variant="outline" onClick={() => void lookup()} disabled={loading}>
              <Search className="mr-2 h-4 w-4" /> {loading ? "Loading…" : "Find sale"}
            </Button>
          </div>
          {error && <Notice tone="error">{error}</Notice>}

          {sale && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-zinc-500">Sales amount</dt>
                  <dd className="font-semibold text-zinc-900 dark:text-white">
                    {xlm(sale.amountStroops)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-zinc-500">Commission</dt>
                  <dd className="font-semibold text-zinc-900 dark:text-white">
                    {xlm(sale.commissionStroops)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-zinc-500">Status</dt>
                  <dd className="font-semibold text-zinc-900 dark:text-white">
                    {sale.claimed
                      ? "Claimed"
                      : sale.approvedByAuditor
                        ? "Approved"
                        : "Pending approval"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-zinc-500">Claimable from</dt>
                  <dd className="font-semibold text-zinc-900 dark:text-white">
                    {sale.unlockTimestamp
                      ? new Date(sale.unlockTimestamp * 1000).toLocaleString()
                      : "—"}
                  </dd>
                </div>
              </dl>
              <div className="mt-4">
                <Button
                  onClick={() => setConfirming(true)}
                  disabled={sale.claimed || sale.approvedByAuditor}
                >
                  <BadgeCheck className="mr-2 h-4 w-4" /> Approve sale
                </Button>
              </div>
            </div>
          )}
          {result && <TxResult result={result} />}
        </div>
      </ChainGate>

      <ConfirmActionDialog
        open={confirming}
        title="Approve this sale?"
        consequences={[
          <>
            Campaign #{id}, affiliate <Address value={account} />.
          </>,
          `The commission (${xlm(sale?.commissionStroops)}) becomes claimable once the clearing period ends.`,
          "The contract has no reject action. Only approve sales you have verified.",
        ]}
        confirmLabel="Approve sale"
        onCancel={() => setConfirming(false)}
        onConfirm={async (reason) => {
          const res = await contractActions.approveSale(
            userAddress,
            id,
            account,
            signer,
            reason || undefined,
          );
          setResult(res);
          setConfirming(false);
          setSale(await getSaleContractQuery(id, account).catch(() => sale));
        }}
      />
    </SectionCard>
  );
}
