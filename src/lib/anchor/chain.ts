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
import { Buffer } from "buffer";
import { STELLAR_CONFIG } from "../../config/stellar";
import { AnchorError } from "./http";
import type { XdrSigner } from "./sep10";
import type { RampTransaction } from "./sep24";

const horizon = () =>
  new Horizon.Server(STELLAR_CONFIG.horizonUrl, {
    allowHttp: STELLAR_CONFIG.horizonUrl.startsWith("http://"),
  });

export type TrustlineState = "native" | "present" | "missing" | "no_account";

export async function trustlineState(account: string, asset: Asset): Promise<TrustlineState> {
  if (asset.isNative()) return "native";
  try {
    const acct = await horizon().loadAccount(account);
    const held = acct.balances.some(
      (b) =>
        "asset_code" in b &&
        b.asset_code === asset.getCode() &&
        "asset_issuer" in b &&
        b.asset_issuer === asset.getIssuer(),
    );
    return held ? "present" : "missing";
  } catch (err) {
    if (err instanceof NotFoundError) return "no_account";
    throw err;
  }
}

/** Adds a trustline (signed with the user's key) so the account can receive `asset`. */
export async function addTrustline(
  account: string,
  asset: Asset,
  sign: XdrSigner,
): Promise<string> {
  const server = horizon();
  const source = await server.loadAccount(account);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(Operation.changeTrust({ asset }))
    .setTimeout(120)
    .build();
  const signed = TransactionBuilder.fromXDR(
    await sign(tx.toXDR()),
    STELLAR_CONFIG.networkPassphrase,
  );
  const res = await server.submitTransaction(signed);
  return res.hash;
}

function memoFor(
  type: RampTransaction["withdraw_memo_type"],
  value: string | null | undefined,
): Memo {
  if (!value) return Memo.none();
  switch (type) {
    case "id":
      return Memo.id(value);
    case "hash":
      return Memo.hash(Buffer.from(value, "base64").toString("hex"));
    default:
      return Memo.text(value);
  }
}

/**
 * Sends the withdrawal amount to the anchor's account with the anchor's memo
 * once the transaction is `pending_user_transfer_start` (SEP-24 §withdraw).
 */
export async function sendWithdrawalPayment(
  account: string,
  tx: RampTransaction,
  asset: Asset,
  sign: XdrSigner,
): Promise<string> {
  if (tx.status !== "pending_user_transfer_start") {
    throw new AnchorError(`The anchor is not waiting for your payment (status ${tx.status})`);
  }
  const destination = tx.withdraw_anchor_account;
  if (!destination || !StrKey.isValidEd25519PublicKey(destination)) {
    throw new AnchorError("The anchor did not give a valid account to pay");
  }
  const amount = tx.amount_in;
  if (!amount || !/^\d+(\.\d{1,7})?$/.test(amount) || Number(amount) <= 0) {
    throw new AnchorError("The anchor did not give a valid withdrawal amount");
  }
  const server = horizon();
  const source = await server.loadAccount(account);
  const built = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(Operation.payment({ destination, asset, amount }))
    .addMemo(memoFor(tx.withdraw_memo_type, tx.withdraw_memo))
    .setTimeout(120)
    .build();
  const signed = TransactionBuilder.fromXDR(
    await sign(built.toXDR()),
    STELLAR_CONFIG.networkPassphrase,
  );
  const res = await server.submitTransaction(signed);
  return res.hash;
}
