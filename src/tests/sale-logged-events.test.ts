// @vitest-environment node
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { SorobanEventStreamEngine, parseEventTopicName } from "../lib/sorobanEvents";
import { parseSaleLoggedEvent } from "../hooks/useSaleLoggedToasts";

const ME = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const XLM = 10_000_000n;

const symbol = (name: string) => nativeToScVal(name, { type: "symbol" }).toXDR("base64");

/** The exact payload `log_sale` publishes: (campaign_id, affiliate, amount, commission). */
const saleValue = (affiliate: string, campaignId = 7, amount = 1000n, commission = 50n) =>
  xdr.ScVal.scvVec([
    nativeToScVal(campaignId, { type: "u32" }),
    new Address(affiliate).toScVal(),
    nativeToScVal(amount * XLM, { type: "i128" }),
    nativeToScVal(commission * XLM, { type: "i128" }),
  ]).toXDR("base64");

describe("contract event topics (#718)", () => {
  it("maps the escrow contract's XDR topics to the app's topic names", () => {
    expect(parseEventTopicName([symbol("sale"), symbol("logged")])).toBe("log_sale");
    expect(parseEventTopicName([symbol("payout"), symbol("claimed")])).toBe("claim_payout");
    expect(parseEventTopicName([symbol("camp"), symbol("created")])).toBe("create_campaign");
    expect(parseEventTopicName([symbol("operator"), symbol("set")])).toBe("operator:set");
    // Plain-text topics keep their existing behaviour.
    expect(parseEventTopicName(["custom_admin_event"])).toBe("custom_admin_event");
  });

  it("names a live RPC sale event log_sale end to end", async () => {
    const onEvent = vi.fn();
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: {
          events: [
            {
              id: "0001-1",
              type: "contract",
              ledger: 100,
              topic: [symbol("sale"), symbol("logged")],
              value: saleValue(ME),
            },
          ],
        },
      }),
    });
    const engine = new SorobanEventStreamEngine({
      rpcUrl: "https://rpc.test",
      contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      fetchFn: fetchFn as unknown as typeof fetch,
      onEvent,
    });
    engine.start();
    await engine.poll();
    engine.stop();
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ topicName: "log_sale" }));
  });
});

describe("parseSaleLoggedEvent (#718)", () => {
  it("decodes (campaign_id, affiliate, amount, commission) from XDR", () => {
    expect(parseSaleLoggedEvent({ value: saleValue(ME) })).toEqual({
      campaignId: 7,
      affiliate: ME,
      amount: 1000,
      commission: 50,
    });
  });

  it("rejects payloads that are not a sale tuple", () => {
    expect(parseSaleLoggedEvent({ value: symbol("noise") })).toBeNull();
    expect(parseSaleLoggedEvent({ value: [7, ME] })).toBeNull();
    expect(parseSaleLoggedEvent({ value: "%%%not-xdr" })).toBeNull();
  });
});
