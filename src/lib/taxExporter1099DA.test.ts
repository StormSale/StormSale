import { describe, it, expect } from "vitest";
import {
  TAX_1099DA_DISCLAIMER,
  build1099DAReport,
  export1099DACsv,
} from "./taxExporter1099DA";

describe("taxExporter1099DA", () => {
  const samplePayouts = [
    {
      txHash: "tx_2025_1",
      claimedAtIso: "2025-11-10T12:00:00Z",
      token: "xlm",
      amount: 1000,
      usdPriceAtClaim: 0.12,
    },
    {
      txHash: "tx_2026_1",
      claimedAtIso: "2026-03-15T15:30:00Z",
      token: "xlm",
      amount: 2500,
      usdPriceAtClaim: 0.2,
    },
    {
      txHash: "tx_2026_2",
      claimedAtIso: "2026-06-01T08:00:00Z",
      token: "usdc",
      amount: 150.5,
      usdPriceAtClaim: 1.0,
    },
  ];

  it("filters payouts by fiscal tax year and computes total USD proceeds", () => {
    const report = build1099DAReport(samplePayouts, 2026);
    expect(report.rows).toHaveLength(2);
    expect(report.rows[0].token).toBe("XLM");
    expect(report.totalProceedsUsd).toBe(650.5);
    expect(report.disclaimer).toBe(TAX_1099DA_DISCLAIMER);
  });

  it("exports Form 1099-DA compatible CSV with required columns and disclaimer", () => {
    const report = build1099DAReport(samplePayouts, 2026);
    const csv = export1099DACsv(report);
    expect(csv).toContain("Date,Tx Hash,Token,Amount,USD Price at Claim,Total USD");
    expect(csv).toContain("2026-03-15,tx_2026_1,XLM,2500,0.2000,500.00");
    expect(csv).toContain("informational purposes only");
  });
});
