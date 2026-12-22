import { useState } from "react";
import { PauseOctagon, Play, ShieldCheck, ShieldAlert } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { useWeb3 } from "../../../hooks/useWeb3";
import { contractActions, type ContractActionResult } from "../api/contractActions";
import { ChainGate, ConfirmActionDialog, SectionCard, TxResult } from "../components/AdminUi";
import type { AdminSectionProps } from "./types";

/** Verified against the contract: every entry point that calls require_not_paused. */
const BLOCKED_WHEN_PAUSED = [
  "Creating campaigns and adding campaign operators",
  "Topping up campaign budgets",
  "Logging sales",
  "Auditing (approving) sales",
  "Affiliates claiming payouts",
  "Executing commission splits",
];

export function ProtocolSection({ access, userAddress, signer }: AdminSectionProps) {
  const { isContractPaused, refreshContractPaused } = useWeb3();
  const [dialog, setDialog] = useState<"pause" | "resume" | null>(null);
  const [result, setResult] = useState<ContractActionResult | null>(null);

  const execute = async (paused: boolean, reason: string) => {
    const res = await contractActions.setPaused(userAddress, paused, signer, reason || undefined);
    setResult(res);
    setDialog(null);
    await refreshContractPaused();
  };

  return (
    <div className="space-y-6">
      <SectionCard
        title="Emergency pause"
        icon={isContractPaused ? ShieldAlert : ShieldCheck}
        requirement="on-chain"
        tone={isContractPaused ? "danger" : "default"}
        description="One switch for the whole contract. There are no per-feature switches on-chain."
      >
        <ChainGate access={access}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div
                className={`text-lg font-black ${isContractPaused ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}
              >
                {isContractPaused ? "Contract is paused" : "Contract is operational"}
              </div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {isContractPaused
                  ? "State-changing calls are being rejected. Advertisers can still refund escrow."
                  : "Pause immediately if you suspect an exploit or a compromised key."}
              </p>
            </div>
            {isContractPaused ? (
              <Button
                className="bg-emerald-600 hover:bg-emerald-500 text-white"
                onClick={() => setDialog("resume")}
              >
                <Play className="mr-2 h-4 w-4" /> Resume contract
              </Button>
            ) : (
              <Button variant="destructive" onClick={() => setDialog("pause")}>
                <PauseOctagon className="mr-2 h-4 w-4" /> Pause contract
              </Button>
            )}
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Blocked while paused
              </div>
              <ul className="mt-2 space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
                {BLOCKED_WHEN_PAUSED.map((item) => (
                  <li key={item}>• {item}</li>
                ))}
              </ul>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Still available
              </div>
              <ul className="mt-2 space-y-1 text-sm text-zinc-700 dark:text-zinc-300">
                <li>• Advertisers refunding remaining escrow</li>
                <li>• All reads (campaigns, sales, roles)</li>
                <li>• Admin role management and pause/resume</li>
              </ul>
            </div>
          </div>

          {result && (
            <div className="mt-4">
              <TxResult result={result} />
            </div>
          )}
        </ChainGate>
      </SectionCard>

      <ConfirmActionDialog
        open={dialog === "pause"}
        danger
        title="Pause the StormSale contract?"
        consequences={[
          ...BLOCKED_WHEN_PAUSED.map((b) => `${b} will be rejected.`),
          "Signed with your passkey and recorded on-chain.",
        ]}
        confirmPhrase="PAUSE"
        confirmLabel="Pause contract"
        onCancel={() => setDialog(null)}
        onConfirm={(reason) => execute(true, reason)}
      />
      <ConfirmActionDialog
        open={dialog === "resume"}
        title="Resume the StormSale contract?"
        consequences={[
          "All operations are accepted again.",
          "Make sure the incident that caused the pause is resolved.",
        ]}
        confirmLabel="Resume contract"
        onCancel={() => setDialog(null)}
        onConfirm={(reason) => execute(false, reason)}
      />
    </div>
  );
}
