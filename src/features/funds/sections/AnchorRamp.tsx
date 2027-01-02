import { useEffect, useRef, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ExternalLink,
  Loader2,
  Send,
  ShieldCheck,
} from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Notice, SectionCard } from "../../admin/components/AdminUi";
import { explorerTxUrl } from "../../admin/api/contractActions";
import { ANCHOR_DOMAINS } from "../../../config/anchors";
import { ensureBackendSession, isBackendConfigured } from "../../../lib/backendSession";
import { createRampRecord, updateRampRecord } from "../../../lib/paymentsApi";
import {
  addTrustline,
  anchorAsset,
  authenticateWithAnchor,
  fetchAnchorToml,
  fetchSep24Info,
  fiatAssetId,
  requestFirmQuote,
  sendWithdrawalPayment,
  startInteractive,
  stellarAssetId,
  TERMINAL_RAMP_STATUSES,
  trustlineState,
  watchRampTransaction,
  type AnchorToml,
  type RampTransaction,
  type Sep24AssetInfo,
  type Sep38Quote,
} from "../../../lib/anchor";
import { openPendingPopup } from "../useAccountSigner";

type Kind = "deposit" | "withdrawal";

interface Connected {
  toml: AnchorToml;
  token: string;
  asset: Asset;
  limits: Sep24AssetInfo | null;
}

const STATUS_TEXT: Record<string, string> = {
  incomplete: "Waiting for you to finish the anchor's form",
  pending_user_transfer_start: "Waiting for your payment",
  pending_user_transfer_complete: "Payment received by the anchor",
  pending_external: "Waiting on the bank / payment network",
  pending_anchor: "The anchor is processing",
  pending_stellar: "Settling on Stellar",
  pending_trust: "Waiting for a trustline",
  pending_user: "The anchor needs something from you",
  on_hold: "On hold at the anchor",
  completed: "Completed",
  refunded: "Refunded",
  expired: "Expired",
  error: "Failed at the anchor",
};

/**
 * On-ramp (deposit: bank → USDC) and off-ramp (withdrawal: USDC → bank) through
 * any SEP-24 anchor. Every signature (SEP-10 sign-in, trustline, withdrawal
 * payment) is made by this account's own key.
 */
export function AnchorRamp({
  kind,
  address,
  sign,
}: {
  kind: Kind;
  address: string;
  sign: ((xdr: string) => Promise<string>) | null;
}) {
  const icon = kind === "deposit" ? ArrowDownToLine : ArrowUpFromLine;
  if (ANCHOR_DOMAINS.length === 0) {
    return (
      <SectionCard title={rampTitle(kind)} icon={icon}>
        <Notice tone="info">
          No anchors are configured for this network (VITE_ANCHOR_DOMAINS).
        </Notice>
      </SectionCard>
    );
  }
  if (!sign) {
    return (
      <SectionCard title={rampTitle(kind)} icon={icon}>
        <Notice tone="info">
          Sign in with your passkey or recovery passphrase to move real funds.
        </Notice>
      </SectionCard>
    );
  }
  return <AnchorRampFlow kind={kind} address={address} sign={sign} />;
}

const rampTitle = (kind: Kind) =>
  kind === "deposit" ? "Bank deposit (on-ramp)" : "Cash out to bank (off-ramp)";

function AnchorRampFlow({
  kind,
  address,
  sign,
}: {
  kind: Kind;
  address: string;
  sign: (xdr: string) => Promise<string>;
}) {
  const [domain, setDomain] = useState(ANCHOR_DOMAINS[0]);
  const [assetCode, setAssetCode] = useState("USDC");
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Connected | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Sep38Quote | null>(null);
  const [tx, setTx] = useState<RampTransaction | null>(null);
  const [paymentHash, setPaymentHash] = useState<string | null>(null);
  const watchAbort = useRef<AbortController | null>(null);
  const rampId = useRef<string | null>(null);

  useEffect(() => () => watchAbort.current?.abort(), []);

  const Icon = kind === "deposit" ? ArrowDownToLine : ArrowUpFromLine;
  const title = rampTitle(kind);

  const run = async (label: string, fn: () => Promise<void>) => {
    setError(null);
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const connect = () =>
    run("Connecting to the anchor…", async () => {
      setQuote(null);
      setTx(null);
      const toml = await fetchAnchorToml(domain);
      const info = await fetchSep24Info(toml);
      const table = kind === "deposit" ? info.deposit : info.withdraw;
      const limits = table[assetCode] ?? null;
      if (!limits?.enabled) throw new Error(`${toml.domain} does not offer ${assetCode} ${kind}s`);
      const asset = anchorAsset(toml, assetCode);
      const token = await authenticateWithAnchor(toml, address, sign);
      setConnected({ toml, token, asset, limits });
    });

  const getQuote = () =>
    run("Requesting a firm quote…", async () => {
      if (!connected) return;
      const stellar = stellarAssetId(connected.asset.getCode(), connected.asset.getIssuer());
      const fiat = fiatAssetId("USD");
      const q = await requestFirmQuote(
        connected.toml,
        connected.token,
        kind === "withdrawal"
          ? { sellAsset: stellar, buyAsset: fiat, sellAmount: amount }
          : { sellAsset: fiat, buyAsset: stellar, sellAmount: amount },
      );
      setQuote(q);
    });

  const recordUpdate = (next: RampTransaction) => {
    setTx(next);
    if (rampId.current)
      void updateRampRecord(rampId.current, { transaction: next }).catch(() => undefined);
  };

  const watch = async (c: Connected, id: string) => {
    watchAbort.current?.abort();
    const controller = new AbortController();
    watchAbort.current = controller;
    return watchRampTransaction(c.toml, c.token, id, {
      onUpdate: recordUpdate,
      signal: controller.signal,
      stopOn: kind === "withdrawal" ? ["pending_user_transfer_start"] : [],
    });
  };

  const begin = async () => {
    if (!connected) return;
    const popup = openPendingPopup(`stormsale-anchor-${kind}`); // inside the click, before any await
    await run("Opening the anchor…", async () => {
      try {
        if (kind === "deposit") {
          const state = await trustlineState(address, connected.asset);
          if (state === "no_account") throw new Error("Activate this account with some XLM first.");
          if (state === "missing") await addTrustline(address, connected.asset, sign);
        }
        let callbackUrl: string | null = null;
        if (isBackendConfigured()) {
          try {
            await ensureBackendSession(address);
            const created = await createRampRecord({
              anchorDomain: connected.toml.domain,
              kind: kind === "deposit" ? "DEPOSIT" : "WITHDRAWAL",
              assetCode: connected.asset.getCode(),
              amount: amount || undefined,
            });
            rampId.current = created.ramp.id;
            callbackUrl = created.callbackUrl;
          } catch {
            rampId.current = null; // history is optional; the ramp itself still works
          }
        }
        const started = await startInteractive(connected.toml, connected.token, {
          kind,
          assetCode: connected.asset.getCode(),
          assetIssuer: connected.asset.isNative() ? undefined : connected.asset.getIssuer(),
          account: address,
          amount: amount || undefined,
          quoteId:
            quote && new Date(quote.expires_at).getTime() > Date.now() ? quote.id : undefined,
          callbackUrl,
        });
        if (rampId.current)
          void updateRampRecord(rampId.current, { anchorTxId: started.id }).catch(() => undefined);
        if (popup && !popup.closed) popup.location.href = started.url;
        else window.open(started.url, `stormsale-anchor-${kind}`, "width=480,height=760");
        setTx({ id: started.id, kind, status: "incomplete" });
      } catch (err) {
        popup?.close();
        throw err;
      }
    });
  };

  // Start watching as soon as an interactive transaction exists.
  useEffect(() => {
    if (!connected || !tx?.id || TERMINAL_RAMP_STATUSES.has(tx.status)) return;
    if (tx.status !== "incomplete" || watchAbort.current) return;
    watch(connected, tx.id).catch((err) => {
      if (!(err instanceof Error && /Stopped watching/.test(err.message))) setError(err.message);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, tx?.id]);

  const pay = () =>
    run("Sending your payment…", async () => {
      if (!connected || !tx) return;
      const hash = await sendWithdrawalPayment(address, tx, connected.asset, sign);
      setPaymentHash(hash);
      watchAbort.current = null;
      await watchRampTransaction(connected.toml, connected.token, tx.id, {
        onUpdate: recordUpdate,
      });
    });

  const reset = () => {
    watchAbort.current?.abort();
    watchAbort.current = null;
    rampId.current = null;
    setTx(null);
    setQuote(null);
    setPaymentHash(null);
  };

  const limits = connected?.limits;
  return (
    <SectionCard
      title={title}
      icon={Icon}
      description={
        kind === "deposit"
          ? "Send money from your bank to a Stellar anchor and receive the asset in this account."
          : "Send the asset to a Stellar anchor and receive money in your bank account."
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm sm:col-span-2">
          <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">Anchor</span>
          <select
            data-testid={`${kind}-anchor-domain`}
            value={domain}
            onChange={(e) => {
              setDomain(e.target.value);
              setConnected(null);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-950"
          >
            {ANCHOR_DOMAINS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">Asset</span>
          <select
            value={assetCode}
            onChange={(e) => {
              setAssetCode(e.target.value);
              setConnected(null);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
          >
            <option value="USDC">USDC</option>
            <option value="EURC">EURC</option>
          </select>
        </label>
      </div>

      {!connected ? (
        <Button
          className="mt-4"
          onClick={connect}
          disabled={!!busy || !domain}
          data-testid={`${kind}-connect`}
        >
          {busy ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <ShieldCheck className="mr-2 h-4 w-4" />
          )}
          Sign in to anchor
        </Button>
      ) : (
        <div className="mt-4 space-y-3">
          <div className="text-xs text-zinc-500">
            Signed in to{" "}
            <span className="font-semibold">{connected.toml.orgName ?? connected.toml.domain}</span>
            {limits?.min_amount !== undefined || limits?.max_amount !== undefined
              ? ` · limits ${limits?.min_amount ?? 0}–${limits?.max_amount ?? "∞"} ${assetCode}`
              : ""}
            {limits?.fee_fixed !== undefined || limits?.fee_percent !== undefined
              ? ` · fee ${limits?.fee_fixed ?? 0} + ${limits?.fee_percent ?? 0}%`
              : ""}
          </div>
          {!tx && (
            <>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-zinc-700 dark:text-zinc-300">
                  Amount ({kind === "deposit" ? "USD" : assetCode}, optional)
                </span>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value.replace(/[^\d.]/g, ""));
                    setQuote(null);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
                />
              </label>
              {connected.toml.quoteServer && amount && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="outline" size="sm" onClick={getQuote} disabled={!!busy}>
                    Get a firm quote
                  </Button>
                  {quote && (
                    <span data-testid={`${kind}-quote`} className="text-sm">
                      {quote.sell_amount} → <strong>{quote.buy_amount}</strong> (rate {quote.price})
                      · valid until {new Date(quote.expires_at).toLocaleTimeString()}
                    </span>
                  )}
                </div>
              )}
              <Button onClick={begin} disabled={!!busy} data-testid={`${kind}-start`}>
                {busy ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ExternalLink className="mr-2 h-4 w-4" />
                )}
                Continue with the anchor
              </Button>
            </>
          )}
          {tx && (
            <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-zinc-800">
              <div className="flex items-center justify-between text-sm">
                <span className="text-zinc-500">Status</span>
                <span data-testid={`${kind}-status`} className="font-semibold">
                  {STATUS_TEXT[tx.status] ?? tx.status}
                </span>
              </div>
              {tx.amount_in && (
                <div className="flex justify-between text-sm">
                  <span className="text-zinc-500">Amount</span>
                  <span className="font-mono">
                    {tx.amount_in}
                    {tx.amount_out ? ` → ${tx.amount_out}` : ""}
                    {tx.amount_fee ? ` (fee ${tx.amount_fee})` : ""}
                  </span>
                </div>
              )}
              {tx.message && <p className="text-xs text-zinc-500">{tx.message}</p>}
              {kind === "withdrawal" &&
                tx.status === "pending_user_transfer_start" &&
                !paymentHash && (
                  <Button onClick={pay} disabled={!!busy} data-testid="withdrawal-pay">
                    <Send className="mr-2 h-4 w-4" />
                    Send {tx.amount_in} {assetCode} to the anchor
                  </Button>
                )}
              {paymentHash && (
                <a
                  href={explorerTxUrl(paymentHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline"
                >
                  Payment transaction <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {tx.more_info_url && (
                <a
                  href={tx.more_info_url}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-3 inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline"
                >
                  Anchor receipt <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {TERMINAL_RAMP_STATUSES.has(tx.status) && (
                <Button variant="outline" size="sm" onClick={reset}>
                  Start another
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {busy && <p className="mt-3 text-xs text-zinc-500">{busy}</p>}
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </SectionCard>
  );
}
