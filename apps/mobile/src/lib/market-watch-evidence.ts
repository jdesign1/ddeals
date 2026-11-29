import type { CurrentDeal, RecentSpecialPriceDrop } from "@dodgey-deals/shared";

/** Shared with Home so a 90-day claim has the same evidence everywhere. */
export function isVerifiedNinetyDayLow(deal: CurrentDeal): boolean {
  return deal.isOnSpecial !== false && deal.dealType === "Real Deal"
    && deal.storeHistoryReady === true
    && Number.isFinite(deal.ninetyDaySamples) && (deal.ninetyDaySamples ?? 0) >= 6
    && Number.isFinite(deal.ninetyDayDaysTracked) && (deal.ninetyDayDaysTracked ?? 0) >= 90
    && Number.isFinite(deal.ninetyDayLow) && (deal.ninetyDayLow ?? 0) > 0
    && Number.isFinite(deal.price) && deal.price > 0
    && deal.price <= (deal.ninetyDayLow ?? 0) + 0.005;
}

export function matchesPublishedPriceDrop(deal: CurrentDeal, drop: RecentSpecialPriceDrop | undefined): boolean {
  return deal.isOnSpecial !== false && drop !== undefined
    && Math.abs(drop.currentPrice - deal.price) < 0.005;
}
