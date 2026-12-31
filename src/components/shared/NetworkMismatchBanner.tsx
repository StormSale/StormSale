import { describeNetwork, type WalletNetworkMismatch } from "../../lib/stellar";

/**
 * Blocking inline banner shown while the connected wallet is on a different
 * network than STELLAR_CONFIG.network. Renders nothing once networks match,
 * so it auto-dismisses.
 */
export function NetworkMismatchBanner({ mismatch }: { mismatch: WalletNetworkMismatch | null }) {
  if (!mismatch) return null;
  const expected = describeNetwork(mismatch.expectedNetwork);
  return (
    <div
      role="alert"
      data-testid="network-mismatch-banner"
      className="w-full border-b border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"
    >
      <strong>Wrong wallet network.</strong> {mismatch.message} Transactions are blocked until your
      wallet is switched to <strong>{expected}</strong>.
    </div>
  );
}
