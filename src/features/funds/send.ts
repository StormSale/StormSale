import {
  Asset,
  BASE_FEE,
  Horizon,
  Memo,
  NotFoundError,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { STELLAR_CONFIG, SUPPORTED_ESCROW_ASSETS } from "../../config/stellar";
import type { XdrSigner } from "../../lib/anchor/sep10";

export type SendAssetCode = "XLM" | "USDC" | "EURC";

export interface SendPaymentInput {
  from: string;
  to: string;
  assetCode: SendAssetCode;
  amount: string;
  memo?: string;
  sign: XdrSigner;
}

export class SendError extends Error {}

/** What was sent, kept with the signed envelope so the UI shows the real payment. */
export interface PaymentSummary {
  to: string;
  amount: string;
  assetCode: SendAssetCode;
}

/**
 * A signed payment envelope. It is kept across retries so a retry after an
 * unclear result resubmits the same transaction (same sequence number, same
 * hash) instead of building a second payment.
 */
export interface PreparedPayment {
  xdr: string;
  hash: string;
  /** Unix seconds after which the envelope can no longer be applied. */
  validUntil: number;
  summary: PaymentSummary;
}

/**
 * Submission ended without a clear answer (timeout, 5xx, network): the payment
 * may or may not have applied. Keep `payment` and resolve it before retrying.
 */
export class UnclearSubmitError extends SendError {
  readonly payment: PreparedPayment;
  constructor(payment: PreparedPayment) {
    super(
      "We couldn't confirm whether the payment went through. Check again before sending it a second time.",
    );
    this.payment = payment;
  }
}

/** Smallest XLM amount that can open a new Stellar account (base reserve × 2). */
export const MIN_CREATE_ACCOUNT_XLM = 1;

const AMOUNT_RE = /^\d+(\.\d{1,7})?$/;

const horizon = () =>
  new Horizon.Server(STELLAR_CONFIG.horizonUrl, {
    allowHttp: STELLAR_CONFIG.horizonUrl.startsWith("http://"),
  });

export function assetFor(code: SendAssetCode): Asset {
  if (code === "XLM") return Asset.native();
  const issuer = SUPPORTED_ESCROW_ASSETS[code].issuer;
  if (!issuer) throw new SendError(`${code} is not available on this network.`);
  return new Asset(code, issuer);
}

/** Returns an error message for the form, or null when the input is sendable. */
export function validateSend(
  input: Pick<SendPaymentInput, "from" | "to" | "amount" | "memo">,
  available?: string,
): string | null {
  const to = input.to.trim();
  if (!to) return "Enter the recipient's Stellar address.";
  if (!StrKey.isValidEd25519PublicKey(to)) return "That is not a valid Stellar address (G…).";
  if (to === input.from) return "You can't send money to your own account.";
  const amount = input.amount.trim();
  if (!amount) return "Enter an amount.";
  if (!AMOUNT_RE.test(amount) || Number(amount) <= 0)
    return "Enter a positive amount with at most 7 decimals.";
  if (available !== undefined && toStroops(amount) > toStroops(available))
    return "That's more than your available balance.";
  if (input.memo && new TextEncoder().encode(input.memo).length > 28)
    return "The memo can be at most 28 bytes.";
  return null;
}

const STROOPS = 10_000_000n;
/** Extra XLM kept back on top of the reserve and fee, for fee surges. */
export const XLM_SAFETY_MARGIN_STROOPS = 100_000n; // 0.01 XLM

function toStroops(value: string | undefined): bigint {
  if (!value || !AMOUNT_RE.test(value)) return 0n;
  const [whole, frac = ""] = value.split(".");
  return BigInt(whole) * STROOPS + BigInt(frac.padEnd(7, "0"));
}

export function fromStroops(stroops: bigint): string {
  const v = stroops < 0n ? 0n : stroops;
  const whole = v / STROOPS;
  const frac = (v % STROOPS).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

type HorizonBalance = {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  selling_liabilities?: string;
};

/**
 * Exact amounts the account can send right now, as 7-decimal strings. XLM keeps
 * back the minimum balance ((2 + subentries + sponsoring − sponsored) × base
 * reserve), selling liabilities, the fee and a small margin; tokens keep back
 * their selling liabilities.
 */
export async function fetchSpendableBalances(
  address: string,
): Promise<Record<SendAssetCode, string>> {
  const zero = { XLM: "0", USDC: "0", EURC: "0" };
  let account: {
    balances: HorizonBalance[];
    subentry_count: number;
    num_sponsoring?: number;
    num_sponsored?: number;
  };
  try {
    account = (await horizon().loadAccount(address)) as unknown as typeof account;
  } catch (err) {
    if (err instanceof NotFoundError) return zero;
    throw err;
  }
  const reserve = toStroops(String(STELLAR_CONFIG.baseReserveXlm));
  const entries =
    2n +
    BigInt(account.subentry_count ?? 0) +
    BigInt(account.num_sponsoring ?? 0) -
    BigInt(account.num_sponsored ?? 0);
  const out: Record<SendAssetCode, string> = { ...zero };
  for (const b of account.balances) {
    const free = toStroops(b.balance) - toStroops(b.selling_liabilities);
    if (b.asset_type === "native") {
      out.XLM = fromStroops(
        free - entries * reserve - BigInt(BASE_FEE) - XLM_SAFETY_MARGIN_STROOPS,
      );
      continue;
    }
    for (const code of ["USDC", "EURC"] as const) {
      if (b.asset_code === code && b.asset_issuer === SUPPORTED_ESCROW_ASSETS[code].issuer) {
        out[code] = fromStroops(free);
      }
    }
  }
  return out;
}

/**
 * Builds and signs a payment from the signed-in account. XLM to an account that
 * does not exist yet opens it (createAccount); other assets need the recipient
 * to exist and to trust the asset, which is checked first so the user gets a
 * clear error instead of a failed transaction.
 */
export async function preparePayment(input: SendPaymentInput): Promise<PreparedPayment> {
  const problem = validateSend(input);
  if (problem) throw new SendError(problem);
  const to = input.to.trim();
  const amount = input.amount.trim();
  const asset = assetFor(input.assetCode);
  const server = horizon();

  let createAccount = false;
  try {
    const dest = await server.loadAccount(to);
    if (!asset.isNative()) {
      const trusts = dest.balances.some(
        (b) =>
          "asset_code" in b &&
          b.asset_code === asset.getCode() &&
          "asset_issuer" in b &&
          b.asset_issuer === asset.getIssuer(),
      );
      if (!trusts) {
        throw new SendError(
          `The recipient can't receive ${asset.getCode()} yet: they need to add it to their account first.`,
        );
      }
    }
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    if (!asset.isNative()) {
      throw new SendError(
        `The recipient's account doesn't exist yet. Send them at least ${MIN_CREATE_ACCOUNT_XLM} XLM first.`,
      );
    }
    if (Number(amount) < MIN_CREATE_ACCOUNT_XLM) {
      throw new SendError(
        `This is a new account: send at least ${MIN_CREATE_ACCOUNT_XLM} XLM to open it.`,
      );
    }
    createAccount = true;
  }

  const source = await server.loadAccount(input.from);
  const builder = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(
      createAccount
        ? Operation.createAccount({ destination: to, startingBalance: amount })
        : Operation.payment({ destination: to, asset, amount }),
    )
    .setTimeout(120);
  if (input.memo?.trim()) builder.addMemo(Memo.text(input.memo.trim()));

  const signedXdr = await input.sign(builder.build().toXDR());
  const signed = TransactionBuilder.fromXDR(
    signedXdr,
    STELLAR_CONFIG.networkPassphrase,
  ) as Transaction;
  return {
    xdr: signedXdr,
    hash: Buffer.from(signed.hash()).toString("hex"),
    validUntil: Number(signed.timeBounds?.maxTime ?? 0),
    summary: { to, amount, assetCode: input.assetCode },
  };
}

/** A Horizon reply that proves the transaction was not applied (4xx with result codes). */
function isDefinitiveRejection(err: unknown): boolean {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

function rejectionMessage(err: unknown): string {
  const codes = (
    err as {
      response?: {
        data?: { extras?: { result_codes?: { transaction?: string; operations?: string[] } } };
      };
    }
  )?.response?.data?.extras?.result_codes;
  const op = codes?.operations?.find((c) => c !== "op_success");
  if (op === "op_underfunded") return "Not enough balance for this payment.";
  if (op === "op_no_trust") return "The recipient can't receive this asset yet.";
  if (op === "op_no_destination") return "The recipient's account doesn't exist.";
  if (codes?.transaction === "tx_bad_seq")
    return "Your account changed meanwhile: please try again.";
  if (codes?.transaction === "tx_too_late")
    return "The payment expired before it was sent: please try again.";
  return `The network rejected the payment (${op ?? codes?.transaction ?? "unknown error"}).`;
}

/**
 * Submits a prepared envelope. A 4xx is a definite rejection (SendError); any
 * other failure is unclear (UnclearSubmitError) and keeps the envelope.
 */
export async function submitPayment(payment: PreparedPayment): Promise<string> {
  const tx = TransactionBuilder.fromXDR(payment.xdr, STELLAR_CONFIG.networkPassphrase);
  try {
    const res = await horizon().submitTransaction(tx);
    return res.hash;
  } catch (err) {
    if (isDefinitiveRejection(err)) throw new SendError(rejectionMessage(err));
    throw new UnclearSubmitError(payment);
  }
}

export type PendingStatus = "applied" | "failed" | "retry" | "expired";

/**
 * Finds out what happened to an envelope whose submission was unclear:
 * `applied` / `failed` when Horizon has a result, `retry` when it has none and
 * the envelope can still apply (resubmit the same one), `expired` when it has
 * none and can no longer apply (safe to build a new payment).
 */
export async function resolvePendingPayment(
  payment: PreparedPayment,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<PendingStatus> {
  try {
    const record = await horizon().transactions().transaction(payment.hash).call();
    return record.successful ? "applied" : "failed";
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    // A ledger closes every ~5s; wait one past the bound before calling it dead.
    return payment.validUntil > 0 && nowSeconds > payment.validUntil + 10 ? "expired" : "retry";
  }
}

/** Prepares and submits in one step (see preparePayment / submitPayment). */
export async function sendPayment(input: SendPaymentInput): Promise<string> {
  return submitPayment(await preparePayment(input));
}
