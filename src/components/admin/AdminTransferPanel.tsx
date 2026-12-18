import { useState } from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import { Button } from "../ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import {
  getRoleContractQuery,
  isAccountFundedOnHorizon,
  transferAdminContractCall,
  type WalletType,
} from "../../lib/stellar";
import { getStellarExpertUrl } from "../../lib/stellar/explorer";

const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;

interface AdminTransferPanelProps {
  admin: string;
  walletType: WalletType;
  /** Injectable for tests. */
  calls?: {
    transfer: typeof transferAdminContractCall;
    isFunded: typeof isAccountFundedOnHorizon;
    getRole: typeof getRoleContractQuery;
  };
}

/** Why the transfer cannot be submitted yet, or null when it can. */
export function adminTransferError(admin: string, first: string, second: string): string | null {
  const a = first.trim();
  const b = second.trim();
  if (!STELLAR_ACCOUNT.test(a)) return "Enter the new admin's G… address.";
  if (a !== b) return "The two addresses do not match.";
  if (a === admin.trim()) return "The new admin must be a different account.";
  return null;
}

/**
 * Rotates contract ownership with `transfer_admin` (#725). The new address
 * must be typed twice and must exist (be funded) on Horizon. After the
 * transfer both addresses' roles are read back with `get_role`.
 */
export function AdminTransferPanel({
  admin,
  walletType,
  calls = {
    transfer: transferAdminContractCall,
    isFunded: isAccountFundedOnHorizon,
    getRole: getRoleContractQuery,
  },
}: AdminTransferPanelProps) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ txHash: string; roles: string } | null>(null);

  const inputError = adminTransferError(admin, first, second);

  const submit = async () => {
    if (inputError) {
      setError(inputError);
      return;
    }
    const newAdmin = first.trim();
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      if (!(await calls.isFunded(newAdmin))) {
        setError("That account does not exist on Horizon yet. Fund it before transferring.");
        return;
      }
      const result = await calls.transfer(admin, newAdmin, walletType);
      const [oldRole, newRole] = await Promise.all([
        calls.getRole(admin).catch(() => null),
        calls.getRole(newAdmin).catch(() => null),
      ]);
      setDone({
        txHash: result.txHash,
        roles: `Previous admin: ${oldRole ?? "unknown"} · New admin: ${newRole ?? "unknown"}`,
      });
      setFirst("");
      setSecond("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="bg-slate-900/60 border-slate-800" data-testid="admin-transfer-panel">
      <CardHeader>
        <CardTitle className="text-base font-bold text-white flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-amber-400" />
          Transfer Contract Admin
        </CardTitle>
        <CardDescription className="text-xs text-slate-400">
          Rotates ownership with <code>transfer_admin</code>. This wallet loses admin rights.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <input
          aria-label="New admin address"
          placeholder="New admin G… address"
          value={first}
          onChange={(e) => setFirst(e.target.value)}
          className="w-full h-10 rounded-lg bg-slate-950 border border-slate-700 px-3 text-sm font-mono text-slate-100"
        />
        <input
          aria-label="Confirm new admin address"
          placeholder="Type the address again"
          value={second}
          onChange={(e) => setSecond(e.target.value)}
          onPaste={(e) => e.preventDefault()}
          className="w-full h-10 rounded-lg bg-slate-950 border border-slate-700 px-3 text-sm font-mono text-slate-100"
        />
        {error && (
          <p role="alert" className="text-xs font-medium text-rose-400">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-xs font-medium text-emerald-400">
            Admin transferred. {done.roles}{" "}
            <a
              href={getStellarExpertUrl("tx", done.txHash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline"
            >
              View on Stellar Expert <ExternalLink className="w-3 h-3" />
            </a>
          </p>
        )}
        <Button
          type="button"
          variant="destructive"
          disabled={busy || inputError !== null}
          onClick={() => void submit()}
        >
          {busy ? "Transferring…" : "Transfer admin"}
        </Button>
      </CardContent>
    </Card>
  );
}
