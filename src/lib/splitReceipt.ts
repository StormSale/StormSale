export interface SplitRecipientEntry {
  recipient: string;
  shareBps: number;
  amount: string;
}

export interface SplitReceiptData {
  splitId: string;
  payer: string;
  asset: string;
  totalAmount: string;
  recipientCount: number;
  timestamp: string;
  txHash: string;
  recipients?: SplitRecipientEntry[];
}

export async function getSplitContractQuery(splitId: string): Promise<SplitReceiptData | null> {
  if (!splitId.trim()) return null;

  const res = await fetch(`/api/splits/${encodeURIComponent(splitId)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error(`Failed to fetch split ${splitId} (${res.status})`);
  }

  return (await res.json()) as SplitReceiptData;
}

export function escapeCsvCell(value: string | number): string {
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildSplitReceiptCsv(receipt: SplitReceiptData): string {
  const header = "split_id,timestamp,payer,recipient,share_bps,amount,asset,tx_hash";
  const entries: SplitRecipientEntry[] =
    receipt.recipients && receipt.recipients.length > 0
      ? receipt.recipients
      : [{ recipient: receipt.payer, shareBps: 10000, amount: receipt.totalAmount }];

  const rows = entries.map((entry) =>
    [
      receipt.splitId,
      receipt.timestamp,
      receipt.payer,
      entry.recipient,
      entry.shareBps,
      entry.amount,
      receipt.asset,
      receipt.txHash,
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return [header, ...rows].join("\n");
}

export function downloadSplitReceiptCsv(receipt: SplitReceiptData): void {
  const csv = buildSplitReceiptCsv(receipt);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `split-receipt-${receipt.splitId}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

