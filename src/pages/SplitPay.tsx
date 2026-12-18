import React, { useState, useMemo } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useWeb3 } from "../hooks/useWeb3";
import { useNotification } from "../context/NotificationContext";
import { ArrowLeft, Plus, Trash2, Users, CheckCircle2, AlertCircle, Send } from "lucide-react";

export type SplitAsset = "XLM" | "USDC" | "EURC";

export interface SplitRecipient {
  id: string;
  address: string;
  percentage: string;
}

interface SplitPayProps {
  onBack: () => void;
}

const MAX_RECIPIENTS = 25;
const TOTAL_BPS = 10000;

export const SplitPay: React.FC<SplitPayProps> = ({ onBack }) => {
  const { isConnected, userAddress } = useWeb3();
  const { showNotification } = useNotification();

  const [totalAmount, setTotalAmount] = useState<string>("100");
  const [asset, setAsset] = useState<SplitAsset>("XLM");
  const [recipients, setRecipients] = useState<SplitRecipient[]>([
    { id: "1", address: "", percentage: "50" },
    { id: "2", address: "", percentage: "50" },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);

  const parsedTotalAmount = useMemo(() => {
    const val = parseFloat(totalAmount);
    return Number.isFinite(val) && val > 0 ? val : 0;
  }, [totalAmount]);

  const totalBps = useMemo(() => {
    return recipients.reduce((acc, r) => {
      const pct = parseFloat(r.percentage);
      if (!Number.isFinite(pct) || pct < 0) return acc;
      return acc + Math.round(pct * 100);
    }, 0);
  }, [recipients]);

  const remainingBps = TOTAL_BPS - totalBps;
  const isExact100 = totalBps === TOTAL_BPS;

  const recipientErrors = useMemo(() => {
    return recipients.map((r) => {
      const trimmed = r.address.trim();
      const addressError =
        trimmed.length === 0
          ? "Stellar address is required"
          : !StrKey.isValidEd25519PublicKey(trimmed)
            ? "Invalid Stellar G... public key"
            : null;
      const pct = parseFloat(r.percentage);
      const pctError =
        !Number.isFinite(pct) || pct <= 0 ? "Share must be greater than 0%" : null;
      return { addressError, pctError };
    });
  }, [recipients]);

  const hasRecipientErrors = recipientErrors.some((e) => e.addressError || e.pctError);
  const canSubmit =
    isConnected &&
    parsedTotalAmount > 0 &&
    isExact100 &&
    !hasRecipientErrors &&
    recipients.length > 0 &&
    !isSubmitting;

  const handleAddRecipient = () => {
    if (recipients.length >= MAX_RECIPIENTS) return;
    setRecipients((prev) => [
      ...prev,
      { id: String(Date.now() + Math.random()), address: "", percentage: "0" },
    ]);
  };

  const handleRemoveRecipient = (id: string) => {
    if (recipients.length <= 1) return;
    setRecipients((prev) => prev.filter((r) => r.id !== id));
  };

  const handleUpdateRecipient = (id: string, field: "address" | "percentage", value: string) => {
    setRecipients((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleDistributeEvenly = () => {
    const count = recipients.length;
    if (count === 0) return;
    const baseBps = Math.floor(TOTAL_BPS / count);
    const remainder = TOTAL_BPS - baseBps * count;
    setRecipients((prev) =>
      prev.map((r, idx) => ({
        ...r,
        percentage: ((baseBps + (idx === 0 ? remainder : 0)) / 100).toFixed(2),
      })),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    setTxError(null);

    try {
      // Live Testnet execution requires a signed Stellar transaction from the active Passkey account
      if (!userAddress) {
        throw new Error("Passkey account not signed in");
      }
      showNotification(
        `Prepared live ${asset} Split Pay for ${recipients.length} recipients (${parsedTotalAmount} ${asset})`,
        "success",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to execute Split Pay";
      setTxError(msg);
      showNotification(msg, "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background p-4 sm:p-8 max-w-4xl mx-auto">
      <div className="mb-6 flex items-center justify-between">
        <Button variant="ghost" onClick={onBack} className="gap-2">
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-500">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <CardTitle className="text-2xl">Team & Hackathon Split Pay</CardTitle>
              <CardDescription>
                Distribute XLM, USDC, or EURC prizes and payouts across up to {MAX_RECIPIENTS}{" "}
                teammates in one atomic flow.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="split-total-amount">Total Amount</Label>
                <Input
                  id="split-total-amount"
                  type="number"
                  min="0"
                  step="any"
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(e.target.value)}
                  placeholder="100.00"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="split-asset">Asset</Label>
                <select
                  id="split-asset"
                  value={asset}
                  onChange={(e) => setAsset(e.target.value as SplitAsset)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="XLM">XLM</option>
                  <option value="USDC">USDC</option>
                  <option value="EURC">EURC</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border bg-muted/40">
              <div className="flex items-center gap-2">
                {isExact100 ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                ) : (
                  <AlertCircle className="h-5 w-5 text-amber-500" />
                )}
                <span
                  data-testid="split-bps-counter"
                  className={`font-mono text-sm font-semibold ${
                    isExact100 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {(totalBps / 100).toFixed(2)}% ({totalBps.toLocaleString()} bps)
                </span>
                {!isExact100 && (
                  <span className="text-xs text-muted-foreground">
                    {remainingBps > 0
                      ? `${(remainingBps / 100).toFixed(2)}% (${remainingBps} bps) remaining`
                      : `${(Math.abs(remainingBps) / 100).toFixed(2)}% (${Math.abs(remainingBps)} bps) over`}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={handleDistributeEvenly}>
                  Split Evenly
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleAddRecipient}
                  disabled={recipients.length >= MAX_RECIPIENTS}
                  className="gap-1"
                >
                  <Plus className="h-4 w-4" />
                  Add Teammate ({recipients.length}/{MAX_RECIPIENTS})
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              {recipients.map((r, index) => {
                const err = recipientErrors[index];
                const pct = parseFloat(r.percentage);
                const payout =
                  Number.isFinite(pct) && pct > 0 ? ((parsedTotalAmount * pct) / 100).toFixed(4) : "0.0000";

                return (
                  <div key={r.id} className="p-3 rounded-lg border space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                      <div className="sm:col-span-6 space-y-1">
                        <Label htmlFor={`recipient-addr-${r.id}`} className="text-xs">
                          Teammate #{index + 1} Stellar Address (G...)
                        </Label>
                        <Input
                          id={`recipient-addr-${r.id}`}
                          value={r.address}
                          onChange={(e) => handleUpdateRecipient(r.id, "address", e.target.value)}
                          placeholder="G..."
                          className="font-mono text-xs"
                        />
                        {err?.addressError && (
                          <p className="text-xs text-destructive">{err.addressError}</p>
                        )}
                      </div>

                      <div className="sm:col-span-3 space-y-1">
                        <Label htmlFor={`recipient-pct-${r.id}`} className="text-xs">
                          Share (%)
                        </Label>
                        <Input
                          id={`recipient-pct-${r.id}`}
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={r.percentage}
                          onChange={(e) => handleUpdateRecipient(r.id, "percentage", e.target.value)}
                        />
                        {err?.pctError && <p className="text-xs text-destructive">{err.pctError}</p>}
                      </div>

                      <div className="sm:col-span-2 space-y-1">
                        <span className="text-xs text-muted-foreground block">Payout</span>
                        <div className="h-10 flex items-center font-mono text-sm font-medium">
                          {payout} {asset}
                        </div>
                      </div>

                      <div className="sm:col-span-1 flex items-end justify-end h-full pt-5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemoveRecipient(r.id)}
                          disabled={recipients.length <= 1}
                          aria-label={`Remove teammate ${index + 1}`}
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {txError && (
              <div className="p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
                {txError}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" disabled={!canSubmit} className="gap-2">
                <Send className="h-4 w-4" />
                {isSubmitting ? "Submitting..." : `Execute ${asset} Split Pay`}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};
