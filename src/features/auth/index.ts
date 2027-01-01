export { Web3Context, Web3Provider, useWeb3, useSafeWeb3 } from "../../context/Web3Context";
export type { OptimisticAction, Web3ContextType } from "./web3/types";
export { useRpcFallbackState } from "./web3/useRpcFallbackState";
export { useMultiSigState } from "./web3/useMultiSigState";
export { useOptimisticTxQueue } from "./web3/useOptimisticTxQueue";
export { useEvmProvider } from "./web3/useEvmProvider";
export { useSorobanOperations } from "./web3/useSorobanOperations";

export {
  OrganizationProvider,
  useOrganization,
  type OrganizationContextType,
  type OrganizationProviderProps,
} from "../../context/OrganizationContext";
export { ProtectedRoute } from "../../components/auth/ProtectedRoute";
export {
  authenticateWithSep10,
  getActiveSep10Session,
  clearSep10Session,
  type Sep10AuthSession,
  type Sep10AuthResult,
} from "../../lib/sep10Auth";
export {
  ROLE_DEFINITIONS,
  hasCapability,
  assertCapability,
  getRoleCapabilities,
  generateOrganizationAuthChallenge,
  verifyMemberWalletSignature,
} from "../../lib/teamPermissions";
export type { OrganizationRole, OrganizationCapability } from "../../types/organization";
