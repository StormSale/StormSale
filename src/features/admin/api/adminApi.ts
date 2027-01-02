/**
 * Typed client for the backend's platform-admin API (`/api/admin/*`).
 * Requires a passkey session whose account is a platform admin.
 */
import { backendRequest } from "../../../lib/backendSession";
import type { RampRecord, TopUp, TopUpStatus } from "../../../lib/paymentsApi";

export interface AdminOverview {
  counts: {
    users: number;
    newUsers7d: number;
    campaigns: number;
    organizations: number;
    activeWebhooks: number;
    failedDeliveries24h: number;
    activePasskeys: number;
    flaggedAffiliates: number;
    pausedAffiliates: number;
    paymentsNeedingAttention?: number;
    openRamps?: number;
  };
  payments?: {
    cardEnabled: boolean;
    treasury: string | null;
    byStatus: Partial<Record<TopUpStatus, number>>;
  };
  chain: {
    configured: boolean;
    network: string;
    contractId: string | null;
    rpcReachable: boolean | null;
    paused: boolean | null;
  };
  auth: { passkeyRpId: string; envAdminCount: number };
  generatedAt: string;
}

export interface AdminUser {
  id: string;
  walletAddress: string;
  workspace: string;
  campaigns: number;
  passkeys: number;
  isEnvAdmin: boolean;
  createdAt: string;
}

export interface FraudFlag {
  affiliateAddress: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  isPaused: boolean;
  isAnomaly: boolean;
  velocityZScore: number;
  reason: string | null;
  campaignId: string;
  updatedAt: string;
}

export interface WebhookFailure {
  id: string;
  event: string;
  httpStatus: number;
  durationMs: number;
  createdAt: string;
  webhook: {
    id: string;
    name: string;
    host: string;
    isActive: boolean;
    ownerAddress: string | null;
    organizationId: string | null;
  };
}

export const CONTRACT_AUDIT_ACTIONS = [
  "CONTRACT_PAUSE",
  "CONTRACT_UNPAUSE",
  "ROLE_GRANT",
  "ROLE_REVOKE",
  "ADMIN_TRANSFER",
  "SALE_AUDIT",
] as const;
export type ContractAuditAction = (typeof CONTRACT_AUDIT_ACTIONS)[number];
export type AuditAction =
  | ContractAuditAction
  | "AFFILIATE_PAUSE"
  | "AFFILIATE_UNPAUSE"
  | "FRAUD_EVAL"
  | "PAYMENT_RETRY"
  | "PAYMENT_REFUNDED_AFTER_DELIVERY";

export type AdminPayment = TopUp & { providerOrderId: string | null; checkoutId: string };

export interface AuditEntry {
  id: string;
  actor: string;
  action: AuditAction;
  target: string | null;
  reason: string | null;
  txHash: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : "";
};

export const adminApi = {
  overview: () => backendRequest<AdminOverview>("/admin/overview"),
  users: (params: { search?: string; cursor?: string; limit?: number } = {}) =>
    backendRequest<Page<AdminUser>>(`/admin/users${qs(params)}`),
  fraudFlags: () => backendRequest<{ items: FraudFlag[] }>("/admin/fraud/flags"),
  setAffiliatePaused: (address: string, isPaused: boolean, reason?: string) =>
    backendRequest<{ affiliateAddress: string; isPaused: boolean }>(
      `/fraud/affiliate/${encodeURIComponent(address)}/pause`,
      { body: { isPaused, reason } },
    ),
  webhookFailures: (params: { cursor?: string; limit?: number } = {}) =>
    backendRequest<Page<WebhookFailure>>(`/admin/webhooks/failures${qs(params)}`),
  auditLog: (params: { action?: AuditAction; cursor?: string; limit?: number } = {}) =>
    backendRequest<Page<AuditEntry>>(`/admin/audit-log${qs(params)}`),
  recordContractAction: (entry: {
    action: ContractAuditAction;
    txHash: string;
    target?: string;
    reason?: string;
  }) => backendRequest<AuditEntry>("/admin/audit-log", { body: entry }),
  payments: (
    params: { status?: TopUpStatus; address?: string; cursor?: string; limit?: number } = {},
  ) => backendRequest<Page<AdminPayment>>(`/admin/payments${qs(params)}`),
  retryPayment: (id: string, reason: string) =>
    backendRequest<TopUp>(`/admin/payments/${encodeURIComponent(id)}/retry`, { body: { reason } }),
  ramps: (
    params: {
      kind?: "DEPOSIT" | "WITHDRAWAL";
      status?: string;
      address?: string;
      cursor?: string;
      limit?: number;
    } = {},
  ) => backendRequest<Page<RampRecord>>(`/admin/ramps${qs(params)}`),
};
