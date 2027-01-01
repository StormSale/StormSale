import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { Copy, Check, KeyRound, Link2, Loader2, X, AlertCircle } from "lucide-react";
import { Button } from "../ui/button";

export const FRIENDBOT_URL = "https://friendbot.stellar.org";

export interface TempAccountResult {
  publicKey: string;
  secretKey: string;
  funded: boolean;
}

/**
 * Generates a fresh Stellar keypair and funds it on Testnet via Friendbot.
 * Throws if Friendbot funding fails (zero hardcoded mock fallbacks).
 */
export async function generateAndFundTempAccount(
  fetchImpl: typeof fetch = fetch,
): Promise<TempAccountResult> {
  const keypair = Keypair.random();
  const publicKey = keypair.publicKey();
  const secretKey = keypair.secret();

  const response = await fetchImpl(
    `${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!response.ok) {
    throw new Error(`Friendbot funding failed (${response.status})`);
  }

  return {
    publicKey,
    secretKey,
    funded: true,
  };
}

/**
 * Builds a shareable `/receive` link that a teammate can open to generate a G... address.
 */
export function buildReceiveLink(origin: string, recipientLabel?: string): string {
  const base = origin.replace(/\/+$/, "");
  const query = recipientLabel
    ? `?label=${encodeURIComponent(recipientLabel)}`
    : "";
  return `${base}/receive${query}`;
}

export interface TempReceiveModalProps {
  isOpen: boolean;
  recipientLabel?: string;
  onClose: () => void;
  onSelectAddress: (publicKey: string) => void;
}

export function TempReceiveModal({
  isOpen,
  recipientLabel,
  onClose,
  onSelectAddress,
}: TempReceiveModalProps) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<TempAccountResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  if (!isOpen) return null;

  const receiveLink = buildReceiveLink(
    typeof window !== "undefined" ? window.location.origin : "",
    recipientLabel,
  );

  const handleGenerate = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const result = await generateAndFundTempAccount();
      setAccount(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to fund temporary Testnet account",
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyLink = async () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(receiveLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleCopyPublicKey = async () => {
    if (account && typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(account.publicKey);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Temporary Receive Account"
    >
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 shadow-lg">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">Temporary Receive Account</h2>
            <p className="text-xs text-muted-foreground">
              {recipientLabel
                ? `For ${recipientLabel} — generate a funded Testnet G... address or share a /receive link.`
                : "Generate a funded Testnet G... address or share a /receive link."}
            </p>
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-2 rounded-lg border bg-background p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Shareable /receive link
            </span>
            <Button type="button" size="sm" variant="outline" onClick={handleCopyLink}>
              {copiedLink ? (
                <Check className="mr-1.5 h-3.5 w-3.5" />
              ) : (
                <Link2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              {copiedLink ? "Copied" : "Copy /receive Link"}
            </Button>
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">{receiveLink}</p>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {account ? (
          <div className="space-y-3 rounded-lg border bg-emerald-500/5 p-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Funded Testnet Address</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleCopyPublicKey}
                >
                  {copiedKey ? (
                    <Check className="mr-1 h-3.5 w-3.5" />
                  ) : (
                    <Copy className="mr-1 h-3.5 w-3.5" />
                  )}
                  {copiedKey ? "Copied" : "Copy"}
                </Button>
              </div>
              <p className="break-all font-mono text-xs">{account.publicKey}</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                onClick={() => {
                  onSelectAddress(account.publicKey);
                  onClose();
                }}
              >
                Use Address in Split
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            className="w-full"
            disabled={isGenerating}
            onClick={handleGenerate}
          >
            {isGenerating ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="mr-2 h-4 w-4" />
            )}
            {isGenerating
              ? "Funding Testnet Account..."
              : "Generate Funded Testnet Account"}
          </Button>
        )}
      </div>
    </div>
  );
}

export default TempReceiveModal;
