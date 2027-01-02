import { useEffect, useState } from "react";
import { CreditCard, Loader2, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Notice, SectionCard } from "../../admin/components/AdminUi";
import { ensureBackendSession } from "../../../lib/backendSession";
import {
  quoteCardTopUp,
  startCardTopUp,
  type CardAsset,
  type CardQuote,
  type PaymentsConfig,
} from "../../../lib/paymentsApi";

/**
 * Buy USDC or XLM by card (Polar.sh checkout). The backend's treasury sends
 * the asset to this account once Polar confirms the payment.
 */
export function CardTopUp({ address, config }: { address: string; config: PaymentsConfig | null }) {
  const card = config?.card;
  const [usd, setUsd] = useState("25");
  const [asset, setAsset] = useState<CardAsset>("USDC");
  const [quote, setQuote] = useState<CardQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const amount = Number(usd);
  const inRange = card ? amount >= card.minUsd && amount <= card.maxUsd : false;

  useEffect(() => {
    if (!card?.enabled || !inRange) {
      setQuote(null);
      return;
    }
    let active = true;
    setQuoting(true);
    const timer = setTimeout(() => {
      quoteCardTopUp(amount, asset)
        .then((q) => active && (setQuote(q), setError(null)))
        .catch(
          (err) =>
            active &&
            (setQuote(null), setError(err instanceof Error ? err.message : "Quote failed")),
        )
        .finally(() => active && setQuoting(false));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [amount, asset, card?.enabled, inRange]);

  if (!config) return null;
  if (!card?.enabled) {
    return (
      <SectionCard title="Pay by card" icon={CreditCard} requirement="backend">
        <Notice tone="info">Card top-ups are not enabled on this server.</Notice>
      </SectionCard>
    );
  }

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      await ensureBackendSession(address);
      const { checkoutUrl } = await startCardTopUp({ usd: amount, asset });
      window.location.assign(checkoutUrl); // Polar returns to /?view=funds&checkout_id=…
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the card payment");
      setStarting(false);
    }
  };

  return (
    <SectionCard
      title="Pay by card"
      icon={CreditCard}
      requirement="backend"
      description={
        <>
          Card payment through Polar{card.sandbox ? " (sandbox: use a test card)" : ""}. The {asset}{" "}
          arrives in this account a few seconds after the payment clears.
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">
            Amount (USD)
          </span>
          <input
            data-testid="card-usd"
            inputMode="decimal"
            value={usd}
            onChange={(e) => setUsd(e.target.value.replace(/[^\d.]/g, ""))}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
          />
          <span className="mt-1 block text-xs text-zinc-500">
            ${card.minUsd}–${card.maxUsd} · fee {(card.feeBps / 100).toFixed(2)}%
          </span>
        </label>
        <fieldset className="text-sm">
          <legend className="mb-1 font-medium text-zinc-700 dark:text-zinc-300">Receive</legend>
          <div className="flex gap-2">
            {card.assets.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={asset === a}
                onClick={() => setAsset(a)}
                className={`rounded-lg border px-3 py-2 font-semibold ${
                  asset === a
                    ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"
                    : "border-slate-300 dark:border-zinc-700"
                }`}
              >
                {a}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 text-sm dark:bg-zinc-950/50">
        <span className="text-zinc-500">You receive</span>
        <span
          data-testid="card-quote"
          className="font-mono font-bold text-zinc-900 dark:text-white"
        >
          {quoting ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : quote ? (
            `${quote.assetAmount} ${quote.asset}`
          ) : inRange ? (
            "—"
          ) : (
            "Enter an amount in range"
          )}
        </span>
      </div>
      {asset === "USDC" && (
        <p className="mt-2 text-xs text-zinc-500">
          Receiving USDC needs a USDC trustline on this account; you will be offered one if it is
          missing.
        </p>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <Button
        className="mt-4 w-full"
        onClick={start}
        disabled={!quote || starting || quoting}
        data-testid="card-pay"
      >
        {starting ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <CreditCard className="mr-2 h-4 w-4" />
        )}
        Pay ${inRange ? amount.toFixed(2) : "—"} by card
      </Button>
    </SectionCard>
  );
}
