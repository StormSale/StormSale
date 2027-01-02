import { Asset } from "@stellar/stellar-sdk";
import { ISSUERS, STELLAR_CONFIG } from "../../config/stellar";
import { AnchorError } from "./http";
import type { AnchorToml } from "./toml";

/**
 * The asset an anchor actually issues for `code`: its stellar.toml
 * [[CURRENCIES]] entry (anchors often issue their own USDC). When it lists
 * several, the app's configured issuer wins; with none, the app's issuer is used.
 */
export function anchorAsset(toml: AnchorToml, code: string): Asset {
  if (code === "XLM") return Asset.native();
  const appIssuer = (
    ISSUERS[STELLAR_CONFIG.network === "PUBLIC" ? "PUBLIC" : "TESTNET"] as Record<string, string>
  )[code];
  const listed = toml.currencies.filter((c) => c.code === code && c.issuer);
  if (listed.length > 0) {
    const match = listed.find((c) => c.issuer === appIssuer) ?? listed[0];
    return new Asset(code, match.issuer!);
  }
  if (!appIssuer) throw new AnchorError(`${toml.domain} does not list a ${code} issuer`);
  return new Asset(code, appIssuer);
}
