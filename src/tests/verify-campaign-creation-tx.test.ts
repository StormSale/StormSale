// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Account, Contract, StrKey, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";

// The placeholder contract id in test config is not a valid StrKey, so pin
// a real escrow id for the deployment under verification.
const ESCROW = StrKey.encodeContract(Buffer.alloc(32, 9));
vi.mock("../config/stellar", async (importOriginal) => {
  const original = await importOriginal<typeof import("../config/stellar")>();
  const { StrKey: SK } = await import("@stellar/stellar-sdk");
  return {
    ...original,
    STELLAR_CONFIG: {
      ...original.STELLAR_CONFIG,
      contractId: SK.encodeContract(Buffer.alloc(32, 9)),
    },
  };
});

import { STELLAR_CONFIG } from "../config/stellar";
import { rpcFallbackManager } from "../lib/rpcFallback";
import { isCampaignCreationEnvelope, verifyCampaignCreationTx } from "../lib/stellar";

const HASH = "a".repeat(64);
const OTHER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));

function envelopeFor(contractId: string, entrypoint: string) {
  const account = new Account(StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 3)), "1");
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(new Contract(contractId).call(entrypoint))
    .setTimeout(0)
    .build();
  return tx.toEnvelope();
}

function mockGetTransaction(envelopeXdr: unknown) {
  vi.spyOn(rpcFallbackManager, "executeWithFallback").mockImplementation(async (fn: any) =>
    fn({
      getTransaction: async () => ({
        status: "SUCCESS",
        envelopeXdr,
        returnValue: nativeToScVal(7, { type: "u32" }),
      }),
    }),
  );
}

describe("verifyCampaignCreationTx contract/entrypoint verification", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("accepts create_campaign on the deployment escrow", async () => {
    mockGetTransaction(envelopeFor(ESCROW, "create_campaign"));
    await expect(verifyCampaignCreationTx(HASH)).resolves.toEqual({ campaignId: 7 });
  });

  it("accepts create_targeted_campaign on the deployment escrow", async () => {
    mockGetTransaction(envelopeFor(ESCROW, "create_targeted_campaign"));
    await expect(verifyCampaignCreationTx(`  ${HASH.toUpperCase()} `)).resolves.toEqual({
      campaignId: 7,
    });
  });

  it("rejects a creation entrypoint on a different contract", async () => {
    mockGetTransaction(envelopeFor(OTHER_CONTRACT, "create_campaign"));
    await expect(verifyCampaignCreationTx(HASH)).resolves.toBeNull();
  });

  it("rejects a non-creation entrypoint on the escrow", async () => {
    mockGetTransaction(envelopeFor(ESCROW, "log_sale"));
    await expect(verifyCampaignCreationTx(HASH)).resolves.toBeNull();
  });

  it("envelope check is false for garbage input", () => {
    expect(isCampaignCreationEnvelope({} as never)).toBe(false);
  });
});
