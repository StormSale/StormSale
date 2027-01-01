import { useEffect, useRef, useState } from "react";
import {
  captureReferralAttributionFromUrl,
  getCheckoutAffiliateAttribution,
  getStoredReferralAttribution,
  parseCampaignIdParam,
  resolveAttributionAffiliateAddress,
  type CheckoutAffiliateAttribution,
} from "../lib/referralAttribution";

/**
 * Captures `?ref=G...&c=...` referral touches on landing (#707) and keeps
 * the credited affiliate in sync with the connected wallet.
 *
 * The touch itself is persisted to localStorage by
 * {@link captureReferralAttributionFromUrl}, so it survives refresh and
 * sign-in. Signing in as the attributed affiliate clears it (self-referral);
 * switching to a different wallet or disconnecting lifts that block.
 *
 * @param userAddress Connected wallet, when known.
 * @param campaignId Campaign being checked out; when omitted, the `?c=`
 * URL parameter is used.
 */
export function useCheckoutAttribution(
  userAddress: string | null | undefined,
  campaignId?: number | null,
): {
  attribution: CheckoutAffiliateAttribution | null;
  selfReferralBlocked: boolean;
} {
  const [attribution, setAttribution] = useState<CheckoutAffiliateAttribution | null>(null);
  const [selfReferralBlocked, setSelfReferralBlocked] = useState(false);
  const capturedTouchRef = useRef<string | null>(null);
  const blockedAffiliateRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const touchKey = `${params.get("ref") ?? ""}|${params.get("c") ?? ""}`;
    let blockedAffiliate = blockedAffiliateRef.current;

    // Disconnecting after a self-referral block lets the same link be
    // captured again for an anonymous checkout.
    if (!userAddress && blockedAffiliate) {
      blockedAffiliate = null;
      blockedAffiliateRef.current = null;
      capturedTouchRef.current = null;
    }

    if (params.get("ref") && capturedTouchRef.current !== touchKey) {
      capturedTouchRef.current = touchKey;
      const capture = captureReferralAttributionFromUrl(window.location.href, {
        currentUserAddress: userAddress,
      });
      if (capture.isSelfReferralBlocked) {
        blockedAffiliate = params.get("ref")?.trim() ?? null;
        blockedAffiliateRef.current = blockedAffiliate;
      }
    }

    const storedAffiliate = resolveAttributionAffiliateAddress(getStoredReferralAttribution());
    if (
      userAddress &&
      storedAffiliate &&
      storedAffiliate.toLowerCase() === userAddress.toLowerCase()
    ) {
      blockedAffiliate = storedAffiliate;
      blockedAffiliateRef.current = blockedAffiliate;
    }

    if (
      blockedAffiliate &&
      userAddress &&
      blockedAffiliate.toLowerCase() !== userAddress.toLowerCase()
    ) {
      blockedAffiliate = null;
      blockedAffiliateRef.current = null;
    }

    setSelfReferralBlocked(
      Boolean(
        blockedAffiliate &&
        userAddress &&
        blockedAffiliate.toLowerCase() === userAddress.toLowerCase(),
      ),
    );
    setAttribution(
      getCheckoutAffiliateAttribution({
        campaignId: campaignId === undefined ? parseCampaignIdParam(params.get("c")) : campaignId,
        currentUserAddress: userAddress,
      }),
    );
  }, [campaignId, userAddress]);

  return { attribution, selfReferralBlocked };
}
