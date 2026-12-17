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
