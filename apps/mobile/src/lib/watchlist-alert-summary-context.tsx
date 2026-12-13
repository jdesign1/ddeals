"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useNotificationsData } from "@/lib/notifications-context";
import { useSearchCatalogue } from "@/lib/search-context";
import { useWatchlistData } from "@/lib/watchlist-context";

interface WatchlistAlertSummary {
  currentSpecialUnreadItemCount: number;
}

const WatchlistAlertSummaryContext = createContext<WatchlistAlertSummary | null>(null);

/**
 * Shares the actionable watchlist-update count between the profile drawer,
 * header alert dot and Lists tab. An unread event is actionable here only if
 * its product is still saved and has a current special, matching the drawer's
 * Watchlist updates entry.
 */
export function WatchlistAlertSummaryProvider({ children }: { children: ReactNode }) {
  const { products, catalogueLiveLoaded } = useSearchCatalogue();
  const { unreadAlerts, notificationsReady } = useNotificationsData();
  const { savedProductIds, savedItemsReady } = useWatchlistData();

  const currentSpecialUnreadItemCount = useMemo(() => {
    if (!catalogueLiveLoaded || !notificationsReady || !savedItemsReady || unreadAlerts.length === 0) return 0;

    const unreadSavedProductIds = new Set<string>();
    for (const alert of unreadAlerts) {
      if (savedProductIds.has(alert.product_id)) unreadSavedProductIds.add(alert.product_id);
    }
    if (unreadSavedProductIds.size === 0) return 0;

    let count = 0;
    for (const product of products) {
      if (!unreadSavedProductIds.has(product.id)) continue;
      if (!product.currentDeals.some((deal) => deal.isOnSpecial === true)) continue;
      unreadSavedProductIds.delete(product.id);
      count += 1;
      if (unreadSavedProductIds.size === 0) break;
    }
    return count;
  }, [catalogueLiveLoaded, notificationsReady, products, savedItemsReady, savedProductIds, unreadAlerts]);

  const value = useMemo(() => ({ currentSpecialUnreadItemCount }), [currentSpecialUnreadItemCount]);
  return <WatchlistAlertSummaryContext.Provider value={value}>{children}</WatchlistAlertSummaryContext.Provider>;
}

export function useWatchlistAlertSummary(): WatchlistAlertSummary {
  const context = useContext(WatchlistAlertSummaryContext);
  if (!context) throw new Error("useWatchlistAlertSummary must be used within WatchlistAlertSummaryProvider");
  return context;
}
