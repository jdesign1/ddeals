"use client";

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import {
  matchesAnySelectedStore,
  STORE_DISPLAY_FALLBACK,
  groupCategory,
  compareDealSnapshotEntries,
  isEligibleForDealSnapshot,
  type DealSnapshotKind,
  type DealCheckRow,
  type ProductCard,
  type CurrentDeal,
  type RecentSpecialPriceDrop,
} from "@dodgey-deals/shared";
import MascotImage from "@/components/MascotImage";
import CheckDealsSummary from "@/components/CheckDealsSummary";
import CheckDealsVerdictSummary from "@/components/CheckDealsVerdictSummary";
import CheckDealsBeltOrderSheet from "@/components/CheckDealsBeltOrderSheet";
import PersonalDealRail from "@/components/PersonalDealRail";
import ForYouCategoryRail from "@/components/ForYouCategoryRail";
import RealSaverCategoryRail, { type RealSaverCategoryCount } from "@/components/RealSaverCategoryRail";
import BrandRail from "@/components/BrandRail";
import DealDetectiveEntryCard from "@/components/DealDetectiveEntryCard";
import HomeVisitSummaryCard, { type HomeVisitSummaryCategory } from "@/components/HomeVisitSummaryCard";
import LoggedOutAccountCard from "@/components/LoggedOutAccountCard";
import HomeSearchLanding from "@/components/HomeSearchLanding";
import DismissWorthAnotherLookSheet from "@/components/DismissWorthAnotherLookSheet";
import CategoryInterestsSheet from "@/components/CategoryInterestsSheet";
import { useSearchBrowse, useSearchCatalogue, useSearchNavigation } from "@/lib/search-context";
import { useAuthActions, useAuthCategoryInterestsActions, useAuthOverlay, useAuthStatus } from "@/lib/auth-context";
import { useNewSpecialsActions, useNewSpecialsData } from "@/lib/new-specials-context";
import { getNewSpecialDealKey, getNewSpecialsStorageScope } from "@/lib/new-specials";
import {
  DEFAULT_CHECK_DEALS_BELT_ORDER,
  normalizeCheckDealsBeltOrder,
  readCheckDealsBeltOrder,
  writeCheckDealsBeltOrder,
  type CheckDealsBeltId,
} from "@/lib/check-deals-belt-order";
import { fetchDealCheckHistoryFromApi } from "@/lib/deal-check-history-api";
import {
  buildHomePrimarySummary,
  buildHomeDealBrowseSummary,
  buildPreviouslyCheckedChangedDeals,
  formatCompactUpdatedText,
  getPreviouslyCheckedDealKey,
  type CheckDealsRailItem,
  type CurrentSpecialSummary,
  type CheckDealsSummaryStore,
} from "@/lib/check-deals-home";
import type { DealFilter } from "@/lib/deal-filters";
import ProductListCard from "@/components/ProductListCard";
import CategoryPicker from "@/components/CategoryPicker";
import DealSnapshotRail from "@/components/DealSnapshotRail";
import DidYouKnowCarousel, { DidYouKnowCarouselSkeleton } from "@/components/DidYouKnowCarousel";
import LoadingMascot from "@/components/LoadingMascot";
import ErrorState from "@/components/ErrorState";
import EmptyState from "@/components/EmptyState";
import SupermarketPicker from "@/components/SupermarketPicker";
import NativeSelectFilter from "@/components/NativeSelectFilter";
import { useInfiniteReveal, INFINITE_REVEAL_MAX_ITEMS } from "@/hooks/useInfiniteReveal";
import DealFilterTabs from "@/components/DealFilterTabs";
import DealFilterSummary from "@/components/DealFilterSummary";
import {
  HOME_BELT_ORDER_OPEN_EVENT,
  subscribeToCheckDealsHeaderVisibility,
} from "@/lib/scroll-events";

import {
  CHECK_DEALS_SORT_OPTIONS,
  getDealFilterForSort,
  getDealSortScore,
  getDefaultDealSort,
  type CheckDealsSortBy,
} from "@/lib/deal-sorting";
import { useCardLayout } from "@/lib/card-layout-context";
import { useRecentSpecialPriceDrops } from "@/lib/use-recent-special-price-drops";
import { compareLatestSpecials } from "@/lib/special-freshness";
import { normalizeCategoryInterests } from "@/lib/category-interests";
import {
  buildDidYouKnowCardsWithVerdictSummary,
  getDidYouKnowBrowseTitle,
  getDidYouKnowScope,
  type DidYouKnowCard,
  type DidYouKnowCardsWithVerdictSummary,
} from "@/lib/did-you-know";
import { buildBrandSummaries, type BrandSummary } from "@/lib/brand-browse";
import { useNotificationsData } from "@/lib/notifications-context";
import { useWatchlistData } from "@/lib/watchlist-context";

const WORTH_ANOTHER_LOOK_DISMISSAL_STORAGE_PREFIX = "dodgey-deals:worth-another-look-dismissed:v1";
const HOME_VISIT_SUMMARY_DISMISSAL_STORAGE_PREFIX = "dodgey-deals:home-visit-summary-dismissed:v1";
const EMPTY_AVAILABLE_STORE_KEYS: string[] = [];
const EMPTY_CURRENT_SPECIAL_SUMMARY: CurrentSpecialSummary = {
  counts: { newworld: 0, paknsave: 0, woolworths: 0, chemistwarehouse: 0, foursquare: 0 },
  latestPublishedAt: null,
};
const EMPTY_DEAL_VERDICT_SUMMARY = { realSavers: 0, dodgyDeals: 0 };
const EMPTY_DID_YOU_KNOW_CARDS: DidYouKnowCard[] = [];
const EMPTY_DID_YOU_KNOW_SUMMARY: DidYouKnowCardsWithVerdictSummary = {
  cards: EMPTY_DID_YOU_KNOW_CARDS,
  verdictSummary: EMPTY_DEAL_VERDICT_SUMMARY,
};
const EMPTY_PREVIOUSLY_CHECKED_DEALS: CheckDealsRailItem[] = [];
const EMPTY_BRAND_SUMMARIES: BrandSummary[] = [];
const EMPTY_PRODUCT_ID_SET: ReadonlySet<string> = new Set();

interface HomeVisitSummaryDismissal {
  alertIds: string[];
  dealEventKeys: string[];
}

const EMPTY_HOME_VISIT_SUMMARY_DISMISSAL: HomeVisitSummaryDismissal = {
  alertIds: [],
  dealEventKeys: [],
};

function readHomeVisitSummaryDismissal(storageKey: string | null): HomeVisitSummaryDismissal {
  if (typeof window === "undefined" || !storageKey) return EMPTY_HOME_VISIT_SUMMARY_DISMISSAL;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "null");
    if (!parsed || typeof parsed !== "object") return EMPTY_HOME_VISIT_SUMMARY_DISMISSAL;
    const value = parsed as Partial<HomeVisitSummaryDismissal>;
    return {
      alertIds: Array.isArray(value.alertIds) ? value.alertIds.filter((id): id is string => typeof id === "string") : [],
      dealEventKeys: Array.isArray(value.dealEventKeys) ? value.dealEventKeys.filter((key): key is string => typeof key === "string") : [],
    };
  } catch {
    return EMPTY_HOME_VISIT_SUMMARY_DISMISSAL;
  }
}

/**
 * Home tab. Ported from Prototype/index.html's `SearchTab` (its
 * non-search-active, "home" render branch — search bar + store chips +
 * Trending/My List rails), which is the real, in-use home screen the
 * prototype's users see. The 12-screen Stitch inventory has NO Home mock
 * (confirmed in project.md), so unlike S1/S8 this isn't a design port —
 * it's a functional port of the prototype's actual behaviour, rebuilt
 * against this app's current specials-only data layer + real Lists.
 * Styling/layout of every component below (search bar, store pills, tabs,
 * section headers, sort controls, product cards) is copied class-for-class
 * from the prototype's "Dodgy Deal · Mobile UI Kit" restyle (project.md,
 * 2026-08-04 session) — see ProductListCard.tsx and AppHeader.tsx for the
 * same treatment of the shared card and global nav bar.
 *
 * Deliberate differences from the prototype, flagged rather than silently
 * dropped:
 *  - No branch/store personalisation, no category filter chips, no
 *    guest-vs-account gating nuance beyond "log in to see My List" — the
 *    prototype's version of this screen carries a lot of settings state
 *    (`usePersonalised`, `selectedBranches`, `localStorage`) this app has
 *    no equivalent for yet.
 *  - Search here filters the already-loaded specials dataset (same
 *    specials-only architecture /specials uses) rather than the
 *    prototype's full-catalogue search — this app's data layer stopped
 *    fetching the full catalogue client-side back in the 2026-08-07
 *    "specials-only" rearchitecture, so a true full-catalogue search isn't
 *    available without a bigger, separate change to the data layer.
 *  - The full-screen search overlay itself (2026-08-09,
 *    components/FullScreenSearch.tsx) IS now ported — this file's own doc
 *    comment used to flag it as "a substantially separate screen or two of
 *    its own UI, not just this Home screen's styling" and leave it unbuilt;
 *    that's no longer true, see FullScreenSearch.tsx's own doc comment for
 *    what it covers and what's still simplified within it. As of the same
 *    day's later session, the overlay (and the live `products` fetch that
 *    feeds both it and this page's own Trending/My List rails) is global
 *    state via `lib/search-context.tsx` — mounted once in `layout.tsx`, not
 *    owned by this page — so tapping the search bar/icon from any other
 *    screen opens the same overlay, not just from here.
 *  - "My List" cross-references the caller's real lists (via lists.ts)
 *    against the live specials feed for items currently on special — this
 *    is the same real query S1's list cards use, not a guess.
 *  - No "Related to your lists" third tab (only Trending / My List) — the
 *    prototype's "related" tab needs the same cross-store match-index
 *    reasoning as "on special in your list" but for *any* store carrying
 *    something similar to a listed item, which doesn't exist as a query
 *    against this data layer yet.
 *  - My List's sort control shares the same price-aware options as Trending's
 *    (Biggest savers / Worst dodgy / price / latest) rather than the prototype's 4-option
 *    version (which adds "Most recent" and "Price low/high") — "Most
 *    recent" would need a list-item-added timestamp this data layer
 *    doesn't fetch, and a second price-direction option didn't seem worth
 *    the extra control for what's usually a short list. Flagged rather
 *    than faked with a no-op "recent" option.
 *  - The scanner's "Search for This Item" now closes the scanner and opens
 *    the full-screen overlay directly via `useSearch()` (no DOM `.focus()`
 *    hand-off needed once both live in the same global context) — see
 *    `components/GlobalOverlays.tsx` and `ScannerModal.tsx`'s own doc
 *    comment, both updated 2026-08-09 to match.
 *
 * Trending/My List rails' own empty-state messages ("No confirmed
 * real-saver deals started in the last week." / "Nothing in your lists is
 * currently on special...") now render through the new shared
 * `EmptyState.tsx` (2026-08-20, per Jay: "Can we use the white card
 * background around all empty state messages for consistency? And centre
 * the text within the card." — triggered by Jay noticing the Trending
 * rail's own plain-text message while toggling the store filter pills) —
 * see that component's own doc comment for the full "why a shared
 * component, why no `mx-5`" reasoning. Both rails sit inside their own
 * `px-5` `<section>` already, so `EmptyState` is used here with no extra
 * `className` — its card fills that existing padded width rather than
 * adding a second inset on top of it.
 */

interface FlatDeal {
  product: ProductCard;
  deal: CurrentDeal;
}

interface DealCatalogueSummary {
  deals: FlatDeal[];
  categoryCounts: Map<string, number>;
  availableCategories: string[];
}

// The default Check Deals view renders snapshot rails instead of the full
// filtered catalogue. Keep this empty result stable so the default path can
// skip a catalogue-wide pass without creating new collection references.
const EMPTY_DEAL_CATALOGUE_SUMMARY: DealCatalogueSummary = {
  deals: [],
  categoryCounts: new Map<string, number>(),
  availableCategories: [],
};

type DealSortBy = CheckDealsSortBy;
type SortBy = CheckDealsSortBy;

/** Ported from Prototype/index.html's `ProductCard` call sites: other
 * stores (besides the one this card is already showing) currently running
 * a real special on the same product, for the "Also special at:" row (was
 * "Also on special at:" until 2026-08-17, see `ProductListCard.tsx`'s own
 * doc comment). */
function alsoSpecialStores(product: ProductCard, shownStore: string): string[] {
  const seen = new Set<string>();
  for (const deal of product.currentDeals) {
    if (deal.isOnSpecial !== false && deal.store !== shownStore) seen.add(deal.store);
  }
  return [...seen];
}

const persistedSnapshotCategories = new Map<DealSnapshotKind, string[]>();

function readSnapshotCategories(kind: DealSnapshotKind): string[] {
  return [...(persistedSnapshotCategories.get(kind) ?? [])];
}

function persistSnapshotCategories(kind: DealSnapshotKind, categories: string[]): string[] {
  const nextCategories = [...categories];
  persistedSnapshotCategories.set(kind, nextCategories);
  return nextCategories;
}

interface CheckDealsToolbarProps {
  dealFilter: DealFilter;
  surfaceClassName: string;
  newDealsCount: number;
  newForYouFilterActive: boolean;
  onToggleNewForYouFilter: () => void;
  availableStoreKeys: string[];
  selectedStores: string[];
  onToggleStore: (storeId: string) => void;
  topDealsCategories: string[];
  onTopDealsCategoriesChange: (categories: string[]) => void;
  topDealsAvailableCategories: string[];
  topDealsCategoryCounts: Map<string, number>;
  dealCategoryFilter: string[];
  onDealCategoryFilterChange: (categories: string[]) => void;
  availableCategories: string[];
  categoryCounts: Map<string, number>;
  onDealFilterChange: (filter: DealFilter) => void;
  dealSortBy: DealSortBy;
  onDealSortChange: (sortBy: DealSortBy) => void;
  toolbarVisible: boolean;
  toolbarHeaderHidden: boolean;
}

function CheckDealsToolbar({
  dealFilter,
  surfaceClassName,
  newDealsCount,
  newForYouFilterActive,
  onToggleNewForYouFilter,
  availableStoreKeys,
  selectedStores,
  onToggleStore,
  topDealsCategories,
  onTopDealsCategoriesChange,
  topDealsAvailableCategories,
  topDealsCategoryCounts,
  dealCategoryFilter,
  onDealCategoryFilterChange,
  availableCategories,
  categoryCounts,
  onDealFilterChange,
  dealSortBy,
  onDealSortChange,
  toolbarVisible,
  toolbarHeaderHidden,
}: CheckDealsToolbarProps) {
  const availableStores = useMemo(
    () => availableStoreKeys.map((id) => ({ id, label: STORE_DISPLAY_FALLBACK[id] || id })),
    [availableStoreKeys],
  );
  const toolbarTopPadding = toolbarVisible && dealFilter !== "all" ? "pt-1" : "pt-0";

  return (
    <>
      <div className={`dd-home-section dd-home-section-compact-bottom px-5 ${surfaceClassName}`}>
        <h2 className="dd-type-section text-stone-900">Standout specials</h2>
      </div>
      <div
        className={`check-deals-toolbar sticky z-20 grid overflow-hidden px-5 ${surfaceClassName} ${toolbarTopPadding} ${toolbarVisible ? "" : "check-deals-toolbar-hidden"} ${
          toolbarHeaderHidden ? "check-deals-toolbar-header-hidden" : ""
        }`}
        style={{
          top: "var(--check-deals-chrome-height, 64px)",
          gridTemplateRows: toolbarVisible ? "1fr" : "0fr",
        }}
      >
        {/* The heading scrolls naturally; this sticky surface keeps only
            the deal filters available while the catalogue is browsed. */}
        <div className={`check-deals-toolbar-content min-h-0 min-w-0 space-y-4 ${toolbarVisible ? "pb-2" : "pb-0"}`}>
          <div className="hide-scrollbar -mx-5 flex min-w-0 gap-1.5 overflow-x-auto px-5">
            {dealFilter === "all" && newDealsCount > 0 && (
              <div className="flex h-11 min-w-max shrink-0 items-center">
                <button
                  type="button"
                  onClick={onToggleNewForYouFilter}
                  aria-pressed={newForYouFilterActive}
                  className={`dd-type-control flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-3 py-0 shadow-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-1 ${
                    newForYouFilterActive
                      ? "border-ink-900 bg-ink-900 text-white hover:bg-ink-800"
                      : "border-stone-300 bg-white text-stone-900 hover:bg-stone-50"
                  }`}
                  aria-label={`Filter to new deals since your last visit, ${newDealsCount} available`}
                >
                  <span
                    className={`inline-flex rounded-full bg-alert-600 px-1.5 py-[3px] text-[10px] leading-none text-white ${
                      newForYouFilterActive ? "" : "new-deals-count-pulse"
                    }`}
                  >
                    {newDealsCount}
                  </span>
                  New to you
                </button>
              </div>
            )}
            <div className="min-w-[8.75rem] shrink-0">
              <SupermarketPicker
                stores={availableStores}
                selectedStoreIds={selectedStores}
                onToggleStore={onToggleStore}
              />
            </div>
            {dealFilter === "all" ? (
              <div className="min-w-[7.5rem] shrink-0">
                <CategoryPicker
                  label="Category"
                  selectedCategories={topDealsCategories}
                  onChange={onTopDealsCategoriesChange}
                  availableCategories={topDealsAvailableCategories}
                  categoryCounts={topDealsCategoryCounts}
                  emptyMessage="No Top Deals in this category right now."
                  singleCategoryLabel="1 category"
                  align="left"
                />
              </div>
            ) : (
              <div className="min-w-[7.5rem] shrink-0">
                <CategoryPicker
                  selectedCategories={dealCategoryFilter}
                  onChange={onDealCategoryFilterChange}
                  availableCategories={availableCategories}
                  categoryCounts={categoryCounts}
                  emptyMessage={dealFilter === "dodgy" ? "No Dodgy Deals in this category right now." : "No real deals in this category right now."}
                  align="left"
                />
              </div>
            )}
          </div>
          {dealFilter !== "all" && (
            <DealFilterTabs
              value={dealFilter}
              onChange={onDealFilterChange}
              allLabel="Top Deals"
            />
          )}
          {dealFilter !== "all" && (
            <NativeSelectFilter
              value={dealSortBy}
              defaultValue={getDefaultDealSort(dealFilter)}
              onChange={onDealSortChange}
              options={TRENDING_SORT_OPTIONS}
              ariaLabel="Sort deals"
              fill
            />
          )}
        </div>
      </div>
    </>
  );
}

const MemoizedCheckDealsToolbar = memo(CheckDealsToolbar);

/** The home deal rail keeps the same lightweight sort controls across all
 * three deal assessment filters. */
function sortDeals(deals: FlatDeal[], sortBy: DealSortBy | SortBy): FlatDeal[] {
  const sorted = [...deals];
  if (sortBy === "price-asc") {
    sorted.sort((a, b) => a.deal.price - b.deal.price);
  } else if (sortBy === "biggest-saver" || sortBy === "worst-dodgy") {
    sorted.sort((a, b) => (getDealSortScore(b.deal, sortBy) ?? Number.NEGATIVE_INFINITY) - (getDealSortScore(a.deal, sortBy) ?? Number.NEGATIVE_INFINITY));
  } else {
    // "latest" -- currently-new specials first, then most recently started.
    sorted.sort((a, b) => compareLatestSpecials(a.deal, b.deal));
  }
  return sorted;
}

interface SnapshotDealGroups {
  savings: FlatDeal[];
  realSavers: FlatDeal[];
  dodgy: FlatDeal[];
  newSavings: FlatDeal[];
  newDodgy: FlatDeal[];
  categorySummary: SnapshotCategorySummary;
  newCategorySummary: SnapshotCategorySummary;
  railLatestPublishedAt: SnapshotRailLatestPublishedAt;
}

interface SnapshotCategorySummary {
  availableCategories: string[];
  categoryCounts: Map<string, number>;
}

interface SnapshotRailLatestPublishedAt {
  savings: string | null;
  dodgy: string | null;
  newSavings: string | null;
  newDodgy: string | null;
}

interface HomeDerivedCacheEntry {
  primarySummary?: ReturnType<typeof buildHomePrimarySummary>;
  snapshotGroups: Map<string, SnapshotDealGroups>;
  didYouKnowSummaries: Map<string, DidYouKnowCardsWithVerdictSummary>;
  topRealSaverBrands: Map<string, BrandSummary[]>;
}

// The search catalogue provider stays mounted when Home is temporarily left
// for a help page. Retain these first-screen derivations by catalogue identity
// so returning to Home does not synchronously rescan the same large array.
const HOME_DERIVED_CACHE = new WeakMap<ProductCard[], HomeDerivedCacheEntry>();

function getHomeDerivedCache(products: ProductCard[]): HomeDerivedCacheEntry {
  const existing = HOME_DERIVED_CACHE.get(products);
  if (existing) return existing;
  const created: HomeDerivedCacheEntry = {
    snapshotGroups: new Map(),
    didYouKnowSummaries: new Map(),
    topRealSaverBrands: new Map(),
  };
  HOME_DERIVED_CACHE.set(products, created);
  return created;
}

function getCachedHomePrimarySummary(products: ProductCard[]): ReturnType<typeof buildHomePrimarySummary> {
  const cache = getHomeDerivedCache(products);
  cache.primarySummary ??= buildHomePrimarySummary(products);
  return cache.primarySummary;
}

function getCachedSnapshotDealGroups(
  products: ProductCard[],
  selectedStores: string[],
  newDealKeys?: ReadonlySet<string>,
): SnapshotDealGroups {
  const cache = getHomeDerivedCache(products);
  const cacheKey = JSON.stringify([
    [...selectedStores].sort(),
    newDealKeys ? [...newDealKeys].sort() : null,
  ]);
  const existing = cache.snapshotGroups.get(cacheKey);
  if (existing) return existing;

  const groups = buildSnapshotDealGroups(products, selectedStores, newDealKeys);
  cache.snapshotGroups.set(cacheKey, groups);
  if (cache.snapshotGroups.size > 6) {
    const oldestKey = cache.snapshotGroups.keys().next().value;
    if (typeof oldestKey === "string") cache.snapshotGroups.delete(oldestKey);
  }
  return groups;
}

function cacheDerivedHomeValue<T>(cache: Map<string, T>, key: string, build: () => T): T {
  const existing = cache.get(key);
  if (existing) return existing;

  const value = build();
  cache.set(key, value);
  if (cache.size > 6) {
    const oldestKey = cache.keys().next().value;
    if (typeof oldestKey === "string") cache.delete(oldestKey);
  }
  return value;
}

function getCachedDidYouKnowSummary(
  products: ProductCard[],
  selectedStores: string[],
  now: number,
  recentPriceDrops: readonly RecentSpecialPriceDrop[],
): DidYouKnowCardsWithVerdictSummary {
  const cache = getHomeDerivedCache(products).didYouKnowSummaries;
  const cacheKey = JSON.stringify([
    [...selectedStores].sort(),
    Math.floor(now / 60_000),
    recentPriceDrops
      .map((drop) => JSON.stringify([drop.productId, drop.storeId, drop.currentPrice, drop.changedAt]) ?? "")
      .sort(),
  ]);
  return cacheDerivedHomeValue(cache, cacheKey, () => (
    buildDidYouKnowCardsWithVerdictSummary(products, selectedStores, now, 4, recentPriceDrops)
  ));
}

function getCachedTopRealSaverBrands(
  products: ProductCard[],
  selectedStores: string[],
  unreadDealKeys: ReadonlySet<string> | null,
): BrandSummary[] {
  const cache = getHomeDerivedCache(products).topRealSaverBrands;
  const cacheKey = JSON.stringify([
    [...selectedStores].sort(),
    unreadDealKeys ? [...unreadDealKeys].sort() : null,
  ]);
  return cacheDerivedHomeValue(cache, cacheKey, () => buildBrandSummaries(products, selectedStores, {
    onlyWithRealSavers: true,
    limit: 8,
    unreadRealSaverDealKeys: unreadDealKeys ?? undefined,
  }));
}

const EMPTY_SNAPSHOT_CATEGORY_SUMMARY: SnapshotCategorySummary = {
  availableCategories: [],
  categoryCounts: new Map<string, number>(),
};

const EMPTY_SNAPSHOT_RAIL_LATEST_PUBLISHED_AT: SnapshotRailLatestPublishedAt = {
  savings: null,
  dodgy: null,
  newSavings: null,
  newDodgy: null,
};

const EMPTY_SNAPSHOT_DEAL_GROUPS: SnapshotDealGroups = {
  savings: [],
  realSavers: [],
  dodgy: [],
  newSavings: [],
  newDodgy: [],
  categorySummary: EMPTY_SNAPSHOT_CATEGORY_SUMMARY,
  newCategorySummary: EMPTY_SNAPSHOT_CATEGORY_SUMMARY,
  railLatestPublishedAt: EMPTY_SNAPSHOT_RAIL_LATEST_PUBLISHED_AT,
};

function addSnapshotCategory(
  summary: SnapshotCategorySummary,
  product: ProductCard,
): void {
  const category = groupCategory(product.category, product.name);
  if (!summary.categoryCounts.has(category)) summary.availableCategories.push(category);
  summary.categoryCounts.set(category, (summary.categoryCounts.get(category) ?? 0) + 1);
}

function mergeSnapshotCategorySummaries(
  summaries: readonly SnapshotCategorySummary[],
): SnapshotCategorySummary {
  // Merge in rail order (savings before Dodgy) so the picker keeps its
  // previous first-seen category ordering without rescanning the deal rails.
  const merged: SnapshotCategorySummary = {
    availableCategories: [],
    categoryCounts: new Map<string, number>(),
  };

  for (const summary of summaries) {
    for (const category of summary.availableCategories) {
      if (!merged.categoryCounts.has(category)) merged.availableCategories.push(category);
      merged.categoryCounts.set(
        category,
        (merged.categoryCounts.get(category) ?? 0) + (summary.categoryCounts.get(category) ?? 0),
      );
    }
  }

  return merged;
}

function updateLatestPublishedAt(
  currentPublishedAt: string | null,
  deal: CurrentDeal,
): string | null {
  const currentTimestamp = Date.parse(currentPublishedAt ?? "");
  let latestTimestamp = Number.isFinite(currentTimestamp) ? currentTimestamp : Number.NEGATIVE_INFINITY;
  let latestPublishedAt = currentPublishedAt;

  for (const timestamp of [deal.scrapedAt, deal.specialsVerifiedAt]) {
    const parsedTimestamp = Date.parse(timestamp ?? "");
    if (Number.isFinite(parsedTimestamp) && parsedTimestamp > latestTimestamp) {
      latestTimestamp = parsedTimestamp;
      latestPublishedAt = new Date(parsedTimestamp).toISOString();
    }
  }

  return latestPublishedAt;
}

interface UnreadRealSaverDealEntry {
  dealKey: string;
  eventKey: string;
  productId: string;
}

function buildUnreadRealSaverDealKeysByCategory(
  realSavers: readonly FlatDeal[],
  selectedStores: readonly string[],
  unreadDealKeys: ReadonlySet<string> | null,
): Map<string, UnreadRealSaverDealEntry[]> {
  const unreadByCategory = new Map<string, UnreadRealSaverDealEntry[]>();
  if (!unreadDealKeys?.size) return unreadByCategory;

  for (const { product } of realSavers) {
    const category = groupCategory(product.category, product.name);
    for (const deal of product.currentDeals) {
      if (
        !deal.isOnSpecial
        || !matchesAnySelectedStore(deal.store, selectedStores)
        || deal.dealType !== "Real Deal"
        || !isEligibleForDealSnapshot(deal, "savings")
      ) continue;

      const dealKey = getNewSpecialDealKey(product.id, deal.store);
      if (!unreadDealKeys.has(dealKey)) continue;
      const categoryDeals = unreadByCategory.get(category) ?? [];
      categoryDeals.push({
        dealKey,
        eventKey: JSON.stringify([dealKey, deal.saleStartedAt, deal.price]),
        productId: product.id,
      });
      unreadByCategory.set(category, categoryDeals);
    }
  }

  return unreadByCategory;
}

function buildSnapshotDealGroups(
  products: ProductCard[],
  selectedStores: string[],
  newDealKeys?: ReadonlySet<string>,
): SnapshotDealGroups {
  const savings: FlatDeal[] = [];
  const realSavers: FlatDeal[] = [];
  const dodgy: FlatDeal[] = [];
  const newSavings: FlatDeal[] = [];
  const newDodgy: FlatDeal[] = [];
  const savingsCategorySummary: SnapshotCategorySummary = {
    availableCategories: [],
    categoryCounts: new Map<string, number>(),
  };
  const dodgyCategorySummary: SnapshotCategorySummary = {
    availableCategories: [],
    categoryCounts: new Map<string, number>(),
  };
  const newSavingsCategorySummary: SnapshotCategorySummary = {
    availableCategories: [],
    categoryCounts: new Map<string, number>(),
  };
  const newDodgyCategorySummary: SnapshotCategorySummary = {
    availableCategories: [],
    categoryCounts: new Map<string, number>(),
  };
  let savingsLatestPublishedAt: string | null = null;
  let dodgyLatestPublishedAt: string | null = null;
  let newSavingsLatestPublishedAt: string | null = null;
  let newDodgyLatestPublishedAt: string | null = null;
  for (const product of products) {
    let bestSavings: CurrentDeal | undefined;
    let bestRealSaver: CurrentDeal | undefined;
    let bestDodgy: CurrentDeal | undefined;
    let bestNewSavings: CurrentDeal | undefined;
    let bestNewDodgy: CurrentDeal | undefined;
    for (const deal of product.currentDeals) {
      // Snapshot rails only contain active specials. Reject inactive rows
      // before deriving keys or running the two eligibility checks.
      if (!deal.isOnSpecial || !matchesAnySelectedStore(deal.store, selectedStores)) continue;
      const isSavingsEligible = isEligibleForDealSnapshot(deal, "savings");
      const isDodgyEligible = isEligibleForDealSnapshot(deal, "dodgy");
      if (!isSavingsEligible && !isDodgyEligible) continue;

      const dealKey = getNewSpecialDealKey(product.id, deal.store);
      const isNewDeal = Boolean(newDealKeys?.has(dealKey));
      const snapshotEntry = { deal };
      if (isSavingsEligible) {
        if (!bestSavings || compareDealSnapshotEntries(snapshotEntry, { deal: bestSavings }, "savings") < 0) {
          bestSavings = deal;
        }
        if (isNewDeal && (!bestNewSavings || compareDealSnapshotEntries(snapshotEntry, { deal: bestNewSavings }, "savings") < 0)) {
          bestNewSavings = deal;
        }
        if (deal.dealType === "Real Deal" && (!bestRealSaver || compareDealSnapshotEntries(snapshotEntry, { deal: bestRealSaver }, "savings") < 0)) {
          bestRealSaver = deal;
        }
      }

      if (isDodgyEligible) {
        if (!bestDodgy || compareDealSnapshotEntries(snapshotEntry, { deal: bestDodgy }, "dodgy") < 0) {
          bestDodgy = deal;
        }
        if (isNewDeal && (!bestNewDodgy || compareDealSnapshotEntries(snapshotEntry, { deal: bestNewDodgy }, "dodgy") < 0)) {
          bestNewDodgy = deal;
        }
      }
    }
    if (bestSavings) {
      savings.push({ product, deal: bestSavings });
      addSnapshotCategory(savingsCategorySummary, product);
      savingsLatestPublishedAt = updateLatestPublishedAt(savingsLatestPublishedAt, bestSavings);
    }
    if (bestRealSaver) realSavers.push({ product, deal: bestRealSaver });
    if (bestDodgy) {
      dodgy.push({ product, deal: bestDodgy });
      addSnapshotCategory(dodgyCategorySummary, product);
      dodgyLatestPublishedAt = updateLatestPublishedAt(dodgyLatestPublishedAt, bestDodgy);
    }
    if (bestNewSavings) {
      newSavings.push({ product, deal: bestNewSavings });
      addSnapshotCategory(newSavingsCategorySummary, product);
      newSavingsLatestPublishedAt = updateLatestPublishedAt(newSavingsLatestPublishedAt, bestNewSavings);
    }
    if (bestNewDodgy) {
      newDodgy.push({ product, deal: bestNewDodgy });
      addSnapshotCategory(newDodgyCategorySummary, product);
      newDodgyLatestPublishedAt = updateLatestPublishedAt(newDodgyLatestPublishedAt, bestNewDodgy);
    }
  }
  return {
    savings,
    realSavers,
    dodgy,
    newSavings,
    newDodgy,
    categorySummary: mergeSnapshotCategorySummaries([savingsCategorySummary, dodgyCategorySummary]),
    newCategorySummary: mergeSnapshotCategorySummaries([newSavingsCategorySummary, newDodgyCategorySummary]),
    railLatestPublishedAt: {
      savings: savingsLatestPublishedAt,
      dodgy: dodgyLatestPublishedAt,
      newSavings: newSavingsLatestPublishedAt,
      newDodgy: newDodgyLatestPublishedAt,
    },
  };
}

const TRENDING_PAGE_SIZE = 12;

export default function HomePage() {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const beltOrderLayoutTransition = prefersReducedMotion
    ? ({ duration: 0 } as const)
    : ({ type: "spring", stiffness: 420, damping: 42 } as const);
  // `products`/`loadingProducts`/`error` and the search bar's own
  // query/active state now come from the global `SearchProvider`
  // (lib/search-context.tsx, 2026-08-09) instead of a local fetch + local
  // state -- Home used to run its own `loadLiveProducts` call independent
  // of the (previously Home-only) full-screen overlay; both now share one
  // fetch, and the overlay itself is reachable from any screen, not just
  // this one. Home still owns everything below that's genuinely specific
  // to it (Trending/My List rails, their own sort/expand state).
  const {
    products,
    loadingProducts,
    catalogueLiveLoaded,
    cataloguePublicationKey,
    cataloguePublicationComplete,
    error,
    retry: retryProducts,
  } = useSearchCatalogue();
  const { isActive: isSearchActive, openSearchForFilter } = useSearchNavigation();
  const { selectedStores, toggleStore, dealFilter, setDealFilter } = useSearchBrowse();
  const { session, user, profile, isAnonymousSession, loading: authLoading } = useAuthStatus();
  const { hasOpenedAuthSheet, isAuthSheetOpen } = useAuthOverlay();
  const { openAuthSheet } = useAuthActions();
  const { updateCategoryInterests, dismissCategoryInterestsPrompt } = useAuthCategoryInterestsActions();
  const {
    digest,
    canOpenDailyGames,
    dailyGamesPreparing,
    noticeSuppressedUntilHomeExit,
    previewOpenRequested,
    launchDecisionReady,
    didYouKnowLaunchSeed,
  } = useNewSpecialsData();
  const { markReviewed, requestDailyGamesOpen } = useNewSpecialsActions();
  const { unreadAlerts, notificationsReady } = useNotificationsData();
  const { savedProductIds, savedItemsReady } = useWatchlistData();
  const accessToken = session?.access_token ?? null;
  // `selectedStores` lives in `SearchProvider`, not on either surface, so a
  // supermarket choice carries between Check deals and full-screen search.
  const [dealSortBy, setDealSortBy] = useState<DealSortBy>(() => getDefaultDealSort("all"));
  const [dealCategoryFilter, setDealCategoryFilter] = useState<string[]>([]);
  const [isNewForYouFilter, setIsNewForYouFilter] = useState(false);
  const [dismissedWorthAnotherLookOverride, setDismissedWorthAnotherLookOverride] = useState<{
    scope: string | null;
    keys: Set<string>;
  }>({ scope: null, keys: new Set() });
  const [isWorthAnotherLookSheetOpen, setIsWorthAnotherLookSheetOpen] = useState(false);
  const [isBeltOrderSheetOpen, setIsBeltOrderSheetOpen] = useState(false);
  const [isCategoryInterestsSheetOpen, setIsCategoryInterestsSheetOpen] = useState(false);
  const [isSavingCategoryInterests, setIsSavingCategoryInterests] = useState(false);
  const [categoryInterestsError, setCategoryInterestsError] = useState<string | null>(null);
  const categoryInterestsPromptedForRef = useRef<string | null>(null);
  const [topDealsCategories, setTopDealsCategoriesState] = useState<string[]>(() => [
    ...new Set([...readSnapshotCategories("savings"), ...readSnapshotCategories("dodgy")]),
  ]);
  const setTopDealsCategories = useCallback((categories: string[]) => {
    const nextCategories = persistSnapshotCategories("savings", categories);
    persistSnapshotCategories("dodgy", nextCategories);
    setTopDealsCategoriesState(nextCategories);
  }, []);
  const [isToolbarVisible, setIsToolbarVisible] = useState(true);
  const [isCheckDealsHeaderHidden, setIsCheckDealsHeaderHidden] = useState(false);
  const newDealKeys = useMemo(() => digest?.allDealKeys ?? [], [digest]);
  const [checkedHistoryState, setCheckedHistoryState] = useState<{ accessToken: string | null; rows: DealCheckRow[] }>({ accessToken: null, rows: [] });
  const worthAnotherLookStorageKey = session?.user?.id
    ? `${WORTH_ANOTHER_LOOK_DISMISSAL_STORAGE_PREFIX}:${session.user.id}`
    : null;
  const homeVisitSummaryStorageKey = user?.id
    ? `${HOME_VISIT_SUMMARY_DISMISSAL_STORAGE_PREFIX}:${user.id}`
    : null;
  const storedDismissedWorthAnotherLookKeys = useMemo(() => {
    if (typeof window === "undefined" || !worthAnotherLookStorageKey) return new Set<string>();

    try {
      const stored = window.localStorage.getItem(worthAnotherLookStorageKey);
      const parsed = stored ? JSON.parse(stored) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : []);
    } catch {
      return new Set<string>();
    }
  }, [worthAnotherLookStorageKey]);
  const dismissedWorthAnotherLookKeys = dismissedWorthAnotherLookOverride.scope === worthAnotherLookStorageKey
    ? dismissedWorthAnotherLookOverride.keys
    : storedDismissedWorthAnotherLookKeys;
  const [dismissedHomeVisitSummaryOverride, setDismissedHomeVisitSummaryOverride] = useState<{
    storageKey: string | null;
    value: HomeVisitSummaryDismissal;
  }>({ storageKey: null, value: EMPTY_HOME_VISIT_SUMMARY_DISMISSAL });
  const storedDismissedHomeVisitSummary = useMemo(
    () => readHomeVisitSummaryDismissal(homeVisitSummaryStorageKey),
    [homeVisitSummaryStorageKey],
  );
  const dismissedHomeVisitSummary = dismissedHomeVisitSummaryOverride.storageKey === homeVisitSummaryStorageKey
    ? dismissedHomeVisitSummaryOverride.value
    : storedDismissedHomeVisitSummary;
  const beltOrderScope = getNewSpecialsStorageScope(user?.id, isAnonymousSession);
  const didYouKnowStorageScope = getDidYouKnowScope(beltOrderScope, selectedStores);
  const [checkDealsBeltOrder, setCheckDealsBeltOrder] = useState<CheckDealsBeltId[]>(() => [...DEFAULT_CHECK_DEALS_BELT_ORDER]);
  const beltOrderUserEditRef = useRef<{ scope: string; order: CheckDealsBeltId[] } | null>(null);
  const preferredCategories = useMemo(
    () => normalizeCategoryInterests(profile?.preferred_categories),
    [profile?.preferred_categories],
  );
  // The summary and primary deal rails are the first-paint path. Keep the
  // catalogue snapshot that feeds the secondary discovery/history belts at a
  // lower priority so a fresh 10k-item publication does not make the first
  // frame wait for several more catalogue-wide derivations. Filters still
  // apply immediately; the deferred value only softens publication refreshes.
  const deferredCatalogueProducts = useDeferredValue(products);

  useEffect(() => {
    if (authLoading) return;
    const loadTimer = window.setTimeout(() => {
      const latestUserEdit = beltOrderUserEditRef.current;
      setCheckDealsBeltOrder(
        latestUserEdit?.scope === beltOrderScope
          ? [...latestUserEdit.order]
          : readCheckDealsBeltOrder(beltOrderScope),
      );
    }, 0);
    return () => window.clearTimeout(loadTimer);
  }, [authLoading, beltOrderScope]);

  const handleBeltOrderChange = (order: CheckDealsBeltId[]) => {
    const normalizedOrder = normalizeCheckDealsBeltOrder(order);
    beltOrderUserEditRef.current = { scope: beltOrderScope, order: normalizedOrder };
    setCheckDealsBeltOrder(normalizedOrder);
    writeCheckDealsBeltOrder(normalizedOrder, beltOrderScope);
  };
  const closeBeltOrderSheet = useCallback(() => setIsBeltOrderSheetOpen(false), []);

  useEffect(() => {
    // New accounts are prompted inside AuthSheet before it routes to Home.
    // Do not open a second portalized copy here: BottomSheetPortal makes
    // sibling layers inert while open, so duplicate sheets can appear frozen.
    if (hasOpenedAuthSheet || isAuthSheetOpen) return;
    if (!user || isAnonymousSession || !profile?.onboarding_complete || profile.category_interests_prompted_at) {
      if (!user) categoryInterestsPromptedForRef.current = null;
      return;
    }
    if (categoryInterestsPromptedForRef.current === profile.id) return;
    categoryInterestsPromptedForRef.current = profile.id;
    setCategoryInterestsError(null);
    setIsCategoryInterestsSheetOpen(true);
  }, [hasOpenedAuthSheet, isAnonymousSession, isAuthSheetOpen, profile?.category_interests_prompted_at, profile?.id, profile?.onboarding_complete, user]);

  useEffect(() => {
    // Fetch history alongside the live catalogue so the low-page belt is
    // ready before users scroll down to it. The network request is
    // asynchronous, so it does not hold up the first Home paint.
    if (!accessToken || isSearchActive) return;

    let cancelled = false;
    fetchDealCheckHistoryFromApi(accessToken, { scope: "history" })
      .then(({ rows }) => {
        if (!cancelled) setCheckedHistoryState({ accessToken, rows });
      })
      .catch(() => {
        // This belt is an enhancement to the live catalogue. A history
        // failure must not turn a healthy Check Deals page into an error state.
        if (!cancelled) setCheckedHistoryState({ accessToken, rows: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, isSearchActive]);

  const recentPriceDrops = useRecentSpecialPriceDrops(cataloguePublicationKey, cataloguePublicationComplete);

  const checkedHistory = useMemo(
    () => checkedHistoryState.accessToken === accessToken ? checkedHistoryState.rows : [],
    [accessToken, checkedHistoryState],
  );

  // The top nav and the tabs/pills are one collapsing stack. The scroll
  // container publishes the header state after the same direction threshold
  // used by the top nav; mirroring that event here keeps the tabs/pills from
  // lagging behind on long lists or during slow iOS scrolling.
  useEffect(() => {
    const unsubscribeHeader = subscribeToCheckDealsHeaderVisibility((hidden) => {
      setIsCheckDealsHeaderHidden(hidden);
      setIsToolbarVisible(!hidden);
    });

    return () => {
      unsubscribeHeader();
    };
  }, []);

  // Keep the store pills and the live supermarket summary on the same
  // immediate catalogue traversal. The combined helper preserves the
  // shared store-order/substr-match semantics used by the other surfaces.
  // Real/Dodgy views need both the global summary and their filtered deal
  // metadata. Build those together so the large catalogue is traversed once;
  // the default All-deals path keeps its lighter summary-only dependencies.
  const combinedBrowseSummary = useMemo(
    () => isSearchActive || dealFilter === "all"
      ? null
      : buildHomeDealBrowseSummary(products, selectedStores, dealFilter),
    [dealFilter, isSearchActive, products, selectedStores],
  );
  const homePrimarySummary = useMemo(
    () => {
      if (isSearchActive) {
        return { currentSpecialSummary: EMPTY_CURRENT_SPECIAL_SUMMARY, availableStoreKeys: EMPTY_AVAILABLE_STORE_KEYS };
      }
      if (combinedBrowseSummary) {
        return {
          currentSpecialSummary: combinedBrowseSummary.currentSpecialSummary,
          availableStoreKeys: combinedBrowseSummary.availableStoreKeys,
        };
      }
      return getCachedHomePrimarySummary(products);
    },
    [combinedBrowseSummary, isSearchActive, products],
  );
  const availableStoreKeys = homePrimarySummary.availableStoreKeys;

  // Build one best matching special per product for the selected shared deal
  // tab. Real Deals deliberately includes both Real Deal and Fair Price.
  // Keep the category summary alongside this pass so the large catalogue is
  // only traversed once for the belts that depend on it.
  const dealCatalogueSummary = useMemo(() => {
    // The "All" view is composed from snapshot rails below. The full
    // catalogue summary is only consumed by the Real/Dodgy trending view and
    // its category toolbar, so avoid scanning every product on first paint.
    // The same view is covered by the full-screen search overlay while it is
    // open; keep that hidden Home work paused even when Search has selected a
    // Real/Dodgy filter of its own.
    if (isSearchActive || dealFilter === "all" || !combinedBrowseSummary) return EMPTY_DEAL_CATALOGUE_SUMMARY;

    return {
      deals: combinedBrowseSummary.deals,
      categoryCounts: combinedBrowseSummary.categoryCounts,
      availableCategories: combinedBrowseSummary.availableCategories,
    };
  }, [combinedBrowseSummary, dealFilter, isSearchActive]);
  const dealsAllCategories = dealCatalogueSummary.deals;
  const categoryCounts = dealCatalogueSummary.categoryCounts;
  const availableCategories = dealCatalogueSummary.availableCategories;

  const currentSpecialSummary = homePrimarySummary.currentSpecialSummary;
  const currentSpecialCounts = currentSpecialSummary.counts;
  // Discovery cards and the compact verdict summary intentionally share the
  // same deferred catalogue traversal. Both are secondary to the first paint,
  // and both use the same selected-store/unique-product scope.
  const didYouKnowSummary = useMemo(
    () => isSearchActive
      ? EMPTY_DID_YOU_KNOW_SUMMARY
      : getCachedDidYouKnowSummary(deferredCatalogueProducts, selectedStores, Date.now(), recentPriceDrops),
    [deferredCatalogueProducts, isSearchActive, recentPriceDrops, selectedStores],
  );
  const didYouKnowCards = didYouKnowSummary.cards;
  const isDidYouKnowPending = products.length > 0 && deferredCatalogueProducts !== products;
  const dealVerdictSummary = didYouKnowSummary.verdictSummary;
  const unreadRealSaverDealKeySet = useMemo(() => {
    const realDealKeys = digest?.realDealKeys ?? [];
    return realDealKeys.length > 0 ? new Set(realDealKeys) : null;
  }, [digest]);
  const topRealSaverBrands = useMemo(
    () => isSearchActive || dealFilter !== "all"
      ? EMPTY_BRAND_SUMMARIES
      : getCachedTopRealSaverBrands(deferredCatalogueProducts, selectedStores, unreadRealSaverDealKeySet),
    [dealFilter, deferredCatalogueProducts, isSearchActive, selectedStores, unreadRealSaverDealKeySet],
  );
  const latestPublishedAt = currentSpecialSummary.latestPublishedAt;
  const updatedText = useMemo(() => formatCompactUpdatedText(latestPublishedAt), [latestPublishedAt]);
  const updatedLabel = latestPublishedAt
    ? `Live data, updated ${updatedText === "now" ? "just now" : `${updatedText} ago`}`
    : "Live data";
  const newDealKeySet = useMemo(() => new Set(newDealKeys), [newDealKeys]);
  const newDealsCount = digest?.total ?? 0;
  const newForYouFilterActive = isNewForYouFilter && newDealsCount > 0;
  const previouslyCheckedDeals = useMemo(
    () => isSearchActive || checkedHistory.length === 0 || deferredCatalogueProducts.length === 0
      ? EMPTY_PREVIOUSLY_CHECKED_DEALS
      : buildPreviouslyCheckedChangedDeals(deferredCatalogueProducts, checkedHistory, selectedStores),
    [checkedHistory, deferredCatalogueProducts, isSearchActive, selectedStores],
  );
  const visiblePreviouslyCheckedDeals = useMemo(
    () => previouslyCheckedDeals.filter((item) => !dismissedWorthAnotherLookKeys.has(getPreviouslyCheckedDealKey(item))),
    [dismissedWorthAnotherLookKeys, previouslyCheckedDeals],
  );
  const dismissWorthAnotherLook = useCallback(() => {
    const keysToDismiss = visiblePreviouslyCheckedDeals.map(getPreviouslyCheckedDealKey);
    const next = new Set(dismissedWorthAnotherLookKeys);
    keysToDismiss.forEach((key) => next.add(key));
    setDismissedWorthAnotherLookOverride({ scope: worthAnotherLookStorageKey, keys: next });
    if (worthAnotherLookStorageKey) {
      try {
        window.localStorage.setItem(worthAnotherLookStorageKey, JSON.stringify([...next]));
      } catch {
        // The in-memory dismissal still keeps the belt hidden for this session.
      }
    }
    setIsWorthAnotherLookSheetOpen(false);
  }, [dismissedWorthAnotherLookKeys, visiblePreviouslyCheckedDeals, worthAnotherLookStorageKey]);
  const handleOpenWorthAnotherLookSheet = useCallback(() => {
    setIsWorthAnotherLookSheetOpen(true);
  }, []);
  const activeSnapshotNewDealKeys = newForYouFilterActive ? newDealKeySet : undefined;
  const snapshotDealGroups = useMemo(
    () => {
      // Snapshot rails are only rendered on the default Check Deals view.
      // Avoid scanning the full catalogue while the user is in Real/Dodgy
      // results or while the full-screen search overlay is active.
      if (isSearchActive || dealFilter !== "all") return EMPTY_SNAPSHOT_DEAL_GROUPS;
      return getCachedSnapshotDealGroups(products, selectedStores, activeSnapshotNewDealKeys);
    },
    [activeSnapshotNewDealKeys, dealFilter, isSearchActive, products, selectedStores],
  );
  const unreadRealSaverDealKeysByCategory = useMemo(
    () => buildUnreadRealSaverDealKeysByCategory(
      snapshotDealGroups.realSavers,
      selectedStores,
      unreadRealSaverDealKeySet,
    ),
    [snapshotDealGroups.realSavers, selectedStores, unreadRealSaverDealKeySet],
  );
  const allTopSavingsDeals = snapshotDealGroups.savings;
  const allRealSaverCounts = useMemo(() => {
    const categoryCounts = new Map<string, number>();
    for (const { product } of snapshotDealGroups.realSavers) {
      const category = groupCategory(product.category, product.name);
      categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    }
    return categoryCounts;
  }, [snapshotDealGroups.realSavers]);
  const realSaverCategories = useMemo<RealSaverCategoryCount[]>(() =>
    [...allRealSaverCounts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((left, right) => right.count - left.count || left.category.localeCompare(right.category)),
  [allRealSaverCounts]);
  const savedCategoryCounts = useMemo(
    () => new Map(preferredCategories.map((category) => [category, allRealSaverCounts.get(category) ?? 0])),
    [allRealSaverCounts, preferredCategories],
  );
  const savedCategorySet = useMemo(() => new Set(preferredCategories), [preferredCategories]);
  const categoryDiscoveryItems = useMemo(
    () => realSaverCategories.filter(({ category }) => !savedCategorySet.has(category)),
    [realSaverCategories, savedCategorySet],
  );
  const unreadForYouCategories = useMemo(
    () => new Set(unreadRealSaverDealKeysByCategory.keys()),
    [unreadRealSaverDealKeysByCategory],
  );
  const currentSpecialProductIds = useMemo<ReadonlySet<string>>(() => {
    if (!catalogueLiveLoaded) return EMPTY_PRODUCT_ID_SET;
    const productIds = new Set<string>();
    for (const product of products) {
      if (product.currentDeals.some((deal) => deal.isOnSpecial === true)) productIds.add(product.id);
    }
    return productIds;
  }, [catalogueLiveLoaded, products]);
  const currentSpecialWatchlistAlerts = useMemo(() => {
    if (!savedItemsReady || !notificationsReady) return [];
    return unreadAlerts.filter((alert) =>
      savedProductIds.has(alert.product_id) && currentSpecialProductIds.has(alert.product_id),
    );
  }, [currentSpecialProductIds, notificationsReady, savedItemsReady, savedProductIds, unreadAlerts]);
  const homeVisitSummary = useMemo(() => {
    const dismissedAlertIds = new Set(dismissedHomeVisitSummary.alertIds);
    const dismissedDealEventKeys = new Set(dismissedHomeVisitSummary.dealEventKeys);
    const visibleAlerts = currentSpecialWatchlistAlerts.filter((alert) => !dismissedAlertIds.has(alert.id));
    const visibleDealsByCategory = new Map<string, UnreadRealSaverDealEntry[]>();
    for (const category of preferredCategories) {
      const visibleDeals = (unreadRealSaverDealKeysByCategory.get(category) ?? [])
        .filter((deal) => !dismissedDealEventKeys.has(deal.eventKey));
      if (visibleDeals.length > 0) visibleDealsByCategory.set(category, visibleDeals);
    }
    const categories: HomeVisitSummaryCategory[] = [...visibleDealsByCategory.entries()].map(([category, deals]) => ({
      category,
      count: new Set(deals.map((deal) => deal.productId)).size,
    }));
    const visibleCategoryDeals = [...visibleDealsByCategory.values()].flat();
    return {
      watchlistUpdateCount: new Set(visibleAlerts.map((alert) => alert.product_id)).size,
      alertIds: visibleAlerts.map((alert) => alert.id),
      categories,
      dealKeys: visibleCategoryDeals.map((deal) => deal.dealKey),
      dealEventKeys: visibleCategoryDeals.map((deal) => deal.eventKey),
    };
  }, [currentSpecialWatchlistAlerts, dismissedHomeVisitSummary, preferredCategories, unreadRealSaverDealKeysByCategory]);
  const dismissHomeVisitSummary = useCallback(() => {
    const activeAlertIds = new Set(currentSpecialWatchlistAlerts.map((alert) => alert.id));
    const activeDealEventKeys = new Set(preferredCategories.flatMap((category) =>
      (unreadRealSaverDealKeysByCategory.get(category) ?? []).map((deal) => deal.eventKey),
    ));
    const dismissal: HomeVisitSummaryDismissal = {
      alertIds: [...new Set([
        ...dismissedHomeVisitSummary.alertIds.filter((id) => activeAlertIds.has(id)),
        ...homeVisitSummary.alertIds,
      ])],
      dealEventKeys: [...new Set([
        ...dismissedHomeVisitSummary.dealEventKeys.filter((key) => activeDealEventKeys.has(key)),
        ...homeVisitSummary.dealEventKeys,
      ])],
    };
    setDismissedHomeVisitSummaryOverride({ storageKey: homeVisitSummaryStorageKey, value: dismissal });
    if (!homeVisitSummaryStorageKey) return;
    try {
      window.localStorage.setItem(homeVisitSummaryStorageKey, JSON.stringify(dismissal));
    } catch {
      // The in-memory dismissal still hides this snapshot for the current visit.
    }
  }, [currentSpecialWatchlistAlerts, dismissedHomeVisitSummary, homeVisitSummary, homeVisitSummaryStorageKey, preferredCategories, unreadRealSaverDealKeysByCategory]);
  const showHomeVisitSummary = Boolean(
    !isSearchActive
    && dealFilter === "all"
    && !loadingProducts
    && catalogueLiveLoaded
    && cataloguePublicationComplete
    && launchDecisionReady
    && !authLoading
    && user
    && !isAnonymousSession
    && profile?.onboarding_complete
    && Boolean(profile?.category_interests_prompted_at)
    && savedItemsReady
    && notificationsReady
    && !isAuthSheetOpen
    && !isCategoryInterestsSheetOpen
    && !previewOpenRequested
    && !noticeSuppressedUntilHomeExit
    && (homeVisitSummary.watchlistUpdateCount > 0 || homeVisitSummary.categories.length > 0),
  );
  const allWorstDodgyDeals = snapshotDealGroups.dodgy;
  const newTopSavingsDeals = newForYouFilterActive ? snapshotDealGroups.newSavings : [];
  const newWorstDodgyDeals = newForYouFilterActive ? snapshotDealGroups.newDodgy : [];
  const newDealsRealSearchOptions = useMemo(
    () => newForYouFilterActive && newDealKeys.length > 0
      ? { focus: false, dealKeys: newDealKeys, sortBy: "biggest-saver" as const }
      : { focus: false },
    [newDealKeys, newForYouFilterActive],
  );
  const newDealsDodgySearchOptions = useMemo(
    () => newForYouFilterActive && newDealKeys.length > 0
      ? { focus: false, dealKeys: newDealKeys, sortBy: "worst-dodgy" as const }
      : { focus: false },
    [newDealKeys, newForYouFilterActive],
  );
  const newDealsAllSearchOptions = useMemo(
    () => newForYouFilterActive && newDealKeys.length > 0
      ? { focus: false, dealKeys: newDealKeys, sortBy: "latest" as const }
      : { focus: false },
    [newDealKeys, newForYouFilterActive],
  );
  const openRailSearch = useCallback((
    filter: DealFilter,
    options: { focus?: boolean; dealKeys?: string[]; sortBy?: CheckDealsSortBy },
    allowNewToYou = false,
  ) => {
    // Only the Top Savers "See all" action intentionally carries the New to
    // you scope into Search. Other rail actions strip the digest keys so they
    // cannot inherit a hidden new-only scope just because the pill is active.
    const useNewToYou = allowNewToYou && newForYouFilterActive && Boolean(options.dealKeys?.length);
    const allDealsOptions = { focus: options.focus, sortBy: options.sortBy };
    openSearchForFilter(
      useNewToYou ? "all" : filter,
      useNewToYou ? { ...newDealsAllSearchOptions, showNewToYouTab: true } : allDealsOptions,
    );
  }, [newDealsAllSearchOptions, newForYouFilterActive, openSearchForFilter]);
  const topSavingsDeals = newForYouFilterActive ? newTopSavingsDeals : allTopSavingsDeals;
  const worstDodgyDeals = newForYouFilterActive ? newWorstDodgyDeals : allWorstDodgyDeals;
  const handleTopSavingsSeeAll = useCallback(() => {
    openRailSearch("real", newDealsRealSearchOptions, true);
  }, [newDealsRealSearchOptions, openRailSearch]);
  const handleTopSavingsSeeMore = useCallback(() => {
    openRailSearch("real", newDealsRealSearchOptions);
  }, [newDealsRealSearchOptions, openRailSearch]);
  const handleDodgyDealsSeeAll = useCallback(() => {
    openRailSearch("dodgy", newDealsDodgySearchOptions);
  }, [newDealsDodgySearchOptions, openRailSearch]);
  const handleDealVerdictSelect = useCallback((filter: "real" | "dodgy") => {
    openSearchForFilter(filter, { focus: false });
  }, [openSearchForFilter]);
  const handleBrandSelect = useCallback((brand: BrandSummary) => {
    markReviewed(brand.unreadRealSaverDealKeys, "real");
    openSearchForFilter("all", { focus: false, brandKey: brand.key });
  }, [markReviewed, openSearchForFilter]);

  // The snapshot pass already sees the best savings/dodgy deal per product;
  // reuse its category metadata instead of traversing both rails again.
  const topDealsCategorySummary = newForYouFilterActive
    ? snapshotDealGroups.newCategorySummary
    : snapshotDealGroups.categorySummary;
  const topDealsAvailableCategories = topDealsCategorySummary.availableCategories;
  const topDealsCategoryCounts = topDealsCategorySummary.categoryCounts;

  const dealCategoryFilterSet = useMemo(() => new Set(dealCategoryFilter), [dealCategoryFilter]);
  const filteredDeals = useMemo<FlatDeal[]>(() => {
    const categoryFiltered = dealCategoryFilterSet.size === 0
      ? dealsAllCategories
      : dealsAllCategories.filter(({ product }) => dealCategoryFilterSet.has(groupCategory(product.category, product.name)));
    return categoryFiltered;
  }, [dealCategoryFilterSet, dealsAllCategories]);

  const dealFilterTintClass =
    dealFilter === "real" ? "deal-filter-real-surface" : dealFilter === "dodgy" ? "deal-filter-dodgy-surface" : "";
  const keepTopDealsToolbarVisible = dealFilter === "all";
  const toolbarVisible = keepTopDealsToolbarVisible || isToolbarVisible;
  const toolbarHeaderHidden = !keepTopDealsToolbarVisible && isCheckDealsHeaderHidden;

  const handleDealFilterChange = useCallback((filter: DealFilter) => {
    setDealFilter(filter);
    setDealSortBy(getDefaultDealSort(filter));
    if (filter !== "all") setIsNewForYouFilter(false);
  }, [setDealFilter]);

  const handleForYouCategoryOpen = useCallback((category: string) => {
    if (!preferredCategories.includes(category)) return;
    const unreadDealKeys = unreadRealSaverDealKeysByCategory.get(category)?.map((deal) => deal.dealKey);
    if (unreadDealKeys?.length) markReviewed(unreadDealKeys, "real");
    openSearchForFilter("real", { focus: false, category });
  }, [markReviewed, openSearchForFilter, preferredCategories, unreadRealSaverDealKeysByCategory]);
  const handleRealSaverCategoryOpen = useCallback((category: string) => {
    openSearchForFilter("real", { focus: false, category });
  }, [openSearchForFilter]);

  const handleOpenCategoryInterestsSheet = useCallback(() => {
    setIsCategoryInterestsSheetOpen(true);
  }, []);

  const handleDealSortChange = useCallback((sortBy: DealSortBy) => {
    setDealSortBy(sortBy);
    const linkedFilter = getDealFilterForSort(sortBy);
    if (linkedFilter) setDealFilter(linkedFilter);
  }, [setDealFilter]);

  const handleToggleNewForYouFilter = useCallback(() => {
    setIsNewForYouFilter((active) => !active);
  }, []);

  const handleSummaryStoreSelect = useCallback((store: CheckDealsSummaryStore) => {
    toggleStore("all");
    toggleStore(store);
    openSearchForFilter("all", { focus: false });
  }, [openSearchForFilter, toggleStore]);
  const handleOpenBeltOrder = useCallback(() => {
    setIsBeltOrderSheetOpen(true);
  }, []);
  useEffect(() => {
    const openBeltOrderSheet = () => handleOpenBeltOrder();
    window.addEventListener(HOME_BELT_ORDER_OPEN_EVENT, openBeltOrderSheet);
    return () => window.removeEventListener(HOME_BELT_ORDER_OPEN_EVENT, openBeltOrderSheet);
  }, [handleOpenBeltOrder]);

  const handleDidYouKnowBrowse = useCallback((card: DidYouKnowCard) => {
    openSearchForFilter(card.search.filter, {
      focus: false,
      category: card.search.category,
      sortBy: card.search.sortBy,
      dealKeys: card.search.dealKeys,
      preserveSelectedStores: card.search.preserveSelectedStores,
      browseContextTitle: getDidYouKnowBrowseTitle(card),
      browseContextDescription: card.supportingText,
    });
  }, [openSearchForFilter]);

  const saveCategoryInterests = async (categories: string[]) => {
    setCategoryInterestsError(null);
    setIsSavingCategoryInterests(true);
    try {
      const result = await updateCategoryInterests(categories);
      if (result.error) {
        setCategoryInterestsError("We couldn't save your deal interests. Please try again.");
        return;
      }
      setIsCategoryInterestsSheetOpen(false);
    } finally {
      setIsSavingCategoryInterests(false);
    }
  };

  const dismissCategoryInterests = async () => {
    setCategoryInterestsError(null);
    // Dismissing is a navigation decision, not a save form submission. Close
    // the sheet immediately and persist the prompt state in the background so
    // a slow account request cannot make the bottom sheet feel stuck.
    setIsCategoryInterestsSheetOpen(false);
    setIsSavingCategoryInterests(true);
    try {
      const result = await dismissCategoryInterestsPrompt();
      if (result.error) {
        setCategoryInterestsError("We couldn't save that choice. Please try again.");
        setIsCategoryInterestsSheetOpen(true);
        return;
      }
    } finally {
      setIsSavingCategoryInterests(false);
    }
  };

  return (
    <>
      <div className="relative">
      <main
          className={`flex flex-col gap-0 transition-[background-color] duration-300 ease-out ${dealFilterTintClass || "bg-stone-100"} ${!loadingProducts && !error ? "check-deals-page-enter" : ""}`}
        >
      {/* Start Home with the prominent search and quick-category choices.
          The live retailer summary follows immediately so deal content still
          peeks below the landing controls on the first screen. AppHeader
          reveals the compact docked search once this field scrolls beneath
          the profile row. */}
      {!isSearchActive && <HomeSearchLanding newDealKeys={newDealKeys} />}
      {!isSearchActive && !loadingProducts && !error && (
        <CheckDealsSummary
          counts={currentSpecialCounts}
          updatedText={updatedText}
          updatedLabel={updatedLabel}
          onOpenStoreDeals={handleSummaryStoreSelect}
        />
      )}
      {/* Store filter pills -- ported from Prototype/index.html's global
          supermarket filter. `StorePill` (extracted 2026-08-09) is the same
          component the full-screen search overlay's own store pills now
          use, per Jay's ask for visual parity between the two. Multi-select
          (2026-08-21) brings that parity to BEHAVIOR too, not just look --
          see `selectedStores`'s own doc comment above for the full "why". */}
      {!isSearchActive && !loadingProducts && !error && dealFilter !== "all" && (
        <MemoizedCheckDealsToolbar
          dealFilter={dealFilter}
          surfaceClassName={dealFilterTintClass || "bg-stone-100"}
          newDealsCount={newDealsCount}
          newForYouFilterActive={newForYouFilterActive}
          onToggleNewForYouFilter={handleToggleNewForYouFilter}
          availableStoreKeys={availableStoreKeys}
          selectedStores={selectedStores}
          onToggleStore={toggleStore}
          topDealsCategories={topDealsCategories}
          onTopDealsCategoriesChange={setTopDealsCategories}
          topDealsAvailableCategories={topDealsAvailableCategories}
          topDealsCategoryCounts={topDealsCategoryCounts}
          dealCategoryFilter={dealCategoryFilter}
          onDealCategoryFilterChange={setDealCategoryFilter}
          availableCategories={availableCategories}
          categoryCounts={categoryCounts}
          onDealFilterChange={handleDealFilterChange}
          dealSortBy={dealSortBy}
          onDealSortChange={handleDealSortChange}
          toolbarVisible={toolbarVisible}
          toolbarHeaderHidden={toolbarHeaderHidden}
        />
      )}

      {!isSearchActive && error && (
        <ErrorState message="Couldn't load today's specials." detail={error} onRetry={retryProducts} />
      )}

      {!isSearchActive && loadingProducts && !error && <HomeCatalogueSkeleton />}

      {!isSearchActive && !loadingProducts && !error && (
        <>
          {showHomeVisitSummary && (
            <HomeVisitSummaryCard
              watchlistUpdateCount={homeVisitSummary.watchlistUpdateCount}
              categories={homeVisitSummary.categories}
              onOpenCategory={handleForYouCategoryOpen}
              onDismiss={dismissHomeVisitSummary}
            />
          )}
          {dealFilter === "all" && (canOpenDailyGames || dailyGamesPreparing) && (
            <section
              className="dd-home-section flex flex-col gap-3 bg-stone-50 px-5"
              aria-labelledby="home-detective-test-title"
            >
              <h2 id="home-detective-test-title" className="dd-type-section text-stone-900">
                Detective test
              </h2>
              <DealDetectiveEntryCard
                onClick={requestDailyGamesOpen}
                title="Today’s games"
                showEyebrow={false}
                description={canOpenDailyGames ? "Your daily deal-spotting games" : "Preparing today’s games…"}
                buttonLabel={canOpenDailyGames ? "Play" : "Loading"}
                hideIcon
                disabled={!canOpenDailyGames}
                notificationLabel={canOpenDailyGames ? "New daily game available" : undefined}
              />
            </section>
          )}
          {/* Tab track background changed from `bg-stone-100` (grey) to
              `bg-white` (2026-08-14, Jay: "make the non active state for
              tabs white, not grey") -- this track has no background of its
              own separate from its inactive segments (they're plain,
              unstyled `text-*` buttons with no fill), so the grey Jay was
              pointing at was this container's own fill showing through
              behind them. Same change made to both of `FullScreenSearch.tsx`'s
              own tab tracks (Popular/Results "Dodgy" · "All specials"),
              which use this exact same pattern -- all three read as one
              consistent "tabs" control app-wide, not just this one. Added
              `border border-stone-200` here that the grey version never
              needed -- a plain white track sitting directly on this page's
              own `bg-stone-50` base fill (2026-08-14 session, earlier
              today) read nearly invisible without one; a judgment call,
              worth a visual check.

              Active-tab fill animated 2026-08-20, per Jay: "use the same
              effect for when switching tabs in all tab components" --
              `BottomNav.tsx`'s own selection pop-in (that file's own doc
              comment has the full reasoning) applied here verbatim, same
              approach for the same reason: this track's active fill was a
              plain `bg-stone-900` class flip with no scale value for
              Motion to interpolate, so the fill moved into its own
              `motion.span` (`absolute inset-0`, `zIndex: -1` so it paints
              behind the button's own label text despite being
              `position: absolute`), mounted/unmounted via `AnimatePresence`
              keyed on `homeTab === tab`, `initial={{ scale: 0.5, opacity:
              0 }}` -> `animate={{ scale: 1, opacity: 1 }}` on a spring
              (`stiffness: 500, damping: 30`), symmetric `exit`. Each
              `<button>` picked up `relative` (stacking context for the
              fill) and dropped `bg-stone-900`/`shadow-xs` from its own
              conditional class -- those moved onto the fill span -- but
              kept `text-white` vs. `text-stone-600 hover:text-stone-900`
              as a plain CSS color transition, same reasoning as
              `BottomNav.tsx`: a color interpolation on an element that
              stays mounted the whole time is exactly what CSS transitions
              already handle well, no need to route it through Motion too.

              BUG FIX 2026-08-20 (cont.), per Jay: "The tabs should animate
              the black fill into view, currently the selected tab is
              white, and cant be seen" -- the fill above was invisible.
              Root cause: `relative` alone is `position: relative` +
              `z-index: auto`, which does NOT establish a CSS stacking
              context, so the `zIndex: -1` fill resolved its paint order
              against the nearest ancestor that DOES -- here, since every
              wrapper between this button and the page root is `position:
              static` (no positioning utility applied), that's the
              document's own root stacking context. The fill escaped past
              this track's own opaque `bg-white` wrapper div (`className`
              two lines below) and painted behind it, same failure mode as
              `AuthSheet.tsx`. Confirmed with an offline Playwright pixel
              sample on the equivalent markup: unfixed sampled white,
              `z-0` added alongside `relative` sampled exactly
              `bg-stone-900`'s rgb. Fix: `z-0` on the button, giving it its
              own local stacking context so the fill resolves against it
              instead of escaping -- same fix applied to `AuthSheet.tsx`,
              `FullScreenSearch.tsx` (x2). `BottomNav.tsx`'s matching pill
              was checked too and does NOT exhibit this bug -- its `<span>`
              wrapper has no opaque background between it and `<nav>`
              (itself `position: fixed` + `z-40`, a real stacking context
              close by), so the escaped fill still paints above nav's own
              (translucent) background with nothing opaque in front of it;
              verified with the same pixel-sample method before leaving it
              unchanged. */}
          {/* Border dropped 2026-08-21, per Jay: "Update the pills and tabs
              to have no border lines, and short tight drop shadows instead."
              `shadow-sm` added in its place -- same swap applied to every
              other tab track in this app (`AuthSheet.tsx`,
              `FullScreenSearch.tsx` x2) and to the pill components
              (`FilterPill.tsx`, `StorePill.tsx`), the `Sort` trigger button
              below, and `FullScreenSearch.tsx`'s Categories/Sort triggers +
              category chips -- one consistent "flat, shadow-grounded"
              language app-wide instead of border outlines. */}
          {dealFilter === "all" && (
            <>
              {checkDealsBeltOrder.map((belt) => {
                if (belt === "did-you-know") {
                  if (didYouKnowCards.length === 0) {
                    return isDidYouKnowPending
                      ? (
                        <motion.div key={belt} layout="position" transition={beltOrderLayoutTransition} className="min-w-0">
                          <DidYouKnowCarouselSkeleton />
                        </motion.div>
                      )
                      : null;
                  }
                  return (
                    <motion.div key={belt} layout="position" transition={beltOrderLayoutTransition} className="min-w-0">
                      <DidYouKnowCarousel
                        cards={didYouKnowCards}
                        publicationKey={cataloguePublicationKey}
                        publicationComplete={cataloguePublicationComplete}
                        storageScope={didYouKnowStorageScope}
                        launchSeed={didYouKnowLaunchSeed}
                        onBrowse={handleDidYouKnowBrowse}
                      />
                    </motion.div>
                  );
                }
                if (belt === "for-you") {
                  if (preferredCategories.length === 0) return null;
                  return (
                    <motion.div key={belt} layout="position" transition={beltOrderLayoutTransition} className="min-w-0">
                      <ForYouCategoryRail
                        categories={preferredCategories}
                        counts={savedCategoryCounts}
                        unreadCategories={unreadForYouCategories}
                        onOpenCategory={handleForYouCategoryOpen}
                        onEditCategories={handleOpenCategoryInterestsSheet}
                      />
                    </motion.div>
                  );
                }
                return (
                  <motion.section
                    key={belt}
                    layout="position"
                    transition={beltOrderLayoutTransition}
                    className="flex flex-col gap-3"
                  >
                    <MemoizedCheckDealsToolbar
                      dealFilter="all"
                      surfaceClassName="bg-stone-100"
                      newDealsCount={newDealsCount}
                      newForYouFilterActive={newForYouFilterActive}
                      onToggleNewForYouFilter={handleToggleNewForYouFilter}
                      availableStoreKeys={availableStoreKeys}
                      selectedStores={selectedStores}
                      onToggleStore={toggleStore}
                      topDealsCategories={topDealsCategories}
                      onTopDealsCategoriesChange={setTopDealsCategories}
                      topDealsAvailableCategories={topDealsAvailableCategories}
                      topDealsCategoryCounts={topDealsCategoryCounts}
                      dealCategoryFilter={dealCategoryFilter}
                      onDealCategoryFilterChange={setDealCategoryFilter}
                      availableCategories={availableCategories}
                      categoryCounts={categoryCounts}
                      onDealFilterChange={handleDealFilterChange}
                      dealSortBy={dealSortBy}
                      onDealSortChange={handleDealSortChange}
                      toolbarVisible={toolbarVisible}
                      toolbarHeaderHidden={toolbarHeaderHidden}
                    />
                    <DealSnapshotRail
                      kind="savings"
                      deals={topSavingsDeals}
                      selectedCategories={topDealsCategories}
                      refreshKey={selectedStores.join(",")}
                      showingNewOnly={newForYouFilterActive}
                      compactTopSpacing
                      updatedText={updatedText}
                      latestPublishedAt={newForYouFilterActive
                        ? snapshotDealGroups.railLatestPublishedAt.newSavings
                        : snapshotDealGroups.railLatestPublishedAt.savings}
                      onSeeAll={handleTopSavingsSeeAll}
                      onSeeMore={handleTopSavingsSeeMore}
                    />
                    <DealSnapshotRail
                      kind="dodgy"
                      deals={worstDodgyDeals}
                      selectedCategories={topDealsCategories}
                      refreshKey={selectedStores.join(",")}
                      showingNewOnly={newForYouFilterActive}
                      updatedText={updatedText}
                      latestPublishedAt={newForYouFilterActive
                        ? snapshotDealGroups.railLatestPublishedAt.newDodgy
                        : snapshotDealGroups.railLatestPublishedAt.dodgy}
                      onSeeAll={handleDodgyDealsSeeAll}
                      onSeeMore={handleDodgyDealsSeeAll}
                    />
                  </motion.section>
                );
              })}
              <BrandRail brands={topRealSaverBrands} onSelectBrand={handleBrandSelect} />
              <RealSaverCategoryRail
                categories={categoryDiscoveryItems}
                title="Top saver categories"
                description="Categories with the most genuine specials"
                onOpenCategory={handleRealSaverCategoryOpen}
              />
              <PersonalDealRail
                id="previously-checked-rail"
                title="Deals you might have missed"
                description="Deals you checked before whose price or assessment has changed."
                deals={visiblePreviouslyCheckedDeals}
                tone="history"
                onDismiss={handleOpenWorthAnotherLookSheet}
              />
              <CheckDealsVerdictSummary
                realSavers={dealVerdictSummary.realSavers}
                dodgyDeals={dealVerdictSummary.dodgyDeals}
                onOpenFilter={handleDealVerdictSelect}
              />
              <div className="dd-home-section px-5">
                <button
                  type="button"
                  onClick={() => openSearchForFilter("all", { focus: false })}
                  className="dd-btn dd-btn-outline-muted min-h-12 w-full cursor-pointer text-center"
                >
                  See all deals
                </button>
              </div>
            </>
          )}
          {dealFilter !== "all" && (
            <TrendingSection
              deals={filteredDeals}
              filter={dealFilter}
              sortBy={dealSortBy}
              categoryFilter={dealCategoryFilter}
              revealPersistenceKey={`check-deals:${selectedStores.join(",")}:${dealFilter}:${dealSortBy}:${dealCategoryFilter.join(",")}`}
            />
          )}
        </>
      )}
      {!isSearchActive && !authLoading && (!user || isAnonymousSession) && (
        <div className="dd-home-section px-4">
          <LoggedOutAccountCard onClick={() => openAuthSheet()} showNotificationDot={false} bordered showChevron />
        </div>
      )}
      </main>
      </div>
      <DismissWorthAnotherLookSheet
        open={isWorthAnotherLookSheetOpen}
        onClose={() => setIsWorthAnotherLookSheetOpen(false)}
        onRemove={dismissWorthAnotherLook}
      />
      <CheckDealsBeltOrderSheet
        open={isBeltOrderSheetOpen}
        order={checkDealsBeltOrder}
        onChange={handleBeltOrderChange}
        onClose={closeBeltOrderSheet}
      />
      <CategoryInterestsSheet
        key={`category-interests-${preferredCategories.join("\u0000")}`}
        open={isCategoryInterestsSheetOpen}
        mode="onboarding"
        initialCategories={preferredCategories}
        isSaving={isSavingCategoryInterests}
        error={categoryInterestsError}
        onSave={(categories) => void saveCategoryInterests(categories)}
        onClose={() => void dismissCategoryInterests()}
      />
    </>
  );
}

/** Keep the Check Deals structure visible while the full search catalogue is prepared. */
function HomeCatalogueSkeleton() {
  return (
    <div className="dd-home-section space-y-5 px-5" role="status" aria-busy="true" aria-label="Loading today’s deals">
      <div className="rounded-3xl border-2 border-stone-200 bg-white p-5" aria-hidden="true">
        <div className="flex items-center justify-between gap-3">
          <div className="dd-skeleton-shimmer h-6 w-48 rounded" />
          <div className="dd-skeleton-shimmer h-6 w-14 rounded-full" />
        </div>
        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="dd-skeleton-shimmer h-12 rounded" />
          <div className="dd-skeleton-shimmer h-12 rounded" />
          <div className="dd-skeleton-shimmer h-12 rounded" />
        </div>
      </div>
      <div className="space-y-3" aria-hidden="true">
        <div className="dd-skeleton-shimmer h-6 w-28 rounded" />
        <div className="hide-scrollbar -mx-5 flex gap-2 overflow-hidden px-5">
          <div className="dd-skeleton-shimmer h-10 w-40 shrink-0 rounded-full" />
          <div className="dd-skeleton-shimmer h-10 w-32 shrink-0 rounded-full" />
          <div className="dd-skeleton-shimmer h-10 w-28 shrink-0 rounded-full" />
        </div>
      </div>
      <div className="hide-scrollbar -mx-5 flex gap-2 overflow-hidden px-5" aria-hidden="true">
        <div className="dd-skeleton-shimmer h-10 w-24 shrink-0 rounded-full" />
        <div className="dd-skeleton-shimmer h-10 w-24 shrink-0 rounded-full" />
        <div className="dd-skeleton-shimmer h-10 w-20 shrink-0 rounded-full" />
      </div>
      <section className="dd-home-section space-y-3" aria-hidden="true">
        <div className="dd-skeleton-shimmer h-6 w-40 rounded" />
        <div className="flex gap-3 overflow-hidden">
          {[0, 1].map((index) => (
            <div key={index} className="w-[76%] shrink-0 rounded-2xl bg-white p-4 shadow-sm">
              <div className="dd-skeleton-shimmer h-24 rounded-xl" />
              <div className="dd-skeleton-shimmer mt-4 h-4 w-3/4 rounded" />
              <div className="dd-skeleton-shimmer mt-2 h-3 w-1/2 rounded" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

const SORT_OPTIONS = CHECK_DEALS_SORT_OPTIONS;

// Trending uses the shared Check Deals options; My List reuses the same list
// below so the price-aware sorting language stays consistent across rails.
const TRENDING_SORT_OPTIONS = CHECK_DEALS_SORT_OPTIONS;

function TrendingSection({
  deals,
  filter,
  sortBy,
  categoryFilter,
  revealPersistenceKey,
}: {
  deals: FlatDeal[];
  filter: DealFilter;
  sortBy: DealSortBy;
  categoryFilter: string[];
  revealPersistenceKey: string;
}) {
  const { isGridLayout } = useCardLayout();
  const noResultsIllustration = (
    <MascotImage
      src="/empty-results-mascot.webp"
      darkSrc="/empty-results-mascot-dark.webp"
      alt="Dodgy Deal mascot looking into an empty shopping basket"
      width={256}
      height={202}
      sizes="128px"
      unoptimized
      className="mascot-wave h-auto w-full max-w-[8rem]"
    />
  );
  const sorted = useMemo(() => sortDeals(deals, sortBy), [deals, sortBy]);
  const sectionCopy =
    filter === "dodgy"
      ? {
          empty: "No Dodgy Deals or review signals found right now.",
          categoryEmpty: "No Dodgy Deals or review signals in this category right now.",
        }
      : filter === "real"
        ? {
            empty: "No real deals found right now.",
            categoryEmpty: "No real deals in this category right now.",
          }
        : {
            empty: "No deals found right now.",
            categoryEmpty: "No deals in this category right now.",
          };
  // Infinite-scroll reveal replaced the old "Show all N deals" button,
  // 2026-08-21 -- see useInfiniteReveal.ts's own doc comment for why
  // scroll-triggered reveal is free here (the whole `deals` array is
  // already in memory, this is a pure re-slice) and why INFINITE_REVEAL_
  // MAX_ITEMS exists (Home's unfiltered trending pool measured 4,596 real
  // rows live -- rendering all of them at once is a real client perf risk,
  // not an egress one). `resetKey: sorted` restarts the reveal at the top
  // whenever the deal list or sort order actually changes -- this already
  // covers the new category filter too, since `deals` itself changes
  // reference whenever `trendingCategoryFilter` changes (see the
  // `trendingDeals` memo in HomePage), no extra wiring needed here.
  const { visibleCount, sentinelRef, isCapped } = useInfiniteReveal({
    totalCount: sorted.length,
    chunkSize: TRENDING_PAGE_SIZE,
    maxItems: INFINITE_REVEAL_MAX_ITEMS,
    resetKey: sorted,
    persistenceKey: revealPersistenceKey,
  });
  const visible = useMemo(
    () => sorted.slice(0, visibleCount).map(({ product, deal }) => ({
      product,
      deal,
      relatedStores: alsoSpecialStores(product, deal.store),
    })),
    [sorted, visibleCount],
  );
  return (
    <section className="dd-home-section flex flex-col gap-4 px-5">
      <DealFilterSummary filter={filter} />
      {deals.length === 0 && categoryFilter.length === 0 ? (
        <EmptyState illustration={noResultsIllustration}>{sectionCopy.empty}</EmptyState>
      ) : (
        <>
          <div className="flex items-center justify-center gap-2 text-center">
            <span className="dd-type-meta dd-type-meta-strong text-stone-500">
              {sorted.length} {sorted.length === 1 ? "item" : "items"}
            </span>
          </div>
          {sorted.length === 0 ? (
            <EmptyState illustration={noResultsIllustration}>{sectionCopy.categoryEmpty}</EmptyState>
          ) : (
            <>
              <div className={`grid gap-4 ${isGridLayout ? "grid-cols-2" : "grid-cols-1"}`}>
                {visible.map(({ product, deal, relatedStores }, index) => (
                  <ProductListCard
                    key={`${product.id}-${deal.store}`}
                    product={product}
                    deal={deal}
                    imageLoading={index < 2 ? "eager" : "lazy"}
                    alsoSpecialStores={relatedStores}
                    dataOnboarding={index === 0 ? "deal-card" : undefined}
                  />
                ))}
              </div>
              {/* Sentinel -- invisible, just gives the IntersectionObserver
                  something to watch. Only rendered while there's actually more
                  to reveal; once `visibleCount` catches up to `sorted.length`
                  (or hits the cap) this unmounts and the observer naturally
                  stops firing, matching the old button's own
                  `sorted.length > TRENDING_PAGE_SIZE` gate. */}
              {visibleCount < sorted.length && !isCapped && (
                <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
              )}
              {isCapped && (
                <p className="py-2 text-center dd-type-secondary text-stone-500">
                  Showing top {INFINITE_REVEAL_MAX_ITEMS} of {sorted.length} — narrow with a store filter or search to see more.
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function MyListSection({
  authLoading,
  signedIn,
  loading,
  error,
  onRetry,
  deals,
  sortBy,
  onSortByChange,
}: {
  authLoading: boolean;
  signedIn: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  deals: FlatDeal[];
  sortBy: SortBy;
  onSortByChange: (value: SortBy) => void;
}) {
  const { isGridLayout } = useCardLayout();
  const sorted = useMemo(() => sortDeals(deals, sortBy), [deals, sortBy]);
  const cards = useMemo(
    () => {
      if (authLoading || !signedIn || loading || error) return [];
      return sorted.map(({ product, deal }) => ({
        product,
        deal,
        relatedStores: alsoSpecialStores(product, deal.store),
      }));
    },
    [authLoading, error, loading, signedIn, sorted],
  );
  const { openAuthSheet } = useAuthActions();

  if (authLoading) return <LoadingMascot loading />;

  if (!signedIn) {
    return (
      <div className="mx-5 flex flex-col items-center gap-3 rounded-3xl bg-white py-10 text-center">
        <MascotImage
          src="/lists-login.webp"
          darkSrc="/lists-login-dark.webp"
          alt="A checked shopping list"
          width={288}
          height={306}
          sizes="144px"
          preload
          unoptimized
          className="mascot-wave h-auto w-full max-w-[9rem]"
        />
        {/* `max-w-xs` (320px) dropped and `px-4` (16px) -> `px-5` (20px),
            2026-08-21, per Jay's ask on this exact copy: "Increase the
            width of the copy text box, maybe we can fit it all on one
            line (allow 20px padding left and right)." `max-w-xs` was the
            reason this line wrapped at all -- it capped the text well
            inside this card's own available width (the card itself is
            only bounded by the page's `mx-5` margins); removing it lets
            the paragraph use that full width instead, minus the 20px of
            padding on each side Jay asked for specifically, rather than
            an arbitrary new max-width guess. */}
        <p className="px-5 text-sm font-bold text-stone-700">
          You need to create an account or log in to use My List
        </p>
        {/* Brand Guide v1.0 "06 — UI KIT / BUTTONS" primary pill
            (2026-08-13 UI tidy-up). Opens the auth sheet directly now
            (2026-08-20, per Jay: "The my list tab's (not logged in) login
            create account button links to my list - it should just
            trigger the login/account bottom sheet") -- was a `<Link
            href="/lists">`, which navigated away from Home to the Lists
            page (itself just showing the SAME "log in or create an
            account" prompt over again, now via its own `openAuthSheet`
            call, see lists/page.tsx) rather than opening the sheet in
            place. `openAuthSheet` comes straight from `useAuth()`, same
            source every other "Log in" entry point in this app already
            uses (`lists/page.tsx`, `AddToListButton.tsx`, `/me`,
            `/history`, `/account`).

            Label "Log in or create an account" -> "Log in or create
            account" (dropped "an"), 2026-08-21, per Jay: "Update the
            button to say 'Log in or create account'." Scoped to just this
            button's own copy -- the near-identical prompt paragraph above
            it, and the matching buttons on `/lists` and `/history` (still
            "...an account"), weren't named in this ask and are left as
            they were; flagged rather than silently made consistent, since
            "an account" vs "account" reads as a real wording choice, not
            an obvious typo to fix everywhere on sight. */}
        <button
          type="button"
          onClick={() => openAuthSheet("Log in to see specials in your lists.")}
          className="dd-btn dd-btn-primary cursor-pointer"
        >
          Log in or create account
        </button>
      </div>
    );
  }

  if (loading) return <LoadingMascot loading />;
  if (error) return <ErrorState message="Couldn't check your lists." detail={error} onRetry={onRetry} />;

  return (
    <section className="dd-home-section flex flex-col gap-4 px-5">
      {sorted.length > 0 && (
        <div className="space-y-1 pb-1 text-center">
          <h3 className="dd-type-section text-stone-900">Current specials in your lists</h3>
          <p className="dd-type-secondary text-stone-500">Items from your lists currently on special.</p>
        </div>
      )}
      {sorted.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl bg-white px-4 py-10 text-center">
          <p className="max-w-xs text-sm text-stone-500">Nothing in your lists is currently on special.</p>
          <Link href="/lists" className="dd-btn dd-btn-primary cursor-pointer">
            Check My Lists
          </Link>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="dd-type-meta dd-type-meta-strong text-stone-500">
              {sorted.length} {sorted.length === 1 ? "item" : "items"}
            </span>
            <NativeSelectFilter
              value={sortBy}
              defaultValue={getDefaultDealSort("all")}
              onChange={onSortByChange}
              options={SORT_OPTIONS}
              ariaLabel="Sort list specials"
            />
          </div>
          <div className={`grid gap-4 ${isGridLayout ? "grid-cols-2" : "grid-cols-1"}`}>
            {cards.map(({ product, deal, relatedStores }) => (
              <ProductListCard
                key={`${product.id}-${deal.store}`}
                product={product}
                deal={deal}
                storeLinePrefix="Special at" // 2026-08-17, Jay: "change wording to just 'special at supermarket', remove the word 'on'"
                alsoSpecialStores={relatedStores}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
