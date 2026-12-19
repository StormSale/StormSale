/**
 * Stellar & Soroban Network Configuration and Runtime Env Validator for StormSale
 */
import { Asset, Networks } from "@stellar/stellar-sdk";

export type StellarNetworkName = "TESTNET" | "PUBLIC";

export const PLACEHOLDER_CONTRACT_ID = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const CONTRACT_ID_PATTERN = /^C[A-Z2-7]{55}$/;
const PUBLIC_KEY_PATTERN = /^G[A-Z2-7]{55}$/;

export const STELLAR_NETWORKS = {
  TESTNET: {
    name: "Testnet",
    passphrase: "Test SDF Network ; September 2015",
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/testnet",
  },
  PUBLIC: {
    name: "Public (Mainnet)",
    passphrase: "Public Global Stellar Network ; September 2015",
    rpcUrl: "https://soroban-rpc.mainnet.stellar.org",
    horizonUrl: "https://horizon.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/public",
  },
};

export interface RuntimeEnvInput {
  DEV?: boolean;
  MODE?: string;
  VITE_STELLAR_NETWORK?: string;
  VITE_STELLAR_NETWORK_PASSPHRASE?: string;
  VITE_STELLAR_RPC_URL?: string;
  VITE_STELLAR_HORIZON_URL?: string;
  VITE_SOROBAN_CONTRACT_ID?: string;
  VITE_STORMSALE_CONTRACT_ID?: string;
  VITE_API_URL?: string;
  VITE_SENTRY_DSN?: string;
  VITE_USDC_ISSUER?: string;
}

export interface EnvValidationIssue {
  variable: string;
  code:
    | "INVALID_NETWORK"
    | "MISSING_CONTRACT_ID"
    | "INVALID_CONTRACT_ID"
    | "INVALID_USDC_ISSUER"
    | "INVALID_URL"
    | "NETWORK_URL_MISMATCH";
  message: string;
}

export interface RuntimeEnvValidationResult {
  valid: boolean;
  network: StellarNetworkName;
  contractId: string;
  isLiveContract: boolean;
  warnings: EnvValidationIssue[];
  errors: EnvValidationIssue[];
}

function readTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function normalizeStellarNetwork(raw?: string): StellarNetworkName {
  const normalized = readTrimmed(raw).toUpperCase();
  return normalized === "PUBLIC" || normalized === "MAINNET" ? "PUBLIC" : "TESTNET";
}

export function isConfiguredContractId(contractId: string): boolean {
  const trimmed = readTrimmed(contractId);
  return CONTRACT_ID_PATTERN.test(trimmed) && trimmed !== PLACEHOLDER_CONTRACT_ID;
}

function readCurrentImportMetaEnv(): RuntimeEnvInput {
  return {
    DEV: import.meta.env.DEV,
    MODE: import.meta.env.MODE,
    VITE_STELLAR_NETWORK: import.meta.env.VITE_STELLAR_NETWORK,
    VITE_STELLAR_NETWORK_PASSPHRASE: import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE,
    VITE_STELLAR_RPC_URL: import.meta.env.VITE_STELLAR_RPC_URL,
    VITE_STELLAR_HORIZON_URL: import.meta.env.VITE_STELLAR_HORIZON_URL,
    VITE_SOROBAN_CONTRACT_ID: import.meta.env.VITE_SOROBAN_CONTRACT_ID,
    VITE_STORMSALE_CONTRACT_ID: import.meta.env.VITE_STORMSALE_CONTRACT_ID,
    VITE_API_URL: import.meta.env.VITE_API_URL,
    VITE_SENTRY_DSN: import.meta.env.VITE_SENTRY_DSN,
    VITE_USDC_ISSUER: import.meta.env.VITE_USDC_ISSUER,
  };
}

/**
 * Validates runtime Vite environment variables for live Testnet and Mainnet deploys.
 */
export function validateStellarRuntimeEnv(
  env: RuntimeEnvInput = readCurrentImportMetaEnv(),
): RuntimeEnvValidationResult {
  const warnings: EnvValidationIssue[] = [];
  const errors: EnvValidationIssue[] = [];

  const rawNetwork = readTrimmed(env.VITE_STELLAR_NETWORK).toUpperCase();
  const network = normalizeStellarNetwork(rawNetwork);
  if (rawNetwork && rawNetwork !== "TESTNET" && rawNetwork !== "PUBLIC" && rawNetwork !== "MAINNET") {
    warnings.push({
      variable: "VITE_STELLAR_NETWORK",
      code: "INVALID_NETWORK",
      message: `Unrecognized VITE_STELLAR_NETWORK="${rawNetwork}". Expected "TESTNET" or "PUBLIC"; defaulting to TESTNET.`,
    });
  }

  const rawContractId =
    readTrimmed(env.VITE_SOROBAN_CONTRACT_ID) || readTrimmed(env.VITE_STORMSALE_CONTRACT_ID);
  const isLiveContract = isConfiguredContractId(rawContractId);

  if (!rawContractId || rawContractId === PLACEHOLDER_CONTRACT_ID) {
    warnings.push({
      variable: "VITE_SOROBAN_CONTRACT_ID",
      code: "MISSING_CONTRACT_ID",
      message:
        "VITE_SOROBAN_CONTRACT_ID is unset. Copy .env.example to .env.local and set a deployed Soroban contract ID (C...) for live Stellar execution.",
    });
  } else if (!CONTRACT_ID_PATTERN.test(rawContractId)) {
    errors.push({
      variable: "VITE_SOROBAN_CONTRACT_ID",
      code: "INVALID_CONTRACT_ID",
      message:
        "VITE_SOROBAN_CONTRACT_ID must be a valid 56-character Stellar contract StrKey starting with 'C'.",
    });
  }

  const rawUsdcIssuer = readTrimmed(env.VITE_USDC_ISSUER);
  if (rawUsdcIssuer && !PUBLIC_KEY_PATTERN.test(rawUsdcIssuer)) {
    errors.push({
      variable: "VITE_USDC_ISSUER",
      code: "INVALID_USDC_ISSUER",
      message:
        "VITE_USDC_ISSUER must be a valid 56-character Stellar public key starting with 'G'.",
    });
  }

  const rawRpcUrl = readTrimmed(env.VITE_STELLAR_RPC_URL);
  if (rawRpcUrl && !isValidHttpUrl(rawRpcUrl)) {
    errors.push({
      variable: "VITE_STELLAR_RPC_URL",
      code: "INVALID_URL",
      message: "VITE_STELLAR_RPC_URL must be a valid http(s) URL.",
    });
  }

  const rawHorizonUrl = readTrimmed(env.VITE_STELLAR_HORIZON_URL);
  if (rawHorizonUrl && !isValidHttpUrl(rawHorizonUrl)) {
    errors.push({
      variable: "VITE_STELLAR_HORIZON_URL",
      code: "INVALID_URL",
      message: "VITE_STELLAR_HORIZON_URL must be a valid http(s) URL.",
    });
  }

  if (
    network === "PUBLIC" &&
    ((rawRpcUrl && rawRpcUrl.toLowerCase().includes("testnet")) ||
      (rawHorizonUrl && rawHorizonUrl.toLowerCase().includes("testnet")))
  ) {
    warnings.push({
      variable: "VITE_STELLAR_NETWORK",
      code: "NETWORK_URL_MISMATCH",
      message:
        "VITE_STELLAR_NETWORK is set to PUBLIC (Mainnet) while RPC or Horizon URL points to Testnet.",
    });
  }

  return {
    valid: errors.length === 0,
    network,
    contractId: rawContractId || PLACEHOLDER_CONTRACT_ID,
    isLiveContract,
    warnings,
    errors,
  };
}

let hasLoggedMissingContractWarning = false;

export function resetSorobanContractWarningForTests(): void {
  hasLoggedMissingContractWarning = false;
}

/**
 * Emits a single clean warning in development if VITE_SOROBAN_CONTRACT_ID is unset.
 */
export function warnIfSorobanContractUnset(
  env: RuntimeEnvInput = readCurrentImportMetaEnv(),
): boolean {
  if (!env.DEV || env.MODE === "test" || hasLoggedMissingContractWarning) {
    return false;
  }

  const configuredId =
    readTrimmed(env.VITE_SOROBAN_CONTRACT_ID) || readTrimmed(env.VITE_STORMSALE_CONTRACT_ID);

  if (isConfiguredContractId(configuredId)) {
    return false;
  }

  hasLoggedMissingContractWarning = true;
  console.warn(
    "[StormSale] VITE_SOROBAN_CONTRACT_ID is not configured. Copy .env.example to .env.local and set a live Testnet/Mainnet Soroban contract ID before executing on-chain actions.",
  );
  return true;
}

const resolvedNetwork = normalizeStellarNetwork(import.meta.env.VITE_STELLAR_NETWORK);
const resolvedDefaults = STELLAR_NETWORKS[resolvedNetwork];
const resolvedContractId =
  readTrimmed(import.meta.env.VITE_SOROBAN_CONTRACT_ID) ||
  readTrimmed(import.meta.env.VITE_STORMSALE_CONTRACT_ID) ||
  PLACEHOLDER_CONTRACT_ID;

export const STELLAR_CONFIG = {
  network: resolvedNetwork,
  networkPassphrase:
    readTrimmed(import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE) || resolvedDefaults.passphrase,
  rpcUrl: readTrimmed(import.meta.env.VITE_STELLAR_RPC_URL) || resolvedDefaults.rpcUrl,
  horizonUrl: readTrimmed(import.meta.env.VITE_STELLAR_HORIZON_URL) || resolvedDefaults.horizonUrl,
  explorerUrl: resolvedDefaults.explorerUrl,

  // Deployed Soroban Contract ID (prefers VITE_SOROBAN_CONTRACT_ID, falls back to VITE_STORMSALE_CONTRACT_ID)
  contractId: resolvedContractId,

  nativeAsset: "XLM",
  nativeDecimals: 7,

  // Stellar protocol base reserve (XLM).
  // The minimum account reserve is (2 + subentries) * baseReserveXlm,
  // i.e. 1 XLM base + 0.5 XLM for every additional subentry.
  baseReserveXlm: 0.5,
  // Timeout for stellar.toml discovery and federation server lookups (ms).
  federationTimeoutMs: 8000,
};

warnIfSorobanContractUnset();

export interface EscrowAsset {
  code: "XLM" | "USDC" | "EURC";
  name: string;
  decimals: number;
  contractAddress: string;
  issuer?: string;
}

/**
 * Authoritative Circle stablecoin issuer addresses on Stellar (Mainnet & Testnet).
 * Sourced directly from Circle's official documentation:
 * https://developers.circle.com/stablecoins/docs/stellar
 *
 * TESTNET:
 * - USDC Issuer: GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
 * - EURC Issuer: GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO
 *
 * PUBLIC (Mainnet):
 * - USDC Issuer: GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN
 * - EURC Issuer: GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2
 */
export const ISSUERS = {
  TESTNET: {
    USDC: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    EURC: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
  },
  PUBLIC: {
    USDC: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    EURC: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  },
} as const;

export function safeAssetContractId(asset: Asset, passphrase: string, fallback: string): string {
  try {
    return asset.contractId(passphrase);
  } catch {
    return fallback;
  }
}

export function resolveUsdcIssuer(
  network: StellarNetworkName,
  envUsdcIssuer: string | undefined = import.meta.env.VITE_USDC_ISSUER,
): string {
  const override = readTrimmed(envUsdcIssuer);
  if (PUBLIC_KEY_PATTERN.test(override)) {
    return override;
  }
  return ISSUERS[network].USDC;
}

export const NETWORK_ESCROW_ASSETS = {
  TESTNET: {
    USDC: {
      contractAddress: safeAssetContractId(
        new Asset("USDC", ISSUERS.TESTNET.USDC),
        Networks.TESTNET,
        "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      ),
      issuer: ISSUERS.TESTNET.USDC,
    },
    EURC: {
      contractAddress: safeAssetContractId(
        new Asset("EURC", ISSUERS.TESTNET.EURC),
        Networks.TESTNET,
        "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
      ),
      issuer: ISSUERS.TESTNET.EURC,
    },
  },
  PUBLIC: {
    USDC: {
      contractAddress: safeAssetContractId(
        new Asset("USDC", ISSUERS.PUBLIC.USDC),
        Networks.PUBLIC,
        "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
      ),
      issuer: ISSUERS.PUBLIC.USDC,
    },
    EURC: {
      contractAddress: safeAssetContractId(
        new Asset("EURC", ISSUERS.PUBLIC.EURC),
        Networks.PUBLIC,
        "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
      ),
      issuer: ISSUERS.PUBLIC.EURC,
    },
  },
} as const;

export function getSupportedEscrowAssets(
  network: StellarNetworkName = STELLAR_CONFIG.network,
  usdcIssuerOverride?: string,
): Record<"XLM" | "USDC" | "EURC", EscrowAsset> {
  const net = network === "PUBLIC" ? "PUBLIC" : "TESTNET";
  const passphrase = net === "PUBLIC" ? Networks.PUBLIC : Networks.TESTNET;
  const xlmFallback =
    net === "PUBLIC"
      ? "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA"
      : "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const usdcIssuer = resolveUsdcIssuer(net, usdcIssuerOverride);
  const usdcContractAddress =
    usdcIssuer === ISSUERS[net].USDC
      ? NETWORK_ESCROW_ASSETS[net].USDC.contractAddress
      : safeAssetContractId(
          new Asset("USDC", usdcIssuer),
          passphrase,
          NETWORK_ESCROW_ASSETS[net].USDC.contractAddress,
        );
  return {
    XLM: {
      code: "XLM",
      name: "Stellar Lumens",
      decimals: 7,
      contractAddress: safeAssetContractId(Asset.native(), passphrase, xlmFallback),
    },
    USDC: {
      code: "USDC",
      name: "USD Coin (Circle SAC)",
      decimals: 7,
      contractAddress: usdcContractAddress,
      issuer: usdcIssuer,
    },
    EURC: {
      code: "EURC",
      name: "Euro Coin (Circle SAC)",
      decimals: 7,
      contractAddress: NETWORK_ESCROW_ASSETS[net].EURC.contractAddress,
      issuer: ISSUERS[net].EURC,
    },
  };
}

export const SUPPORTED_ESCROW_ASSETS: Record<"XLM" | "USDC" | "EURC", EscrowAsset> =
  getSupportedEscrowAssets(STELLAR_CONFIG.network);

export type SupportedEscrowAssetCode = keyof typeof SUPPORTED_ESCROW_ASSETS;
