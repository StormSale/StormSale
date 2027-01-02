import {
  Asset,
  BASE_FEE,
  Horizon,
  Memo,
  NotFoundError,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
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
  if (available !== undefined && Number(amount) > Number(available))
    return "That's more than your available balance.";
  if (input.memo && new TextEncoder().encode(input.memo).length > 28)
    return "The memo can be at most 28 bytes.";
  return null;
}

/**
 * Sends a payment from the signed-in account. XLM to an account that does not
 * exist yet opens it (createAccount); other assets need the recipient to exist
 * and to trust the asset, which is checked first so the user gets a clear error
 * instead of a failed transaction.
 */
export async function sendPayment(input: SendPaymentInput): Promise<string> {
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

  const signed = TransactionBuilder.fromXDR(
    await input.sign(builder.build().toXDR()),
    STELLAR_CONFIG.networkPassphrase,
  );
  const res = await server.submitTransaction(signed);
  return res.hash;
}
