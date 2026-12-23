import { STELLAR_CONFIG } from "../config/stellar";

/**
 * Verifies Horizon API connectivity.
 */
export const verifyHorizonConnectivity = async (): Promise<boolean> => {
  try {
    const response = await fetch(STELLAR_CONFIG.horizonUrl);
    return response.ok;
  } catch {
    return false;
  }
};

/**
 * Generates Stellar Expert explorer link.
 */
export const getStellarExplorerLink = (
  type: "account" | "tx" | "contract",
  identifier: string,
): string => {
  const base = STELLAR_CONFIG.explorerUrl;
  return `${base}/${type}/${identifier}`;
};
