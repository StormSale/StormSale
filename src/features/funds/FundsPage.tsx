import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpFromLine,
  History,
  ShieldCheck,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Notice } from "../admin/components/AdminUi";
import { useBackendSession } from "../../hooks/useBackendSession";
import { isBackendConfigured } from "../../lib/backendSession";
import { fetchPaymentsConfig, type PaymentsConfig } from "../../lib/paymentsApi";
import { useAccountSigner } from "./useAccountSigner";
import { BalancePlate } from "./BalancePlate";
import { subscribeFundsTab, takeRequestedFundsTab, type FundsTab } from "./plateTheme";
import { cn } from "../../lib/utils";
import { AnchorRamp } from "./sections/AnchorRamp";
import { CardTopUp } from "./sections/CardTopUp";
import { FundsHistory } from "./sections/FundsHistory";
import { Swap } from "./sections/Swap";

type Tab = FundsTab;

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
  const [tab, setTab] = useState<Tab>(() =>
    returnedFromCheckout ? "history" : (takeRequestedFundsTab() ?? "add"),
  );
  const [config, setConfig] = useState<PaymentsConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  // The card on this page can request a tab while Funds is already mounted.
  useEffect(() => subscribeFundsTab(setTab), []);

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
    <div className="relative min-h-screen overflow-hidden bg-slate-50 dark:bg-zinc-950">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[48rem] -translate-x-1/2 rounded-full bg-gradient-to-r from-indigo-500/20 via-fuchsia-500/10 to-emerald-500/20 blur-3xl" />
      <div className="relative mx-auto max-w-5xl space-y-6 p-4 sm:p-8" data-testid="funds-page">
        <header className="flex items-center gap-3">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label="Back"
              className="rounded-xl"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
          )}
          <div className="flex-1">
            <h1 className="text-2xl font-black tracking-tight text-zinc-900 dark:text-white sm:text-3xl">
              Funds
            </h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Add money, send, cash out and swap.
            </p>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300 sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5" /> Signed by your own key
          </span>
        </header>

        <div className="grid gap-6 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start">
          <aside className="lg:sticky lg:top-6">
            <BalancePlate compact />
          </aside>

          <div className="min-w-0 space-y-5">
            {returnedFromCheckout && (
              <Notice tone="success" title="Card payment submitted">
                Your purchase will appear below as soon as the payment clears.
              </Notice>
            )}
            {!sign && (
              <Notice tone="warn">
                This session cannot sign transactions (demo or read-only). Sign in with your passkey
                or recovery passphrase to move real funds.
              </Notice>
            )}

            <nav
              role="tablist"
              aria-label="Funds"
              className="grid grid-cols-4 gap-1 rounded-2xl border border-slate-200/80 bg-white/70 p-1 shadow-sm backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-900/60"
            >
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={cn(
                    "relative inline-flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors",
                    tab === id
                      ? "text-white"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white",
                  )}
                >
                  {tab === id && (
                    <motion.span
                      layoutId="funds-tab-pill"
                      className="absolute inset-0 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 shadow-md shadow-indigo-500/25"
                      transition={{ type: "spring", stiffness: 400, damping: 34 }}
                    />
                  )}
                  <Icon className="relative h-4 w-4" />
                  <span className="relative hidden sm:inline">{label}</span>
                  <span className="sr-only sm:hidden">{label}</span>
                </button>
              ))}
            </nav>

            <motion.div
              key={tab}
              role="tabpanel"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {tab === "add" && (
                <>
                  {isBackendConfigured() ? (
                    configError ? (
                      <Notice tone="warn">Card payments are unavailable: {configError}</Notice>
                    ) : (
                      <CardTopUp address={address} config={config} />
                    )
                  ) : (
                    <Notice tone="info">
                      Card payments need the StormSale backend (VITE_API_URL).
                    </Notice>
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
            </motion.div>
          </div>
        </div>
      </div>
    </div>
  );
}
