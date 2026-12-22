import { useState } from "react";
import { Search, UserCog } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { CONTRACT_ROLES, getRoleContractQuery, type ContractRole } from "../../../lib/stellar";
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

const ROLE_HELP: Record<ContractRole, string> = {
  Admin: "Full protocol control: pause, roles, sale audits. Grant sparingly.",
  Advertiser: "Can create campaigns, fund escrow and log sales.",
  Auditor: "Can approve logged sales so commissions become claimable.",
  Affiliate: "Default role. Earns commissions; no special powers.",
};

export function RolesSection({ access, userAddress, signer }: AdminSectionProps) {
  const [target, setTarget] = useState("");
  const [role, setRole] = useState<ContractRole>("Advertiser");
  const [currentRole, setCurrentRole] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [dialog, setDialog] = useState<"grant" | "revoke" | null>(null);
  const [result, setResult] = useState<ContractActionResult | null>(null);

  const address = target.trim().toUpperCase();
  const valid = isStellarAccount(address);
  const isSelf = address === userAddress;

  const lookup = async () => {
    setLookupError(null);
    setCurrentRole(null);
    if (!valid) {
      setLookupError("Enter a valid Stellar account (G…).");
      return;
    }
    setLooking(true);
    try {
      setCurrentRole((await getRoleContractQuery(address)) ?? "Affiliate");
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Lookup failed.");
    } finally {
      setLooking(false);
    }
  };

  const afterChange = async (res: ContractActionResult) => {
    setResult(res);
    setDialog(null);
    setCurrentRole((await getRoleContractQuery(address).catch(() => null)) ?? null);
  };

  return (
    <SectionCard
      title="Roles"
      icon={UserCog}
      requirement="on-chain"
      description="Every account holds exactly one contract role. Granting a role replaces the current one."
    >
      <ChainGate access={access}>
        <div className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setCurrentRole(null);
                setResult(null);
              }}
              placeholder="Account address (G…)"
              aria-label="Account address"
              spellCheck={false}
              className="flex-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <Button variant="outline" onClick={() => void lookup()} disabled={looking}>
              <Search className="mr-2 h-4 w-4" /> {looking ? "Looking up…" : "Look up"}
            </Button>
          </div>
          {lookupError && <Notice tone="error">{lookupError}</Notice>}

          {currentRole && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 p-4 space-y-4">
              <div className="text-sm text-zinc-600 dark:text-zinc-300">
                <Address value={address} /> currently holds{" "}
                <strong className="text-zinc-900 dark:text-white">{currentRole}</strong>
                {isSelf && " (this is you)"}
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {CONTRACT_ROLES.map((r) => (
                  <label
                    key={r}
                    className={`cursor-pointer rounded-lg border p-3 text-sm ${
                      role === r
                        ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30"
                        : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value={r}
                      checked={role === r}
                      onChange={() => setRole(r)}
                      className="sr-only"
                    />
                    <div className="font-semibold text-zinc-900 dark:text-white">{r}</div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">{ROLE_HELP[r]}</div>
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => setDialog("grant")}
                  disabled={role === currentRole || isSelf}
                >
                  Grant {role}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setDialog("revoke")}
                  disabled={currentRole === "Affiliate" || isSelf}
                  className="text-rose-600 dark:text-rose-400"
                >
                  Revoke to Affiliate
                </Button>
              </div>
              {isSelf && (
                <p className="text-xs text-zinc-500">
                  The contract does not let an admin change their own role. Use Ownership to hand
                  over admin rights.
                </p>
              )}
            </div>
          )}

          {result && <TxResult result={result} />}
        </div>
      </ChainGate>

      <ConfirmActionDialog
        open={dialog === "grant"}
        danger={role === "Admin"}
        title={`Grant ${role} to this account?`}
        consequences={[
          <>
            <Address value={address} /> changes from {currentRole} to <strong>{role}</strong>.
          </>,
          ROLE_HELP[role],
          ...(role === "Admin"
            ? ["They will be able to pause the contract and change anyone's role, including yours."]
            : []),
        ]}
        confirmPhrase={role === "Admin" ? "GRANT ADMIN" : undefined}
        confirmLabel={`Grant ${role}`}
        onCancel={() => setDialog(null)}
        onConfirm={async (reason) =>
          afterChange(
            await contractActions.grantRole(
              userAddress,
              address,
              role,
              signer,
              reason || undefined,
            ),
          )
        }
      />
      <ConfirmActionDialog
        open={dialog === "revoke"}
        danger
        title="Revoke this account's role?"
        consequences={[
          <>
            <Address value={address} /> loses {currentRole} and returns to Affiliate.
          </>,
        ]}
        confirmLabel="Revoke role"
        onCancel={() => setDialog(null)}
        onConfirm={async (reason) =>
          afterChange(
            await contractActions.revokeRole(userAddress, address, signer, reason || undefined),
          )
        }
      />
    </SectionCard>
  );
}
