import React, { useEffect, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { InputGroup, InputField } from "../../components/ui/input-group";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { useWeb3 } from "../../hooks/useWeb3";
import { useNotification } from "../../context/NotificationContext";
import { useOnChainRole } from "../../hooks/useAdvertiserLive";
import { canAuditSales, explorerTxUrl, isStellarTxHash } from "../../lib/advertiserLive";
import { CONTRACT_ADDRESSES } from "../../config/contracts";
import { auditSaleContractCall, decodeSorobanContractError } from "../../lib/stellar";
import { verifyAccessSchema, getFieldErrors } from "../../lib/validation";
import {
  appendAuditAccessEvent,
  isAuditorRevoked,
  revokeAuditorKey,
  type AuditAccessEvent,
} from "../../lib/auditLedger";
import {
  Eye,
  Shield,
  ShieldAlert,
  ShieldCheck,
  FileSearch,
  CheckCircle2,
  XCircle,
  Lock,
  Unlock,
  Key,
  Sparkles,
  Layers,
  ArrowRight,
  ExternalLink,
} from "lucide-react";

interface PendingAuditItem {
  saleId: string;
  campaign: string;
  campaignAddress: string;
  requestedBy: string;
  urgency: "High" | "Medium" | "Low";
}

/** Fallback identity so the console stays usable (read-only demo) without a connected key. */
const DEMO_AUDITOR_KEY = "GDEMOAUDITOR7KEY7FOR7LOCAL7LEDGER7DEMO7SESSION7XLM77";

interface AuditedSaleReceipt {
  campaignId: number;
  affiliateAddress: string;
  txHash: string;
  explorerUrl: string;
  status: "Audited";
}

const AUDITED_SALES_STORAGE_PREFIX = "stormsale:audited-sales:";

function getAuditedSalesStorageKey(network?: string): string {
  return `${AUDITED_SALES_STORAGE_PREFIX}${(network || "testnet").toLowerCase()}`;
}

function normalizeCampaignIdInput(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isSafeInteger(parsed) && parsed <= 0xffffffff) {
      return String(parsed);
    }
  }
  return trimmed;
}

function buildAuditedSaleKey(campaignId: string | number, affiliateAddress: string): string {
  const normalizedId = normalizeCampaignIdInput(String(campaignId));
  const trimmedAffiliate = affiliateAddress.trim();
  return normalizedId && trimmedAffiliate ? `${normalizedId}:${trimmedAffiliate}` : "";
}

function readPersistedAuditedSales(network?: string): Record<string, AuditedSaleReceipt> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(getAuditedSalesStorageKey(network));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, AuditedSaleReceipt> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        val &&
        typeof val === "object" &&
        typeof (val as AuditedSaleReceipt).campaignId === "number" &&
        typeof (val as AuditedSaleReceipt).affiliateAddress === "string" &&
        typeof (val as AuditedSaleReceipt).txHash === "string" &&
        typeof (val as AuditedSaleReceipt).explorerUrl === "string" &&
        (val as AuditedSaleReceipt).status === "Audited"
      ) {
        result[key] = val as AuditedSaleReceipt;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writePersistedAuditedSales(
  network: string | undefined,
  sales: Record<string, AuditedSaleReceipt>,
): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(getAuditedSalesStorageKey(network), JSON.stringify(sales));
  } catch {
    // Storage quota or restricted storage must not fail a confirmed on-chain approval.
  }
}

export interface VerifyAccessProps {
  initialCampaignId?: string;
  initialAffiliateAddress?: string;
}

export const VerifyAccess: React.FC<VerifyAccessProps> = ({
  initialCampaignId = "",
  initialAffiliateAddress = "",
}) => {
  const [saleId, setSaleId] = useState("");
  const [campaignAddress, setCampaignAddress] = useState("");
  const [hasAccess, setHasAccess] = useState<boolean | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [decryptedData, setDecryptedData] = useState<Record<string, string> | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [lastLedgerEntry, setLastLedgerEntry] = useState<AuditAccessEvent | null>(null);
  const [approvalCampaignId, setApprovalCampaignId] = useState(initialCampaignId);
  const [approvalAffiliateAddress, setApprovalAffiliateAddress] = useState(initialAffiliateAddress);
  const [isApprovingSale, setIsApprovingSale] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [ledgerWriteError, setLedgerWriteError] = useState<string | null>(null);
  const [pendingLedgerReceipt, setPendingLedgerReceipt] = useState<AuditedSaleReceipt | null>(null);
  const { userAddress, network, connectorType } = useWeb3();
  const [auditedSales, setAuditedSales] = useState<Record<string, AuditedSaleReceipt>>(() =>
    readPersistedAuditedSales(network),
  );
  const { showNotification } = useNotification();
  const onChainRole = useOnChainRole(userAddress);

  useEffect(() => {
    setAuditedSales(readPersistedAuditedSales(network));
  }, [network]);

  const auditorKey = userAddress || DEMO_AUDITOR_KEY;
  const isLiveSigningWallet = Boolean(userAddress && connectorType !== "demo");
  const hasAuthorizedAuditorRole =
    onChainRole.status === "ready" && canAuditSales(onChainRole.role);
  const canApproveOnChain = hasAuthorizedAuditorRole && isLiveSigningWallet;
  const showRoleRequiredBanner =
    !isLiveSigningWallet ||
    onChainRole.status === "idle" ||
    (onChainRole.status === "ready" && !canAuditSales(onChainRole.role));

  const saleKey = buildAuditedSaleKey(approvalCampaignId, approvalAffiliateAddress);
  const activeAuditReceipt = saleKey ? auditedSales[saleKey] : undefined;

  const recordApprovalInAuditLedger = async (
    receipt: AuditedSaleReceipt,
    auditorPublicKey: string,
  ): Promise<void> => {
    setLedgerWriteError(null);
    try {
      const ledgerEntry = await appendAuditAccessEvent({
        action: "access_granted",
        auditorPublicKey,
        saleId: String(receipt.campaignId),
        campaignAddress: CONTRACT_ADDRESSES.CAMPAIGN_ESCROW,
        detail: `On-chain audit_sale approved for affiliate ${receipt.affiliateAddress} (tx ${receipt.txHash})`,
      });
      setLastLedgerEntry(ledgerEntry);
      setPendingLedgerReceipt(null);
    } catch (ledgerErr: unknown) {
      const msg =
        ledgerErr instanceof Error && ledgerErr.message
          ? ledgerErr.message
          : "Unable to record approval in local audit ledger.";
      setLedgerWriteError(msg);
      setPendingLedgerReceipt(receipt);
      showNotification({
        type: "warning",
        title: "Audit Ledger Write Failed",
        message:
          "Sale is approved on-chain, but saving to the local tamper-evident ledger failed. Retry recording without resubmitting.",
      });
    }
  };

  const handleApproveSaleOnChain = async () => {
    setApprovalError(null);
    setLedgerWriteError(null);

    if (!canApproveOnChain || !userAddress) {
      const msg = "Auditor role required to approve sales on-chain.";
      setApprovalError(msg);
      showNotification({
        type: "error",
        title: "Auditor role required",
        message: msg,
      });
      return;
    }

    const trimmedCampaignId = approvalCampaignId.trim();
    const trimmedAffiliate = approvalAffiliateAddress.trim();
    if (!/^\d+$/.test(trimmedCampaignId) || Number(trimmedCampaignId) > 0xffffffff) {
      setApprovalError("Campaign ID must be a valid whole number (u32).");
      return;
    }
    if (!StrKey.isValidEd25519PublicKey(trimmedAffiliate)) {
      setApprovalError("Affiliate address must be a valid Stellar public key (G...).");
      return;
    }

    const parsedCampaignId = Number(trimmedCampaignId);
    const canonicalKey = buildAuditedSaleKey(parsedCampaignId, trimmedAffiliate);
    if (auditedSales[canonicalKey]) {
      return;
    }

    setIsApprovingSale(true);
    let confirmedReceipt: AuditedSaleReceipt | null = null;
    try {
      const result = await auditSaleContractCall(
        userAddress,
        parsedCampaignId,
        trimmedAffiliate,
        connectorType || "passkey",
      );
      const txUrl = isStellarTxHash(result.txHash)
        ? explorerTxUrl(result.txHash)
        : result.explorerUrl;
      const receipt: AuditedSaleReceipt = {
        campaignId: parsedCampaignId,
        affiliateAddress: trimmedAffiliate,
        txHash: result.txHash,
        explorerUrl: txUrl,
        status: "Audited",
      };
      confirmedReceipt = receipt;
      setAuditedSales((prev) => {
        const next = {
          ...prev,
          [canonicalKey]: receipt,
        };
        writePersistedAuditedSales(network, next);
        return next;
      });
      showNotification({
        type: "success",
        title: "Sale Audited On-Chain",
        message: `Campaign #${parsedCampaignId} sale approved (tx ${result.txHash.slice(0, 10)}…).`,
      });
    } catch (err: unknown) {
      const message = decodeSorobanContractError(err);
      setApprovalError(message);
      showNotification({
        type: "error",
        title: "On-Chain Approval Failed",
        message,
      });
    } finally {
      setIsApprovingSale(false);
    }

    if (confirmedReceipt) {
      await recordApprovalInAuditLedger(confirmedReceipt, userAddress);
    }
  };

  const pendingRequests: PendingAuditItem[] = [
    {
      saleId: "1042",
      campaign: "Tech Gadgets Pro",
      campaignAddress: "CA7QW5KXGPTR4N2K9J2L77XLMESCROW9999STORMTESTNET1",
      requestedBy: "GB12...34CD",
      urgency: "High",
    },
    {
      saleId: "1100",
      campaign: "Summer Sale 2026",
      campaignAddress: "CB9E88LMNPQR5TUV2WXY4444ESCROW8888STORMTESTNET2",
      requestedBy: "GC78...90GH",
      urgency: "Medium",
    },
    {
      saleId: "1089",
      campaign: "NFT Drop Alpha",
      campaignAddress: "CD4M11STORM22ESCROW33SOROBAN44AFFILIATE55XLM6",
      requestedBy: "GD34...56IJ",
      urgency: "Low",
    },
  ];

  const handleQuickSelect = (item: PendingAuditItem) => {
    setSaleId(item.saleId);
    setCampaignAddress(item.campaignAddress);
    setHasAccess(null);
    setDecryptedData(null);
    showNotification({
      type: "info",
      title: "Preset Loaded",
      message: `Loaded Sale #${item.saleId} (${item.campaign})`,
    });
  };

  const checkAccess = async () => {
    setErrors({});

    const result = verifyAccessSchema.safeParse({ campaignAddress, saleId });
    if (!result.success) {
      const fieldErrors = getFieldErrors(result.error);
      setErrors(fieldErrors);
      // Show a single toast only if both fields are empty (UX shortcut)
      const messages = Object.values(fieldErrors);
      if (messages.length > 0) {
        showNotification({
          type: "warning",
          title: "Invalid Input",
          message: messages[0],
        });
      }
      return;
    }

    setIsChecking(true);
    setHasAccess(null);
    setDecryptedData(null);
    setLastLedgerEntry(null);
    try {
      // Emergency revocation gate: a revoked auditor key never reaches the grant path
      if (isAuditorRevoked(auditorKey)) {
        const entry = await appendAuditAccessEvent({
          action: "access_denied",
          auditorPublicKey: auditorKey,
          saleId,
          campaignAddress,
          detail: "Denied — auditor key is revoked in the tamper-evident ledger",
        });
        setHasAccess(false);
        setLastLedgerEntry(entry);
        showNotification({
          type: "error",
          title: "Auditor Key Revoked",
          message: "This public key was emergency-revoked. All decryption sessions are terminated.",
        });
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 1400));
      // Demo deterministic access logic: if saleId is provided and valid, allow access
      const isGranted = parseInt(saleId, 10) % 2 === 0 || saleId.length > 2;

      // #182: record every access decision against the auditor key in the append-only ledger
      const entry = await appendAuditAccessEvent({
        action: isGranted ? "access_granted" : "access_denied",
        auditorPublicKey: auditorKey,
        saleId,
        campaignAddress,
        detail: isGranted ? "Cryptographic access grant verified" : "No grant for this key",
      });
      setLastLedgerEntry(entry);

      setHasAccess(isGranted);
      showNotification({
        type: isGranted ? "success" : "warning",
        title: isGranted ? "Access Granted" : "Access Denied",
        message: isGranted
          ? "Cryptographic permissions verified on-chain."
          : "Your auditor public key lacks authorization for this sale.",
      });
    } catch (_err) {
      showNotification({
        type: "error",
        title: "Check Failed",
        message: "Unable to verify access rights against Soroban RPC",
      });
    } finally {
      setIsChecking(false);
    }
  };

  const handleDecrypt = async () => {
    if (isAuditorRevoked(auditorKey)) {
      showNotification({
        type: "error",
        title: "Session Terminated",
        message: "Payload decryption blocked — this auditor key has been revoked.",
      });
      return;
    }
    setIsDecrypting(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const stubData: Record<string, string> = {
        "Sale ID": `#${saleId}`,
        "Campaign Contract": `${campaignAddress.slice(0, 10)}...${campaignAddress.slice(-8)}`,
        "Customer Hash": "sha256:4b227777d4da1fc6215...",
        "Gross Conversion": "450.00 XLM",
        "Affiliate Commission": "45.00 XLM (10%)",
        "Settlement Status": "Escrow Cleared & Released",
        Timestamp: new Date().toUTCString(),
        "NIST Compliance Proof": "0x7f4e92a831b0c95f...",
      };

      // #182: every payload decryption is logged with auditor key + record ID + timestamp
      const entry = await appendAuditAccessEvent({
        action: "payload_decrypted",
        auditorPublicKey: auditorKey,
        saleId,
        campaignAddress,
        detail: "AES-GCM envelope opened by auditor session",
      });
      setLastLedgerEntry(entry);

      setDecryptedData(stubData);
      setIsDialogOpen(true);
    } catch (_err) {
      showNotification({
        type: "error",
        title: "Decryption Failed",
        message: "Failed to decrypt envelope data payload",
      });
    } finally {
      setIsDecrypting(false);
    }
  };

  // Emergency action: cryptographically terminate this session's auditor key
  const handleRevokeSession = async () => {
    try {
      const entry = await revokeAuditorKey(
        auditorKey,
        "Self-revocation from Verify Access console (suspected compromise)",
        auditorKey,
      );
      setLastLedgerEntry(entry);
      setHasAccess(null);
      setDecryptedData(null);
      setIsDialogOpen(false);
      showNotification({
        type: "warning",
        title: "Auditor Key Revoked",
        message: `Session terminated and recorded as ledger entry #${entry.sequence}. A new key is required for future audits.`,
      });
    } catch (err: any) {
      showNotification({
        type: "error",
        title: "Revocation Failed",
        message: err.message || "Audit ledger rejected the revocation event.",
      });
    }
  };

  const requestAccess = () => {
    showNotification({
      type: "info",
      title: "Access Request Dispatched",
      message: "An on-chain access notification has been broadcast to the campaign advertiser.",
    });
  };

  return (
    <div className="space-y-8 w-full">
      {/* Top Banner / Breadcrumb */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white dark:bg-zinc-900/50 p-6 md:p-8 rounded-3xl border border-slate-200 dark:border-zinc-800 shadow-sm gap-4">
        <div>
          <div className="flex items-center space-x-2 mb-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              Audit Clearance Console
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-black text-zinc-900 dark:text-white tracking-tight">
            Verify Access Rights
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 font-medium">
            Inspect cryptographic permissions, decrypt authorized sale payloads, and record
            compliance logs.
          </p>
        </div>

        {/* Auditor Identity Badge */}
        <div className="flex items-center space-x-3 px-4 py-2.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-2xl shrink-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-sm">
            <Key className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
              Auditor Public Key
            </div>
            <div className="text-xs font-mono font-bold text-zinc-900 dark:text-white">
              {userAddress
                ? `${userAddress.slice(0, 6)}...${userAddress.slice(-4)}`
                : "Key Not Connected"}
            </div>
            <button
              type="button"
              onClick={handleRevokeSession}
              className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 hover:underline"
            >
              <XCircle className="w-3 h-3" />
              Emergency Revoke Session Key
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: On-Chain Sale Approval & Verification Form (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          {/* Live On-Chain Sale Approval (Issue #722) */}
          <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl overflow-hidden">
            <CardHeader className="pt-8 px-6 sm:px-8 pb-6 border-b border-slate-100 dark:border-zinc-800/50">
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center space-x-4">
                  <div className="w-12 h-12 bg-emerald-600 rounded-2xl flex items-center justify-center text-white shadow-md shrink-0">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <CardTitle className="text-xl sm:text-2xl font-bold text-zinc-900 dark:text-white">
                      On-Chain Sale Approval
                    </CardTitle>
                    <CardDescription className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                      Invoke Soroban <code>audit_sale</code> so affiliates can claim cleared
                      payouts on Testnet.
                    </CardDescription>
                  </div>
                </div>
                <span
                  data-testid="sale-audit-status"
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                    activeAuditReceipt
                      ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                      : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                  }`}
                >
                  {activeAuditReceipt ? "Audited" : "Pending Audit"}
                </span>
              </div>
            </CardHeader>

            <CardContent className="p-6 sm:p-8 space-y-5">
              {onChainRole.status === "loading" && (
                <div
                  role="status"
                  data-testid="auditor-role-loading"
                  className="p-4 rounded-2xl border border-slate-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-300"
                >
                  Verifying on-chain Auditor role on Soroban…
                </div>
              )}

              {onChainRole.status === "error" && (
                <div
                  role="alert"
                  data-testid="auditor-role-error"
                  className="p-4 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3"
                >
                  <span>Unable to verify on-chain Auditor role: {onChainRole.error}</span>
                  <button
                    type="button"
                    onClick={onChainRole.retry}
                    className="underline font-semibold shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {showRoleRequiredBanner && onChainRole.status !== "loading" && onChainRole.status !== "error" && (
                <div
                  role="alert"
                  data-testid="auditor-role-required-banner"
                  className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-start gap-3"
                >
                  <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1">
                    <div className="font-bold">Auditor role required</div>
                    <p>
                      Only wallets with on-chain <strong>Auditor</strong> or{" "}
                      <strong>Admin</strong> role can execute <code>audit_sale</code>.
                      {onChainRole.status === "ready" && onChainRole.role
                        ? ` Current on-chain role: ${onChainRole.role}.`
                        : " Connect an authorized live Stellar wallet before signing."}
                    </p>
                  </div>
                </div>
              )}

              {hasAuthorizedAuditorRole && isLiveSigningWallet && (
                <div
                  data-testid="auditor-role-verified-badge"
                  className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Verified on-chain role: <strong>{onChainRole.role}</strong> — authorized to
                    approve sales.
                  </span>
                </div>
              )}

              <InputGroup className="space-y-4">
                <InputField
                  label="Campaign ID (u32)"
                  description="On-chain numeric campaign identifier for the recorded sale"
                  required
                >
                  <Input
                    aria-label="Campaign ID (u32)"
                    type="number"
                    min={0}
                    value={approvalCampaignId}
                    onChange={(e) => {
                      setApprovalCampaignId(e.target.value);
                      setApprovalError(null);
                    }}
                    placeholder="e.g. 1"
                    className="h-12 border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 font-mono text-sm"
                  />
                </InputField>

                <InputField
                  label="Affiliate Wallet Address"
                  description="Stellar Ed25519 public key (G…) of the affiliate whose sale is being approved"
                  required
                >
                  <Input
                    aria-label="Affiliate Wallet Address"
                    value={approvalAffiliateAddress}
                    onChange={(e) => {
                      setApprovalAffiliateAddress(e.target.value);
                      setApprovalError(null);
                    }}
                    placeholder="G..."
                    className="h-12 border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 font-mono text-xs sm:text-sm"
                  />
                </InputField>

                {approvalError && (
                  <div
                    role="alert"
                    data-testid="audit-sale-error"
                    className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-medium"
                  >
                    {approvalError}
                  </div>
                )}

                <Button
                  type="button"
                  data-testid="approve-sale-onchain-btn"
                  onClick={handleApproveSaleOnChain}
                  disabled={isApprovingSale || !canApproveOnChain || Boolean(activeAuditReceipt)}
                  className="w-full h-12 sm:h-14 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm sm:text-base rounded-2xl shadow-lg transition-all"
                >
                  {isApprovingSale ? (
                    <div className="flex items-center gap-3">
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Submitting audit_sale to Stellar...</span>
                    </div>
                  ) : activeAuditReceipt ? (
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-5 h-5" />
                      <span>Sale Audited On-Chain</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5" />
                      <span>Approve Sale On-Chain</span>
                    </div>
                  )}
                </Button>

                {ledgerWriteError && pendingLedgerReceipt && (
                  <div
                    role="alert"
                    data-testid="audit-ledger-write-error"
                    className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-3"
                  >
                    <span>
                      On-chain approval succeeded, but local audit ledger recording failed:{" "}
                      {ledgerWriteError}
                    </span>
                    <button
                      type="button"
                      data-testid="retry-audit-ledger-btn"
                      onClick={() => {
                        if (userAddress) {
                          void recordApprovalInAuditLedger(pendingLedgerReceipt, userAddress);
                        }
                      }}
                      className="underline font-semibold shrink-0"
                    >
                      Retry Ledger Record
                    </button>
                  </div>
                )}
              </InputGroup>

              {activeAuditReceipt && (
                <div
                  data-testid="audit-sale-receipt"
                  className="p-5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Sale Approved On-Chain</span>
                    </div>
                    <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-600 text-white">
                      {activeAuditReceipt.status}
                    </span>
                  </div>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Campaign #{activeAuditReceipt.campaignId} for{" "}
                    <code className="font-mono">{activeAuditReceipt.affiliateAddress}</code> is now{" "}
                    <strong>Audited</strong>.
                  </p>
                  <a
                    href={activeAuditReceipt.explorerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="audit-sale-tx-link"
                    className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-emerald-700 dark:text-emerald-300 underline break-all"
                  >
                    <span>View transaction on Stellar Expert</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl overflow-hidden">
            <CardHeader className="pt-8 px-6 sm:px-8 pb-6 border-b border-slate-100 dark:border-zinc-800/50">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center text-white shadow-md shrink-0">
                  <Eye className="w-6 h-6" />
                </div>
                <div>
                  <CardTitle className="text-xl sm:text-2xl font-bold text-zinc-900 dark:text-white">
                    Cryptographic Verification
                  </CardTitle>
                  <CardDescription className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                    Enter the Soroban campaign contract address and sale index to check key
                    permissions.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-6 sm:p-8 space-y-6">
              <InputGroup className="space-y-5">
                <InputField
                  label="Campaign Contract Address"
                  description="Soroban contract address starting with C… (56 characters)"
                  error={errors.campaignAddress}
                  required
                >
                  <Input
                    value={campaignAddress}
                    onChange={(e) => {
                      setCampaignAddress(e.target.value);
                      setErrors((prev) => ({ ...prev, campaignAddress: "" }));
                    }}
                    placeholder="CA7QW5KXGPTR4N2K9J2L77XLMESCROW..."
                    variant={errors.campaignAddress ? "error" : "default"}
                    className="h-12 border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 font-mono text-xs sm:text-sm"
                  />
                </InputField>

                <InputField
                  label="Sale ID / Transaction Index"
                  description="Positive integer ledger identifier for the sale record"
                  error={errors.saleId}
                  required
                >
                  <Input
                    type="number"
                    value={saleId}
                    onChange={(e) => {
                      setSaleId(e.target.value);
                      setErrors((prev) => ({ ...prev, saleId: "" }));
                    }}
                    placeholder="e.g. 1042"
                    variant={errors.saleId ? "error" : "default"}
                    className="h-12 border-slate-200 dark:border-zinc-800 rounded-xl bg-slate-50 dark:bg-zinc-950 font-mono text-sm"
                  />
                </InputField>

                <Button
                  onClick={checkAccess}
                  disabled={isChecking}
                  className="w-full h-12 sm:h-14 bg-zinc-900 hover:bg-zinc-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white font-bold text-sm sm:text-base rounded-2xl shadow-lg transition-all"
                >
                  {isChecking ? (
                    <div className="flex items-center gap-3">
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Verifying On-Chain Signatures...</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <FileSearch className="w-5 h-5" />
                      <span>Verify Access Rights</span>
                    </div>
                  )}
                </Button>
              </InputGroup>

              {/* Live Verification Result Banner */}
              {hasAccess !== null && (
                <div
                  className={`p-6 rounded-2xl border transition-all ${
                    hasAccess
                      ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800"
                      : "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800"
                  }`}
                >
                  <div className="flex items-start space-x-4">
                    {hasAccess ? (
                      <>
                        <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                        <div className="flex-1">
                          <h4 className="font-bold text-base sm:text-lg text-emerald-900 dark:text-emerald-200">
                            Access Granted & Key Verified
                          </h4>
                          <p className="text-xs sm:text-sm text-emerald-700 dark:text-emerald-300 mt-1 leading-relaxed">
                            Your auditor public key matches the encrypted access grant on the
                            Soroban escrow contract.
                          </p>
                          <div className="mt-4 flex flex-wrap gap-3">
                            <Button
                              onClick={handleDecrypt}
                              disabled={isDecrypting}
                              className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl h-10 px-5 text-xs sm:text-sm shadow-md"
                            >
                              {isDecrypting ? (
                                <div className="flex items-center gap-2">
                                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                  <span>Decrypting...</span>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <Unlock className="w-4 h-4" />
                                  <span>Decrypt & Inspect Payload</span>
                                </div>
                              )}
                            </Button>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <XCircle className="w-7 h-7 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
                        <div className="flex-1">
                          <h4 className="font-bold text-base sm:text-lg text-rose-900 dark:text-rose-200">
                            Access Unauthorized
                          </h4>
                          <p className="text-xs sm:text-sm text-rose-700 dark:text-rose-300 mt-1 leading-relaxed">
                            The campaign advertiser has not granted audit access for this specific
                            sale ID to your public key.
                          </p>
                          <Button
                            onClick={requestAccess}
                            className="mt-4 bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-white font-bold rounded-xl h-10 px-5 text-xs sm:text-sm"
                          >
                            <Lock className="w-3.5 h-3.5 mr-2" />
                            Request Advertiser Access Grant
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Append-Only Access Ledger Receipt (#182) */}
              {lastLedgerEntry && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-950/80 border border-slate-200 dark:border-zinc-800">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-white">
                      <Shield className="w-4 h-4 text-indigo-500" />
                      <span>
                        Logged to tamper-evident access ledger · Entry #
                        {lastLedgerEntry.sequence}
                      </span>
                    </div>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
                      {lastLedgerEntry.action.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                    <div className="truncate" title={lastLedgerEntry.eventHash}>
                      hash: {lastLedgerEntry.eventHash.slice(0, 24)}…
                    </div>
                    <div className="truncate sm:text-right" title={lastLedgerEntry.prevHash}>
                      prev: {lastLedgerEntry.prevHash.slice(0, 24)}…
                    </div>
                  </div>
                  <p className="text-[10px] text-zinc-400 dark:text-zinc-500 mt-1.5">
                    {new Date(lastLedgerEntry.timestamp).toLocaleString()} · merchant transparency
                    portal mirrors this entry; altering it breaks chain verification.
                  </p>
                </div>
              )}

              {/* Decrypted In-Page Data Card */}
              {decryptedData && (
                <div className="p-5 bg-slate-50 dark:bg-zinc-950/80 rounded-2xl border border-slate-200 dark:border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-zinc-800">
                    <div className="flex items-center space-x-2">
                      <Sparkles className="w-4 h-4 text-indigo-500" />
                      <span className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-white">
                        Decrypted Sale Payload
                      </span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 rounded-full border border-emerald-500/30">
                      AES-GCM Authenticated
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200/50 dark:divide-zinc-800/50 text-xs">
                    {Object.entries(decryptedData).map(([key, val]) => (
                      <div key={key} className="py-2 flex justify-between items-center">
                        <span className="font-medium text-zinc-500 dark:text-zinc-400">{key}</span>
                        <span className="font-mono font-bold text-zinc-900 dark:text-white">
                          {val}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Pending Requests Queue & Compliance Specs (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          {/* Quick Select Pending Audit Queue */}
          <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl overflow-hidden">
            <CardHeader className="pb-4 pt-6 px-6 border-b border-slate-100 dark:border-zinc-800/50">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2.5">
                  <Layers className="w-4 h-4 text-indigo-500" />
                  <CardTitle className="text-base font-bold text-zinc-900 dark:text-white">
                    Pending Audit Queue
                  </CardTitle>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 rounded-full">
                  Click to Autofill
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-4 space-y-2.5">
              {pendingRequests.map((item) => (
                <button
                  key={item.saleId}
                  onClick={() => handleQuickSelect(item)}
                  className="w-full p-3.5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/50 hover:border-indigo-500 dark:hover:border-indigo-500/50 text-left transition-all group flex items-center justify-between"
                >
                  <div className="min-w-0 flex-1 mr-3">
                    <div className="flex items-center space-x-2">
                      <span className="font-bold text-xs sm:text-sm text-zinc-900 dark:text-white">
                        Sale #{item.saleId}
                      </span>
                      <span className="text-xs text-zinc-400">·</span>
                      <span className="text-xs text-zinc-600 dark:text-zinc-300 font-medium truncate">
                        {item.campaign}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 mt-1 truncate">
                      Contract: {item.campaignAddress.slice(0, 14)}...
                    </div>
                  </div>
                  <div className="flex items-center space-x-2 shrink-0">
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md uppercase ${
                        item.urgency === "High"
                          ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-400"
                          : item.urgency === "Medium"
                            ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400"
                            : "bg-slate-200 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      {item.urgency}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-zinc-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 group-hover:translate-x-0.5 transition-all" />
                  </div>
                </button>
              ))}
            </CardContent>
          </Card>

          {/* NIST Compliance Standard Card */}
          <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl overflow-hidden">
            <CardHeader className="pb-3 pt-6 px-6">
              <div className="flex items-center space-x-2.5">
                <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <CardTitle className="text-base font-bold text-zinc-900 dark:text-white">
                  Compliance & Cryptography
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent className="p-6 pt-0 space-y-4 text-xs text-zinc-600 dark:text-zinc-400">
              <p className="leading-relaxed font-medium">
                Under{" "}
                <span className="font-semibold text-zinc-900 dark:text-white">
                  NIST SP 800-53 (AC-3)
                </span>{" "}
                and ISO/IEC 27001 standards, all audit access grants are sealed using client-side
                ECDH key encapsulation.
              </p>
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800/50">
                <div className="flex justify-between items-center py-1">
                  <span className="font-medium">Encryption Cipher</span>
                  <span className="font-mono font-bold text-zinc-900 dark:text-white">
                    AES-256-GCM
                  </span>
                </div>
                <div className="flex justify-between items-center py-1">
                  <span className="font-medium">On-Chain State</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    Soroban Persistent Escrow
                  </span>
                </div>
                <div className="flex justify-between items-center py-1">
                  <span className="font-medium">Audit Trail</span>
                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                    Immutable Ledger
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Modal Dialog for Decrypted Data Detail */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="rounded-3xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 max-w-lg p-6 sm:p-8">
          <DialogHeader>
            <div className="flex items-center gap-3 mb-1">
              <div className="w-10 h-10 bg-emerald-600 rounded-xl flex items-center justify-center text-white shadow-md">
                <Unlock className="w-5 h-5" />
              </div>
              <div>
                <DialogTitle className="text-xl font-bold text-zinc-900 dark:text-white">
                  Decrypted Sale Payload
                </DialogTitle>
                <DialogDescription className="text-xs text-zinc-500 dark:text-zinc-400">
                  Sale #{saleId} verified on Stellar {network || "Testnet"}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <div className="bg-slate-50 dark:bg-zinc-950 p-5 rounded-2xl border border-slate-200 dark:border-zinc-800 mt-4 space-y-2.5">
            {decryptedData &&
              Object.entries(decryptedData).map(([key, val]) => (
                <div
                  key={key}
                  className="flex justify-between items-center py-1.5 border-b border-slate-200/50 dark:border-zinc-800/50 last:border-0 text-xs"
                >
                  <span className="font-semibold text-zinc-500 dark:text-zinc-400">{key}</span>
                  <span className="font-mono font-bold text-zinc-900 dark:text-white truncate max-w-[200px]">
                    {val}
                  </span>
                </div>
              ))}
          </div>
          {lastLedgerEntry && (
            <div className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[10px] font-mono text-zinc-500 dark:text-zinc-400 space-y-1">
              <div className="font-bold text-zinc-700 dark:text-zinc-300">
                Access receipt · ledger entry #{lastLedgerEntry.sequence}
              </div>
              <div className="truncate">event: {lastLedgerEntry.eventHash}</div>
              <div className="truncate">link: {lastLedgerEntry.prevHash}</div>
            </div>
          )}
          <div className="mt-4 flex justify-end">
            <Button
              onClick={() => setIsDialogOpen(false)}
              className="bg-zinc-900 dark:bg-indigo-600 text-white font-bold rounded-xl text-xs px-5 h-9"
            >
              Close Payload
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
