import { useEffect, useState } from "react";
import { ArrowLeftRight, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Notice, SectionCard } from "../../admin/components/AdminUi";
import { explorerTxUrl } from "../../admin/api/contractActions";
import { STELLAR_CONFIG } from "../../../config/stellar";
import { addTrustline, trustlineState } from "../../../lib/anchor";
import {
  executeLivePathPayment,
  fetchLivePathQuote,
  LIVE_QUOTE_TTL_MS,
  resolveStellarAsset,
  type LivePathQuote,
  type SwapAssetCode,
} from "../../../lib/pathPayment";

const ASSETS: SwapAssetCode[] = ["XLM", "USDC", "EURC"];
const SLIPPAGE_OPTIONS = [10, 50, 100];

/**
 * Swap between assets in this account at live Stellar DEX prices (a path
 * payment to yourself). The minimum received is enforced on-chain.
 */
export function Swap({
  address,
  sign,
}: {
  address: string;
  sign: ((xdr: string) => Promise<string>) | null;
}) {
  const [from, setFrom] = useState<SwapAssetCode>("XLM");
  const [to, setTo] = useState<SwapAssetCode>("USDC");
  const [amount, setAmount] = useState("10");
  const [slippageBps, setSlippageBps] = useState(50);
  const [quote, setQuote] = useState<LivePathQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsTrust, setNeedsTrust] = useState(false);
  const [lastHash, setLastHash] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!amount || Number(amount) <= 0 || from === to) {
      setQuote(null);
      return;
    }
    let active = true;
    setQuoting(true);
    const timer = setTimeout(() => {
      fetchLivePathQuote({
        sourceAsset: from,
        destAsset: to,
        amount,
        mode: "strict-send",
        slippageBps,
      })
        .then((q) => active && (setQuote(q), setError(null)))
        .catch(
          (err) =>
            active &&
            (setQuote(null), setError(err instanceof Error ? err.message : "Quote failed")),
        )
        .finally(() => active && setQuoting(false));
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [from, to, amount, slippageBps, refreshKey]);

  // Re-quote before the quote goes stale.
  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(() => setRefreshKey((k) => k + 1), LIVE_QUOTE_TTL_MS - 5000);
    return () => clearTimeout(timer);
  }, [quote]);

  useEffect(() => {
    let active = true;
    const net = STELLAR_CONFIG.network === "PUBLIC" ? "PUBLIC" : "TESTNET";
    trustlineState(address, resolveStellarAsset(to, net))
      .then((state) => active && setNeedsTrust(state === "missing"))
      .catch(() => active && setNeedsTrust(false));
    return () => {
      active = false;
    };
  }, [address, to, lastHash]);

  if (!sign) {
    return (
      <SectionCard title="Swap" icon={ArrowLeftRight}>
        <Notice tone="info">
          Sign in with your passkey or recovery passphrase to swap real assets.
        </Notice>
      </SectionCard>
    );
  }

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const trust = () =>
    act(async () => {
      const net = STELLAR_CONFIG.network === "PUBLIC" ? "PUBLIC" : "TESTNET";
      setLastHash(await addTrustline(address, resolveStellarAsset(to, net), sign));
    });

  const swap = () =>
    act(async () => {
      if (!quote) return;
      const receipt = await executeLivePathPayment({
        account: address,
        destination: address,
        quote,
        sign,
      });
      setLastHash(receipt.txHash);
      setRefreshKey((k) => k + 1);
    });

  const select = (value: SwapAssetCode, set: (v: SwapAssetCode) => void) => (
    <select
      value={value}
      onChange={(e) => set(e.target.value as SwapAssetCode)}
      className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold dark:border-zinc-700 dark:bg-zinc-950"
    >
      {ASSETS.map((a) => (
        <option key={a} value={a}>
          {a}
        </option>
      ))}
    </select>
  );

  return (
    <SectionCard
      title="Swap"
      icon={ArrowLeftRight}
      requirement="on-chain"
      description="Exchange assets in this account at live Stellar DEX prices."
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">Sell</span>
          <input
            data-testid="swap-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
            className="w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
          />
        </label>
        {select(from, setFrom)}
        <button
          type="button"
          aria-label="Swap direction"
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
          className="rounded-full border border-slate-300 p-2 dark:border-zinc-700"
        >
          <ArrowLeftRight className="h-4 w-4" />
        </button>
        {select(to, setTo)}
      </div>

      <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500">
        Max slippage
        {SLIPPAGE_OPTIONS.map((bps) => (
          <button
            key={bps}
            type="button"
            aria-pressed={slippageBps === bps}
            onClick={() => setSlippageBps(bps)}
            className={`rounded-md border px-2 py-0.5 ${
              slippageBps === bps
                ? "border-indigo-500 text-indigo-600"
                : "border-slate-300 dark:border-zinc-700"
            }`}
          >
            {bps / 100}%
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm dark:bg-zinc-950/50">
        <div className="flex justify-between">
          <span className="text-zinc-500">You receive (estimate)</span>
          <span data-testid="swap-quote" className="font-mono font-bold">
            {quoting ? (
              <RefreshCw className="inline h-4 w-4 animate-spin" />
            ) : quote ? (
              `${quote.destAmount} ${to}`
            ) : (
              "—"
            )}
          </span>
        </div>
        {quote && (
          <>
            <div className="flex justify-between text-xs text-zinc-500">
              <span>Minimum received</span>
              <span className="font-mono">
                {quote.limit} {to}
              </span>
            </div>
            <div className="flex justify-between text-xs text-zinc-500">
              <span>Rate</span>
              <span className="font-mono">
                1 {from} = {quote.rate.toPrecision(6)} {to}
                {quote.path.length > 0
                  ? ` via ${quote.path.map((a) => (a.isNative() ? "XLM" : a.getCode())).join(" → ")}`
                  : ""}
              </span>
            </div>
          </>
        )}
      </div>

      {needsTrust ? (
        <Button className="mt-4 w-full" variant="outline" onClick={trust} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Enable {to} on this account (trustline)
        </Button>
      ) : (
        <Button
          className="mt-4 w-full"
          onClick={swap}
          disabled={!quote || busy || quoting}
          data-testid="swap-submit"
        >
          {busy ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <ArrowLeftRight className="mr-2 h-4 w-4" />
          )}
          Swap
        </Button>
      )}
      {lastHash && (
        <a
          href={explorerTxUrl(lastHash)}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline"
        >
          Last transaction <ExternalLink className="h-3 w-3" />
        </a>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </SectionCard>
  );
}
