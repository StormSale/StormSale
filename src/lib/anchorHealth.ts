/**
 * Availability gates for the payout features that depend on external
 * infrastructure (issue #733).
 *
 * On Testnet the live bank off-ramp or the DEX pools may not exist, so the
 * UI must say which features are live instead of letting a user start a flow
 * that cannot finish. Nothing here fakes a success: an unreachable anchor,
 * an anchor that does not offer withdrawals, or an unconfigured mainnet
 * integration all report `unavailable` with a reason a person can read.
 */

import { STELLAR_CONFIG } from "../config/stellar";
import { discoverTransferServer } from "./sep24";

export type StellarNetworkName = "TESTNET" | "PUBLIC";

export type FeatureAvailability =
  | { status: "available"; /** Testnet only: what the user sees is not a mainnet settlement. */ preview?: boolean }
  | { status: "unavailable"; reason: string };

/** The public SDF test anchor; used on Testnet when no anchor is configured. */
export const TESTNET_ANCHOR_DOMAIN = "testanchor.stellar.org";

const ANCHOR_INFO_TIMEOUT_MS = 8_000;

/** A DEX router id the app ships as a placeholder, never as a deployment. */
const PLACEHOLDER_ROUTER = /^CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/;

/**
 * Resolves the SEP-0024 anchor domain for a network. `VITE_SEP24_ANCHOR_DOMAIN`
 * wins; Testnet falls back to the SDF test anchor; Mainnet has no default
 * because choosing an anchor for real money is a deployment decision.
 */
export function resolveAnchorDomain(
  network: StellarNetworkName = STELLAR_CONFIG.network,
  configured: string | undefined = import.meta.env.VITE_SEP24_ANCHOR_DOMAIN,
): string | null {
  const domain = configured?.trim();
  if (domain) return domain;
  return network === "PUBLIC" ? null : TESTNET_ANCHOR_DOMAIN;
}

interface AnchorInfo {
  withdraw?: Record<string, { enabled?: boolean } | undefined>;
}

/**
 * Checks the anchor's live `/info` endpoint before the withdrawal flow opens.
 * Never throws: every failure becomes `unavailable` with its reason.
 */
export async function checkSep24WithdrawAvailability(
  anchorDomain: string | null,
  assetCode: string,
  timeoutMs: number = ANCHOR_INFO_TIMEOUT_MS,
): Promise<FeatureAvailability> {
  if (!anchorDomain) {
    return {
      status: "unavailable",
      reason: "No SEP-24 anchor is configured for Mainnet (set VITE_SEP24_ANCHOR_DOMAIN).",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const transferServer = await discoverTransferServer(anchorDomain, timeoutMs);
    const response = await fetch(`${transferServer.replace(/\/$/, "")}/info`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      return { status: "unavailable", reason: `${anchorDomain} /info answered HTTP ${response.status}.` };
    }
    const info = (await response.json().catch(() => null)) as AnchorInfo | null;
    if (!info || typeof info !== "object") {
      return { status: "unavailable", reason: `${anchorDomain} /info did not return valid JSON.` };
    }
    if (info.withdraw?.[assetCode]?.enabled !== true) {
      return { status: "unavailable", reason: `${anchorDomain} does not offer ${assetCode} withdrawals right now.` };
    }
    return { status: "available" };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    const detail = aborted ? "timed out" : error instanceof Error ? error.message : "request failed";
    return { status: "unavailable", reason: `${anchorDomain} is unreachable: ${detail}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Auto-Swap routes claimed XLM through Soroban DEX pools. On Testnet the quote
 * comes from illustrative pool reserves, so it is a preview. On Mainnet the
 * control is only offered when a real router deployment is configured.
 */
export function getAutoSwapAvailability(
  network: StellarNetworkName = STELLAR_CONFIG.network,
  routerContractId: string | undefined = import.meta.env.VITE_SOROSWAP_ROUTER_ID,
): FeatureAvailability {
  if (network !== "PUBLIC") return { status: "available", preview: true };
  const id = routerContractId?.trim();
  if (!id || PLACEHOLDER_ROUTER.test(id)) {
    return {
      status: "unavailable",
      reason: "No Soroban DEX router is configured for Mainnet (set VITE_SOROSWAP_ROUTER_ID).",
    };
  }
  return { status: "available" };
}
