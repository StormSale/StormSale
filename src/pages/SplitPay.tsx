import { useEffect, useState } from "react";
import type { SupportedEscrowAssetCode } from "../config/stellar";
import {
  checkSplitPayerPreconditions,
  executeSplitContractCall,
  type SplitPrecheckResult,
} from "../lib/stellar";

export interface SplitRow {
  name: string;
  address: string;
  percent: number;
}

interface SplitPayProps {
  payerAddress?: string;
}

export default function SplitPay({ payerAddress = "" }: SplitPayProps) {
  const [assetCode, setAssetCode] = useState<SupportedEscrowAssetCode>("XLM");
  const [totalAmount, setTotalAmount] = useState<number>(100);
  const [rows, setRows] = useState<SplitRow[]>([
    { name: "Recipient 1", address: "", percent: 100 },
  ]);
  const [precheck, setPrecheck] = useState<SplitPrecheckResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>("");

  useEffect(() => {
    if (!payerAddress) return;
    let cancelled = false;
    const addrs = rows.map((r) => r.address).filter(Boolean);
    checkSplitPayerPreconditions(payerAddress, assetCode, totalAmount, addrs).then((res) => {
      if (!cancelled) setPrecheck(res);
    });
    return () => {
      cancelled = true;
    };
  }, [payerAddress, assetCode, totalAmount, rows]);

  const canExecute =
    Boolean(payerAddress) &&
    rows.length > 0 &&
    (precheck ? precheck.sufficientBalance && precheck.missingTrustlines.length === 0 : false);

  const handleExecute = async () => {
    if (!canExecute) return;
    const recipients = rows.map((r) => ({
      recipient: r.address,
      shareBps: Math.round(r.percent * 100),
    }));
    const res = await executeSplitContractCall(payerAddress, assetCode, totalAmount, recipients);
    setStatusMsg(`Split executed: ${res.txHash}`);
  };

  return (
    <div className="mx-auto max-w-3xl p-6 space-y-6">
      <h1 className="text-2xl font-bold">Split Pay</h1>

      <div className="flex gap-4">
        <select
          value={assetCode}
          onChange={(e) => setAssetCode(e.target.value as SupportedEscrowAssetCode)}
          className="border rounded px-3 py-2"
        >
          <option value="XLM">XLM</option>
          <option value="USDC">USDC</option>
          <option value="EURC">EURC</option>
        </select>
        <input
          type="number"
          value={totalAmount}
          onChange={(e) => setTotalAmount(Number(e.target.value) || 0)}
          className="border rounded px-3 py-2"
          placeholder="Total amount"
        />
      </div>

      {precheck && (
        <div className="rounded border p-3 text-sm space-y-1">
          <div>
            Available: {precheck.availableBalance.toFixed(4)} {assetCode} / Required:{" "}
            {precheck.requiredAmount.toFixed(4)} {assetCode} (Allowance: {precheck.allowance})
          </div>
          {!precheck.sufficientBalance && (
            <div className="text-red-600">
              Insufficient balance: shortfall of {precheck.shortfall.toFixed(4)} {assetCode}
            </div>
          )}
          {precheck.missingTrustlines.length > 0 && (
            <div className="text-amber-600">
              Missing {assetCode} trustlines: {precheck.missingTrustlines.join(", ")}
            </div>
          )}
        </div>
      )}

      <div className="space-y-2">
        {rows.map((row, idx) => (
          <div key={idx} className="flex gap-2">
            <input
              value={row.name}
              onChange={(e) => {
                const next = [...rows];
                next[idx] = { ...row, name: e.target.value };
                setRows(next);
              }}
              placeholder="Name"
              className="border rounded px-2 py-1 flex-1"
            />
            <input
              value={row.address}
              onChange={(e) => {
                const next = [...rows];
                next[idx] = { ...row, address: e.target.value };
                setRows(next);
              }}
              placeholder="G..."
              className="border rounded px-2 py-1 flex-2"
            />
            <input
              type="number"
              value={row.percent}
              onChange={(e) => {
                const next = [...rows];
                next[idx] = { ...row, percent: Number(e.target.value) || 0 };
                setRows(next);
              }}
              placeholder="%"
              className="border rounded px-2 py-1 w-24"
            />
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled={!canExecute}
        onClick={handleExecute}
        className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
      >
        Execute Split
      </button>

      {statusMsg && <p className="text-sm text-green-600">{statusMsg}</p>}
    </div>
  );
}
