import { useCallback, useMemo } from "react";
import { useWeb3 } from "../../hooks/useWeb3";
import { signWalletTransaction } from "../../lib/stellar";

/**
 * The connected account and a transaction signer, when the session can sign
 * real transactions (passkey or passphrase). Demo and read-only sessions get
 * `sign: null`, so funds flows can explain why they are unavailable.
 */
export function useAccountSigner() {
  const { userAddress, connectorType } = useWeb3();
  const canSign = connectorType === "passkey" || connectorType === "passphrase";
  const sign = useCallback(
    (xdr: string) => signWalletTransaction(xdr, connectorType as "passkey" | "passphrase"),
    [connectorType],
  );
  return useMemo(
    () => ({ address: userAddress, connectorType, sign: canSign && userAddress ? sign : null }),
    [userAddress, connectorType, canSign, sign],
  );
}

export const usdc = (amount: string | number) =>
  `${Number(amount).toLocaleString(undefined, { maximumFractionDigits: 7 })}`;

/** Opens a named popup synchronously (inside the click), so browsers do not block it. */
export function openPendingPopup(name: string): Window | null {
  const popup = window.open("", name, "width=480,height=760");
  if (popup) popup.document.title = "Loading…";
  return popup;
}
