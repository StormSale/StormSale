import { AnchorError, anchorFetch, requireAnchorUrl } from "./http";
import type { AnchorToml } from "./toml";

/** SEP-24 transaction statuses (v3). */
export type RampStatus =
  | "incomplete"
  | "pending_user_transfer_start"
  | "pending_user_transfer_complete"
  | "pending_external"
  | "pending_anchor"
  | "pending_stellar"
  | "pending_trust"
  | "pending_user"
  | "on_hold"
  | "completed"
  | "refunded"
  | "expired"
  | "no_market"
  | "too_small"
  | "too_large"
  | "error";

export const TERMINAL_RAMP_STATUSES: ReadonlySet<RampStatus> = new Set([
  "completed",
  "refunded",
  "expired",
  "no_market",
  "too_small",
  "too_large",
  "error",
]);

export type RampKind = "deposit" | "withdrawal";

export interface Sep24AssetInfo {
  enabled: boolean;
  min_amount?: number;
  max_amount?: number;
  fee_fixed?: number;
  fee_percent?: number;
}

export interface Sep24Info {
  deposit: Record<string, Sep24AssetInfo>;
  withdraw: Record<string, Sep24AssetInfo>;
}

export interface RampTransaction {
  id: string;
  kind: RampKind;
  status: RampStatus;
  status_eta?: number | null;
  more_info_url?: string | null;
  amount_in?: string | null;
  amount_out?: string | null;
  amount_fee?: string | null;
  quote_id?: string | null;
  stellar_transaction_id?: string | null;
  external_transaction_id?: string | null;
  message?: string | null;
  /** Withdrawals: where and how the user sends the asset once status is pending_user_transfer_start. */
  withdraw_anchor_account?: string | null;
  withdraw_memo?: string | null;
  withdraw_memo_type?: "text" | "id" | "hash" | null;
}

function transferServer(toml: AnchorToml): string {
  if (!toml.transferServerSep24)
    throw new AnchorError(`${toml.domain} does not offer SEP-24 deposits or withdrawals`);
  return toml.transferServerSep24;
}

export async function fetchSep24Info(toml: AnchorToml): Promise<Sep24Info> {
  const info = await anchorFetch<Partial<Sep24Info>>(`${transferServer(toml)}/info`);
  return { deposit: info.deposit ?? {}, withdraw: info.withdraw ?? {} };
}

export interface InteractiveRequest {
  kind: RampKind;
  assetCode: string;
  assetIssuer?: string;
  account: string;
  amount?: string;
  quoteId?: string;
  /** Our backend URL the anchor should POST status changes to (SEP-24 on_change_callback). */
  callbackUrl?: string | null;
  lang?: string;
}

/** Starts a hosted deposit or withdrawal; returns the anchor transaction id and the page to open. */
export async function startInteractive(toml: AnchorToml, token: string, req: InteractiveRequest) {
  const path = req.kind === "deposit" ? "deposit" : "withdraw";
  const body: Record<string, string> = {
    asset_code: req.assetCode,
    account: req.account,
    lang: req.lang ?? "en",
  };
  if (req.assetIssuer) body.asset_issuer = req.assetIssuer;
  if (req.amount) body.amount = req.amount;
  if (req.quoteId) body.quote_id = req.quoteId;
  if (req.callbackUrl) body.on_change_callback = req.callbackUrl;

  const res = await anchorFetch<{ type?: string; id?: string; url?: string }>(
    `${transferServer(toml)}/transactions/${path}/interactive`,
    {
      method: "POST",
      token,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (res.type !== "interactive_customer_info_needed" || !res.id) {
    throw new AnchorError(`Unexpected anchor response (type=${String(res.type)})`);
  }
  return { id: res.id, url: requireAnchorUrl(res.url, "Interactive URL") };
}

export async function fetchRampTransaction(
  toml: AnchorToml,
  token: string,
  id: string,
): Promise<RampTransaction> {
  const res = await anchorFetch<{ transaction?: RampTransaction }>(
    `${transferServer(toml)}/transaction?id=${encodeURIComponent(id)}`,
    { token },
  );
  if (!res.transaction?.id || !res.transaction.status)
    throw new AnchorError("The anchor returned an invalid transaction");
  return res.transaction;
}

/**
 * Polls until the transaction reaches a terminal status, needs the user to
 * send funds (withdrawals), or the signal aborts. `onUpdate` sees every change.
 */
export async function watchRampTransaction(
  toml: AnchorToml,
  token: string,
  id: string,
  opts: {
    onUpdate: (tx: RampTransaction) => void;
    signal?: AbortSignal;
    intervalMs?: number;
    stopOn?: RampStatus[];
  },
): Promise<RampTransaction> {
  const stopOn = new Set<RampStatus>(opts.stopOn ?? []);
  let last = "";
  for (;;) {
    if (opts.signal?.aborted) throw new AnchorError("Stopped watching the transaction");
    const tx = await fetchRampTransaction(toml, token, id);
    const fingerprint = JSON.stringify([
      tx.status,
      tx.amount_in,
      tx.amount_out,
      tx.stellar_transaction_id,
    ]);
    if (fingerprint !== last) {
      last = fingerprint;
      opts.onUpdate(tx);
    }
    if (TERMINAL_RAMP_STATUSES.has(tx.status) || stopOn.has(tx.status)) return tx;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, opts.intervalMs ?? 5000);
      opts.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
