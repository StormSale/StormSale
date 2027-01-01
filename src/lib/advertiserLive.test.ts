// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Address, Keypair, StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";

// The default contract id is an unset placeholder; use a well-formed one.
const VALID_CONTRACT = vi.hoisted(() => "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR");
vi.mock("../config/stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/stellar")>();
  return { ...actual, STELLAR_CONFIG: { ...actual.STELLAR_CONFIG, contractId: VALID_CONTRACT } };
});

const rpcServer = vi.hoisted(() => ({ current: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("./rpcFallback", () => ({
  rpcFallbackManager: {
    executeWithFallback: (op: (server: unknown) => Promise<unknown>) => op(rpcServer.current),
  },
}));

import {
  campaignCountFromInstance,
  campaignShareLink,
  canCreateCampaigns,
  createCampaignScArgs,
  decodeInstanceStorage,
  eventStartLedger,
  explorerTxUrl,
  fetchAdvertiserKpis,
  fetchOnChainRole,
  fundingBreakdown,
  isStellarTxHash,
  parseCampaign,
  parseCampaignId,
  readInstanceStorage,
  roleFromInstance,
  simulateCreateCampaignFee,
  targetedCampaignScArgs,
  totalFeeStroops,
  type ContractEvent,
  type InstanceEntry,
} from "./advertiserLive";

const ME = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
expect(CONTRACT).toBe(VALID_CONTRACT);
const HASH = "a".repeat(64);

const sym = (s: string) => xdr.ScVal.scvSymbol(s);

/** A contract-instance ledger entry built exactly as Soroban RPC returns it. */
function instanceEntry(storage: [xdr.ScVal, xdr.ScVal][]): xdr.LedgerEntryData {
  return xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.fromXdrObject({ v: 0 }),
      contract: new Address(CONTRACT).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableStellarAsset(),
          storage: storage.map(([key, val]) => new xdr.ScMapEntry({ key, val })),
        }),
      ),
    }),
  );
}

const roleKey = (address: string) => xdr.ScVal.scvVec([sym("Role"), new Address(address).toScVal()]);
const unitVariant = (name: string) => xdr.ScVal.scvVec([sym(name)]);

describe("on-chain role (#694)", () => {
  it("decodes the contract's instance storage", () => {
    const entries = decodeInstanceStorage(
      instanceEntry([
        [roleKey(ME), unitVariant("Advertiser")],
        [unitVariant("CampaignCount"), xdr.ScVal.scvU32(3)],
      ]),
    );
    expect(entries).toEqual([
      { key: ["Role", ME], value: ["Advertiser"] },
      { key: ["CampaignCount"], value: 3 },
    ]);
    expect(roleFromInstance(entries, ME)).toBe("Advertiser");
    expect(campaignCountFromInstance(entries)).toBe(3);
  });

  it("ignores ledger entries that are not a contract instance", () => {
    const notInstance = xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: xdr.ExtensionPoint.fromXdrObject({ v: 0 }),
        contract: new Address(CONTRACT).toScAddress(),
        key: sym("k"),
        durability: xdr.ContractDataDurability.persistent,
        val: xdr.ScVal.scvU32(1),
      }),
    );
    expect(decodeInstanceStorage(notInstance)).toEqual([]);
    const account = { type: "account" } as unknown as xdr.LedgerEntryData;
    expect(decodeInstanceStorage(account)).toEqual([]);
  });

  it("defaults to Affiliate, as check_role does, when no role is stored", () => {
    const entries: InstanceEntry[] = [
      { key: ["Role", OTHER], value: ["Admin"] },
      { key: ["Role", ME], value: ["NotARole"] },
    ];
    expect(roleFromInstance(entries, ME)).toBe("Affiliate");
    expect(roleFromInstance(entries, OTHER)).toBe("Admin");
    expect(roleFromInstance([{ key: ["Role", ME], value: "Auditor" }], ME)).toBe("Auditor");
  });

  it("admits only Advertiser and Admin to create_campaign", () => {
    expect(canCreateCampaigns("Advertiser")).toBe(true);
    expect(canCreateCampaigns("Admin")).toBe(true);
    expect(canCreateCampaigns("Affiliate")).toBe(false);
    expect(canCreateCampaigns("Auditor")).toBe(false);
  });

  it("reads the role through injected or live instance reads", async () => {
    const readInstance = vi.fn().mockResolvedValue([{ key: ["Role", ME], value: ["Admin"] }]);
    await expect(fetchOnChainRole(ME, { readInstance })).resolves.toBe("Admin");

    rpcServer.current = {
      getContractData: vi.fn().mockResolvedValue({
        val: instanceEntry([[roleKey(ME), unitVariant("Advertiser")]]),
      }),
    };
    await expect(fetchOnChainRole(ME)).resolves.toBe("Advertiser");
    const [contract, key, durability] = rpcServer.current.getContractData.mock.calls[0];
    expect(typeof contract).toBe("string");
    expect(key.type).toBe("scvLedgerKeyContractInstance");
    expect(durability).toBe("persistent");
    await expect(readInstanceStorage(CONTRACT)).resolves.toHaveLength(1);
  });

  it("treats a missing or invalid campaign count as zero", () => {
    expect(campaignCountFromInstance([])).toBe(0);
    expect(campaignCountFromInstance([{ key: ["CampaignCount"], value: -2 }])).toBe(0);
    expect(campaignCountFromInstance([{ key: "CampaignCount", value: 9 }])).toBe(9);
  });
});

describe("fee estimate (#697)", () => {
  beforeEach(() => {
    rpcServer.current = {};
  });

  it("builds the exact create_campaign arguments", () => {
    const args = createCampaignScArgs({
      advertiser: ME,
      commissionRatePercent: 12.5,
      clearingPeriodSecs: 86400,
      budgetStroops: 50_000_000n,
    });
    expect(args.map((a) => scValToNative(a))).toEqual([ME, 1250, 86400, 50_000_000n]);
    expect(args.map((a) => a.type)).toEqual(["scvAddress", "scvU32", "scvU32", "scvI128"]);
  });

  it("appends the audience code for create_targeted_campaign", () => {
    const base = { advertiser: ME, commissionRatePercent: 5, clearingPeriodSecs: 60, budgetStroops: 1n };
    expect(scValToNative(targetedCampaignScArgs({ ...base, audience: "B2B" })[4])).toBe(1);
    expect(scValToNative(targetedCampaignScArgs(base)[4])).toBe(0);
    expect(targetedCampaignScArgs(base)).toHaveLength(5);
  });

  it("simulates create_targeted_campaign for B2B campaigns", async () => {
    rpcServer.current = {
      getAccount: vi.fn().mockResolvedValue({
        accountId: () => ME,
        sequenceNumber: () => "1",
        incrementSequenceNumber: vi.fn(),
      }),
      simulateTransaction: vi.fn().mockResolvedValue({ error: "bad audience", latestLedger: 1 }),
    };
    await expect(
      simulateCreateCampaignFee({
        advertiser: ME,
        commissionRatePercent: 10,
        clearingPeriodSecs: 3600,
        budgetStroops: 10n,
        audience: "B2B",
      }),
    ).rejects.toThrow("create_targeted_campaign simulation failed: bad audience");
    const tx = rpcServer.current.simulateTransaction.mock.calls[0][0];
    const op = tx.operations[0];
    expect(op.func.invokeContract.functionName.toString()).toBe("create_targeted_campaign");
  });

  it("adds the base inclusion fee to the simulated resource fee", () => {
    expect(totalFeeStroops("12345")).toBe(12_445n);
    expect(totalFeeStroops(0)).toBe(100n);
  });

  it("simulates with the advertiser's real account and returns the fee", async () => {
    rpcServer.current = {
      getAccount: vi.fn().mockResolvedValue({
        accountId: () => ME,
        sequenceNumber: () => "1",
        incrementSequenceNumber: vi.fn(),
      }),
      simulateTransaction: vi.fn().mockResolvedValue({
        minResourceFee: "54321",
        transactionData: {},
        result: { retval: xdr.ScVal.scvU32(1) },
        latestLedger: 1,
        _parsed: true,
      }),
    };
    const fee = await simulateCreateCampaignFee({
      advertiser: ME,
      commissionRatePercent: 10,
      clearingPeriodSecs: 3600,
      budgetStroops: 10n,
    });
    expect(fee).toBe(54_421n);
    expect(rpcServer.current.getAccount).toHaveBeenCalledWith(ME);
  });

  it("surfaces a failed simulation instead of guessing a fee", async () => {
    rpcServer.current = {
      getAccount: vi.fn().mockResolvedValue({
        accountId: () => ME,
        sequenceNumber: () => "1",
        incrementSequenceNumber: vi.fn(),
      }),
      simulateTransaction: vi.fn().mockResolvedValue({
        error: "HostError: Error(Contract, #3)",
        latestLedger: 1,
        _parsed: true,
      }),
    };
    await expect(
      simulateCreateCampaignFee({
        advertiser: ME,
        commissionRatePercent: 10,
        clearingPeriodSecs: 3600,
        budgetStroops: 10n,
      }),
    ).rejects.toThrow("create_campaign simulation failed: HostError: Error(Contract, #3)");
  });

  it("checks spendable XLM against budget + fee to the stroop", () => {
    const exact = fundingBreakdown({
      budgetStroops: 99_990_000n,
      feeStroops: 10_000n,
      spendableXlm: 10,
      budgetIsXlm: true,
    });
    expect(exact).toMatchObject({ budgetXlm: 9.999, feeXlm: 0.001, totalXlm: 10, sufficient: true });

    const oneStroopShort = fundingBreakdown({
      budgetStroops: 99_990_001n,
      feeStroops: 10_000n,
      spendableXlm: 10,
      budgetIsXlm: true,
    });
    expect(oneStroopShort.sufficient).toBe(false);
    expect(oneStroopShort.shortfallXlm).toBeCloseTo(0.0000001, 10);
  });

  it("only needs XLM for the fee when the budget is another asset", () => {
    const usdc = fundingBreakdown({
      budgetStroops: 10_000_000_000n,
      feeStroops: 10_000n,
      spendableXlm: 0.5,
      budgetIsXlm: false,
    });
    expect(usdc.sufficient).toBe(true);
    const broke = fundingBreakdown({
      budgetStroops: 1n,
      feeStroops: 10_000n,
      spendableXlm: 0,
      budgetIsXlm: false,
    });
    expect(broke).toMatchObject({ sufficient: false, shortfallXlm: 0.001 });
  });
});

describe("receipt (#698)", () => {
  it("accepts only real Stellar transaction hashes", () => {
    expect(isStellarTxHash(HASH)).toBe(true);
    expect(isStellarTxHash(HASH.toUpperCase())).toBe(true);
    expect(isStellarTxHash(`0x${"a".repeat(64)}`)).toBe(false);
    expect(isStellarTxHash("tx_18c_abc")).toBe(false);
    expect(isStellarTxHash(undefined)).toBe(false);
    expect(isStellarTxHash(null)).toBe(false);
  });

  it("links the Stellar Expert testnet transaction page", () => {
    expect(explorerTxUrl(HASH)).toBe(`https://stellar.expert/explorer/testnet/tx/${HASH}`);
  });

  it("builds the share link from the on-chain campaign id", () => {
    expect(campaignShareLink(42, ME, "https://app.example")).toBe(
      `https://app.example/c/42?ref=${ME}`,
    );
    expect(campaignShareLink(42, null, "https://app.example")).toBe("https://app.example/c/42");
    expect(campaignShareLink(3, undefined, "")).toBe("http://localhost/c/3");
  });

  it("parses the u32 returned by create_campaign and nothing else", () => {
    expect(parseCampaignId(7)).toBe(7);
    expect(parseCampaignId(7n)).toBe(7);
    expect(parseCampaignId("12")).toBe(12);
    for (const bad of [undefined, null, 0, -1, 1.5, "12a", "", {}, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseCampaignId(bad)).toBeNull();
    }
  });
});

describe("overview KPIs (#699)", () => {
  const campaign = (id: number, advertiser: string, budget: bigint, active: boolean) => ({
    id,
    advertiser,
    commission_rate: 1000,
    clearing_period: 86400,
    budget,
    active,
    audience: ["B2C"],
  });

  it("normalizes get_campaign results", () => {
    expect(parseCampaign(campaign(2, ME, 5n, true))).toEqual({
      id: 2,
      advertiser: ME,
      budgetStroops: 5n,
      active: true,
    });
    expect(parseCampaign(null)).toBeNull();
    expect(parseCampaign("x")).toBeNull();
    expect(parseCampaign({ id: 0, advertiser: ME, budget: 1n })).toBeNull();
    expect(parseCampaign({ id: 1, advertiser: 3, budget: 1n })).toBeNull();
    expect(parseCampaign({ id: 1, advertiser: ME, budget: "lots" })).toBeNull();
  });

  it("aggregates only the advertiser's campaigns and events", async () => {
    const campaigns: Record<number, unknown> = {
      1: campaign(1, ME, 30_000_000n, true),
      2: campaign(2, OTHER, 990_000_000n, true),
      3: campaign(3, ME, 0n, false),
      4: campaign(4, ME, 120_000_000n, true),
    };
    const events: ContractEvent[] = [
      { topics: ["camp", "created", "b2c"], value: [1, ME, 30_000_000n], txHash: HASH },
      { topics: ["sale", "logged"], value: [1, OTHER, 100n, 10n] },
      { topics: ["sale", "logged"], value: [2, ME, 100n, 10n] },
      { topics: ["sale", "logged"], value: [4, OTHER, 100n, 10n] },
      { topics: ["payout", "claimed"], value: [1, OTHER, 25_000_000n] },
      { topics: ["payout", "claimed"], value: [2, OTHER, 5_000_000n] },
      { topics: ["payout", "claimed"], value: [4, OTHER, "bad"] },
      { topics: ["camp", "refund"], value: [3, ME, 10n] },
      { topics: ["operator", "set"], value: "not-a-tuple" },
    ];
    const getCampaign = vi.fn(async (id: number) => campaigns[id] ?? null);
    const kpis = await fetchAdvertiserKpis(ME, {
      readInstance: async () => [{ key: ["CampaignCount"], value: 4 }],
      getCampaign,
      fetchEvents: async () => events,
    });

    expect(getCampaign.mock.calls.map(([id]) => id)).toEqual([4, 3, 2, 1]);
    expect(kpis).toMatchObject({
      activeCampaigns: 2,
      totalCampaigns: 3,
      totalLockedEscrowXlm: 15,
      verifiedSales: 2,
      paidCommissionsXlm: 2.5,
      escrowByCampaign: [
        { id: 4, lockedXlm: 12 },
        { id: 1, lockedXlm: 3 },
      ],
    });
    // Newest first, other advertisers' campaigns excluded.
    expect(kpis.recentEvents.map((e) => e.topics.join("/"))).toEqual([
      "camp/refund",
      "payout/claimed",
      "payout/claimed",
      "sale/logged",
      "sale/logged",
    ]);
  });

  it("returns zeros, without reading events, when the advertiser has no campaigns", async () => {
    const fetchEvents = vi.fn();
    const kpis = await fetchAdvertiserKpis(ME, {
      readInstance: async () => [],
      getCampaign: vi.fn(),
      fetchEvents,
    });
    expect(kpis).toEqual({
      activeCampaigns: 0,
      totalCampaigns: 0,
      totalLockedEscrowXlm: 0,
      verifiedSales: 0,
      paidCommissionsXlm: 0,
      escrowByCampaign: [],
      recentEvents: [],
    });
    expect(fetchEvents).not.toHaveBeenCalled();
  });

  it("reads campaigns and events from Soroban RPC by default", async () => {
    const campaignScVal = xdr.ScVal.scvMap(
      [
        ["active", xdr.ScVal.scvBool(true)],
        ["advertiser", new Address(ME).toScVal()],
        ["budget", xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: 0n, lo: 20_000_000n }))],
        ["id", xdr.ScVal.scvU32(1)],
      ].map(([k, v]) => new xdr.ScMapEntry({ key: sym(k as string), val: v as xdr.ScVal })),
    );
    rpcServer.current = {
      getContractData: vi.fn().mockResolvedValue({
        val: instanceEntry([[unitVariant("CampaignCount"), xdr.ScVal.scvU32(1)]]),
      }),
      simulateTransaction: vi.fn().mockResolvedValue({
        minResourceFee: "1",
        transactionData: {},
        result: { retval: campaignScVal },
        latestLedger: 1,
        _parsed: true,
      }),
      getHealth: vi.fn().mockResolvedValue({ latestLedger: 500_000, oldestLedger: 450_000 }),
      getEvents: vi.fn().mockResolvedValue({
        events: [
          {
            topic: [sym("sale"), sym("logged")],
            value: xdr.ScVal.scvVec([
              xdr.ScVal.scvU32(1),
              new Address(OTHER).toScVal(),
              xdr.ScVal.scvU32(9),
              xdr.ScVal.scvU32(1),
            ]),
            txHash: HASH,
            ledgerClosedAt: "2026-12-01T00:00:00Z",
          },
        ],
      }),
    };
    const kpis = await fetchAdvertiserKpis(ME);
    expect(kpis).toMatchObject({ activeCampaigns: 1, totalLockedEscrowXlm: 2, verifiedSales: 1 });
    expect(kpis.recentEvents[0]).toMatchObject({ txHash: HASH, topics: ["sale", "logged"] });
    const request = rpcServer.current.getEvents.mock.calls[0][0];
    expect(request.startLedger).toBe(450_000);
    expect(request.filters[0].topics).toHaveLength(4);
  });

  it("reports a campaign the RPC cannot simulate as missing", async () => {
    rpcServer.current = {
      getContractData: vi.fn().mockResolvedValue({
        val: instanceEntry([[unitVariant("CampaignCount"), xdr.ScVal.scvU32(1)]]),
      }),
      simulateTransaction: vi.fn().mockResolvedValue({ error: "gone", latestLedger: 1 }),
    };
    await expect(fetchAdvertiserKpis(ME)).resolves.toMatchObject({ totalCampaigns: 0 });
  });

  it("clamps the event scan to the RPC's retention window", () => {
    expect(eventStartLedger(500_000, 450_000)).toBe(450_000);
    expect(eventStartLedger(500_000, 100)).toBe(400_000);
    expect(eventStartLedger(10, 0)).toBe(1);
  });
});
