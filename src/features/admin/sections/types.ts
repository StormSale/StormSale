import type { WalletType } from "../../../lib/stellar";
import type { AdminAccess } from "../hooks/useAdminAccess";

export interface AdminSectionProps {
  access: AdminAccess;
  userAddress: string;
  /** How this browser signs contract calls (passkey / passphrase). */
  signer: WalletType;
}
