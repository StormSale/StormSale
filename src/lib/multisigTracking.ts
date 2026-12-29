/**
 * Multi-signature approval helpers: co-signer signature validation and signer notifications.
 */
import { Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import {
  analyzeTransactionSignatures,
  type MultiSigAccountInfo,
  type SignatureProgress,
} from "./multisig";
import type { WebhookEventType } from "../types/webhook";

export interface CoSignerValidation {
  valid: boolean;
  errors: string[];
}

function hex(bytes: Uint8Array | Buffer): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Checks every signature on the envelope: it must belong to a registered signer of the account
 * (by hint) and must verify against the transaction hash. Any other signature is reported.
 */
export function validateCoSignerSignatures(
  transactionXdr: string,
  accountInfo: MultiSigAccountInfo,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase,
): CoSignerValidation {
  const errors: string[] = [];
  let tx: any;
  try {
    tx = TransactionBuilder.fromXDR(transactionXdr, networkPassphrase);
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid transaction XDR: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const hash: Uint8Array = tx.hash();
  const signersByHint = new Map<string, string[]>();
  for (const s of accountInfo.signers) {
    const hint = hex(StrKey.decodeEd25519PublicKey(s.key).subarray(-4));
    signersByHint.set(hint, [...(signersByHint.get(hint) ?? []), s.key]);
  }

  const unwrapBytes = (val: unknown): Uint8Array => {
    if (val instanceof Uint8Array) return val;
    const obj = val as { toBytes?: () => Uint8Array; value?: Uint8Array } | null | undefined;
    return obj?.toBytes?.() ?? obj?.value ?? new Uint8Array(0);
  };

  for (const sig of tx.signatures as any[]) {
    const rawHint = typeof sig.hint === "function" ? sig.hint() : sig.hint;
    const hintBytes = unwrapBytes(rawHint);
    const rawSig = typeof sig.signature === "function" ? sig.signature() : sig.signature;
    const sigBytes = unwrapBytes(rawSig);
    const hint = hex(hintBytes);
    const candidates = signersByHint.get(hint);
    if (!candidates) {
      errors.push(`Signature ${hint} is not from an authorized signer of this account.`);
      continue;
    }
    const ok = candidates.some((key) => Keypair.fromPublicKey(key).verify(hash, sigBytes));
    if (!ok) {
      errors.push(`Signature ${hint} is invalid for this transaction.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface CoSignedPayload extends Record<string, unknown> {
  event: "multisig.cosigned";
  account: string;
  signer: string;
  currentWeight: number;
  requiredWeight: number;
  isThresholdMet: boolean;
}

export type WebhookDispatcher = (
  event: WebhookEventType,
  payload: Record<string, unknown>,
) => Promise<void>;

/** Notifies registered webhooks that a co-signer signed, including the updated progress. */
export async function notifyCoSignerSigned(
  account: string,
  signer: string,
  progress: Pick<SignatureProgress, "currentWeight" | "requiredWeight" | "isThresholdMet">,
  dispatch: WebhookDispatcher,
): Promise<CoSignedPayload> {
  const payload: CoSignedPayload = {
    event: "multisig.cosigned",
    account,
    signer,
    currentWeight: progress.currentWeight,
    requiredWeight: progress.requiredWeight,
    isThresholdMet: progress.isThresholdMet,
  };
  await dispatch("multisig.cosigned", payload);
  return payload;
}

/** "2 of 3 signed" style label from a signature analysis. */
export function formatSignatureCount(
  xdrOrProgress: string | SignatureProgress,
  accountInfo?: MultiSigAccountInfo,
): string {
  const progress =
    typeof xdrOrProgress === "string"
      ? analyzeTransactionSignatures(xdrOrProgress, accountInfo as MultiSigAccountInfo)
      : xdrOrProgress;
  return `${progress.signedSigners.length} of ${progress.totalSignersCount} signed`;
}
