/**
 * SEP-0010 session lifecycle helpers: challenge domain verification and proactive JWT refresh.
 */
import { Networks, Operation, Transaction } from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "../config/stellar";
import { SEP10_EXPIRED_EVENT, type Sep10AuthSession } from "./sep10Auth";

/** The session is refreshed this long before its JWT expires. */
export const SEP10_REFRESH_LEAD_MS = 5 * 60 * 1000;

/**
 * Verifies that the first operation of a challenge is a manageData named `<domain> auth`
 * for the expected backend domain, as required by SEP-0010.
 */
export function verifySep10ChallengeDomain(
  challengeXdr: string,
  expectedHomeDomain: string,
  networkPassphrase: string = STELLAR_CONFIG.networkPassphrase || Networks.TESTNET,
): { valid: boolean; error?: string } {
  try {
    const tx = new Transaction(challengeXdr, networkPassphrase);
    const op = tx.operations[0];
    if (!op || op.type !== "manageData") {
      return { valid: false, error: "Challenge must start with a manageData operation." };
    }
    const name = (op as Operation.ManageData).name;
    if (name !== `${expectedHomeDomain} auth`) {
      return {
        valid: false,
        error: `Challenge home domain does not match expected domain "${expectedHomeDomain}".`,
      };
    }
    return { valid: true };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : "Invalid challenge" };
  }
}

/** Milliseconds until the session should be refreshed (0 when already inside the lead window). */
export function getSep10RefreshDelayMs(
  session: Pick<Sep10AuthSession, "expiresAt">,
  now: number = Date.now(),
  leadMs: number = SEP10_REFRESH_LEAD_MS,
): number {
  return Math.max(0, session.expiresAt - leadMs - now);
}

/**
 * Schedules `refresh` for 5 minutes before the JWT expires. Returns a cancel function that must
 * be called on logout/unmount so no timer is leaked.
 */
export function scheduleSep10Refresh(
  session: Pick<Sep10AuthSession, "expiresAt">,
  refresh: () => void | Promise<void>,
  now: number = Date.now(),
  leadMs: number = SEP10_REFRESH_LEAD_MS,
): () => void {
  const timer = setTimeout(
    () => {
      void refresh();
    },
    getSep10RefreshDelayMs(session, now, leadMs),
  );
  return () => clearTimeout(timer);
}

/** Calls `onExpired` (e.g. to open the sign-in modal) when a 401 clears the SEP-10 session. */
export function onSep10SessionExpired(onExpired: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(SEP10_EXPIRED_EVENT, onExpired);
  return () => window.removeEventListener(SEP10_EXPIRED_EVENT, onExpired);
}
