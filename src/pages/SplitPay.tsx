import { useEffect, useMemo, useState } from "react";
import { Users, Trophy, Briefcase, Plus, Trash2, CheckCircle2, AlertCircle, KeyRound, Loader2 } from "lucide-react";
import { Button } from "../components/ui/button";
import { TempReceiveModal } from "../components/wallet/TempReceiveModal";
import { resolveRecipient, type RecipientResolution } from "../lib/stellar";

export const TOTAL_BPS = 10_000;

export interface SplitRecipient {
  id: string;
  address: string;
  label: string;
  bps: number;
  resolvedAddress?: string;
  resolutionStatus?: "idle" | "resolving" | "raw" | "federated" | "invalid" | "unresolved";
  resolutionError?: string;
}

/**
 * Resolves a single recipient's address input (raw G... or name*domain) using `resolveRecipient`.
 */
export async function resolveSplitRecipientInput(
  input: string,
  resolver: (value: string) => Promise<RecipientResolution> = resolveRecipient,
): Promise<Pick<SplitRecipient, "resolvedAddress" | "resolutionStatus" | "resolutionError">> {
  const trimmed = input.trim();
  if (!trimmed) {
    return { resolvedAddress: undefined, resolutionStatus: "idle", resolutionError: undefined };
  }
  const result = await resolver(trimmed);
  if (result.status === "raw" || result.status === "federated") {
    return {
      resolvedAddress: result.address,
      resolutionStatus: result.status,
      resolutionError: undefined,
    };
  }
  return {
    resolvedAddress: undefined,
    resolutionStatus: result.status,
    resolutionError:
      "error" in result && result.error
        ? result.error
        : "Could not resolve federation address.",
  };
}

/**
 * Builds the `execute_split` payload using each recipient's resolved G... public key.
 */
export function buildExecuteSplitPayload(
  recipients: SplitRecipient[],
): Array<{ address: string; bps: number }> {
  return recipients.map((r) => ({
    address: r.resolvedAddress ?? r.address.trim(),
    bps: r.bps,
  }));
}

export interface SplitPreset {
  id: "hackathon-top-3" | "lead-contributors";
  name: string;
  description: string;
  weightsBps: readonly number[];
  defaultLabels: readonly string[];
}

export const SPLIT_PRESETS: Record<SplitPreset["id"], SplitPreset> = {
  "hackathon-top-3": {
    id: "hackathon-top-3",
    name: "Hackathon Top 3 (50/30/20)",
    description: "1st 50%, 2nd 30%, 3rd 20%",
    weightsBps: [5000, 3000, 2000],
    defaultLabels: ["1st Place", "2nd Place", "3rd Place"],
  },
  "lead-contributors": {
    id: "lead-contributors",
    name: "Lead + Contributors (40/30/30)",
    description: "Lead 40%, Contributor A 30%, Contributor B 30%",
    weightsBps: [4000, 3000, 3000],
    defaultLabels: ["Team Lead", "Contributor 1", "Contributor 2"],
  },
};

/**
 * Distributes 10,000 basis points evenly across `count` recipients,
 * assigning any remainder basis points to the last recipient to match contract dust math.
 */
export function computeEqualSplitBps(count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const base = Math.floor(TOTAL_BPS / count);
  const remainder = TOTAL_BPS - base * count;
  return Array.from({ length: count }, (_, index) =>
    index === count - 1 ? base + remainder : base,
  );
}

/**
 * Applies an Equal Split across the current recipients, preserving addresses and labels.
 */
export function applyEqualSplit(recipients: SplitRecipient[]): SplitRecipient[] {
  const bpsList = computeEqualSplitBps(recipients.length);
  return recipients.map((recipient, index) => ({
    ...recipient,
    bps: bpsList[index] ?? 0,
  }));
}

/**
 * Applies a fixed-weight preset (e.g. Hackathon Top 3 or Lead + Contributors)
 * to the recipient list, resizing to match the preset's recipient count while
 * preserving existing addresses where available.
 */
export function applySplitPreset(
  recipients: SplitRecipient[],
  preset: SplitPreset,
): SplitRecipient[] {
  return preset.weightsBps.map((bps, index) => {
    const existing = recipients[index];
    return {
      id: existing?.id ?? `recipient-${index + 1}`,
      address: existing?.address ?? "",
      label: existing?.label || preset.defaultLabels[index] || `Recipient ${index + 1}`,
      bps,
    };
  });
}

/**
 * Calculates each recipient's token payout from `totalAmount` using integer-safe
 * basis-point math, assigning any rounding dust to the last recipient.
 */
export function calculateTokenPayouts(
  recipients: SplitRecipient[],
  totalAmount: number,
  decimals = 7,
): number[] {
  if (recipients.length === 0 || !Number.isFinite(totalAmount) || totalAmount <= 0) {
    return recipients.map(() => 0);
  }
  const factor = 10 ** decimals;
  const totalUnits = Math.round(totalAmount * factor);
  let allocatedUnits = 0;

  return recipients.map((recipient, index) => {
    if (index === recipients.length - 1) {
      const remainingUnits = Math.max(0, totalUnits - allocatedUnits);
      return remainingUnits / factor;
    }
    const units = Math.floor((totalUnits * recipient.bps) / TOTAL_BPS);
    allocatedUnits += units;
    return units / factor;
  });
}

function createEmptyRecipient(index: number): SplitRecipient {
  return {
    id: `recipient-${Date.now()}-${index}`,
    address: "",
    label: `Teammate ${index + 1}`,
    bps: 0,
  };
}

export function SplitPay() {
  const [totalAmountInput, setTotalAmountInput] = useState<string>("1000");
  const [assetCode, setAssetCode] = useState<string>("USDC");
  const [activeReceiveRecipientId, setActiveReceiveRecipientId] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<SplitRecipient[]>(() =>
    applyEqualSplit([
      { id: "recipient-1", address: "", label: "Teammate 1", bps: 0 },
      { id: "recipient-2", address: "", label: "Teammate 2", bps: 0 },
      { id: "recipient-3", address: "", label: "Teammate 3", bps: 0 },
    ]),
  );

  const totalAmount = useMemo(() => {
    const parsed = Number.parseFloat(totalAmountInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [totalAmountInput]);

  const totalBps = useMemo(
    () => recipients.reduce((sum, r) => sum + (Number.isFinite(r.bps) ? r.bps : 0), 0),
    [recipients],
  );

  const payouts = useMemo(
    () => calculateTokenPayouts(recipients, totalAmount),
    [recipients, totalAmount],
  );

  const isExactTotal = totalBps === TOTAL_BPS;

  const handleEqualSplit = () => {
    setRecipients((prev) => applyEqualSplit(prev));
  };

  const handleApplyPreset = (presetId: SplitPreset["id"]) => {
    setRecipients((prev) => applySplitPreset(prev, SPLIT_PRESETS[presetId]));
  };

  const handleAddRecipient = () => {
    setRecipients((prev) => [...prev, createEmptyRecipient(prev.length)]);
  };

  const handleRemoveRecipient = (id: string) => {
    setRecipients((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const handleRecipientChange = (
    id: string,
    field: "address" | "label" | "bps",
    value: string,
  ) => {
    setRecipients((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        if (field === "bps") {
          const parsed = Number.parseInt(value, 10);
          return { ...r, bps: Number.isFinite(parsed) ? Math.max(0, Math.min(TOTAL_BPS, parsed)) : 0 };
        }
        if (field === "address") {
          return {
            ...r,
            address: value,
            resolvedAddress: undefined,
            resolutionStatus: value.trim() ? "resolving" : "idle",
            resolutionError: undefined,
          };
        }
        return { ...r, [field]: value };
      }),
    );
  };

  useEffect(() => {
    const pending = recipients.filter(
      (r) => r.address.trim().length > 0 && r.resolutionStatus === "resolving",
    );
    if (pending.length === 0) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all(
        pending.map(async (recipient) => {
          const resolved = await resolveSplitRecipientInput(recipient.address);
          if (cancelled) return;
          setRecipients((prev) =>
            prev.map((r) =>
              r.id === recipient.id && r.address === recipient.address
                ? { ...r, ...resolved }
                : r,
            ),
          );
        }),
      );
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recipients]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">SplitPay</h1>
          <p className="text-sm text-muted-foreground">
            Distribute payouts across teammates using exact basis-point math (10,000 bps = 100%).
          </p>
        </div>
        <div
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium ${
            isExactTotal
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
          }`}
        >
          {isExactTotal ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertCircle className="h-4 w-4" />
          )}
          <span>
            {totalBps.toLocaleString()} / {TOTAL_BPS.toLocaleString()} bps (
            {(totalBps / 100).toFixed(2)}%)
          </span>
        </div>
      </div>

      <div className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Total Payout Amount</span>
          <input
            type="number"
            min="0"
            step="any"
            value={totalAmountInput}
            onChange={(e) => setTotalAmountInput(e.target.value)}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            placeholder="0.00"
          />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Asset</span>
          <input
            type="text"
            value={assetCode}
            onChange={(e) => setAssetCode(e.target.value.toUpperCase())}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            placeholder="USDC"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={handleEqualSplit}>
          <Users className="mr-2 h-4 w-4" />
          Equal Split
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => handleApplyPreset("hackathon-top-3")}
        >
          <Trophy className="mr-2 h-4 w-4" />
          Hackathon Top 3 (50/30/20)
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => handleApplyPreset("lead-contributors")}
        >
          <Briefcase className="mr-2 h-4 w-4" />
          Lead + Contributors (40/30/30)
        </Button>
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Recipients ({recipients.length})</h2>
          <Button type="button" size="sm" variant="secondary" onClick={handleAddRecipient}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add Recipient
          </Button>
        </div>

        <div className="space-y-2">
          {recipients.map((recipient, index) => (
            <div
              key={recipient.id}
              className="grid grid-cols-1 gap-2 rounded-lg border p-3 sm:grid-cols-12 sm:items-center"
            >
              <input
                type="text"
                value={recipient.label}
                onChange={(e) => handleRecipientChange(recipient.id, "label", e.target.value)}
                placeholder="Role / Label"
                className="rounded-md border bg-background px-2.5 py-1.5 text-sm sm:col-span-3"
              />
              <div className="space-y-1 sm:col-span-4">
                <input
                  type="text"
                  value={recipient.address}
                  onChange={(e) => handleRecipientChange(recipient.id, "address", e.target.value)}
                  placeholder="Stellar G... or name*domain"
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs"
                />
                {recipient.resolutionStatus === "resolving" && (
                  <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Resolving address...
                  </p>
                )}
                {recipient.resolutionStatus === "federated" && recipient.resolvedAddress && (
                  <p className="truncate font-mono text-xs text-emerald-600 dark:text-emerald-400">
                    Resolved: {recipient.resolvedAddress}
                  </p>
                )}
                {(recipient.resolutionStatus === "invalid" ||
                  recipient.resolutionStatus === "unresolved") &&
                  recipient.resolutionError && (
                    <p className="text-xs text-destructive">{recipient.resolutionError}</p>
                  )}
                <button
                  type="button"
                  onClick={() => setActiveReceiveRecipientId(recipient.id)}
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  <KeyRound className="h-3 w-3" />
                  No wallet? Generate Receive Link
                </button>
              </div>
              <div className="flex items-center gap-1.5 sm:col-span-2">
                <input
                  type="number"
                  min={0}
                  max={TOTAL_BPS}
                  value={recipient.bps}
                  onChange={(e) => handleRecipientChange(recipient.id, "bps", e.target.value)}
                  className="w-full rounded-md border bg-background px-2.5 py-1.5 text-right text-sm"
                />
                <span className="text-xs text-muted-foreground">bps</span>
              </div>
              <div className="text-right text-sm font-medium sm:col-span-2">
                {payouts[index]?.toLocaleString(undefined, { maximumFractionDigits: 7 })}{" "}
                <span className="text-xs text-muted-foreground">{assetCode}</span>
              </div>
              <div className="flex justify-end sm:col-span-1">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={recipients.length <= 1}
                  onClick={() => handleRemoveRecipient(recipient.id)}
                  aria-label="Remove recipient"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <TempReceiveModal
        isOpen={activeReceiveRecipientId !== null}
        recipientLabel={
          recipients.find((r) => r.id === activeReceiveRecipientId)?.label
        }
        onClose={() => setActiveReceiveRecipientId(null)}
        onSelectAddress={(publicKey) => {
          if (activeReceiveRecipientId) {
            handleRecipientChange(activeReceiveRecipientId, "address", publicKey);
          }
        }}
      />
    </div>
  );
}

export default SplitPay;
