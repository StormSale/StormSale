import { useEffect, useState, type ChangeEvent } from "react";
import Papa from "papaparse";
import { SUPPORTED_ESCROW_ASSETS, type SupportedEscrowAssetCode } from "../config/stellar";
import {
  checkSplitPayerPreconditions,
  computeSplitStroopPayouts,
  executeSplitContractCall,
  isValidStellarAccount,
  simulateSplitFee,
  type SplitPrecheckResult,
} from "../lib/stellar";

export interface SplitRow {
  name: string;
  address: string;
  percent: number;
}

export const SAMPLE_SPLIT_CSV =
  "name,address,percent\nAlice,GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF,50\nBob,GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5,50\n";

export function parseSplitRecipientsCsv(csvText: string): {
  rows: SplitRow[];
  errors: string[];
  totalPercent: number;
} {
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const errors: string[] = [];
  const rows: SplitRow[] = [];

  if (parsed.data.length > 25) {
    errors.push("Maximum 25 recipients allowed per split.");
  }

  parsed.data.slice(0, 25).forEach((row, index) => {
    const lineNum = index + 2;
    const name = (row.name ?? "").trim();
    const address = (row.address ?? "").trim();
    const percent = Number(row.percent);

    if (!isValidStellarAccount(address)) {
      errors.push(`Line ${lineNum}: invalid Stellar G... address`);
      return;
    }
    if (!Number.isFinite(percent) || percent <= 0) {
      errors.push(`Line ${lineNum}: percent must be a positive number`);
      return;
    }
    rows.push({ name: name || `Recipient ${index + 1}`, address, percent });
  });

  const totalPercent = rows.reduce((sum, r) => sum + r.percent, 0);
  return { rows, errors, totalPercent };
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
  const [simFeeXlm, setSimFeeXlm] = useState<number | null>(null);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState<string>("");

  const totalPercent = rows.reduce((sum, r) => sum + r.percent, 0);
  const assetDecimals = SUPPORTED_ESCROW_ASSETS[assetCode]?.decimals ?? 7;
  const stroopPayouts = computeSplitStroopPayouts(
    totalAmount,
    assetDecimals,
    rows
      .filter((r) => Boolean(r.address))
      .map((r) => ({ recipient: r.address, shareBps: Math.round(r.percent * 100) })),
  );

  useEffect(() => {
    if (!payerAddress || rows.some((r) => !isValidStellarAccount(r.address))) {
      setSimFeeXlm(null);
      return;
    }
    let cancelled = false;
    const recipients = rows.map((r) => ({
      recipient: r.address,
      shareBps: Math.round(r.percent * 100),
    }));
    simulateSplitFee(payerAddress, assetCode, totalAmount, recipients)
      .then((res) => {
        if (!cancelled) setSimFeeXlm(res.feeXlm);
      })
      .catch(() => {
        if (!cancelled) setSimFeeXlm(null);
      });
    return () => {
      cancelled = true;
    };
  }, [payerAddress, assetCode, totalAmount, rows]);

  const handleCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const result = parseSplitRecipientsCsv(text);
    setCsvErrors(result.errors);
    if (result.rows.length > 0) {
      setRows(result.rows);
    }
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_SPLIT_CSV], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "split-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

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

      <div className="flex items-center gap-3 text-sm">
        <input type="file" accept=".csv" onChange={handleCsvUpload} />
        <button
          type="button"
          onClick={handleDownloadSampleCsv}
          className="rounded border px-3 py-1"
        >
          Download Sample CSV
        </button>
        <span>Total: {totalPercent.toFixed(2)}%</span>
      </div>

      {csvErrors.length > 0 && (
        <ul className="rounded border border-red-300 p-3 text-sm text-red-600 space-y-1">
          {csvErrors.map((err, i) => (
            <li key={i}>{err}</li>
          ))}
        </ul>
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

      {stroopPayouts.length > 0 && (
        <div className="rounded border p-3 text-sm space-y-1">
          <div className="font-medium">
            Simulated Network Fee: {simFeeXlm !== null ? `${simFeeXlm.toFixed(7)} XLM` : "Pending"}
          </div>
          {stroopPayouts.map((p, idx) => (
            <div key={idx}>
              {p.recipient}: {p.formattedAmount} {assetCode} ({p.stroops.toString()} stroops)
            </div>
          ))}
        </div>
      )}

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
