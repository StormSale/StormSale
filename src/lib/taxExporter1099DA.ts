export interface ClaimPayoutTx {
  txHash: string;
  claimedAtIso: string;
  token: string;
  amount: number;
  usdPriceAtClaim: number;
}

export interface Tax1099DARow {
  date: string;
  txHash: string;
  token: string;
  amount: number;
  usdPriceAtClaim: number;
  totalUsd: number;
}

export interface Tax1099DAReport {
  taxYear: number;
  rows: Tax1099DARow[];
  totalProceedsUsd: number;
  disclaimer: string;
}

export const TAX_1099DA_DISCLAIMER =
  "For informational purposes only. This Form 1099-DA compatible statement is not legal or tax advice; consult a qualified tax professional.";

export function build1099DAReport(
  payouts: ClaimPayoutTx[],
  taxYear: number,
): Tax1099DAReport {
  const rows: Tax1099DARow[] = payouts
    .filter((p) => {
      const d = new Date(p.claimedAtIso);
      return !Number.isNaN(d.getTime()) && d.getUTCFullYear() === taxYear;
    })
    .sort((a, b) => a.claimedAtIso.localeCompare(b.claimedAtIso))
    .map((p) => {
      const totalUsd = Number((p.amount * p.usdPriceAtClaim).toFixed(2));
      return {
        date: p.claimedAtIso.slice(0, 10),
        txHash: p.txHash,
        token: p.token.toUpperCase(),
        amount: p.amount,
        usdPriceAtClaim: p.usdPriceAtClaim,
        totalUsd,
      };
    });

  const totalProceedsUsd = Number(
    rows.reduce((sum, r) => sum + r.totalUsd, 0).toFixed(2),
  );

  return {
    taxYear,
    rows,
    totalProceedsUsd,
    disclaimer: TAX_1099DA_DISCLAIMER,
  };
}

function escapeCsv(value: string | number): string {
  const s = String(value);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function export1099DACsv(report: Tax1099DAReport): string {
  const lines = [
    `# Form 1099-DA Compatible Digital Asset Proceeds (${report.taxYear})`,
    `# ${report.disclaimer}`,
    "Date,Tx Hash,Token,Amount,USD Price at Claim,Total USD",
    ...report.rows.map((r) =>
      [
        escapeCsv(r.date),
        escapeCsv(r.txHash),
        escapeCsv(r.token),
        escapeCsv(r.amount),
        escapeCsv(r.usdPriceAtClaim.toFixed(4)),
        escapeCsv(r.totalUsd.toFixed(2)),
      ].join(","),
    ),
  ];
  return lines.join("\n");
}
