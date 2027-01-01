/**
 * Live "new sale" toasts for the connected affiliate (#718).
 *
 * When an advertiser's `log_sale` settles, the escrow contract publishes
 * `("sale", "logged") -> (campaign_id, affiliate, amount, commission)`.
 * The event stream maps that topic to `log_sale`; this hook listens for it
 * and celebrates only sales credited to the connected wallet.
 */

import { useEffect, useEffectEvent, useRef } from "react";
import { useOptionalSorobanEventsActions } from "../context/SorobanEventsContext";
import { useNotification } from "../context/NotificationContext";
import { decodeScValXdr, type SorobanStreamEvent } from "../lib/sorobanEvents";

const STROOPS_PER_UNIT = 10_000_000;

export interface SaleLoggedEvent {
  campaignId: number;
  affiliate: string;
  /** Sale amount in whole token units. */
  amount: number;
  /** Affiliate commission in whole token units. */
  commission: number;
}

const toUnits = (value: unknown): number | undefined => {
  if (typeof value === "bigint") return Number(value) / STROOPS_PER_UNIT;
  if (typeof value === "number" && Number.isFinite(value)) return value / STROOPS_PER_UNIT;
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value) / STROOPS_PER_UNIT;
  return undefined;
};

/**
 * Reads a `log_sale` event payload: the decoded tuple
 * `[campaign_id, affiliate, amount, commission]`, as raw base64 XDR or already
 * decoded. Returns null for anything else.
 */
export function parseSaleLoggedEvent(
  event: Pick<SorobanStreamEvent, "value">,
): SaleLoggedEvent | null {
  const value = typeof event.value === "string" ? decodeScValXdr(event.value) : event.value;
  if (!Array.isArray(value) || value.length < 4) return null;
  const [rawCampaign, affiliate, rawAmount, rawCommission] = value;
  const campaignId = typeof rawCampaign === "bigint" ? Number(rawCampaign) : rawCampaign;
  const amount = toUnits(rawAmount);
  const commission = toUnits(rawCommission);
  if (
    typeof campaignId !== "number" ||
    !Number.isInteger(campaignId) ||
    typeof affiliate !== "string" ||
    amount === undefined ||
    commission === undefined
  ) {
    return null;
  }
  return { campaignId, affiliate, amount, commission };
}

const formatUnits = (value: number) =>
  value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 7 });

/**
 * Shows a celebratory toast for each `log_sale` credited to `affiliateAddress`.
 * `onViewSales` opens the My Sales tab from the toast.
 */
export function useSaleLoggedToasts(
  affiliateAddress: string | null | undefined,
  onViewSales: () => void,
): void {
  const actions = useOptionalSorobanEventsActions();
  const { showNotification } = useNotification();
  const seen = useRef(new Set<string>());

  // An effect event: always sees the latest showNotification / onViewSales
  // without re-subscribing to the stream when they change.
  const announce = useEffectEvent((sale: SaleLoggedEvent) => {
    showNotification({
      type: "success",
      title: "New sale logged!",
      message: `Campaign #${sale.campaignId}: you earned ${formatUnits(
        sale.commission,
      )} XLM commission on a ${formatUnits(sale.amount)} XLM sale.`,
      confetti: true,
      duration: 8000,
      campaignId: String(sale.campaignId),
      actionLabel: "View My Sales",
      onAction: onViewSales,
    });
  });

  useEffect(() => {
    const address = affiliateAddress?.trim();
    if (!actions || !address) return;
    return actions.subscribeToTopic("log_sale", (event) => {
      const sale = parseSaleLoggedEvent(event);
      if (!sale || sale.affiliate !== address) return;
      if (seen.current.has(event.id)) return;
      seen.current.add(event.id);
      announce(sale);
    });
  }, [actions, affiliateAddress]);
}
