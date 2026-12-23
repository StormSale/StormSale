import { AnchorError, anchorFetch } from "./http";
import type { AnchorToml } from "./toml";

/** SEP-38 asset identifiers: "stellar:USDC:G..." or "iso4217:USD". */
export const stellarAssetId = (code: string, issuer?: string | null) =>
  code === "XLM" || code === "native" ? "stellar:native" : `stellar:${code}:${issuer}`;
export const fiatAssetId = (currency: string) => `iso4217:${currency.toUpperCase()}`;

export interface Sep38AssetInfo {
  asset: string;
  country_codes?: string[];
  sell_delivery_methods?: { name: string; description: string }[];
  buy_delivery_methods?: { name: string; description: string }[];
}

export interface Sep38Price {
  total_price: string;
  price: string;
  sell_amount: string;
  buy_amount: string;
  fee?: { total: string; asset: string };
}

export interface Sep38Quote extends Sep38Price {
  id: string;
  expires_at: string;
  sell_asset: string;
  buy_asset: string;
}

export interface PriceRequest {
  sellAsset: string;
  buyAsset: string;
  sellAmount?: string;
  buyAmount?: string;
  /** "sep24" for interactive ramps, "sep6"/"sep31" otherwise. */
  context?: "sep24" | "sep6" | "sep31";
}

function quoteServer(toml: AnchorToml): string {
  if (!toml.quoteServer) throw new AnchorError(`${toml.domain} does not offer SEP-38 quotes`);
  return toml.quoteServer;
}

function query(req: PriceRequest) {
  if (!!req.sellAmount === !!req.buyAmount)
    throw new AnchorError("Give exactly one of sell amount or buy amount");
  const params = new URLSearchParams({
    sell_asset: req.sellAsset,
    buy_asset: req.buyAsset,
    context: req.context ?? "sep24",
  });
  if (req.sellAmount) params.set("sell_amount", req.sellAmount);
  if (req.buyAmount) params.set("buy_amount", req.buyAmount);
  return params;
}

export async function fetchQuoteAssets(toml: AnchorToml): Promise<Sep38AssetInfo[]> {
  const res = await anchorFetch<{ assets?: Sep38AssetInfo[] }>(`${quoteServer(toml)}/info`);
  return res.assets ?? [];
}

/** Indicative price (no commitment). */
export async function fetchPrice(
  toml: AnchorToml,
  req: PriceRequest,
  token?: string,
): Promise<Sep38Price> {
  return anchorFetch<Sep38Price>(`${quoteServer(toml)}/price?${query(req).toString()}`, { token });
}

/** Firm quote: the anchor honours this rate until `expires_at` (requires SEP-10). */
export async function requestFirmQuote(
  toml: AnchorToml,
  token: string,
  req: PriceRequest,
): Promise<Sep38Quote> {
  if (!!req.sellAmount === !!req.buyAmount)
    throw new AnchorError("Give exactly one of sell amount or buy amount");
  const body: Record<string, string> = {
    sell_asset: req.sellAsset,
    buy_asset: req.buyAsset,
    context: req.context ?? "sep24",
  };
  if (req.sellAmount) body.sell_amount = req.sellAmount;
  if (req.buyAmount) body.buy_amount = req.buyAmount;
  const quote = await anchorFetch<Sep38Quote>(`${quoteServer(toml)}/quote`, {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!quote.id || !quote.expires_at) throw new AnchorError("The anchor returned an invalid quote");
  if (new Date(quote.expires_at).getTime() <= Date.now())
    throw new AnchorError("The anchor returned an expired quote");
  return quote;
}
