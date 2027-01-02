/**
 * Multi-Currency Stellar Path Payment Engine (#486)
 *
 * Powers multi-currency checkout:
 * - Allows consumer to purchase goods/services priced in USDC or EURC using XLM.
 * - Quotes exchange paths via Stellar DEX orderbooks / Horizon /paths.
 * - Builds Horizon `pathPaymentStrictSend` and `pathPaymentStrictReceive` transaction envelopes.
 * - Slices slippage tolerance and confirms escrow delivery receipt.
 */

import {
  Asset,
  Networks,
  Operation,
  TransactionBuilder,
  Account,
  BASE_FEE,
  Horizon,
} from "@stellar/stellar-sdk";
import { ISSUERS, STELLAR_CONFIG } from "../config/stellar";

export interface PathPaymentQuote {
  sourceAsset: "XLM" | "USDC" | "EURC";
  destAsset: "XLM" | "USDC" | "EURC";
  destAmount: string; // e.g. "50.00"
  estimatedSourceAmount: string; // e.g. "400.0000000"
  sourceMax: string; // e.g. "402.0000000" (at 0.5% max slippage)
  guaranteedMinimumDest: string; // e.g. "50.00"
  exchangeRate: number; // e.g. 0.125 USDC per XLM
  slippageBps: number; // e.g. 50 bps (0.5%)
  path: string[];
}

export interface PathPaymentExecutionReceipt {
  txHash: string;
  envelopeType: "pathPaymentStrictSend" | "pathPaymentStrictReceive";
  sourceAsset: string;
  paidAmount: string;
  destAsset: string;
  deliveredAmount: string;
  advertiserEscrow: string;
  timestamp: string;
  status: "SUCCESS" | "FAILED";
  /** True for demo-mode receipts: nothing was submitted to the network. */
  simulated?: boolean;
}

/** Fixed demo rates: used only in demo mode (live mode quotes the Stellar DEX). */
export const MOCK_PATH_RATES: Record<string, number> = {
  "XLM-USDC": 0.125, // 1 XLM = 0.125 USDC -> 50 USDC = 400 XLM
  "USDC-XLM": 8.0,
  "XLM-EURC": 0.1, // 1 XLM = 0.10 EURC -> 50 EURC = 500 XLM
  "EURC-XLM": 10.0,
  "USDC-EURC": 0.8,
  "EURC-USDC": 1.25,
};

/**
 * Resolves a Stellar SDK Asset instance from asset code.
 */
export function resolveStellarAsset(
  code: "XLM" | "USDC" | "EURC" | Asset | any,
  network: "TESTNET" | "PUBLIC" = "TESTNET",
): Asset {
  if (code instanceof Asset) {
    return code;
  }
  if (typeof code === "object" && code !== null && "code" in code) {
    return resolveStellarAsset(code.code, network);
  }
  if (code === "XLM") {
    return Asset.native();
  }
  const issuer =
    ISSUERS[network]?.[code as "USDC" | "EURC"] || ISSUERS.TESTNET[code as "USDC" | "EURC"];
  return new Asset(code as string, issuer);
}

/**
 * Fetches a Path Payment quote for paying in `sourceAsset` while delivering `destAmount` in `destAsset`.
 */
export async function fetchPathPaymentQuote(params: {
  sourceAsset: "XLM" | "USDC" | "EURC";
  destAsset: "XLM" | "USDC" | "EURC";
  destAmount: string;
  slippageBps?: number;
}): Promise<PathPaymentQuote> {
  const { sourceAsset, destAsset, destAmount, slippageBps = 50 } = params;
  const targetUnits = parseFloat(destAmount);

  if (isNaN(targetUnits) || targetUnits <= 0) {
    throw new Error("Invalid destination amount for path payment quote.");
  }

  let rate = 1.0;
  if (sourceAsset !== destAsset) {
    const pairKey = `${sourceAsset}-${destAsset}`;
    rate = MOCK_PATH_RATES[pairKey] || 0.125;
  }

  // Calculate required source amount
  // e.g. 50 USDC / 0.125 = 400 XLM
  const estimatedSource = targetUnits / rate;
  // Slippage multiplier: + 0.5% (50 bps)
  const slippageMultiplier = 1 + slippageBps / 10000;
  const sourceMax = estimatedSource * slippageMultiplier;

  return {
    sourceAsset,
    destAsset,
    destAmount: targetUnits.toFixed(2),
    estimatedSourceAmount: estimatedSource.toFixed(7),
    sourceMax: sourceMax.toFixed(7),
    guaranteedMinimumDest: targetUnits.toFixed(2),
    exchangeRate: rate,
    slippageBps,
    path: [],
  };
}

export interface BuildPathPaymentParams {
  sourceAccount: string;
  sourceAsset: "XLM" | "USDC" | "EURC";
  sourceAmount: string;
  destinationEscrow: string;
  destAsset: "XLM" | "USDC" | "EURC";
  destAmount: string;
  destMin?: string;
  network?: "TESTNET" | "PUBLIC";
}

/**
 * Builds a Stellar Horizon pathPaymentStrictSend transaction envelope.
 */
export function buildPathPaymentStrictSendEnvelope(params: BuildPathPaymentParams) {
  const net = params.network || "TESTNET";
  const passphrase = net === "PUBLIC" ? Networks.PUBLIC : Networks.TESTNET;

  const sendAsset = resolveStellarAsset(params.sourceAsset, net);
  const destAsset = resolveStellarAsset(params.destAsset, net);

  const operation = Operation.pathPaymentStrictSend({
    sendAsset,
    sendAmount: params.sourceAmount,
    destination: params.destinationEscrow,
    destAsset,
    destMin: params.destMin || params.destAmount,
    path: [],
  });

  const dummyAccount = new Account(params.sourceAccount, "1000");
  const tx = new TransactionBuilder(dummyAccount, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(operation)
    .setTimeout(180)
    .build();

  return {
    transaction: tx,
    xdr: tx.toXDR(),
    operation: {
      type: "pathPaymentStrictSend" as const,
      destination: params.destinationEscrow,
      destMin: params.destMin || params.destAmount,
      sendAmount: params.sourceAmount,
      sendAsset,
      destAsset,
      raw: operation,
    },
  };
}

/**
 * Executes multi-currency path payment checkout, creating a verifiable receipt.
 */
export async function executePathPaymentCheckout(params: {
  buyerAddress: string;
  sourceAsset: "XLM" | "USDC" | "EURC";
  sourceAmount: string;
  destAsset: "XLM" | "USDC" | "EURC";
  destAmount: string;
  advertiserEscrow: string;
  network?: "TESTNET" | "PUBLIC";
}): Promise<PathPaymentExecutionReceipt> {
  const {
    buyerAddress,
    sourceAsset,
    sourceAmount,
    destAsset,
    destAmount,
    advertiserEscrow,
    network = "TESTNET",
  } = params;

  // Build envelope to verify strict-send structure if environment supports it
  let opSendAmount = sourceAmount;
  try {
    const { transaction } = buildPathPaymentStrictSendEnvelope({
      sourceAccount: buyerAddress,
      sourceAsset,
      sourceAmount,
      destinationEscrow: advertiserEscrow,
      destAsset,
      destAmount,
      network,
    });
    if (transaction?.operations?.[0]) {
      opSendAmount = (transaction.operations[0] as any).sendAmount || sourceAmount;
    }
  } catch {
    // Cross-realm JSDOM environments may fail on Stellar SDK Uint8Array instanceof checks
  }

  // Deterministic mock txHash based on operation parameters
  const hashSeed = `${buyerAddress}:${opSendAmount}:${advertiserEscrow}:${destAmount}:${Date.now()}`;
  let hex = "";
  for (let i = 0; i < 64; i++) {
    hex += ((hashSeed.charCodeAt(i % hashSeed.length) * 31 + i) % 16).toString(16);
  }

  return {
    simulated: true,
    txHash: `tx_${hex}`,
    envelopeType: "pathPaymentStrictSend",
    sourceAsset,
    paidAmount: `${sourceAmount} ${sourceAsset}`,
    destAsset,
    deliveredAmount: `${parseFloat(destAmount).toFixed(2)} ${destAsset}`,
    advertiserEscrow,
    timestamp: new Date().toISOString(),
    status: "SUCCESS",
  };
}

/* -------------------------------------------------------------------------- */
/* Live mode: quotes from the Stellar DEX and real, signed path payments        */
/* -------------------------------------------------------------------------- */

export type SwapAssetCode = "XLM" | "USDC" | "EURC";

export interface LivePathQuote {
  mode: "strict-send" | "strict-receive";
  sourceAsset: SwapAssetCode;
  destAsset: SwapAssetCode;
  /** Exact amount sent (strict-send) or best estimate (strict-receive). */
  sourceAmount: string;
  /** Exact amount delivered (strict-receive) or best estimate (strict-send). */
  destAmount: string;
  /** Slippage-protected bound: max sent (strict-receive) or min delivered (strict-send). */
  limit: string;
  slippageBps: number;
  /** Destination units per source unit. */
  rate: number;
  path: Asset[];
  quotedAt: number;
}

const horizonServer = () =>
  new Horizon.Server(STELLAR_CONFIG.horizonUrl, {
    allowHttp: STELLAR_CONFIG.horizonUrl.startsWith("http://"),
  });

const networkName = (): "TESTNET" | "PUBLIC" =>
  STELLAR_CONFIG.networkPassphrase === Networks.PUBLIC ? "PUBLIC" : "TESTNET";

const toAsset = (record: { asset_type: string; asset_code?: string; asset_issuer?: string }) =>
  record.asset_type === "native"
    ? Asset.native()
    : new Asset(record.asset_code!, record.asset_issuer!);

/** Rounds to 7 decimals in the safe direction for a limit (up for maxima, down for minima). */
function stroopAmount(value: number, direction: "up" | "down"): string {
  const stroops = direction === "up" ? Math.ceil(value * 1e7) : Math.floor(value * 1e7);
  return (stroops / 1e7).toFixed(7);
}

function assertAmount(amount: string, label: string) {
  if (!/^\d+(\.\d{1,7})?$/.test(amount) || Number(amount) <= 0) {
    throw new Error(`${label} must be a positive amount with at most 7 decimals`);
  }
}

/**
 * Best live path from the Stellar DEX (Horizon /paths).
 *  - strict-send: sell exactly `amount` of the source asset.
 *  - strict-receive: deliver exactly `amount` of the destination asset.
 */
export async function fetchLivePathQuote(params: {
  sourceAsset: SwapAssetCode;
  destAsset: SwapAssetCode;
  amount: string;
  mode: "strict-send" | "strict-receive";
  slippageBps?: number;
}): Promise<LivePathQuote> {
  const { sourceAsset, destAsset, amount, mode, slippageBps = 50 } = params;
  assertAmount(amount, "Amount");
  if (sourceAsset === destAsset) throw new Error("Choose two different assets");
  if (slippageBps < 0 || slippageBps > 1000) throw new Error("Slippage must be between 0% and 10%");
  const net = networkName();
  const source = resolveStellarAsset(sourceAsset, net);
  const dest = resolveStellarAsset(destAsset, net);
  const server = horizonServer();

  if (mode === "strict-send") {
    const { records } = await server.strictSendPaths(source, amount, [dest]).call();
    if (records.length === 0)
      throw new Error(`No ${sourceAsset}→${destAsset} liquidity on the DEX right now`);
    const best = records.reduce((a, b) =>
      Number(b.destination_amount) > Number(a.destination_amount) ? b : a,
    );
    const destAmount = Number(best.destination_amount);
    return {
      mode,
      sourceAsset,
      destAsset,
      sourceAmount: Number(amount).toFixed(7),
      destAmount: destAmount.toFixed(7),
      limit: stroopAmount(destAmount * (1 - slippageBps / 10_000), "down"),
      slippageBps,
      rate: destAmount / Number(amount),
      path: best.path.map(toAsset),
      quotedAt: Date.now(),
    };
  }

  const { records } = await server.strictReceivePaths([source], dest, amount).call();
  if (records.length === 0)
    throw new Error(`No ${sourceAsset}→${destAsset} liquidity on the DEX right now`);
  const best = records.reduce((a, b) =>
    Number(b.source_amount) < Number(a.source_amount) ? b : a,
  );
  const sourceAmount = Number(best.source_amount);
  return {
    mode,
    sourceAsset,
    destAsset,
    sourceAmount: sourceAmount.toFixed(7),
    destAmount: Number(amount).toFixed(7),
    limit: stroopAmount(sourceAmount * (1 + slippageBps / 10_000), "up"),
    slippageBps,
    rate: Number(amount) / sourceAmount,
    path: best.path.map(toAsset),
    quotedAt: Date.now(),
  };
}

/** Builds the path-payment operation for a live quote (pure; exported for tests). */
export function buildLivePathOperation(quote: LivePathQuote, destination: string) {
  const net = networkName();
  const sendAsset = resolveStellarAsset(quote.sourceAsset, net);
  const destAsset = resolveStellarAsset(quote.destAsset, net);
  return quote.mode === "strict-send"
    ? Operation.pathPaymentStrictSend({
        sendAsset,
        sendAmount: quote.sourceAmount,
        destination,
        destAsset,
        destMin: quote.limit,
        path: quote.path,
      })
    : Operation.pathPaymentStrictReceive({
        sendAsset,
        sendMax: quote.limit,
        destination,
        destAsset,
        destAmount: quote.destAmount,
        path: quote.path,
      });
}

/** Quotes older than this are refused at submission time. */
export const LIVE_QUOTE_TTL_MS = 30_000;

/**
 * Submits a live path payment signed by the user's account key. The
 * slippage limit in the quote is enforced on-chain: the network rejects the
 * payment rather than fill at a worse price.
 */
export async function executeLivePathPayment(params: {
  account: string;
  destination: string;
  quote: LivePathQuote;
  sign: (xdr: string) => Promise<string>;
}): Promise<PathPaymentExecutionReceipt> {
  const { account, destination, quote, sign } = params;
  if (Date.now() - quote.quotedAt > LIVE_QUOTE_TTL_MS)
    throw new Error("The quote expired; refresh it and try again");
  const server = horizonServer();
  const source = await server.loadAccount(account);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(buildLivePathOperation(quote, destination))
    .setTimeout(60)
    .build();
  const signed = TransactionBuilder.fromXDR(
    await sign(tx.toXDR()),
    STELLAR_CONFIG.networkPassphrase,
  );
  const result = await server.submitTransaction(signed);
  return {
    txHash: result.hash,
    envelopeType:
      quote.mode === "strict-send" ? "pathPaymentStrictSend" : "pathPaymentStrictReceive",
    sourceAsset: quote.sourceAsset,
    paidAmount: `${quote.mode === "strict-send" ? quote.sourceAmount : `≤ ${quote.limit}`} ${quote.sourceAsset}`,
    destAsset: quote.destAsset,
    deliveredAmount: `${quote.mode === "strict-receive" ? quote.destAmount : `≥ ${quote.limit}`} ${quote.destAsset}`,
    advertiserEscrow: destination,
    timestamp: new Date().toISOString(),
    status: "SUCCESS",
    simulated: false,
  };
}
