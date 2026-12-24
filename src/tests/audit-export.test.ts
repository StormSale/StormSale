import { describe, it, expect } from "vitest";
import {
  generateStellarExpertUrl,
  generateLiveAuditExportPackage,
  exportAuditPackageToCsv,
} from "../lib/auditLedger";

describe("Live Audit Export & Stellar Expert Integration", () => {
  it("generates correct Stellar Expert URL for testnet and mainnet", () => {
    const hash = "abc123def456";
    expect(generateStellarExpertUrl(hash, "testnet")).toBe(
      "https://stellar.expert/explorer/testnet/tx/abc123def456",
    );
    expect(generateStellarExpertUrl(hash, "public")).toBe(
      "https://stellar.expert/explorer/public/tx/abc123def456",
    );
  });

  it("generates valid LiveAuditExportPackage with manifest checksum and URLs", async () => {
    const items = [
      {
        txHash: "hash1",
        ledger: 1001,
        campaignId: 42,
        affiliate: "G1234",
        commission: 10.5,
      },
    ];

    const pkg = await generateLiveAuditExportPackage(items, "testnet");
    expect(pkg.network).toBe("testnet");
    expect(pkg.items).toHaveLength(1);
    expect(pkg.items[0].stellarExpertUrl).toBe(
      "https://stellar.expert/explorer/testnet/tx/hash1",
    );
    expect(pkg.manifestChecksum).toBeTypeOf("string");
    expect(pkg.manifestChecksum.length).toBeGreaterThan(0);
  });

  it("exports audit package to valid CSV format", async () => {
    const pkg = await generateLiveAuditExportPackage(
      [
        {
          txHash: "txhash123",
          ledger: 555,
          campaignId: 99,
          affiliate: "GAFFILIATE",
          commission: 50,
        },
      ],
      "testnet",
    );

    const csv = exportAuditPackageToCsv(pkg);
    const lines = csv.split("\n");
    expect(lines[0]).toBe(
      "txHash,ledger,campaignId,affiliate,commission,stellarExpertUrl",
    );
    expect(lines[1]).toContain("txhash123");
    expect(lines[1]).toContain("555");
    expect(lines[1]).toContain("https://stellar.expert/explorer/testnet/tx/txhash123");
  });
});
