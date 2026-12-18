import { useContext } from "react";
import { PauseOctagon } from "lucide-react";
import { Web3Context } from "../../context/Web3Context";

/**
 * True while the protocol is paused (#724); forms use it to disable
 * submission. Reads the context directly so it is false outside a provider.
 */
export function useProtocolPaused(): boolean {
  return Boolean(useContext(Web3Context)?.protocolPaused);
}

/**
 * Shown on the Advertiser and Affiliate pages while the escrow contract is
 * paused. Refunds stay available: `refund_escrow` has no pause check.
 */
export function MaintenanceBanner() {
  if (!useProtocolPaused()) return null;
  return (
    <div
      role="alert"
      data-testid="maintenance-banner"
      className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-200"
    >
      <PauseOctagon className="w-5 h-5 shrink-0 mt-0.5" />
      <div>
        <p className="font-bold">Protocol paused for maintenance</p>
        <p className="mt-0.5">
          An administrator has paused the escrow contract. Creating campaigns, logging sales and
          claiming payouts are disabled until it resumes. Escrow refunds remain available.
        </p>
      </div>
    </div>
  );
}
