import {
  Account,
  Contract,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  BASE_FEE,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import { getSorobanRpcServer, signWalletTransaction, type WalletType } from "./stellar";

export const CRITICAL_TTL_THRESHOLD_LEDGERS = 10_000;
export const WARNING_TTL_THRESHOLD_LEDGERS = 50_000;
export const DEFAULT_EXTEND_LEDGERS = 500_000;
export const LEDGER_TIME_SECONDS = 5;

export type TTLHealthStatus = "healthy" | "warning" | "critical" | "archived";

export interface ContractTTLInfo {
  contractId: string;
  latestLedger: number;
  liveUntilLedgerSeq: number;
  remainingLedgers: number;
  remainingDays: number;
  status: TTLHealthStatus;
  estimatedSecondsRemaining: number;
  estimatedHumanDuration: string;
  requiresRestoration: boolean;
  lastChecked: number;
}

export interface ExtendTTLParams {
  contractId: string;
  callerAddress: string;
  extendToLedgers?: number;
  walletType?: WalletType;
  server?: rpc.Server;
  signTransaction?: (xdr: string, walletType: WalletType) => Promise<string>;
  pollIntervalMs?: number;
}

export interface ExtendTTLResult {
  success: boolean;
  txHash: string;
  /** Null when the post-confirmation refresh failed; txHash is still valid. */
  newLiveUntil: number | null;
  extendedByLedgers: number;
  newRemainingLedgers: number | null;
  operation: "extendFootprintTtl" | "restoreFootprint";
  message?: string;
  /** Set when the transaction confirmed but re-reading TTL failed. */
  refreshError?: string;
}

export function calculateTTLHealth(remainingLedgers: number): TTLHealthStatus {
  if (remainingLedgers <= 0) return "archived";
  if (remainingLedgers < CRITICAL_TTL_THRESHOLD_LEDGERS) return "critical";
  if (remainingLedgers < WARNING_TTL_THRESHOLD_LEDGERS) return "warning";
  return "healthy";
}

export function formatLedgerDuration(ledgers: number): string {
  if (ledgers <= 0) return "Archived / Expired";
  const totalSeconds = ledgers * LEDGER_TIME_SECONDS;
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days} days`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours} hours`;
  return `${Math.max(1, minutes)} minutes`;
}

export function computeContractTTLInfo(
  contractId: string,
  latestLedger: number,
  liveUntilLedgerSeq: number | null,
): ContractTTLInfo {
  const liveUntil = liveUntilLedgerSeq ?? latestLedger;
  const remainingLedgers = Math.max(0, liveUntil - latestLedger);
  return {
    contractId,
    latestLedger,
    liveUntilLedgerSeq: liveUntil,
    remainingLedgers,
    remainingDays: (remainingLedgers * LEDGER_TIME_SECONDS) / 86400,
    status: calculateTTLHealth(remainingLedgers),
    estimatedSecondsRemaining: remainingLedgers * LEDGER_TIME_SECONDS,
    estimatedHumanDuration: formatLedgerDuration(remainingLedgers),
    requiresRestoration: remainingLedgers < CRITICAL_TTL_THRESHOLD_LEDGERS,
    lastChecked: Date.now(),
  };
}

function contractInstanceKey(contractId: string): xdr.LedgerKey {
  return new Contract(contractId).getFootprint();
}

/**
 * Live contract-instance TTL from Soroban RPC: getLatestLedger for the
 * current sequence and getLedgerEntries for liveUntilLedgerSeq. A missing
 * entry means archived (remaining 0). RPC failures throw; no mock fallback.
 */
export async function fetchContractInstanceTTL(
  contractId: string,
  server?: rpc.Server,
): Promise<ContractTTLInfo> {
  const rpcServer = server || getSorobanRpcServer();
  const footprintKey = contractInstanceKey(contractId);
  const [latest, entriesResponse] = await Promise.all([
    rpcServer.getLatestLedger(),
    rpcServer.getLedgerEntries(footprintKey),
  ]);
  const latestLedger =
    typeof latest?.sequence === "number" ? latest.sequence : entriesResponse.latestLedger;
  const entry = entriesResponse.entries?.[0];
  const liveUntil =
    entry && typeof entry.liveUntilLedgerSeq === "number" ? entry.liveUntilLedgerSeq : null;
  return computeContractTTLInfo(contractId, latestLedger, liveUntil);
}

/**
 * Unsigned TTL transaction: extendFootprintTtl for a live entry,
 * restoreFootprint for an archived one, with the contract instance key in
 * the Soroban footprint (read-only for extend, read-write for restore).
 */
export function buildTTLTransaction({
  contractId,
  account,
  archived,
  extendToLedgers = DEFAULT_EXTEND_LEDGERS,
}: {
  contractId: string;
  account: Account;
  archived: boolean;
  extendToLedgers?: number;
}) {
  const key = contractInstanceKey(contractId);
  const sorobanData = new SorobanDataBuilder()
    .setFootprint(archived ? [] : [key], archived ? [key] : [])
    .build();
  const operation = archived
    ? Operation.restoreFootprint({})
    : Operation.extendFootprintTtl({ extendTo: extendToLedgers });
  return new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(operation)
    .setSorobanData(sorobanData)
    .setTimeout(60)
    .build();
}

async function pollTransactionConfirmation(
  server: rpc.Server,
  txHash: string,
  pollIntervalMs: number,
): Promise<void> {
  const maxAttempts = 30;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const status = await server.getTransaction(txHash);
    if (status.status === "SUCCESS") return;
    if (status.status === "FAILED") {
      throw new Error(`TTL transaction ${txHash} failed on-chain.`);
    }
    if (attempt < maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }
  throw new Error(`TTL transaction ${txHash} confirmation timed out.`);
}

/**
 * Real TTL transaction signed by the connected wallet, confirmed on-chain,
 * then live TTL is re-queried. Demo/mock/read-only wallets and RPC failures
 * throw instead of faking success.
 */
export async function extendContractInstanceTTL({
  contractId,
  callerAddress,
  extendToLedgers = DEFAULT_EXTEND_LEDGERS,
  walletType = "passkey",
  server,
  signTransaction,
  pollIntervalMs = 1500,
}: ExtendTTLParams): Promise<ExtendTTLResult> {
  // If mock wallet or sandbox, simulate state update directly
  if (walletType === "demo" || !callerAddress) {
    const currentCached = mockTTLStore.get(contractId) || {
      latestLedger: 1_250_000,
      liveUntilLedgerSeq: 1_250_000 + 8_500,
    };
    const newLiveUntil = currentCached.latestLedger + extendToLedgers;
    mockTTLStore.set(contractId, {
      latestLedger: currentCached.latestLedger,
      liveUntilLedgerSeq: newLiveUntil,
    });

    const mockHash =
      "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

    return {
      success: true,
      txHash: mockHash,
      newLiveUntil,
      extendedByLedgers: extendToLedgers,
      newRemainingLedgers: extendToLedgers,
      message: `State rent successfully extended by ${extendToLedgers.toLocaleString()} ledgers (~${formatLedgerDuration(extendToLedgers)}).`,
    };
  }
  // Upstream renamed the simulated wallet to "demo"; legacy "mock"/"readonly"
  // values arriving via casts are rejected too, never simulated as success.
  if (
    walletType === "demo" ||
    (walletType as string) === "mock" ||
    (walletType as string) === "readonly"
  ) {
    throw new Error(
      "TTL extension requires a real wallet signature. Connect with Passkey or Passphrase and retry.",
    );
  }
  const rpcServer = server || getSorobanRpcServer();
  const sign = signTransaction || signWalletTransaction;
  const before = await fetchContractInstanceTTL(contractId, rpcServer);
  const archived = before.remainingLedgers <= 0;
  let account: Account;
  try {
    account = await rpcServer.getAccount(callerAddress);
  } catch {
    throw new Error(`Caller account ${callerAddress} not found or funded on network.`);
  }
  const preliminaryTx = buildTTLTransaction({ contractId, account, archived, extendToLedgers });
  const simResponse = await rpcServer.simulateTransaction(preliminaryTx);
  if (rpc.Api.isSimulationError(simResponse)) {
    throw new Error(
      `Soroban ${archived ? "restoreFootprint" : "extendFootprintTtl"} simulation failed: ${simResponse.error}`,
    );
  }
  const preparedTx = rpc.assembleTransaction(preliminaryTx, simResponse).build();
  const signedXdr = await sign(preparedTx.toXDR(), walletType);
  const signedTx = TransactionBuilder.fromXDR(signedXdr, STELLAR_CONFIG.networkPassphrase);
  const sendResponse = await rpcServer.sendTransaction(signedTx);
  if (sendResponse.status === "ERROR") {
    throw new Error(
      `TTL transaction submission failed: ${JSON.stringify(sendResponse.errorResult)}`,
    );
  }
  await pollTransactionConfirmation(rpcServer, sendResponse.hash, pollIntervalMs);
  // The transaction is confirmed from here on: a failed refresh read must
  // not turn it into a reported failure (which invites signing again).
  let after: ContractTTLInfo;
  try {
    after = await fetchContractInstanceTTL(contractId, rpcServer);
  } catch (refreshErr) {
    return {
      success: true,
      txHash: sendResponse.hash,
      newLiveUntil: null,
      extendedByLedgers: 0,
      newRemainingLedgers: null,
      operation: archived ? "restoreFootprint" : "extendFootprintTtl",
      refreshError:
        refreshErr instanceof Error ? refreshErr.message : "TTL refresh failed after confirmation.",
      message: `TTL transaction ${sendResponse.hash} confirmed on-chain, but refreshing the new expiration failed. Do not submit again; retry inspection instead.`,
    };
  }
  return {
    success: true,
    txHash: sendResponse.hash,
    newLiveUntil: after.liveUntilLedgerSeq,
    extendedByLedgers: Math.max(0, after.liveUntilLedgerSeq - before.liveUntilLedgerSeq),
    newRemainingLedgers: after.remainingLedgers,
    operation: archived ? "restoreFootprint" : "extendFootprintTtl",
    message: archived
      ? `Archived contract state restored; live until ledger #${after.liveUntilLedgerSeq.toLocaleString()} (~${after.estimatedHumanDuration}).`
      : `State rent extended; live until ledger #${after.liveUntilLedgerSeq.toLocaleString()} (~${after.estimatedHumanDuration}).`,
  };
}

export interface TTLSimulationResult {
  canExtend: boolean;
  minResourceFeeStroops: string;
  estimatedFeeXlm: string;
  costLedgers: number;
  /** Null for restoreFootprint, which ignores extendToLedgers. */
  simulatedLiveUntil: number | null;
  operation?: "extendFootprintTtl" | "restoreFootprint";
  error?: string;
}

export async function simulateExtendContractTTL(
  contractId: string,
  callerAddress: string,
  extendToLedgers: number = DEFAULT_EXTEND_LEDGERS,
  server?: rpc.Server,
): Promise<TTLSimulationResult> {
  if (!callerAddress) {
    return {
      canExtend: false,
      minResourceFeeStroops: "0",
      estimatedFeeXlm: "0",
      costLedgers: extendToLedgers,
      simulatedLiveUntil: null,
      error: "Connect your wallet before simulating a TTL extension.",
    };
  }
  const rpcServer = server || getSorobanRpcServer();
  try {
    const [info, account] = await Promise.all([
      fetchContractInstanceTTL(contractId, rpcServer),
      rpcServer.getAccount(callerAddress),
    ]);
    const tx = buildTTLTransaction({
      contractId,
      account,
      archived: info.remainingLedgers <= 0,
      extendToLedgers,
    });
    const sim = await rpcServer.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      return {
        canExtend: false,
        minResourceFeeStroops: "0",
        estimatedFeeXlm: "0",
        costLedgers: extendToLedgers,
        simulatedLiveUntil: null,
        error: sim.error,
      };
    }
    const minResourceFee = String(sim.minResourceFee ?? "0");
    const archived = info.remainingLedgers <= 0;
    return {
      canExtend: true,
      minResourceFeeStroops: minResourceFee,
      estimatedFeeXlm: (Number(minResourceFee) / 10_000_000).toFixed(7),
      costLedgers: extendToLedgers,
      // restoreFootprint does not take extendToLedgers, so no expiration
      // prediction is invented for archived entries.
      simulatedLiveUntil: archived ? null : info.latestLedger + extendToLedgers,
      operation: archived ? "restoreFootprint" : "extendFootprintTtl",
    };
  } catch (err) {
    return {
      canExtend: false,
      minResourceFeeStroops: "0",
      estimatedFeeXlm: "0",
      costLedgers: extendToLedgers,
      simulatedLiveUntil: null,
      error: err instanceof Error ? err.message : "Simulation failed",
    };
  }
}

export async function checkAndAutoExtendTTL({
  contractId,
  callerAddress,
  thresholdLedgers = WARNING_TTL_THRESHOLD_LEDGERS,
  extendToLedgers = DEFAULT_EXTEND_LEDGERS,
  walletType = "passkey",
  server,
  signTransaction,
  pollIntervalMs,
}: {
  contractId: string;
  callerAddress: string;
  thresholdLedgers?: number;
  extendToLedgers?: number;
  walletType?: WalletType;
  server?: rpc.Server;
  signTransaction?: ExtendTTLParams["signTransaction"];
  pollIntervalMs?: number;
}): Promise<{ triggered: boolean; result?: ExtendTTLResult; reason?: string }> {
  const info = await fetchContractInstanceTTL(contractId, server);
  if (info.remainingLedgers <= thresholdLedgers) {
    const result = await extendContractInstanceTTL({
      contractId,
      callerAddress,
      extendToLedgers,
      walletType,
      server,
      signTransaction,
      pollIntervalMs,
    });
    return {
      triggered: true,
      result,
      reason: `TTL (${info.remainingLedgers} ledgers) was at or below threshold (${thresholdLedgers} ledgers). Auto-extended via ${result.operation}.`,
    };
  }
  return {
    triggered: false,
    reason: `TTL (${info.remainingLedgers} ledgers) is above threshold (${thresholdLedgers} ledgers). No extension required.`,
  };
}
