import { useCallback, useEffect, useState } from "react";
import { STELLAR_CONFIG } from "../../../config/stellar";
import { useBackendSession } from "../../../hooks/useBackendSession";
import { getRoleContractQuery, type WalletType } from "../../../lib/stellar";

export type AdminAccessStatus = "disconnected" | "checking" | "admin" | "denied";

/**
 * Who is a platform admin, verified rather than self-declared:
 *  - on-chain: the connected account holds the contract's `Admin` role
 *    (required for every contract action: pause, roles, transfer, sale audit);
 *  - backend: the passkey session reports `isAdmin` (on-chain Admin or
 *    ADMIN_ADDRESSES), required for users, moderation, operations and audit log.
 * Either grants access to the dashboard; each section states what it needs.
 */
export function useAdminAccess(userAddress: string | null, connectorType: WalletType | null) {
  const backend = useBackendSession(userAddress);
  const [onChainRole, setOnChainRole] = useState<string | null>(null);
  const [roleChecked, setRoleChecked] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  const isSandbox = connectorType === "demo" || connectorType === "mock";
  const contractConfigured = Boolean(STELLAR_CONFIG.contractId);

  const refreshRole = useCallback(async () => {
    if (!userAddress || isSandbox || !contractConfigured) {
      setOnChainRole(null);
      setRoleChecked(true);
      return;
    }
    setRoleChecked(false);
    setRoleError(null);
    try {
      setOnChainRole(await getRoleContractQuery(userAddress));
    } catch (err) {
      setOnChainRole(null);
      setRoleError(err instanceof Error ? err.message : "Could not read the on-chain role.");
    } finally {
      setRoleChecked(true);
    }
  }, [userAddress, isSandbox, contractConfigured]);

  useEffect(() => {
    void refreshRole();
  }, [refreshRole]);

  const isOnChainAdmin = onChainRole === "Admin";
  const isBackendAdmin = Boolean(backend.session?.isAdmin);

  let status: AdminAccessStatus;
  if (!userAddress) status = "disconnected";
  else if (isOnChainAdmin || isBackendAdmin) status = "admin";
  else if (!roleChecked || backend.isSigningIn) status = "checking";
  else status = "denied";

  return {
    status,
    onChainRole,
    roleError,
    isOnChainAdmin,
    isBackendAdmin,
    isSandbox,
    contractConfigured,
    backend,
    refreshRole,
  };
}

export type AdminAccess = ReturnType<typeof useAdminAccess>;
