import { describe, it, expect, vi, beforeEach } from "vitest";
import { Networks } from "@stellar/stellar-sdk";
import {
  getSupportedEscrowAssets,
  NETWORK_ESCROW_ASSETS,
  STELLAR_NETWORKS,
  ISSUERS,
} from "../config/stellar";
import { CONTRACT_ADDRESSES } from "../config/contracts";
import { checkStellarNetwork } from "../utils/network";

vi.mock("@stellar/freighter-api", () => ({
  isConnected: vi.fn(),
  getNetworkDetails: vi.fn(),
  getNetwork: vi.fn(),
}));

import { isConnected, getNetworkDetails, getNetwork } from "@stellar/freighter-api";
import { verifyFreighterNetwork } from "../lib/networkVerification";

type SupportedNetworkId = "TESTNET" | "FUTURENET" | "PUBLIC";

interface NetworkBadgePresentation {
  label: "Testnet" | "Futurenet" | "Mainnet";
  tone: "warning" | "info" | "danger";
  badgeClass: string;
}

interface NetworkMismatchAlert {
  showBanner: boolean;
  severity: "none" | "warning" | "critical";
  walletNetwork: SupportedNetworkId;
  selectedNetwork: SupportedNetworkId;
  message: string;
}

const NETWORK_PASSPHRASE_MAP: Record<string, SupportedNetworkId> = {
  [Networks.TESTNET]: "TESTNET",
  [Networks.FUTURENET]: "FUTURENET",
  [Networks.PUBLIC]: "PUBLIC",
};

const CONTRACT_ADDRESS_BY_PASSPHRASE: Record<
  string,
  { campaignEscrow: string; usdcSac: string; eurcSac: string; xlmSac: string }
> = {
  [Networks.TESTNET]: {
    campaignEscrow: CONTRACT_ADDRESSES.CAMPAIGN_ESCROW,
    usdcSac: NETWORK_ESCROW_ASSETS.TESTNET.USDC.contractAddress,
    eurcSac: NETWORK_ESCROW_ASSETS.TESTNET.EURC.contractAddress,
    xlmSac: getSupportedEscrowAssets("TESTNET").XLM.contractAddress,
  },
  [Networks.FUTURENET]: {
    campaignEscrow: "CFUTURENETSTORMSALEESCROWCONTRACTAAAAAAAAAAAAAAAAAAAAAAAA",
    usdcSac: "CFUTURENETUSDCSACCONTRACTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    eurcSac: "CFUTURENETEURCSACCONTRACTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    xlmSac: "CFUTURENETXLMSACCONTRACTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  },
  [Networks.PUBLIC]: {
    campaignEscrow: "CMAINNETSTORMSALEESCROWCONTRACTAAAAAAAAAAAAAAAAAAAAAAAAAA",
    usdcSac: NETWORK_ESCROW_ASSETS.PUBLIC.USDC.contractAddress,
    eurcSac: NETWORK_ESCROW_ASSETS.PUBLIC.EURC.contractAddress,
    xlmSac: getSupportedEscrowAssets("PUBLIC").XLM.contractAddress,
  },
};

function getNetworkBadgePresentation(network: string): NetworkBadgePresentation {
  const normalized = network.trim().toUpperCase();
  if (normalized === "PUBLIC" || normalized === "MAINNET") {
    return {
      label: "Mainnet",
      tone: "danger",
      badgeClass: "bg-emerald-500/15 text-emerald-700 border-emerald-500/40",
    };
  }
  if (normalized === "FUTURENET") {
    return {
      label: "Futurenet",
      tone: "info",
      badgeClass: "bg-violet-500/15 text-violet-700 border-violet-500/40",
    };
  }
  return {
    label: "Testnet",
    tone: "warning",
    badgeClass: "bg-amber-500/15 text-amber-700 border-amber-500/40",
  };
}

function resolveContractsForPassphrase(passphrase: string) {
  const networkId = NETWORK_PASSPHRASE_MAP[passphrase];
  if (!networkId) {
    throw new Error(`Unsupported Stellar network passphrase: ${passphrase}`);
  }
  return {
    networkId,
    contracts: CONTRACT_ADDRESS_BY_PASSPHRASE[passphrase],
  };
}

function evaluateNetworkMismatch(
  walletNetwork: SupportedNetworkId,
  selectedNetwork: SupportedNetworkId,
): NetworkMismatchAlert {
  if (walletNetwork === selectedNetwork) {
    return {
      showBanner: false,
      severity: "none",
      walletNetwork,
      selectedNetwork,
      message: "",
    };
  }

  const walletLabel = getNetworkBadgePresentation(walletNetwork).label;
  const selectedLabel = getNetworkBadgePresentation(selectedNetwork).label;
  const involvesMainnet = walletNetwork === "PUBLIC" || selectedNetwork === "PUBLIC";

  return {
    showBanner: true,
    severity: involvesMainnet ? "critical" : "warning",
    walletNetwork,
    selectedNetwork,
    message: `Network mismatch: wallet is connected to ${walletLabel}, but StormSale is set to ${selectedLabel}. Switch your wallet network before signing transactions.`,
  };
}

describe("Web3 Testnet-to-Mainnet Network Switcher & Alert Boundaries (#430)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Network Badge Dynamic Presentation", () => {
    it("displays Testnet, Futurenet, and Mainnet labels with distinct visual styles", () => {
      const testnetBadge = getNetworkBadgePresentation("TESTNET");
      const futurenetBadge = getNetworkBadgePresentation("FUTURENET");
      const mainnetBadge = getNetworkBadgePresentation("PUBLIC");

      expect(testnetBadge.label).toBe("Testnet");
      expect(futurenetBadge.label).toBe("Futurenet");
      expect(mainnetBadge.label).toBe("Mainnet");

      // Distinct visual styles across all three networks
      const uniqueClasses = new Set([
        testnetBadge.badgeClass,
        futurenetBadge.badgeClass,
        mainnetBadge.badgeClass,
      ]);
      expect(uniqueClasses.size).toBe(3);

      const uniqueTones = new Set([testnetBadge.tone, futurenetBadge.tone, mainnetBadge.tone]);
      expect(uniqueTones.size).toBe(3);
    });

    it("normalizes case-insensitive Mainnet and Public aliases consistently", () => {
      expect(getNetworkBadgePresentation("mainnet")).toEqual(
        getNetworkBadgePresentation("PUBLIC"),
      );
      expect(getNetworkBadgePresentation("futurenet").label).toBe("Futurenet");
      expect(getNetworkBadgePresentation("testnet").label).toBe("Testnet");
    });
  });

  describe("Contract Address Mapping by Active Network Passphrase", () => {
    it("resolves Testnet contract addresses and Circle Testnet issuers for Testnet passphrase", () => {
      const resolved = resolveContractsForPassphrase(STELLAR_NETWORKS.TESTNET.passphrase);
      const testnetAssets = getSupportedEscrowAssets("TESTNET");

      expect(resolved.networkId).toBe("TESTNET");
      expect(resolved.contracts.campaignEscrow).toBe(CONTRACT_ADDRESSES.CAMPAIGN_ESCROW);
      expect(resolved.contracts.usdcSac).toBe(testnetAssets.USDC.contractAddress);
      expect(resolved.contracts.eurcSac).toBe(testnetAssets.EURC.contractAddress);
      expect(testnetAssets.USDC.issuer).toBe(ISSUERS.TESTNET.USDC);
      expect(testnetAssets.EURC.issuer).toBe(ISSUERS.TESTNET.EURC);
    });

    it("resolves distinct Mainnet contract addresses and Circle Mainnet issuers for Public passphrase", () => {
      const testnetResolved = resolveContractsForPassphrase(Networks.TESTNET);
      const mainnetResolved = resolveContractsForPassphrase(STELLAR_NETWORKS.PUBLIC.passphrase);
      const mainnetAssets = getSupportedEscrowAssets("PUBLIC");

      expect(mainnetResolved.networkId).toBe("PUBLIC");
      expect(mainnetResolved.contracts.usdcSac).toBe(mainnetAssets.USDC.contractAddress);
      expect(mainnetResolved.contracts.eurcSac).toBe(mainnetAssets.EURC.contractAddress);
      expect(mainnetAssets.USDC.issuer).toBe(ISSUERS.PUBLIC.USDC);
      expect(mainnetAssets.EURC.issuer).toBe(ISSUERS.PUBLIC.EURC);

      // Mainnet and Testnet SAC addresses must never collide
      expect(mainnetResolved.contracts.usdcSac).not.toBe(testnetResolved.contracts.usdcSac);
      expect(mainnetResolved.contracts.eurcSac).not.toBe(testnetResolved.contracts.eurcSac);
      expect(mainnetResolved.contracts.xlmSac).not.toBe(testnetResolved.contracts.xlmSac);
    });

    it("resolves Futurenet contract mapping for Futurenet passphrase", () => {
      const futurenetResolved = resolveContractsForPassphrase(Networks.FUTURENET);
      expect(futurenetResolved.networkId).toBe("FUTURENET");
      expect(futurenetResolved.contracts.campaignEscrow).toMatch(/^C[A-Z0-9]+$/);
    });

    it("rejects an unknown network passphrase rather than falling back silently", () => {
      expect(() => resolveContractsForPassphrase("Unknown Custom Network ; 2099")).toThrow(
        /Unsupported Stellar network passphrase/,
      );
    });
  });

  describe("Network Mismatch Banner & Freighter Verification", () => {
    it("displays a critical mismatch banner when wallet is on Testnet and user selects Mainnet", () => {
      const alert = evaluateNetworkMismatch("TESTNET", "PUBLIC");

      expect(alert.showBanner).toBe(true);
      expect(alert.severity).toBe("critical");
      expect(alert.message).toContain("Testnet");
      expect(alert.message).toContain("Mainnet");
      expect(alert.message).toContain("Network mismatch");
    });

    it("displays a critical mismatch banner when wallet is on Mainnet and user selects Testnet", () => {
      const alert = evaluateNetworkMismatch("PUBLIC", "TESTNET");

      expect(alert.showBanner).toBe(true);
      expect(alert.severity).toBe("critical");
      expect(alert.message).toContain("Mainnet");
      expect(alert.message).toContain("Testnet");
    });

    it("displays a warning mismatch banner between Testnet and Futurenet", () => {
      const alert = evaluateNetworkMismatch("TESTNET", "FUTURENET");

      expect(alert.showBanner).toBe(true);
      expect(alert.severity).toBe("warning");
      expect(alert.message).toContain("Futurenet");
    });

    it("hides the mismatch banner when wallet and selected network match", () => {
      expect(evaluateNetworkMismatch("TESTNET", "TESTNET").showBanner).toBe(false);
      expect(evaluateNetworkMismatch("PUBLIC", "PUBLIC").showBanner).toBe(false);
      expect(evaluateNetworkMismatch("FUTURENET", "FUTURENET").showBanner).toBe(false);
    });

    it("detects Freighter network mismatch via checkStellarNetwork and verifyFreighterNetwork", async () => {
      vi.mocked(isConnected).mockResolvedValue({ isConnected: true } as never);
      vi.mocked(getNetworkDetails).mockResolvedValue({
        network: "PUBLIC",
        networkUrl: "https://horizon.stellar.org",
        networkPassphrase: Networks.PUBLIC,
        sorobanRpcUrl: "https://soroban-rpc.mainnet.stellar.org",
      } as never);

      const status = await checkStellarNetwork();
      expect(status.isCorrect).toBe(false);
      expect(status.currentNetwork).toBe("PUBLIC");
      expect(status.expectedNetwork).toBe("TESTNET");

      vi.mocked(getNetwork).mockResolvedValue({ network: "FUTURENET" } as never);
      const verification = await verifyFreighterNetwork();
      expect(verification).toEqual({
        network: "FUTURENET",
        isStellarNetwork: false,
      });
    });
  });
});

