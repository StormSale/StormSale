import { useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { STELLAR_CONFIG } from "../../config/stellar";
import { cn } from "../../lib/utils";
import type { PlateTheme } from "./plateTheme";
import { sendPayment, validateSend, type SendAssetCode } from "./send";
import { useAccountSigner } from "./useAccountSigner";

const ASSETS: SendAssetCode[] = ["XLM", "USDC", "EURC"];
/** XLM kept back for the account's minimum reserve and fees. */
const XLM_RESERVE = 1.5;

interface SendDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme: PlateTheme;
  balances: Record<SendAssetCode, string>;
  onSent?: (hash: string) => void;
}

export function SendDialog({ open, onOpenChange, theme, balances, onSent }: SendDialogProps) {
  const { address, sign } = useAccountSigner();
  const [assetCode, setAssetCode] = useState<SendAssetCode>("XLM");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);

  const rawBalance = Number(balances[assetCode]) || 0;
  const available = Math.max(0, assetCode === "XLM" ? rawBalance - XLM_RESERVE : rawBalance);
  const availableStr = available.toFixed(7).replace(/\.?0+$/, "") || "0";
  const formError = address
    ? validateSend({ from: address, to, amount, memo }, availableStr)
    : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!address || !sign || formError) return;
    setSubmitting(true);
    setError(null);
    try {
      const txHash = await sendPayment({ from: address, to, assetCode, amount, memo, sign });
      setHash(txHash);
      onSent?.(txHash);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The payment could not be sent.");
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setTo("");
    setAmount("");
    setMemo("");
    setTouched(false);
    setError(null);
    setHash(null);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return;
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent size="md" className="overflow-hidden p-0" data-testid="send-dialog">
        <div className={cn("relative px-6 pb-5 pt-6 text-white", theme.plate)}>
          <div
            className={cn(
              "absolute -right-10 -top-12 h-40 w-40 rounded-full blur-3xl",
              theme.glowA,
            )}
          />
          <DialogHeader className="relative text-left">
            <DialogTitle className="flex items-center gap-2 text-xl font-black">
              <ArrowUpRight className="h-5 w-5" /> Send money
            </DialogTitle>
            <DialogDescription className="text-white/75">
              Pay any Stellar account instantly. Signed with your own key.
            </DialogDescription>
          </DialogHeader>
        </div>

        <AnimatePresence mode="wait">
          {hash ? (
            <motion.div
              key="done"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex flex-col items-center gap-3 px-6 pb-6 pt-2 text-center"
              data-testid="send-success"
            >
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: "spring", stiffness: 260, damping: 14 }}
              >
                <CheckCircle2 className="h-14 w-14 text-emerald-500" />
              </motion.span>
              <p className="text-lg font-bold text-zinc-900 dark:text-white">
                Sent {amount} {assetCode}
              </p>
              <p className="break-all font-mono text-xs text-zinc-500">
                to {to.slice(0, 6)}…{to.slice(-6)}
              </p>
              <a
                href={`${STELLAR_CONFIG.explorerUrl}/tx/${hash}`}
                target="_blank"
                rel="noreferrer"
                className={cn("inline-flex items-center gap-1 text-sm font-semibold", theme.accent)}
              >
                View transaction <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <div className="mt-2 flex w-full gap-2">
                <button
                  type="button"
                  onClick={reset}
                  className="h-11 flex-1 rounded-xl border border-slate-200 text-sm font-bold dark:border-zinc-800"
                >
                  Send another
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    reset();
                  }}
                  className={cn(
                    "h-11 flex-1 rounded-xl text-sm font-bold text-white",
                    theme.primary,
                  )}
                >
                  Done
                </button>
              </div>
            </motion.div>
          ) : (
            <motion.form
              key="form"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              onSubmit={submit}
              className="space-y-4 px-6 pb-6 pt-1"
              noValidate
            >
              {!sign && (
                <p className="rounded-xl bg-amber-50 p-3 text-xs font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  This session can't sign payments (demo or read-only). Sign in with your passkey or
                  recovery passphrase to send money.
                </p>
              )}

              <div
                role="radiogroup"
                aria-label="Asset"
                className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-zinc-900"
              >
                {ASSETS.map((code) => (
                  <button
                    key={code}
                    type="button"
                    role="radio"
                    aria-checked={assetCode === code}
                    onClick={() => setAssetCode(code)}
                    className={cn(
                      "relative h-10 rounded-xl text-sm font-bold transition-colors",
                      assetCode === code
                        ? "text-zinc-900 dark:text-white"
                        : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
                    )}
                  >
                    {assetCode === code && (
                      <motion.span
                        layoutId="send-asset-pill"
                        className="absolute inset-0 rounded-xl bg-white shadow-sm dark:bg-zinc-800"
                        transition={{ type: "spring", stiffness: 400, damping: 32 }}
                      />
                    )}
                    <span className="relative">{code}</span>
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="send-to">Recipient</Label>
                <Input
                  id="send-to"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="G… Stellar address"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-11 rounded-xl font-mono text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="send-amount">Amount</Label>
                  <button
                    type="button"
                    onClick={() => setAmount(availableStr)}
                    className={cn("text-xs font-semibold", theme.accent)}
                  >
                    Max {availableStr} {assetCode}
                  </button>
                </div>
                <div className="relative">
                  <Input
                    id="send-amount"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(",", "."))}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="h-14 rounded-xl pr-16 text-2xl font-black tabular-nums"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-zinc-400">
                    {assetCode}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="send-memo">
                  Memo <span className="font-normal text-zinc-400">(optional)</span>
                </Label>
                <Input
                  id="send-memo"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder="Required by some exchanges"
                  className="h-11 rounded-xl"
                />
              </div>

              {((touched && formError) || error) && (
                <p
                  role="alert"
                  className="rounded-xl bg-rose-50 p-3 text-xs font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  {error ?? formError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || !sign}
                data-testid="send-submit"
                className={cn(
                  "flex h-12 w-full items-center justify-center gap-2 rounded-xl font-bold text-white shadow-lg transition-opacity disabled:cursor-not-allowed disabled:opacity-50",
                  theme.primary,
                )}
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Sending…
                  </>
                ) : (
                  <>
                    Send {amount && Number(amount) > 0 ? `${amount} ${assetCode}` : ""}
                    <ArrowUpRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </motion.form>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
