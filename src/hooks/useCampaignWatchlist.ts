import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getBrowserNotificationPermission,
  getWatchlistProfileKey,
  loadWatchlist,
  removeCampaignFromWatchlist,
  requestBrowserNotificationPermission,
  subscribeWatchlist,
  toggleCampaignInWatchlist,
  updateWatchlistEscrow,
  type WatchlistCampaign,
  type WatchlistCampaignInput,
} from "../lib/campaignWatchlist";

/**
 * Shared local-state + user-profile watchlist state for campaign cards and
 * the "My Watchlist" tab.
 */
export function useCampaignWatchlist(userAddress?: string | null) {
  const profileKey = useMemo(() => getWatchlistProfileKey(userAddress), [userAddress]);
  const [campaigns, setCampaigns] = useState<WatchlistCampaign[]>(() =>
    loadWatchlist(profileKey),
  );
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | "unsupported"
  >(() => getBrowserNotificationPermission());

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeWatchlist(profileKey, () => {
      setCampaigns(loadWatchlist(profileKey));
    });
    Promise.resolve().then(() => {
      if (!active) return;
      setCampaigns(loadWatchlist(profileKey));
      setNotificationPermission(getBrowserNotificationPermission());
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [profileKey]);

  const isWatched = useCallback(
    (campaignId: string) => campaigns.some((campaign) => campaign.id === String(campaignId)),
    [campaigns],
  );

  const toggleCampaign = useCallback(
    (input: WatchlistCampaignInput): boolean => {
      const result = toggleCampaignInWatchlist(profileKey, input);
      setCampaigns(result.campaigns);
      return result.watched;
    },
    [profileKey],
  );

  const removeCampaign = useCallback(
    (campaignId: string) => {
      const next = removeCampaignFromWatchlist(profileKey, campaignId);
      setCampaigns(next);
      return next;
    },
    [profileKey],
  );

  const updateEscrow = useCallback(
    (campaignId: string, amount: number, mode: "delta" | "set" = "delta") => {
      const updated = updateWatchlistEscrow(profileKey, campaignId, amount, mode);
      setCampaigns(loadWatchlist(profileKey));
      return updated;
    },
    [profileKey],
  );

  const requestNotifications = useCallback(async () => {
    const permission = await requestBrowserNotificationPermission();
    setNotificationPermission(permission);
    return permission;
  }, []);

  return {
    profileKey,
    campaigns,
    isWatched,
    toggleCampaign,
    removeCampaign,
    updateEscrow,
    notificationPermission,
    requestNotifications,
  };
}
