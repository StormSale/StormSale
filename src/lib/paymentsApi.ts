/**
 * Client for the backend's payments API: card top-ups (Polar.sh) and the
 * user's SEP-24 ramp history. Card top-ups and ramp history need a passkey
 * session (see ensureBackendSession).
 */
import { backendRequest } from "./backendSession";

export type CardAsset = "USDC" | "XLM";

export interface PaymentsConfig {
  card: {
    enabled: boolean;
    provider: "polar";
    sandbox: boolean;
    minUsd: number;
    maxUsd: number;
    feeBps: number;
    assets: CardAsset[];
  };
  network: "TESTNET" | "PUBLIC";
  usdcIssuer: string;
  anchorCallbacks: boolean;
}

export interface CardQuote {
  asset: CardAsset;
  usd: number;
  feeBps: number;
  assetAmount: string;
  rate: string;
  quotedAt: string;
}

export type TopUpStatus =
  | "PENDING"
  | "PAID"
  | "FULFILLING"
  | "AWAITING_TRUSTLINE"
  | "FULFILLED"
  | "FAILED"
  | "EXPIRED"
  | "REFUNDED";

export interface TopUp {
  id: string;
  address: string;
  campaignId: number | null;
  asset: CardAsset;
  usd: number;
  assetAmount: string;
  rate: string;
  feeBps: number;
  status: TopUpStatus;
  checkoutUrl: string | null;
  txHash: string | null;
  failureReason: string | null;
  expiresAt: string;
  paidAt: string | null;
  fulfilledAt: string | null;
  createdAt: string;
}

export interface RampRecord {
  id: string;
  address: string;
  anchorDomain: string;
  kind: "DEPOSIT" | "WITHDRAWAL";
  assetCode: string;
  anchorTxId: string | null;
  status: string;
  amountIn: string | null;
  amountOut: string | null;
  amountFee: string | null;
  stellarTxId: string | null;
  externalTxId: string | null;
  moreInfoUrl: string | null;
  message: string | null;
  anchorConfirmed: boolean;
  completedAt: string | null;
  createdAt: string;
}

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const TOPUP_IN_PROGRESS: ReadonlySet<TopUpStatus> = new Set([
  "PENDING",
  "PAID",
  "FULFILLING",
]);

export const fetchPaymentsConfig = () =>
  backendRequest<PaymentsConfig>("/payments/config", { auth: false });

export const quoteCardTopUp = (usd: number, asset: CardAsset) =>
  backendRequest<CardQuote>("/payments/quote", { body: { usd, asset }, auth: false });

export const startCardTopUp = (input: { usd: number; asset: CardAsset; campaignId?: number }) =>
  backendRequest<{ order: TopUp; checkoutUrl: string }>("/payments/topups", { body: input });

export const listTopUps = () => backendRequest<Page<TopUp>>("/payments/topups?limit=20");
export const getTopUp = (id: string) =>
  backendRequest<TopUp>(`/payments/topups/${encodeURIComponent(id)}`);
export const retryTopUp = (id: string) =>
  backendRequest<TopUp>(`/payments/topups/${encodeURIComponent(id)}/retry`, {
    method: "POST",
    body: {},
  });

export const createRampRecord = (input: {
  anchorDomain: string;
  kind: "DEPOSIT" | "WITHDRAWAL";
  assetCode: string;
  amount?: string;
}) => backendRequest<{ ramp: RampRecord; callbackUrl: string | null }>("/ramps", { body: input });

export const updateRampRecord = (
  id: string,
  input: { anchorTxId?: string; transaction?: unknown },
) =>
  backendRequest<RampRecord>(`/ramps/${encodeURIComponent(id)}`, { method: "PATCH", body: input });

export const listRampRecords = () => backendRequest<Page<RampRecord>>("/ramps?limit=20");
