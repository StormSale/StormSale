import { describe, expect, it, vi } from "vitest";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import {
  PLACEHOLDER_CONTRACT_ID,
  buildSmokeTestSteps,
  formatExplorerTxUrl,
  isLiveTestnetEnabled,
  resolveSmokeTestConfig,
  runSmokeTest,
} from "../../scripts/testnet-smoke-test.mjs";

const VALID_CONTRACT_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

describe("testnet-smoke-test.mjs (#761)", () => {
  it("skips cleanly when LIVE_TESTNET is not 1", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(isLiveTestnetEnabled({})).toBe(false);
    expect(isLiveTestnetEnabled({ LIVE_TESTNET: "0" })).toBe(false);
    expect(isLiveTestnetEnabled({ LIVE_TESTNET: "1" })).toBe(true);

    const result = await runSmokeTest({});
    expect(result).toEqual({ skipped: true, transactions: [] });
    logSpy.mockRestore();
  });

  it("refuses placeholder or invalid contract IDs and non-Testnet passphrases", () => {
    expect(() => resolveSmokeTestConfig({ SOROBAN_CONTRACT_ID: PLACEHOLDER_CONTRACT_ID })).toThrow(
      /placeholder contract ID/i,
    );

    expect(() => resolveSmokeTestConfig({ SOROBAN_CONTRACT_ID: "not-a-contract" })).toThrow(
      /deployed Testnet Soroban contract ID/i,
    );

    expect(() =>
      resolveSmokeTestConfig({
        SOROBAN_CONTRACT_ID: VALID_CONTRACT_ID,
        VITE_STELLAR_NETWORK_PASSPHRASE: Networks.PUBLIC,
      }),
    ).toThrow(/non-Testnet passphrase/i);

    const cfg = resolveSmokeTestConfig({ SOROBAN_CONTRACT_ID: VALID_CONTRACT_ID });
    expect(cfg.contractId).toBe(VALID_CONTRACT_ID);
    expect(cfg.networkPassphrase).toBe(Networks.TESTNET);
  });

  it("formats valid Stellar Expert Testnet tx URLs and rejects invalid hashes", () => {
    const hash = "a".repeat(64);
    expect(formatExplorerTxUrl(hash)).toBe(`https://stellar.expert/explorer/testnet/tx/${hash}`);
    expect(() => formatExplorerTxUrl("bad-hash")).toThrow(/Invalid Stellar transaction hash/i);
  });

  it("builds all 4 lifecycle calls in order: create_campaign -> log_sale -> audit_sale -> claim_payout", () => {
    const steps = buildSmokeTestSteps({
      advertiser: Keypair.random(),
      affiliate: Keypair.random(),
      auditor: Keypair.random(),
      budgetStroops: 20_000_000n,
      saleAmountStroops: 10_000_000n,
      commissionBps: 1000,
      clearingPeriodSecs: 0,
    });
    expect(steps.map((s) => s.name)).toEqual([
      "create_campaign",
      "log_sale",
      "audit_sale",
      "claim_payout",
    ]);
    expect(steps[0].buildArgs({})).toHaveLength(4);
    expect(steps[1].buildArgs({ campaignId: 7 })).toHaveLength(4);
    expect(steps[2].buildArgs({ campaignId: 7, saleId: "smoke-1" })).toHaveLength(4);
    expect(steps[3].buildArgs({ campaignId: 7 })).toHaveLength(2);
  });
});
