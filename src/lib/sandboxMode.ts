import { STELLAR_CONFIG } from "../config/stellar";
import type { WalletType } from "./stellar";
import { getStellarExpertUrl, type StellarNetwork } from "./stellar/explorer";

/**
 * Returns true when the active connector represents a simulated Demo Sandbox
 * session (`"mock"` or `"demo"`). Live signing connectors never fall back to
 * sandbox mode.
 */
export function isDemoSandboxConnector(
  connectorType: WalletType | string | null | undefined,
): boolean {
  return connectorType === "mock" || connectorType === "demo";
}

/**
 * Returns true when a real, non-sandbox Stellar session is connected.
 */
export function isLiveStellarSession(
  isConnected: boolean,
  connectorType: WalletType | string | null | undefined,
  userAddress: string | null | undefined,
): boolean {
  return Boolean(
    isConnected && userAddress && connectorType && !isDemoSandboxConnector(connectorType),
  );
}

/**
 * Maps an app network identifier (e.g. "TESTNET", "PUBLIC") to Stellar Expert's network slug.
 */
export function resolveStellarExpertNetwork(network?: string | null): StellarNetwork {
  return network?.toUpperCase() === "PUBLIC" ? "public" : "testnet";
}

/**
 * Returns the short network name ("Mainnet" or "Testnet") for the configured live destination.
 * Always derives from the build's configured Stellar network rather than a demo session's override.
 */
export function getConfiguredLiveNetworkShortName(
  configuredNetwork: string | null | undefined = STELLAR_CONFIG.network,
): "Mainnet" | "Testnet" {
  return resolveStellarExpertNetwork(configuredNetwork) === "public" ? "Mainnet" : "Testnet";
}

/**
 * Returns the full network name ("Stellar Mainnet" or "Stellar Testnet") for the configured live destination.
 */
export function getConfiguredLiveNetworkName(
  configuredNetwork: string | null | undefined = STELLAR_CONFIG.network,
): "Stellar Mainnet" | "Stellar Testnet" {
  return getConfiguredLiveNetworkShortName(configuredNetwork) === "Mainnet"
    ? "Stellar Mainnet"
    : "Stellar Testnet";
}

/**
 * Returns the live Stellar network status label for UI badges.
 */
export function getLiveNetworkLabel(network?: string | null): string {
  return resolveStellarExpertNetwork(network) === "public"
    ? "Stellar Mainnet (Live)"
    : "Stellar Testnet (Live)";
}

/**
 * Builds a direct Stellar Expert account URL for the connected Stellar address.
 */
export function getLiveAccountExplorerUrl(
  userAddress: string,
  network?: string | null,
): string {
  return getStellarExpertUrl("account", userAddress, resolveStellarExpertNetwork(network));
}
