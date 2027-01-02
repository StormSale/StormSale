import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { isAccountFundedOnHorizon } from "../../../lib/stellar";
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

export function OwnershipSection({ access, userAddress, signer }: AdminSectionProps) {
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<ContractActionResult | null>(null);

  const address = next.trim().toUpperCase();

  const review = async () => {
    setError(null);
    if (!isStellarAccount(address)) return setError("Enter the new admin's Stellar account (G…).");
    if (address !== repeat.trim().toUpperCase()) return setError("The two addresses do not match.");
    if (address === userAddress) return setError("That is already your account.");
    setChecking(true);
    try {
      if (!(await isAccountFundedOnHorizon(address))) {
        return setError(
          "That account does not exist on the network yet. Fund it before transferring ownership.",
        );
      }
      setConfirming(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <SectionCard
      title="Transfer contract ownership"
      icon={KeyRound}
      tone="danger"
      requirement="on-chain"
      description="Hands the contract's owner seat to another account. Only the current owner can do this."
    >
      <ChainGate access={access}>
        <div className="space-y-4">
          <Notice tone="warn" title="This cannot be undone from here">
            The transfer takes effect immediately and has no acceptance step. You lose the Admin
            role, and only the new owner can transfer it again. Use an account you control, ideally
            a multisig or hardware wallet, and test it first.
          </Notice>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="New owner address (G…)"
              aria-label="New owner address"
              spellCheck={false}
              className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            <input
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              placeholder="Repeat new owner address"
              aria-label="Repeat new owner address"
              spellCheck={false}
              className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <Button variant="destructive" onClick={() => void review()} disabled={checking}>
            {checking ? "Checking account…" : "Review transfer"}
          </Button>
          {result && <TxResult result={result} />}
        </div>
      </ChainGate>

      <ConfirmActionDialog
        open={confirming}
        danger
        title="Transfer contract ownership?"
        consequences={[
          <>
            New owner: <Address value={address} />
          </>,
          "You immediately lose the Admin role and every contract control on this page.",
          "If this account is wrong or lost, the contract has no owner who can recover it.",
        ]}
        confirmPhrase={address.slice(-6)}
        confirmLabel="Transfer ownership"
        onCancel={() => setConfirming(false)}
        onConfirm={async (reason) => {
          const res = await contractActions.transferAdmin(
            userAddress,
            address,
            signer,
            reason || undefined,
          );
          setResult(res);
          setConfirming(false);
          await access.refreshRole();
        }}
      />
    </SectionCard>
  );
}
