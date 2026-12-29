import { describe, it, expect, vi } from "vitest";
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import {
  analyzeTransactionSignatures,
  mergeTransactionSignatures,
  type MultiSigAccountInfo,
} from "../lib/multisig";
import {
  formatSignatureCount,
  notifyCoSignerSigned,
  validateCoSignerSignatures,
} from "../lib/multisigTracking";

const PASSPHRASE = Networks.TESTNET;

describe("Multi-signature transaction approval and status tracking (#425)", () => {
  const master = Keypair.random();
  const coSigner = Keypair.random();
  const third = Keypair.random();

  const account: MultiSigAccountInfo = {
    address: master.publicKey(),
    isMultiSig: true,
    thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
    signers: [master, coSigner, third].map((k) => ({
      key: k.publicKey(),
      weight: 1,
      type: "ed25519_public_key",
    })),
    totalWeight: 3,
    requiredWeight: 2,
    masterKeyWeight: 1,
  };

  const buildTx = () =>
    new TransactionBuilder(new Account(master.publicKey(), "42"), {
      fee: BASE_FEE,
      networkPassphrase: PASSPHRASE,
    })
      .addOperation(
        Operation.payment({
          destination: third.publicKey(),
          asset: Asset.native(),
          amount: "100",
        }),
      )
      .setTimeout(300)
      .build();

  const signedBy = (...keys: Keypair[]) => {
    const tx = buildTx();
    keys.forEach((k) => tx.sign(k));
    return tx.toXDR();
  };

  describe("required vs collected signatures", () => {
    it("shows 0 of 3 for an unsigned envelope", () => {
      const progress = analyzeTransactionSignatures(signedBy(), account, PASSPHRASE);
      expect(formatSignatureCount(progress)).toBe("0 of 3 signed");
      expect(progress.isThresholdMet).toBe(false);
      expect(progress.progressPercent).toBe(0);
    });

    it("shows 1 of 3 with the threshold not yet met", () => {
      const progress = analyzeTransactionSignatures(signedBy(master), account, PASSPHRASE);
      expect(formatSignatureCount(progress)).toBe("1 of 3 signed");
      expect(progress.currentWeight).toBe(1);
      expect(progress.requiredWeight).toBe(2);
      expect(progress.isThresholdMet).toBe(false);
      expect(progress.pendingSigners.map((s) => s.key)).toEqual([
        coSigner.publicKey(),
        third.publicKey(),
      ]);
    });

    it("shows 2 of 3 and marks the threshold met", () => {
      const progress = analyzeTransactionSignatures(
        signedBy(master, coSigner),
        account,
        PASSPHRASE,
      );
      expect(formatSignatureCount(progress)).toBe("2 of 3 signed");
      expect(progress.isThresholdMet).toBe(true);
      expect(progress.progressPercent).toBe(100);
    });

    it("respects signer weights when computing collected weight", () => {
      const weighted: MultiSigAccountInfo = {
        ...account,
        signers: [
          { key: master.publicKey(), weight: 2, type: "ed25519_public_key" },
          { key: coSigner.publicKey(), weight: 1, type: "ed25519_public_key" },
          { key: third.publicKey(), weight: 1, type: "ed25519_public_key" },
        ],
        totalWeight: 4,
      };
      const progress = analyzeTransactionSignatures(signedBy(master), weighted, PASSPHRASE);
      expect(progress.currentWeight).toBe(2);
      expect(progress.isThresholdMet).toBe(true);
    });
  });

  describe("partial envelope serialization for co-signers", () => {
    it("round-trips a partially signed envelope through base64 XDR", () => {
      const partial = signedBy(master);
      const decoded = TransactionBuilder.fromXDR(partial, PASSPHRASE);
      expect(decoded.signatures).toHaveLength(1);
      expect(decoded.toXDR()).toBe(partial);
      // It is plain base64 so it can be exported as text or a file.
      expect(() => xdr.TransactionEnvelope.fromXDR(partial, "base64")).not.toThrow();
    });

    it("merges independently collected signatures without duplicating any", () => {
      const fromMaster = signedBy(master);
      const fromCoSigner = signedBy(coSigner);
      const merged = mergeTransactionSignatures(fromMaster, fromCoSigner, PASSPHRASE);
      const mergedAgain = mergeTransactionSignatures(merged, fromCoSigner, PASSPHRASE);

      expect(TransactionBuilder.fromXDR(merged, PASSPHRASE).signatures).toHaveLength(2);
      expect(TransactionBuilder.fromXDR(mergedAgain, PASSPHRASE).signatures).toHaveLength(2);
      expect(analyzeTransactionSignatures(merged, account, PASSPHRASE).isThresholdMet).toBe(true);
    });
  });

  describe("co-signer webhook notification", () => {
    it("dispatches a multisig.cosigned event with the updated progress", async () => {
      const dispatch = vi.fn().mockResolvedValue(undefined);
      const progress = analyzeTransactionSignatures(
        signedBy(master, coSigner),
        account,
        PASSPHRASE,
      );

      const payload = await notifyCoSignerSigned(
        account.address,
        coSigner.publicKey(),
        progress,
        dispatch,
      );

      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith("multisig.cosigned", payload);
      expect(payload).toMatchObject({
        event: "multisig.cosigned",
        account: account.address,
        signer: coSigner.publicKey(),
        currentWeight: 2,
        requiredWeight: 2,
        isThresholdMet: true,
      });
    });
  });

  describe("invalid or unauthorized co-signer signatures", () => {
    it("accepts an envelope signed only by registered signers", () => {
      const result = validateCoSignerSignatures(signedBy(master, coSigner), account, PASSPHRASE);
      expect(result).toEqual({ valid: true, errors: [] });
    });

    it("rejects a signature from a key that is not a signer of the account", () => {
      const outsider = Keypair.random();
      const result = validateCoSignerSignatures(signedBy(master, outsider), account, PASSPHRASE);
      expect(result.valid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatch(/not from an authorized signer/);
    });

    it("rejects a forged signature that carries a registered signer's hint", () => {
      const tx = buildTx();
      tx.sign(master);
      const hint = new Uint8Array(StrKey.decodeEd25519PublicKey(coSigner.publicKey()).subarray(-4));
      tx.signatures.push(
        new xdr.DecoratedSignature({ hint, signature: new Uint8Array(64).fill(7) }),
      );

      const result = validateCoSignerSignatures(tx.toXDR(), account, PASSPHRASE);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toMatch(/is invalid for this transaction/);
    });

    it("rejects a signature made over a different transaction", () => {
      const other = new TransactionBuilder(new Account(master.publicKey(), "43"), {
        fee: BASE_FEE,
        networkPassphrase: PASSPHRASE,
      })
        .addOperation(
          Operation.payment({
            destination: third.publicKey(),
            asset: Asset.native(),
            amount: "1",
          }),
        )
        .setTimeout(300)
        .build();
      other.sign(coSigner);

      const tx = buildTx();
      tx.sign(master);
      tx.signatures.push(other.signatures[0]);

      const result = validateCoSignerSignatures(tx.toXDR(), account, PASSPHRASE);
      expect(result.valid).toBe(false);
    });

    it("reports malformed XDR instead of throwing", () => {
      const result = validateCoSignerSignatures("not-xdr", account, PASSPHRASE);
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toMatch(/Invalid transaction XDR/);
    });
  });
});
