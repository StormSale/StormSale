/**
 * Admin contract actions. Each is signed in this browser by the admin's
 * passkey-unlocked key, then (best effort) recorded in the backend audit log
 * with its transaction hash so other admins can see and verify it.
 */
import { STELLAR_CONFIG } from "../../../config/stellar";
import { getBackendSession } from "../../../lib/backendSession";
import {
  auditSaleContractCall,
  decodeSorobanContractError,
  grantRoleContractCall,
  revokeRoleContractCall,
  setPausedContractCall,
  transferAdminContractCall,
  type WalletType,
} from "../../../lib/stellar";
import { adminApi, type ContractAuditAction } from "./adminApi";

export interface ContractActionResult {
  txHash: string;
  /** False when the action succeeded on-chain but could not be written to the audit log. */
  audited: boolean;
}

export function explorerTxUrl(txHash: string): string {
  const net = STELLAR_CONFIG.network === "PUBLIC" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${net}/tx/${txHash.replace(/^0x/, "")}`;
}

export function explorerContractUrl(contractId: string): string {
  const net = STELLAR_CONFIG.network === "PUBLIC" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${net}/contract/${contractId}`;
}

async function audit(
  action: ContractAuditAction,
  txHash: string,
  target?: string,
  reason?: string,
) {
  const hash = txHash.replace(/^0x/, "");
  if (!getBackendSession() || !/^[0-9a-f]{64}$/i.test(hash)) return false;
  try {
    await adminApi.recordContractAction({ action, txHash: hash, target, reason });
    return true;
  } catch {
    return false;
  }
}

async function run(
  action: ContractAuditAction,
  send: () => Promise<{ txHash: string }>,
  target?: string,
  reason?: string,
): Promise<ContractActionResult> {
  let txHash: string;
  try {
    ({ txHash } = await send());
  } catch (err) {
    throw new Error(decodeSorobanContractError(err), { cause: err });
  }
  return { txHash, audited: await audit(action, txHash, target, reason) };
}

export const contractActions = {
  setPaused: (admin: string, paused: boolean, signer: WalletType, reason?: string) =>
    run(
      paused ? "CONTRACT_PAUSE" : "CONTRACT_UNPAUSE",
      () => setPausedContractCall(admin, paused, signer),
      undefined,
      reason,
    ),
  grantRole: (admin: string, target: string, role: string, signer: WalletType, reason?: string) =>
    run(
      "ROLE_GRANT",
      () => grantRoleContractCall(admin, target, role, signer),
      `${target}:${role}`,
      reason,
    ),
  revokeRole: (admin: string, target: string, signer: WalletType, reason?: string) =>
    run("ROLE_REVOKE", () => revokeRoleContractCall(admin, target, signer), target, reason),
  transferAdmin: (admin: string, next: string, signer: WalletType, reason?: string) =>
    run("ADMIN_TRANSFER", () => transferAdminContractCall(admin, next, signer), next, reason),
  approveSale: (
    admin: string,
    campaignId: number,
    affiliate: string,
    signer: WalletType,
    reason?: string,
  ) =>
    run(
      "SALE_AUDIT",
      () => auditSaleContractCall(admin, campaignId, affiliate, signer),
      `${campaignId}:${affiliate}`,
      reason,
    ),
};
