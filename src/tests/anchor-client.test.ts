// @vitest-environment node
// Node environment: ed25519 / XDR operations reject jsdom-realm Uint8Arrays.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  WebAuth,
} from "@stellar/stellar-sdk";
import {
  anchorAsset,
  authenticateWithAnchor,
  clearAnchorTomlCache,
  fetchAnchorToml,
  forgetAnchorTokens,
  normalizeAnchorDomain,
  parseTomlCurrencies,
  parseTopLevelToml,
  requestFirmQuote,
  sendWithdrawalPayment,
  startInteractive,
  type AnchorToml,
} from "../lib/anchor";
import {
  buildLivePathOperation,
  fetchLivePathQuote,
  LIVE_QUOTE_TTL_MS,
  executeLivePathPayment,
} from "../lib/pathPayment";
import { STELLAR_CONFIG, ISSUERS } from "../config/stellar";

const DOMAIN = "testanchor.stellar.org";
const server = Keypair.random();
const client = Keypair.random();
const ANCHOR_USDC = Keypair.random().publicKey();

const TOML = `
NETWORK_PASSPHRASE = "${Networks.TESTNET}"
SIGNING_KEY = "${server.publicKey()}"
WEB_AUTH_ENDPOINT = "https://${DOMAIN}/auth"
TRANSFER_SERVER_SEP0024 = "https://${DOMAIN}/sep24"
ANCHOR_QUOTE_SERVER = "https://${DOMAIN}/sep38"

[DOCUMENTATION]
ORG_NAME = "Test Anchor"

[[CURRENCIES]]
code = "USDC"
issuer = "${ANCHOR_USDC}"

[[CURRENCIES]]
code = "SRT"
issuer = "${Keypair.random().publicKey()}"
`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const toml = (): AnchorToml => ({
  domain: DOMAIN,
  networkPassphrase: Networks.TESTNET,
  signingKey: server.publicKey(),
  webAuthEndpoint: `https://${DOMAIN}/auth`,
  transferServerSep24: `https://${DOMAIN}/sep24`,
  quoteServer: `https://${DOMAIN}/sep38`,
  orgName: "Test Anchor",
  currencies: [{ code: "USDC", issuer: ANCHOR_USDC }],
});

const signer = vi.fn(async (xdr: string) => {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
  tx.sign(client);
  return tx.toXDR();
});

beforeEach(() => {
  forgetAnchorTokens();
  clearAnchorTomlCache();
  signer.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("stellar.toml (SEP-1)", () => {
  it("parses top-level keys and [[CURRENCIES]]", () => {
    const top = parseTopLevelToml(TOML);
    expect(top.SIGNING_KEY).toBe(server.publicKey());
    expect(top.ORG_NAME).toBeUndefined(); // inside [DOCUMENTATION], not top-level
    expect(parseTomlCurrencies(TOML)).toEqual([
      { code: "USDC", issuer: ANCHOR_USDC },
      { code: "SRT", issuer: expect.any(String) },
    ]);
  });

  it("normalizes domains and refuses anything that is not a host", () => {
    expect(normalizeAnchorDomain(" https://TestAnchor.Stellar.org/ ")).toBe(DOMAIN);
    expect(() => normalizeAnchorDomain("javascript:alert(1)")).toThrow();
    expect(() => normalizeAnchorDomain("not a domain")).toThrow();
  });

  it("loads the toml over https and rejects an anchor on another network", async () => {
    const fetchMock = vi.fn(async () => new Response(TOML));
    vi.stubGlobal("fetch", fetchMock);
    const loaded = await fetchAnchorToml(DOMAIN);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://${DOMAIN}/.well-known/stellar.toml`,
      expect.anything(),
    );
    expect(loaded.transferServerSep24).toBe(`https://${DOMAIN}/sep24`);
    expect(loaded.orgName).toBe("Test Anchor");

    clearAnchorTomlCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(TOML.replace(Networks.TESTNET, Networks.PUBLIC))),
    );
    await expect(fetchAnchorToml(DOMAIN)).rejects.toThrow(/different Stellar network/);
  });

  it("refuses non-https service URLs from the toml", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(TOML.replace(`https://${DOMAIN}/sep24`, `http://${DOMAIN}/sep24`)),
      ),
    );
    await expect(fetchAnchorToml(DOMAIN)).rejects.toThrow(/https/);
  });

  it("uses the anchor's own issuer for its assets", () => {
    expect(anchorAsset(toml(), "USDC").getIssuer()).toBe(ANCHOR_USDC);
    expect(anchorAsset({ ...toml(), currencies: [] }, "USDC").getIssuer()).toBe(
      ISSUERS.TESTNET.USDC,
    );
    expect(anchorAsset(toml(), "XLM").isNative()).toBe(true);
  });
});

describe("SEP-10 web authentication", () => {
  const challengeFor = (account: string, signingKey = server) =>
    WebAuth.buildChallengeTx(signingKey, account, DOMAIN, 300, Networks.TESTNET, DOMAIN);

  it("verifies the challenge, signs it with the account key and caches the token", async () => {
    const token = `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.s`;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method || init.method === "GET") {
        expect(url).toContain(`account=${client.publicKey()}`);
        return json({
          transaction: challengeFor(client.publicKey()),
          network_passphrase: Networks.TESTNET,
        });
      }
      const { transaction } = JSON.parse(init.body as string);
      const tx = TransactionBuilder.fromXDR(transaction, Networks.TESTNET);
      expect(tx.signatures).toHaveLength(2); // server + client
      return json({ token });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(authenticateWithAnchor(toml(), client.publicKey(), signer)).resolves.toBe(token);
    await expect(authenticateWithAnchor(toml(), client.publicKey(), signer)).resolves.toBe(token);
    expect(signer).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never signs a challenge that is not signed by the toml SIGNING_KEY", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ transaction: challengeFor(client.publicKey(), Keypair.random()) })),
    );
    await expect(authenticateWithAnchor(toml(), client.publicKey(), signer)).rejects.toThrow(
      /failed verification/,
    );
    expect(signer).not.toHaveBeenCalled();
  });

  it("never signs a challenge issued for a different account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ transaction: challengeFor(Keypair.random().publicKey()) })),
    );
    await expect(authenticateWithAnchor(toml(), client.publicKey(), signer)).rejects.toThrow();
    expect(signer).not.toHaveBeenCalled();
  });

  it("never signs an arbitrary transaction posing as a challenge", async () => {
    const source = {
      accountId: () => server.publicKey(),
      sequenceNumber: () => "41",
      incrementSequenceNumber: () => {},
    };
    const payment = new TransactionBuilder(source as never, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        (await import("@stellar/stellar-sdk")).Operation.payment({
          source: client.publicKey(),
          destination: server.publicKey(),
          asset: Asset.native(),
          amount: "1000",
        }),
      )
      .setTimeout(300)
      .build();
    payment.sign(server);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ transaction: payment.toXDR() })),
    );
    await expect(authenticateWithAnchor(toml(), client.publicKey(), signer)).rejects.toThrow(
      /failed verification/,
    );
    expect(signer).not.toHaveBeenCalled();
  });
});

describe("SEP-24 and SEP-38", () => {
  it("starts an interactive withdrawal with auth, quote and callback", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer jwt");
      const body = JSON.parse(init?.body as string);
      expect(body).toMatchObject({
        asset_code: "USDC",
        asset_issuer: ANCHOR_USDC,
        account: client.publicKey(),
        quote_id: "q1",
        on_change_callback: "https://api.example/api/ramps/callback/tok",
      });
      return json({
        type: "interactive_customer_info_needed",
        id: "tx1",
        url: `https://${DOMAIN}/sep24/flow?token=x`,
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const started = await startInteractive(toml(), "jwt", {
      kind: "withdrawal",
      assetCode: "USDC",
      assetIssuer: ANCHOR_USDC,
      account: client.publicKey(),
      quoteId: "q1",
      callbackUrl: "https://api.example/api/ramps/callback/tok",
    });
    expect(started).toEqual({ id: "tx1", url: `https://${DOMAIN}/sep24/flow?token=x` });
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://${DOMAIN}/sep24/transactions/withdraw/interactive`,
    );
  });

  it("refuses a non-https interactive URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({ type: "interactive_customer_info_needed", id: "t", url: "javascript:alert(1)" }),
      ),
    );
    await expect(
      startInteractive(toml(), "jwt", {
        kind: "deposit",
        assetCode: "USDC",
        account: client.publicKey(),
      }),
    ).rejects.toThrow();
  });

  it("surfaces anchor errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "asset not supported" }, 400)),
    );
    await expect(
      startInteractive(toml(), "jwt", {
        kind: "deposit",
        assetCode: "USDC",
        account: client.publicKey(),
      }),
    ).rejects.toThrow("asset not supported");
  });

  it("requests a firm quote and rejects an expired one", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          id: "q1",
          expires_at: future,
          price: "1.01",
          total_price: "1.02",
          sell_amount: "100",
          buy_amount: "98",
          sell_asset: "a",
          buy_asset: "b",
        }),
      ),
    );
    const quote = await requestFirmQuote(toml(), "jwt", {
      sellAsset: "a",
      buyAsset: "b",
      sellAmount: "100",
    });
    expect(quote.id).toBe("q1");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          id: "q2",
          expires_at: new Date(Date.now() - 1000).toISOString(),
          price: "1",
          total_price: "1",
          sell_amount: "1",
          buy_amount: "1",
        }),
      ),
    );
    await expect(
      requestFirmQuote(toml(), "jwt", { sellAsset: "a", buyAsset: "b", sellAmount: "1" }),
    ).rejects.toThrow(/expired/);
    await expect(
      requestFirmQuote(toml(), "jwt", { sellAsset: "a", buyAsset: "b" }),
    ).rejects.toThrow(/exactly one/);
  });

  it("checks the anchor's payment instructions before building a withdrawal payment", async () => {
    const asset = new Asset("USDC", ANCHOR_USDC);
    const base = {
      id: "t",
      kind: "withdrawal" as const,
      amount_in: "10",
      withdraw_anchor_account: server.publicKey(),
    };
    await expect(
      sendWithdrawalPayment(
        client.publicKey(),
        { ...base, status: "pending_anchor" },
        asset,
        signer,
      ),
    ).rejects.toThrow(/not waiting/);
    await expect(
      sendWithdrawalPayment(
        client.publicKey(),
        { ...base, status: "pending_user_transfer_start", withdraw_anchor_account: "nope" },
        asset,
        signer,
      ),
    ).rejects.toThrow(/valid account/);
    await expect(
      sendWithdrawalPayment(
        client.publicKey(),
        { ...base, status: "pending_user_transfer_start", amount_in: "-1" },
        asset,
        signer,
      ),
    ).rejects.toThrow(/valid withdrawal amount/);
    expect(signer).not.toHaveBeenCalled();
  });
});

describe("live path payments", () => {
  const usdc = new Asset("USDC", ISSUERS.TESTNET.USDC);

  it("quotes strict-send from the DEX with a slippage-protected minimum", async () => {
    vi.spyOn(Horizon.Server.prototype, "strictSendPaths").mockReturnValue({
      call: async () => ({
        records: [
          { destination_amount: "1.1000000", path: [] },
          { destination_amount: "1.2500000", path: [{ asset_type: "native" }] },
        ],
      }),
    } as never);
    const quote = await fetchLivePathQuote({
      sourceAsset: "XLM",
      destAsset: "USDC",
      amount: "10",
      mode: "strict-send",
      slippageBps: 100,
    });
    expect(quote.destAmount).toBe("1.2500000");
    expect(quote.limit).toBe("1.2375000"); // 1% below, rounded down
    expect(quote.rate).toBeCloseTo(0.125);
    expect(quote.path).toHaveLength(1);

    const op = Operation.fromXDRObject(
      buildLivePathOperation(quote, client.publicKey()),
    ) as Operation.PathPaymentStrictSend;
    expect(op.type).toBe("pathPaymentStrictSend");
    expect(op.destMin).toBe("1.2375000");
    expect(op.sendAmount).toBe("10.0000000");
  });

  it("quotes strict-receive with a maximum rounded up", async () => {
    vi.spyOn(Horizon.Server.prototype, "strictReceivePaths").mockReturnValue({
      call: async () => ({
        records: [
          { source_amount: "400.0000001", path: [] },
          { source_amount: "401", path: [] },
        ],
      }),
    } as never);
    const quote = await fetchLivePathQuote({
      sourceAsset: "XLM",
      destAsset: "USDC",
      amount: "50",
      mode: "strict-receive",
    });
    expect(quote.sourceAmount).toBe("400.0000001");
    expect(Number(quote.limit)).toBeGreaterThanOrEqual(400.0000001 * 1.005);
    const op = Operation.fromXDRObject(
      buildLivePathOperation(quote, client.publicKey()),
    ) as Operation.PathPaymentStrictReceive;
    expect(op.type).toBe("pathPaymentStrictReceive");
    expect(op.sendMax).toBe(quote.limit);
    expect(op.destAmount).toBe("50.0000000");
  });

  it("rejects bad input, missing liquidity and stale quotes", async () => {
    await expect(
      fetchLivePathQuote({
        sourceAsset: "XLM",
        destAsset: "XLM",
        amount: "1",
        mode: "strict-send",
      }),
    ).rejects.toThrow();
    await expect(
      fetchLivePathQuote({
        sourceAsset: "XLM",
        destAsset: "USDC",
        amount: "1.12345678",
        mode: "strict-send",
      }),
    ).rejects.toThrow();
    vi.spyOn(Horizon.Server.prototype, "strictSendPaths").mockReturnValue({
      call: async () => ({ records: [] }),
    } as never);
    await expect(
      fetchLivePathQuote({
        sourceAsset: "XLM",
        destAsset: "USDC",
        amount: "1",
        mode: "strict-send",
      }),
    ).rejects.toThrow(/liquidity/);
    const stale = {
      mode: "strict-send" as const,
      sourceAsset: "XLM" as const,
      destAsset: "USDC" as const,
      sourceAmount: "1.0000000",
      destAmount: "0.1",
      limit: "0.1",
      slippageBps: 50,
      rate: 0.1,
      path: [],
      quotedAt: Date.now() - LIVE_QUOTE_TTL_MS - 1,
    };
    await expect(
      executeLivePathPayment({
        account: client.publicKey(),
        destination: client.publicKey(),
        quote: stale,
        sign: signer,
      }),
    ).rejects.toThrow(/expired/);
    expect(usdc.getCode()).toBe("USDC");
    expect(STELLAR_CONFIG.networkPassphrase).toBe(Networks.TESTNET);
  });
});
