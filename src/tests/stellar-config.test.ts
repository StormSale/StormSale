import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import { Asset, Networks } from "@stellar/stellar-sdk";
import {
  safeAssetContractId,
  ISSUERS,
  NETWORK_ESCROW_ASSETS,
  getSupportedEscrowAssets,
  PLACEHOLDER_CONTRACT_ID,
  normalizeStellarNetwork,
  isConfiguredContractId,
  resolveUsdcIssuer,
  validateStellarRuntimeEnv,
  warnIfSorobanContractUnset,
  resetSorobanContractWarningForTests,
} from "../config/stellar";
import { getContractId } from "../../api/_lib/telegram";

const VALID_TESTNET_CONTRACT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const INVALID_CHECKSUM_CONTRACT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAA2";
const CUSTOM_USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const INVALID_CHECKSUM_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLAA";

function collectSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "tests") continue;
      files.push(...collectSourceFiles(full));
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.")
    ) {
      files.push(full);
    }
  }
  return files;
}

afterEach(() => {
  resetSorobanContractWarningForTests();
  vi.restoreAllMocks();
});

describe("safeAssetContractId fallback helper", () => {
  it("returns contractId when Asset.contractId succeeds", () => {
    const asset = new Asset("USDC", ISSUERS.TESTNET.USDC);
    const mockId = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    vi.spyOn(asset, "contractId").mockReturnValue(mockId);

    const result = safeAssetContractId(asset, Networks.TESTNET, "FALLBACK_ADDR");
    expect(result).toBe(mockId);
  });

  it("returns fallback address when Asset.contractId throws for each network and asset", () => {
    const assets = [
      {
        network: "TESTNET" as const,
        passphrase: Networks.TESTNET,
        code: "USDC",
        issuer: ISSUERS.TESTNET.USDC,
        expectedFallback: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      },
      {
        network: "TESTNET" as const,
        passphrase: Networks.TESTNET,
        code: "EURC",
        issuer: ISSUERS.TESTNET.EURC,
        expectedFallback: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
      },
      {
        network: "TESTNET" as const,
        passphrase: Networks.TESTNET,
        code: "XLM",
        issuer: undefined,
        expectedFallback: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      },
      {
        network: "PUBLIC" as const,
        passphrase: Networks.PUBLIC,
        code: "USDC",
        issuer: ISSUERS.PUBLIC.USDC,
        expectedFallback: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
      },
      {
        network: "PUBLIC" as const,
        passphrase: Networks.PUBLIC,
        code: "EURC",
        issuer: ISSUERS.PUBLIC.EURC,
        expectedFallback: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
      },
      {
        network: "PUBLIC" as const,
        passphrase: Networks.PUBLIC,
        code: "XLM",
        issuer: undefined,
        expectedFallback: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
      },
    ];

    for (const item of assets) {
      const asset = item.issuer ? new Asset(item.code, item.issuer) : Asset.native();
      vi.spyOn(asset, "contractId").mockImplementation(() => {
        throw new Error(`XDR serialization simulated failure for ${item.code} on ${item.network}`);
      });

      const actualFallback = safeAssetContractId(asset, item.passphrase, item.expectedFallback);
      expect(actualFallback).toBe(item.expectedFallback);
      vi.restoreAllMocks();
    }
  });

  it("exposes expected default fallback addresses in NETWORK_ESCROW_ASSETS and getSupportedEscrowAssets", () => {
    expect(NETWORK_ESCROW_ASSETS.TESTNET.USDC.contractAddress).toMatch(/^C[A-Z0-9]{55}$/);
    expect(NETWORK_ESCROW_ASSETS.TESTNET.EURC.contractAddress).toMatch(/^C[A-Z0-9]{55}$/);
    expect(NETWORK_ESCROW_ASSETS.PUBLIC.USDC.contractAddress).toMatch(/^C[A-Z0-9]{55}$/);
    expect(NETWORK_ESCROW_ASSETS.PUBLIC.EURC.contractAddress).toMatch(/^C[A-Z0-9]{55}$/);

    const testnetAssets = getSupportedEscrowAssets("TESTNET");
    expect(testnetAssets.XLM.contractAddress).toBe(
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    );
    expect(testnetAssets.USDC.contractAddress).toBe(
      "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    );
    expect(testnetAssets.EURC.contractAddress).toBe(
      "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
    );

    const publicAssets = getSupportedEscrowAssets("PUBLIC");
    expect(publicAssets.XLM.contractAddress).toBe(
      "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
    );
    expect(publicAssets.USDC.contractAddress).toBe(
      "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    );
    expect(publicAssets.EURC.contractAddress).toBe(
      "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
    );
  });

  it("supports overriding the USDC issuer via VITE_USDC_ISSUER and rejects invalid StrKey checksums", () => {
    expect(resolveUsdcIssuer("TESTNET", "")).toBe(ISSUERS.TESTNET.USDC);
    expect(resolveUsdcIssuer("TESTNET", "invalid-issuer")).toBe(ISSUERS.TESTNET.USDC);
    expect(resolveUsdcIssuer("TESTNET", INVALID_CHECKSUM_ISSUER)).toBe(ISSUERS.TESTNET.USDC);
    expect(resolveUsdcIssuer("TESTNET", CUSTOM_USDC_ISSUER)).toBe(CUSTOM_USDC_ISSUER);

    const assetsWithOverride = getSupportedEscrowAssets("TESTNET", CUSTOM_USDC_ISSUER);
    expect(assetsWithOverride.USDC.issuer).toBe(CUSTOM_USDC_ISSUER);
    expect(assetsWithOverride.USDC.contractAddress).toMatch(/^C[A-Z0-9]{55}$/);
  });
});

describe("Runtime environment validator & .env.example parity (#747)", () => {
  it("documents every import.meta.env.VITE_* variable referenced in src/ inside .env.example", () => {
    const rootDir = path.resolve(__dirname, "../..");
    const envExample = fs.readFileSync(path.join(rootDir, ".env.example"), "utf8");
    const documentedVars = new Set<string>();
    for (const match of envExample.matchAll(/^([A-Z0-9_]+)=/gm)) {
      documentedVars.add(match[1]);
    }

    // Core variables explicitly required by #747
    for (const required of [
      "VITE_STELLAR_NETWORK",
      "VITE_SOROBAN_CONTRACT_ID",
      "VITE_API_URL",
      "VITE_SENTRY_DSN",
      "VITE_USDC_ISSUER",
    ]) {
      expect(documentedVars.has(required), `.env.example must define ${required}`).toBe(true);
    }

    // Leave VITE_USDC_ISSUER empty by default so Testnet/Public defaults resolve automatically
    expect(envExample).toMatch(/^VITE_USDC_ISSUER=\s*$/m);

    // Parity check across every non-test file in src/
    const sourceFiles = collectSourceFiles(path.join(rootDir, "src"));
    const referencedVars = new Set<string>();
    for (const filePath of sourceFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      for (const match of content.matchAll(/import\.meta\.env(?:\?)?\.?(VITE_[A-Z0-9_]+)/g)) {
        referencedVars.add(match[1]);
      }
    }

    expect(referencedVars.size).toBeGreaterThan(0);
    const missing = Array.from(referencedVars).filter((key) => !documentedVars.has(key));
    expect(missing).toEqual([]);
  });

  it("normalizes Stellar networks and validates configured contract IDs", () => {
    expect(normalizeStellarNetwork("PUBLIC")).toBe("PUBLIC");
    expect(normalizeStellarNetwork("mainnet")).toBe("PUBLIC");
    expect(normalizeStellarNetwork("TESTNET")).toBe("TESTNET");
    expect(normalizeStellarNetwork(undefined)).toBe("TESTNET");

    expect(isConfiguredContractId("")).toBe(false);
    expect(isConfiguredContractId(PLACEHOLDER_CONTRACT_ID)).toBe(false);
    expect(isConfiguredContractId("NOT_A_CONTRACT")).toBe(false);
    expect(isConfiguredContractId(INVALID_CHECKSUM_CONTRACT)).toBe(false);
    expect(isConfiguredContractId(VALID_TESTNET_CONTRACT)).toBe(true);
  });

  it("validates healthy Testnet and Mainnet configurations with zero warnings or errors", () => {
    const testnetResult = validateStellarRuntimeEnv({
      VITE_STELLAR_NETWORK: "TESTNET",
      VITE_SOROBAN_CONTRACT_ID: VALID_TESTNET_CONTRACT,
      VITE_STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
      VITE_STELLAR_HORIZON_URL: "https://horizon-testnet.stellar.org",
      VITE_USDC_ISSUER: ISSUERS.TESTNET.USDC,
    });
    expect(testnetResult.valid).toBe(true);
    expect(testnetResult.network).toBe("TESTNET");
    expect(testnetResult.isLiveContract).toBe(true);
    expect(testnetResult.errors).toEqual([]);
    expect(testnetResult.warnings).toEqual([]);

    const mainnetResult = validateStellarRuntimeEnv({
      VITE_STELLAR_NETWORK: "PUBLIC",
      VITE_SOROBAN_CONTRACT_ID: VALID_TESTNET_CONTRACT,
      VITE_STELLAR_RPC_URL: "https://soroban-rpc.mainnet.stellar.org",
      VITE_STELLAR_HORIZON_URL: "https://horizon.stellar.org",
      VITE_USDC_ISSUER: ISSUERS.PUBLIC.USDC,
    });
    expect(mainnetResult.valid).toBe(true);
    expect(mainnetResult.network).toBe("PUBLIC");
    expect(mainnetResult.isLiveContract).toBe(true);
    expect(mainnetResult.errors).toEqual([]);
    expect(mainnetResult.warnings).toEqual([]);
  });

  it("reports warnings and errors for unset or malformed runtime variables", () => {
    const missingContract = validateStellarRuntimeEnv({
      VITE_STELLAR_NETWORK: "STAGING",
      VITE_SOROBAN_CONTRACT_ID: "",
      VITE_STORMSALE_CONTRACT_ID: "",
    });
    expect(missingContract.valid).toBe(true);
    expect(missingContract.isLiveContract).toBe(false);
    expect(missingContract.warnings.map((w) => w.code)).toEqual([
      "INVALID_NETWORK",
      "MISSING_CONTRACT_ID",
    ]);

    const malformed = validateStellarRuntimeEnv({
      VITE_STELLAR_NETWORK: "PUBLIC",
      VITE_SOROBAN_CONTRACT_ID: INVALID_CHECKSUM_CONTRACT,
      VITE_USDC_ISSUER: INVALID_CHECKSUM_ISSUER,
      VITE_STELLAR_RPC_URL: "ftp://invalid-rpc",
      VITE_STELLAR_HORIZON_URL: "not-a-url",
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.errors.map((e) => e.code)).toEqual([
      "INVALID_CONTRACT_ID",
      "INVALID_USDC_ISSUER",
      "INVALID_URL",
      "INVALID_URL",
    ]);

    const mismatch = validateStellarRuntimeEnv({
      VITE_STELLAR_NETWORK: "PUBLIC",
      VITE_SOROBAN_CONTRACT_ID: VALID_TESTNET_CONTRACT,
      VITE_STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
    });
    expect(mismatch.valid).toBe(true);
    expect(mismatch.warnings.map((w) => w.code)).toEqual(["NETWORK_URL_MISMATCH"]);
  });

  it("logs a single clean warning in dev when VITE_SOROBAN_CONTRACT_ID is unset", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Silent outside dev or in test mode
    expect(warnIfSorobanContractUnset({ DEV: false, MODE: "production" })).toBe(false);
    expect(warnIfSorobanContractUnset({ DEV: true, MODE: "test" })).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();

    // Silent when configured
    expect(
      warnIfSorobanContractUnset({
        DEV: true,
        MODE: "development",
        VITE_SOROBAN_CONTRACT_ID: VALID_TESTNET_CONTRACT,
      }),
    ).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();

    // Emits once in dev when unset, and deduplicates subsequent calls
    expect(
      warnIfSorobanContractUnset({
        DEV: true,
        MODE: "development",
        VITE_SOROBAN_CONTRACT_ID: "",
        VITE_STORMSALE_CONTRACT_ID: "",
      }),
    ).toBe(true);
    expect(
      warnIfSorobanContractUnset({
        DEV: true,
        MODE: "development",
        VITE_SOROBAN_CONTRACT_ID: "",
        VITE_STORMSALE_CONTRACT_ID: "",
      }),
    ).toBe(false);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("VITE_SOROBAN_CONTRACT_ID");
  });

  it("reads VITE_SOROBAN_CONTRACT_ID in server telegram getContractId after STORMSALE_CONTRACT_ID", () => {
    const prevServer = process.env.STORMSALE_CONTRACT_ID;
    const prevPreferred = process.env.VITE_SOROBAN_CONTRACT_ID;
    const prevLegacy = process.env.VITE_STORMSALE_CONTRACT_ID;
    try {
      delete process.env.STORMSALE_CONTRACT_ID;
      process.env.VITE_SOROBAN_CONTRACT_ID = VALID_TESTNET_CONTRACT;
      delete process.env.VITE_STORMSALE_CONTRACT_ID;
      expect(getContractId()).toBe(VALID_TESTNET_CONTRACT);

      process.env.VITE_SOROBAN_CONTRACT_ID = INVALID_CHECKSUM_CONTRACT;
      expect(getContractId()).toBeNull();
    } finally {
      if (prevServer === undefined) delete process.env.STORMSALE_CONTRACT_ID;
      else process.env.STORMSALE_CONTRACT_ID = prevServer;
      if (prevPreferred === undefined) delete process.env.VITE_SOROBAN_CONTRACT_ID;
      else process.env.VITE_SOROBAN_CONTRACT_ID = prevPreferred;
      if (prevLegacy === undefined) delete process.env.VITE_STORMSALE_CONTRACT_ID;
      else process.env.VITE_STORMSALE_CONTRACT_ID = prevLegacy;
    }
  });
});
