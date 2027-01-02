import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpFromLine,
  History,
  Wallet,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Notice } from "../admin/components/AdminUi";
import { useBackendSession } from "../../hooks/useBackendSession";
import { isBackendConfigured } from "../../lib/backendSession";
import { fetchPaymentsConfig, type PaymentsConfig } from "../../lib/paymentsApi";
import { useAccountSigner } from "./useAccountSigner";
import { AnchorRamp } from "./sections/AnchorRamp";
import { CardTopUp } from "./sections/CardTopUp";
import { FundsHistory } from "./sections/FundsHistory";
import { Swap } from "./sections/Swap";

type Tab = "add" | "cashout" | "swap" | "history";

const TABS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "add", label: "Add funds", icon: ArrowDownToLine },
  { id: "cashout", label: "Cash out", icon: ArrowUpFromLine },
  { id: "swap", label: "Swap", icon: ArrowLeftRight },
  { id: "history", label: "History", icon: History },
];

/** Reads and removes ?checkout_id= (Polar's return redirect). */
function takeCheckoutReturn(): boolean {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("checkout_id")) return false;
  url.searchParams.delete("checkout_id");
  window.history.replaceState({}, "", url.toString());
  return true;
}

export function FundsPage({ onBack }: { onBack?: () => void }) {
  const { address, sign } = useAccountSigner();
  const backend = useBackendSession(address);
  const [returnedFromCheckout] = useState(takeCheckoutReturn);
  const [tab, setTab] = useState<Tab>(returnedFromCheckout ? "history" : "add");
  const [config, setConfig] = useState<PaymentsConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  useEffect(() => {
    if (!isBackendConfigured()) return;
    fetchPaymentsConfig()
      .then(setConfig)
      .catch((err) => setConfigError(err instanceof Error ? err.message : "Payments unavailable"));
  }, []);

  if (!address) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <Notice tone="info">Sign in to manage funds.</Notice>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-8" data-testid="funds-page">
      <header className="flex items-center gap-3">
        {onBack && (
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        )}
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50">
          <Wallet className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-xl font-black text-zinc-900 dark:text-white">Funds</h1>
          <p className="text-sm text-zinc-500">
            Add money, cash out and swap — all signed by your own account key.
          </p>
        </div>
      </header>

      {returnedFromCheckout && (
        <Notice tone="success" title="Card payment submitted">
          Your purchase will appear below as soon as the payment clears.
        </Notice>
      )}
      {!sign && (
        <Notice tone="warn">
          This session cannot sign transactions (demo or read-only). Sign in with your passkey or
          recovery passphrase to move real funds.
        </Notice>
      )}

      <nav role="tablist" aria-label="Funds" className="flex flex-wrap gap-2">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold ${
              tab === id
                ? "border-indigo-500 bg-indigo-600 text-white"
                : "border-slate-200 text-zinc-700 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </nav>

      <div role="tabpanel" className="space-y-5">
        {tab === "add" && (
          <>
            {isBackendConfigured() ? (
              configError ? (
                <Notice tone="warn">Card payments are unavailable: {configError}</Notice>
              ) : (
                <CardTopUp address={address} config={config} />
              )
            ) : (
              <Notice tone="info">Card payments need the StormSale backend (VITE_API_URL).</Notice>
            )}
            <AnchorRamp kind="deposit" address={address} sign={sign} />
          </>
        )}
        {tab === "cashout" && <AnchorRamp kind="withdrawal" address={address} sign={sign} />}
        {tab === "swap" && <Swap address={address} sign={sign} />}
        {tab === "history" &&
          (isBackendConfigured() ? (
            <FundsHistory
              address={address}
              sign={sign}
              config={config}
              hasSession={!!backend.session}
              onSignIn={() => void backend.signIn()}
            />
          ) : (
            <Notice tone="info">History needs the StormSale backend (VITE_API_URL).</Notice>
          ))}
      </div>
    </div>
  );
}
