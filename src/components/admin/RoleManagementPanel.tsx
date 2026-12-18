import { useState } from "react";
import { ExternalLink, UserCog } from "lucide-react";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import {
  CONTRACT_ROLES,
  getRoleContractQuery,
  grantRoleContractCall,
  revokeRoleContractCall,
  type ContractRole,
  type WalletType,
} from "../../lib/stellar";
import { getStellarExpertUrl } from "../../lib/stellar/explorer";

const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;

interface RoleManagementPanelProps {
  admin: string;
  walletType: WalletType;
  /** Injectable for tests. */
  calls?: {
    grant: typeof grantRoleContractCall;
    revoke: typeof revokeRoleContractCall;
    getRole: typeof getRoleContractQuery;
  };
}

type Outcome = { ok: true; text: string; txHash?: string } | { ok: false; text: string };

/**
 * Grant, revoke and look up contract roles from the browser (#723), using
 * `grant_role`, `revoke_role` and `get_role` on the escrow contract.
 */
export function RoleManagementPanel({
  admin,
  walletType,
  calls = {
    grant: grantRoleContractCall,
    revoke: revokeRoleContractCall,
    getRole: getRoleContractQuery,
  },
}: RoleManagementPanelProps) {
  const [target, setTarget] = useState("");
  const [role, setRole] = useState<ContractRole>("Advertiser");
  const [busy, setBusy] = useState<"grant" | "revoke" | "lookup" | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [currentRole, setCurrentRole] = useState<string | null>(null);

  const address = target.trim();
  const validTarget = STELLAR_ACCOUNT.test(address);

  const run = async (kind: "grant" | "revoke" | "lookup") => {
    if (!validTarget) {
      setOutcome({ ok: false, text: "Enter a valid G… account address." });
      return;
    }
    setBusy(kind);
    setOutcome(null);
    try {
      if (kind === "lookup") {
        const found = await calls.getRole(address);
        setCurrentRole(found ?? "No role assigned");
        return;
      }
      const result =
        kind === "grant"
          ? await calls.grant(admin, address, role, walletType)
          : await calls.revoke(admin, address, walletType);
      setOutcome({
        ok: true,
        text:
          kind === "grant"
            ? `Granted ${role} to ${address.slice(0, 6)}…${address.slice(-4)}.`
            : `Revoked the role of ${address.slice(0, 6)}…${address.slice(-4)}.`,
        txHash: result.txHash,
      });
      setCurrentRole(null);
    } catch (err) {
      setOutcome({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="bg-slate-900/60 border-slate-800" data-testid="role-management-panel">
      <CardHeader>
        <CardTitle className="text-base font-bold text-white flex items-center gap-2">
          <UserCog className="w-5 h-5 text-indigo-400" />
          Role Management
        </CardTitle>
        <CardDescription className="text-xs text-slate-400">
          Grant or revoke on-chain roles with <code>grant_role</code> / <code>revoke_role</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <input
          aria-label="Account address"
          placeholder="G… account address"
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            setCurrentRole(null);
          }}
          className="w-full h-10 rounded-lg bg-slate-950 border border-slate-700 px-3 text-sm font-mono text-slate-100"
        />
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as ContractRole)}
            className="h-9 rounded-lg bg-slate-950 border border-slate-700 px-2 text-sm text-slate-100"
          >
            {CONTRACT_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            disabled={busy !== null}
            onClick={() => void run("grant")}
          >
            {busy === "grant" ? "Granting…" : "Grant role"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => void run("revoke")}
          >
            {busy === "revoke" ? "Revoking…" : "Revoke role"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy !== null}
            onClick={() => void run("lookup")}
          >
            {busy === "lookup" ? "Looking up…" : "Look up role"}
          </Button>
        </div>
        {currentRole && (
          <p data-testid="role-lookup-result" className="text-xs text-slate-300">
            Current on-chain role: <strong>{currentRole}</strong>
          </p>
        )}
        {outcome && (
          <p
            role={outcome.ok ? "status" : "alert"}
            className={`text-xs font-medium ${outcome.ok ? "text-emerald-400" : "text-rose-400"}`}
          >
            {outcome.text}{" "}
            {outcome.ok && outcome.txHash && (
              <a
                href={getStellarExpertUrl("tx", outcome.txHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline"
              >
                View on Stellar Expert <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
