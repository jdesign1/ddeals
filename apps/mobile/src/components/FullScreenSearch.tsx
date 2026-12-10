"use client";

import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, ArrowLeft, X } from "lucide-react";
import type { ProductCard as ProductCardData, CurrentDeal } from "@dodgey-deals/shared";
import {
  STORE_DISPLAY_FALLBACK,
  matchesAnySelectedStore,
  deriveAvailableStoreKeys,
  normalizeStoreKey,
  STORE_PILL_ORDER,
  groupCategory,
  CATEGORY_SECTIONS,
  productMatchesSearch,
  getProductSearchRelevance,
} from "@dodgey-deals/shared";
import ProductListCard from "@/components/ProductListCard";
import BrandSearchTile from "@/components/BrandSearchTile";
import CategorySearchTile from "@/components/CategorySearchTile";
import QuickCategoryPills from "@/components/QuickCategoryPills";
import LoadingMascot from "@/components/LoadingMascot";
import BackToTopButton from "@/components/BackToTopButton";
import ErrorState from "@/components/ErrorState";
import SupermarketPicker from "@/components/SupermarketPicker";
import FilterTrigger from "@/components/FilterTrigger";
import NativeSelectFilter from "@/components/NativeSelectFilter";
import DealFilterTabs from "@/components/DealFilterTabs";
import DealFilterSummary from "@/components/DealFilterSummary";
import {
  useSearchBrowse,
  useSearchCatalogue,
  useSearchInput,
  useSearchNavigation,
  useSearchOverlay,
} from "@/lib/search-context";
import { matchesDealFilter, type DealFilter } from "@/lib/deal-filters";
import {
  CHECK_DEALS_SORT_OPTIONS,
  getDealFilterForSort,
  getDealSortScore,
  getDefaultDealSort,
  type CheckDealsSortBy,
} from "@/lib/deal-sorting";
import { useCardLayout } from "@/lib/card-layout-context";
import { useNewSpecialsActions, useNewSpecialsData } from "@/lib/new-specials-context";
import { useInfiniteReveal, INFINITE_REVEAL_MAX_ITEMS } from "@/hooks/useInfiniteReveal";
import BottomSheetPortal from "@/components/BottomSheetPortal";
import { isNearScrollBottom } from "@/lib/scroll-events";
import { compareLatestSpecials, isNewSpecial } from "@/lib/special-freshness";
import { getNewSpecialDealKey } from "@/lib/new-specials";
import {
  brandMatchesProduct,
  buildBrandSummaries,
  findBrandByKey,
  findBrandSuggestion,
  type BrandSummary,
} from "@/lib/brand-browse";
import {
  buildCategoryBrowseSummary,
  findCategoryBrowseIntent,
  findCategoryBrowseSuggestion,
  getCategoryBrowseMatchStrength,
  productNameOrBrandHasToken,
  productMatchesCategoryBrowseIntent,
  type CategoryBrowseSummary,
} from "@/lib/category-browse";

function getSearchEmptyStateTitle(filter: DealFilter) {
  if (filter === "dodgy") return "No Dodgy Deals found right now";
  if (filter === "real") return "No Real Savers found right now";
  return "No deals found right now";
}

const SEARCH_EMPTY_STATE_HELP = "Try widening your filters above to see more deals.";

/**
 * Full-screen search overlay — ported from Prototype/index.html's
 * `SearchTab`, specifically its `isSearchActive` render branch (lines
 * ~2416-2871: the persistent full-screen bar, an empty-query quick-category
 * landing for direct search entry, the explicitly requested pre-query browse
 * view with its own store/category/sort controls, and the post-3-character
 * "Results for '...'" list with the same controls). Opens as soon as the search bar (or
 * the global search icon in AppHeader) is focused/tapped on ANY screen, not
 * just Home — see `lib/search-context.tsx`.
 *
 * Mounted exactly once, globally, in `layout.tsx` via
 * `components/GlobalOverlays.tsx` (2026-08-09) — reads its state from the
 * focused search contexts (catalogue, browse, input, navigation, and
 * overlay-transition slices) instead of taking props, matching how `AppHeader`
 * already reaches into `useAuth()`/`useHeaderOverride()` directly rather
 * than being prop-driven from `layout.tsx`. An earlier version of this
 * file was mounted only inside Home's own `page.tsx` and took all of this
 * as props — moved globally, per Jay's ask, so the overlay is reachable
 * from `/specials`, `/lists`, `/me`, not just `/`.
 *
 * Not conditionally instantiated (stays mounted even while closed, like
 * `ScannerModal.tsx`), so `selectedStores`/`sortBy`/tab/category state
 * persists across open-close cycles the same way it does in the prototype
 * — there, `SearchTab` itself never unmounts (the "active" view is just a
 * JSX branch), so this mirrors that by keeping the component alive and
 * only animating the overlay's opacity via `isActive`.
 *
 * Deliberate differences from the prototype, flagged rather than silently
 * dropped:
 *  - No debounced query (the prototype's 150ms debounce exists because it
 *    re-scans a ~12.7k-item live catalogue on every keystroke; this app's
 *    search runs over the same already-loaded, specials-only `products`
 *    array, typically a few hundred to low thousands of rows, cheap enough
 *    to filter synchronously).
 *  - Search matching now comes from `packages/shared/src/product-search.ts`:
 *    query tokens are matched across brand/name/category, with prefix and
 *    bounded typo tolerance. This fixes metadata-split queries such as
 *    "Anchor Protein" and keeps mobile/browser search behavior in one place.
 *  - No branch personalisation (`usePersonalised`/`selectedBranches`) --
 *    same simplification page.tsx's own doc comment already established;
 *    store labels come from `STORE_DISPLAY_FALLBACK` directly.
 *  - Store filter pills are derived from the live `products` prop via
 *    `deriveAvailableStoreKeys` (only shows stores that actually have
 *    current specials, including SuperValue if it ever does) rather than
 *    the prototype's hardcoded 4-store list. Both pill rows (pre- and
 *    post-3-character) now render via the shared `StorePill` component
 *    (2026-08-09, per Jay's explicit ask for "the same component pills as
 *    on home page") -- the prototype actually styles its two rows
 *    differently (per-store brand color pre-3-char vs. flat black +
 *    uppercase + a selected-dot indicator post-3-char, Prototype/
 *    index.html:2497-2511 vs. 2689-2694), but this intentionally unifies
 *    both to Home's own look instead, superseding that prototype asymmetry
 *    on Jay's direct instruction rather than by accident.
 *  - The full-screen bar had a trailing scan-barcode button (`openScanner`)
 *    from 2026-08-09 to 2026-08-14, a deliberate override of the prototype
 *    (whose own comment reasoned the scan button "only makes sense on the
 *    home bar") -- removed again 2026-08-14, per Jay's "remove the scan
 *    barcode icon from all search bars - we can't do this right now",
 *    same ask/same day as the matching removals in `SearchBar.tsx` and the
 *    deal-assessment page's own search-prompt replica. The bar now ends at
 *    the clear control (when there's a query) same as before that
 *    2026-08-09 addition. `openScanner`/`ScannerModal` are still real,
 *    working code -- this app's search UI just has no trigger left
 *    anywhere that reaches them now. That clear control itself swapped
 *    from a text "Clear" button to a plain X icon later the same day (Jay:
 *    "When typing in the search bar, add an X icon to clear, remove the
 *    words 'clear'") -- same ask, same change, as `SearchBar.tsx`'s own
 *    clear button; `X` was already imported here for the category/sort
 *    sheets' own close buttons, so no new import needed.
 *  - Both the browse list and the post-3-character results list use the same
 *    two sort choices as Check Deals: lowest to highest price and latest
 *    specials. Typed results still use search relevance as the primary
 *    ordering, with the selected sort used as the tie-breaker.
 *  - The post-3-character results section's Categories/Sort controls sit
 *    directly above the results grid (2026-08-09, per Jay's ask to match
 *    "the home page" -- see TrendingSection/MyListSection in page.tsx,
 *    both put their own count+Sort row immediately above their grid), not
 *    up near the tabs the way the prototype places them
 *    (Prototype/index.html:2642-2665, well above the store-pill row). The
 *    "Filter by Supermarket:" label the prototype prints above its pill
 *    row is also dropped entirely, per the same ask.
 *  - Product cards reuse this app's real `ProductListCard` (already the
 *    ported version of the prototype's shared `ProductCard`, per its own
 *    doc comment) instead of re-porting a second copy here.
 *
 * Three more changes 2026-08-20, same session as the `priceFilter`
 * default fix above:
 *  - Active-input row's leading `Search` icon swapped for the `/logo.svg`
 *    mascot mark, per Jay: "In the active search bar state, replace the
 *    search icon with the dodgy man icon" -- see that block's own comment,
 *    just above the input row further down this file.
 *  - Full-screen search defaults to "Latest specials", matching Check Deals,
 *    for both the browse list and typed results. The selected sort is reset
 *    when a fresh search session or deal-filter change starts.
 *
 * 2026-08-21: `textMatched`/`getSearchRelevance` (below) are now synonym-
 * aware -- per Jay: "search terms like milk, egg, eggs, dairy, cheese etc
 * actually find popular items of that kind, not just items with the title
 * words." Most of those named terms already worked fine under the plain
 * substring match this file already had; "dairy" specifically didn't (see
 * `packages/shared/src/search-synonyms.ts`'s own doc comment for the full,
 * live-data-checked story -- it was returning dairy-FREE/plant-based
 * products instead of real dairy, the opposite of what was asked for). The
 * actual synonym dictionary and matching rules live in that shared module,
 * not here, so they're reusable and independently testable rather than
 * baked into this component.
 */

interface PopularEntry {
  product: ProductCardData;
  bestDeal: CurrentDeal;
}

interface SearchResultEntry {
  product: ProductCardData;
  matchingDeals: CurrentDeal[];
  bestDeal: CurrentDeal;
  relevance: number;
  categoryMatchStrength: number;
  latestStart: number;
  hasNewSpecial: boolean;
}

type PopularSortBy = CheckDealsSortBy;
type ResultsSortBy = CheckDealsSortBy | "relevance";
const RESULTS_SORT_OPTIONS = [
  { value: "relevance", label: "Best match" },
  ...CHECK_DEALS_SORT_OPTIONS,
];

// `CATEGORY_SECTIONS` promoted to `@dodgey-deals/shared` (`deal-detail.ts`)
// 2026-08-21 once Home's Trending tab needed the identical section list for
// its own new Categories filter -- see that file's own doc comment on the
// export. Imported above alongside `groupCategory`.

const POPULAR_PAGE_SIZE_SPECIALS = 6;
const POPULAR_PAGE_SIZE_DODGY = 24;
const SEARCH_RESULTS_PAGE_SIZE = 30;
const EMPTY_AVAILABLE_STORE_KEYS: string[] = [];
const EMPTY_SEARCH_CATEGORIES: string[] = [];
const EMPTY_CATEGORY_DEAL_COUNTS = new Map<string, number>();
const EMPTY_POPULAR_ENTRIES: PopularEntry[] = [];
const EMPTY_BRAND_SUMMARIES: BrandSummary[] = [];

// Scroll-direction toolbar show/hide tuning -- see `isToolbarVisible`'s own
// comment below for what these gate.
const TOOLBAR_SHOW_AT_TOP = 8; // px of scrollTop below which the toolbar always shows
const TOOLBAR_SCROLL_DELTA = 4; // px of scroll movement needed to register a direction
// Must match the `duration-300` Tailwind class on both toolbar wrappers
// below -- used to size the post-toggle scroll-event guard window, see
// `toolbarAnimationGuardRef`'s own comment.
const TOOLBAR_TRANSITION_MS = 300;

// `matchesAnySelectedStore` moved to packages/shared/src/data.ts, 2026-08-21
// (see that file's own doc comment on it) -- this file's own local copy is
// gone, imported from `@dodgey-deals/shared` instead now that Home's own
// store-pill row needed the identical logic and duplicating it a second
// time was the wrong call.
function applicableDealsFor(product: ProductCardData, selectedStores: string[], filter: DealFilter = "all"): CurrentDeal[] {
  const applicable: CurrentDeal[] = [];
  for (const deal of product.currentDeals) {
    if (!matchesAnySelectedStore(deal.store, selectedStores) || !matchesDealFilter(deal, filter)) continue;
    applicable.push(deal);
  }
  return applicable;
}

/** Narrows an existing search filter to the precise deals selected from the
 * launch digest. The normal search remains unchanged when no digest is open. */
function applicableDigestDeals(
  product: ProductCardData,
  selectedStores: string[],
  filter: DealFilter,
  dealKeys: Set<string> | null,
): CurrentDeal[] {
  const applicable: CurrentDeal[] = [];
  for (const deal of product.currentDeals) {
    if (!matchesAnySelectedStore(deal.store, selectedStores) || !matchesDealFilter(deal, filter)) continue;
    if (dealKeys && !dealKeys.has(getNewSpecialDealKey(product.id, deal.store))) continue;
    applicable.push(deal);
  }
  return applicable;
}

function cheapestDeal(deals: CurrentDeal[]): CurrentDeal {
  let lowest = deals[0]!;
  for (let index = 1; index < deals.length; index += 1) {
    const current = deals[index]!;
    if (current.price < lowest.price) lowest = current;
  }
  return lowest;
}

function cheapestApplicableDeal(
  product: ProductCardData,
  selectedStores: string[],
  filter: DealFilter,
): CurrentDeal | undefined {
  let lowest: CurrentDeal | undefined;
  for (const deal of product.currentDeals) {
    if (!matchesAnySelectedStore(deal.store, selectedStores) || !matchesDealFilter(deal, filter)) continue;
    if (!lowest || deal.price < lowest.price) lowest = deal;
  }
  return lowest;
}

function compareDealsForSort(a: CurrentDeal, b: CurrentDeal, sortBy: CheckDealsSortBy): number {
  if (sortBy === "price-asc") return a.price - b.price;
  if (sortBy === "biggest-saver" || sortBy === "worst-dodgy") {
    const scoreDifference = (getDealSortScore(b, sortBy) ?? Number.NEGATIVE_INFINITY)
      - (getDealSortScore(a, sortBy) ?? Number.NEGATIVE_INFINITY);
    if (scoreDifference !== 0) return scoreDifference;
  }
  return compareLatestSpecials(a, b);
}

function representativeDeal(deals: CurrentDeal[], sortBy: CheckDealsSortBy): CurrentDeal {
  let best = deals[0]!;
  for (let index = 1; index < deals.length; index += 1) {
    const candidate = deals[index]!;
    if (compareDealsForSort(candidate, best, sortBy) < 0) best = candidate;
  }
  return best;
}

/** Other applicable stores also on special right now, excluding `shownDeal`'s
 * own store -- ported from the results section's `alsoSpecialStores` calc. */
function alsoSpecialStoresForResults(
  matchingDeals: readonly CurrentDeal[],
  shownDeal: CurrentDeal,
): string[] {
  const filteredStores = new Set<string>();
  for (const deal of matchingDeals) {
    if (deal.isOnSpecial !== false && deal.store !== shownDeal.store) filteredStores.add(deal.store);
  }
  return [...filteredStores];
}

/** Same idea for the pre-3-character "Popular specials" list -- ported
 * verbatim, deliberately NOT filtered by the store selection (the prototype
 * doesn't filter it there either). */
function alsoSpecialStoresForPopular(product: ProductCardData, shownDeal: CurrentDeal, newDealKeys: Set<string> | null = null): string[] {
  const stores = new Set<string>();
  for (const deal of product.currentDeals) {
    if (
      deal.isOnSpecial === false
      || deal.store === shownDeal.store
      || (newDealKeys && !newDealKeys.has(getNewSpecialDealKey(product.id, deal.store)))
    ) continue;
    stores.add(deal.store);
  }
  return [...stores];
}

export default function FullScreenSearch() {
  const { products, loadingProducts: loading, error, retry } = useSearchCatalogue();
  const { selectedStores, toggleStore, dealFilter, setDealFilter } = useSearchBrowse();
  const { query, setQuery, isActive: isOpen } = useSearchInput();
  const { closeSearch, returnToSearch, resumeAfterDealBack } = useSearchNavigation();
  const {
    focusSearchOnOpen,
    pauseForDealNavigation,
    finishDealNavigation,
    preserveSearchStateOnOpen,
    clearNewSpecialsFilter,
    newSpecialsSearchMode,
    newSpecialsShowTab,
    newSpecialDealKeys,
    searchSortOverride,
    searchCategoryOverride,
    searchCategoryIntentOverride,
    searchBrandOverride,
    browseContextTitle,
    browseContextDescription,
    clearBrowseContext,
  } = useSearchOverlay();
  const { markReviewed } = useNewSpecialsActions();
  const { digest } = useNewSpecialsData();
  const { isGridLayout } = useCardLayout();
  const pathname = usePathname();

  // Keep the search surface over the selected card until the App Router has
  // actually mounted the deal route. Closing it from the card's pointer
  // handler exposes Check Deals underneath and makes the result appear to
  // disappear/reflow before navigation completes. On a Back navigation,
  // `preserveSearchStateOnOpen` keeps the surface hidden until the previous
  // route is back on screen.
  const isDealNavigationInFlight = pathname.startsWith("/deal/") && (returnToSearch !== null || preserveSearchStateOnOpen);
  const shouldRenderOverlay = isOpen && !isDealNavigationInFlight;

  useEffect(() => {
    if (pathname.startsWith("/deal/") && returnToSearch) {
      finishDealNavigation();
    }
  }, [finishDealNavigation, pathname, returnToSearch]);

  // Scroll position (2026-08-10, per Jay's ask to keep it across a
  // deal-page detour): the scrollable results container below unmounts
  // each time the overlay closes (`AnimatePresence` removing the
  // `motion.div`, see its own comment), which resets native `scrollTop` --
  // this component itself doesn't unmount, though (globally mounted, see
  // this file's own header comment), so a plain ref here survives that and
  // lets `restoreScrollOnOpen` below put it back. Tracked continuously via
  // `onScroll` rather than only captured at deal-navigation time, so it
  // behaves the same regardless of *why* the overlay closed.
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef(0);
  useLayoutEffect(() => {
    // `resumeAfterDealBack` opens search before `router.back()` swaps the
    // deal route away. Wait until the overlay is actually rendered; otherwise
    // this effect runs against a null scroll ref and misses the returned
    // search screen entirely.
    if (!shouldRenderOverlay) return;

    // On iOS, the overlay's scroll content can finish its first layout one
    // frame after the fixed container is mounted. Retry across two frames so
    // a deep result offset is not clamped against that initial layout.
    let secondFrame: number | null = null;
    const restore = () => {
      const element = scrollContainerRef.current;
      if (!element) return;
      const targetScrollTop = preserveSearchStateOnOpen ? lastScrollTopRef.current : 0;
      element.scrollTop = Math.min(targetScrollTop, Math.max(0, element.scrollHeight - element.clientHeight));
    };

    restore();
    const firstFrame = window.requestAnimationFrame(() => {
      restore();
      secondFrame = window.requestAnimationFrame(restore);
    });

    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
    };
  }, [shouldRenderOverlay, preserveSearchStateOnOpen, dealFilter]);

  // The top-nav control is a real input so iOS can open the keyboard directly
  // from the user's tap. Once the overlay is visible, move focus to its full
  // search field while the keyboard session is already active; relying only
  // on changing the `autoFocus` prop does not focus an already-mounted input.
  useLayoutEffect(() => {
    if (!shouldRenderOverlay || !focusSearchOnOpen) return;
    const input = fullSearchInputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [focusSearchOnOpen, shouldRenderOverlay]);

  // Toolbar (the tab track + StorePill row above each list) show/hide on
  // scroll (2026-08-17, per Jay: "on scroll up from a long list, display the
  // supermarket pills and the tabs, on downward scroll hide them") -- shown
  // at rest / near the top (`scrollTop <= TOOLBAR_SHOW_AT_TOP`) regardless of
  // direction so the toolbar doesn't flicker away on the tiny overscroll/
  // rubber-band jitter some mobile browsers report right at the top of a
  // list.
  //
  // `toolbarScrollAnchorRef` (peer review catch, 2026-08-17): comparing each
  // `onScroll` event's `scrollTop` only against the *previous* event's
  // `scrollTop` (i.e. reusing `lastScrollTopRef` below, which updates on
  // every single event) means a slow/gentle scroll firing many sub-`
  // TOOLBAR_SCROLL_DELTA`-px events in a row could never accumulate enough
  // delta between any two consecutive events to cross the deadzone, so the
  // toolbar would never hide/show outside of fast flicks. This ref instead
  // holds a fixed "anchor" `scrollTop` that only moves once a direction is
  // actually confirmed (or the list returns to the top) -- so a run of small
  // same-direction events keeps accumulating distance against the same
  // anchor until it crosses the threshold, not resetting every event.
  const toolbarScrollAnchorRef = useRef(0);
  const [isToolbarVisible, setIsToolbarVisible] = useState(true);

  // Flicker fix (2026-08-17, Jay: "the tabs and pills are flickering at
  // the cut off point") -- diagnosed as a feedback loop: the toolbar's
  // `grid-template-rows` collapse/expand changes the scroll container's
  // content height *above* the current viewport position (the toolbar sits
  // above whatever the user has scrolled down to), and browsers'
  // scroll-anchoring behaviour (on by default in Chromium/Firefox)
  // automatically adjusts `scrollTop` during that ~300ms transition to
  // keep the currently-visible content from visually jumping -- which
  // itself fires more native `scroll` events. Those synthetic events were
  // being read by the handler below just like real user scrolling: a
  // toolbar-hide shrinks content above the viewport -> anchoring nudges
  // `scrollTop` down to compensate -> read as "scrolled up" -> toolbar
  // shows again -> grows content above the viewport -> anchoring nudges
  // `scrollTop` up -> read as "scrolled down" -> hides again -> repeat,
  // visible as rapid flicker right at the point the threshold was first
  // crossed. `toolbarAnimationGuardRef` mutes the handler below for the
  // duration of our own transition (`TOOLBAR_TRANSITION_MS` + a small
  // buffer) every time it changes `isToolbarVisible`, so the
  // scroll-anchoring events that transition itself provokes can't
  // re-trigger another toggle before the animation has actually settled.
  // A ref, not state, since flipping it must never itself cause a
  // re-render/re-run of anything -- it's read and written entirely inside
  // the `onScroll` handler and a `setTimeout` callback.
  const toolbarAnimationGuardRef = useRef(false);
  const toolbarAnimationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A StorePill click can reflow the filtered list and emit a synthetic
  // scroll event. Keep the toolbar visible through that reflow so selecting a
  // supermarket does not immediately undo the user's scroll-up reveal.
  const toolbarStoreSelectionGuardRef = useRef(false);
  const toolbarStoreSelectionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setToolbarVisible = useCallback((visible: boolean) => {
    // No-op, guard untouched, if the toolbar is already in the requested
    // state (peer review catch, 2026-08-17) -- without this check, every
    // single `onScroll` event while sitting at/near the top of the list
    // (`scrollTop <= TOOLBAR_SHOW_AT_TOP` calls `setToolbarVisible(true)`
    // unconditionally, every event) kept re-arming a fresh 350ms guard
    // window even though nothing was actually changing/animating -- rapid
    // repeat events (rubber-band/momentum scrolling) could keep the guard
    // continuously re-armed well past its intended window, so a genuine
    // hide-toggle right after could get silently swallowed for up to
    // another 350ms, not because a real transition was in flight but
    // because of this stale re-arming.
    if (visible === isToolbarVisible) return;
    setIsToolbarVisible(visible);
    toolbarAnimationGuardRef.current = true;
    if (toolbarAnimationTimeoutRef.current) clearTimeout(toolbarAnimationTimeoutRef.current);
    toolbarAnimationTimeoutRef.current = setTimeout(() => {
      toolbarAnimationGuardRef.current = false;
    }, TOOLBAR_TRANSITION_MS + 50);
  }, [isToolbarVisible]);
  useEffect(() => {
    return () => {
      if (toolbarAnimationTimeoutRef.current) clearTimeout(toolbarAnimationTimeoutRef.current);
      if (toolbarStoreSelectionTimeoutRef.current) clearTimeout(toolbarStoreSelectionTimeoutRef.current);
    };
  }, []);

  // Seed both search views from the shared filter. The New Specials launch
  // modal can open this overlay already filtered to Real or Dodgy deals,
  // before the overlay has had a prior open/close cycle to reset its sort.
  const [resultsSortBy, setResultsSortBy] = useState<ResultsSortBy>("relevance");
  // The selected deal filter is shared with Check Deals through
  // SearchProvider, so switching screens keeps the same tab selected and
  // applies the same filter to both surfaces.
  const [resultsCategoryFilter, setResultsCategoryFilter] = useState<string[]>([]);

  // Match Check Deals' filter-specific default ordering when search opens.
  // Users can still choose a different sort from the sheet below.
  const [popularSortBy, setPopularSortBy] = useState<PopularSortBy>(() => getDefaultDealSort(dealFilter));
  const [popularCategoryFilter, setPopularCategoryFilter] = useState<string[]>([]);
  const [sessionNewSpecialDealKeys, setSessionNewSpecialDealKeys] = useState<string[] | null>(null);
  const [hasUserTypedInSession, setHasUserTypedInSession] = useState(false);
  const [activeBrandKey, setActiveBrandKey] = useState<string | null>(null);
  const [activeCategoryIntentId, setActiveCategoryIntentId] = useState<string | null>(null);
  const fullSearchInputRef = useRef<HTMLInputElement>(null);

  // Track the open transition for scroll restoration. The shared deal filter
  // deliberately is not reset here: it must survive full-screen search
  // open/close transitions and navigation back to Check Deals.
  const [lastSearchOpen, setLastSearchOpen] = useState(isOpen);
  if (isOpen !== lastSearchOpen) {
    setLastSearchOpen(isOpen);
    if (isOpen && !preserveSearchStateOnOpen) {
      setHasUserTypedInSession(false);
      const freshNewDealKeys = newSpecialsSearchMode === "keys"
        ? newSpecialDealKeys
        : null;
      setSessionNewSpecialDealKeys(freshNewDealKeys?.length ? [...freshNewDealKeys] : null);
      const initialSort = searchSortOverride ?? getDefaultDealSort(dealFilter);
      setPopularSortBy(initialSort);
      setResultsSortBy(searchSortOverride ?? "relevance");
      const initialCategoryFilter = searchCategoryOverride ? [searchCategoryOverride] : [];
      setPopularCategoryFilter(initialCategoryFilter);
      setResultsCategoryFilter(initialCategoryFilter);
      setActiveBrandKey(searchBrandOverride);
      setActiveCategoryIntentId(searchCategoryIntentOverride);
    } else if (!isOpen) {
      if (!returnToSearch) setHasUserTypedInSession(false);
      setSessionNewSpecialDealKeys(null);
      // A deal-card navigation temporarily hides this overlay before the
      // router lands on the deal page. Keep the brand scope for the matching
      // Back action; a normal close clears `returnToSearch` and resets it.
      if (!returnToSearch) {
        setActiveBrandKey(null);
        setActiveCategoryIntentId(null);
      }
    }
  }

  const handleDealFilterChange = (filter: DealFilter) => {
    if (filter !== dealFilter) clearBrowseContext();
    setDealFilter(filter);
    setPopularSortBy(getDefaultDealSort(filter));
    setResultsSortBy("relevance");
  };

  const resetSearchScrollForCategoryChange = useCallback(() => {
    const element = scrollContainerRef.current;
    if (element) {
      element.scrollTop = 0;
      element.scrollTo({ top: 0, behavior: "auto" });
    }
    lastScrollTopRef.current = 0;
    toolbarScrollAnchorRef.current = 0;
    setToolbarVisible(true);
  }, [setToolbarVisible]);

  const updateCategoryFilter = (target: "popular" | "results", next: string[]) => {
    const current = target === "results" ? resultsCategoryFilter : popularCategoryFilter;
    const hasChanged = current.length !== next.length || current.some((category, index) => category !== next[index]);
    if (hasChanged) clearBrowseContext();
    if (target === "results") setResultsCategoryFilter(next);
    else setPopularCategoryFilter(next);
    resetSearchScrollForCategoryChange();
  };

  const handleSortChange = (sortBy: CheckDealsSortBy, setSortBy: (value: CheckDealsSortBy) => void) => {
    setSortBy(sortBy);
    const linkedFilter = getDealFilterForSort(sortBy);
    if (linkedFilter) {
      if (linkedFilter !== dealFilter) clearBrowseContext();
      setDealFilter(linkedFilter);
    }
  };

  const handleResultsSortChange = (sortBy: ResultsSortBy) => {
    setResultsSortBy(sortBy);
    if (sortBy === "relevance") return;
    const linkedFilter = getDealFilterForSort(sortBy);
    if (linkedFilter) {
      if (linkedFilter !== dealFilter) clearBrowseContext();
      setDealFilter(linkedFilter);
    }
  };

  const [categorySheetTarget, setCategorySheetTarget] = useState<"popular" | "results" | null>(null);
  const activeCategoryFilter = categorySheetTarget === "results" ? resultsCategoryFilter : popularCategoryFilter;
  const activeCategoryTarget = categorySheetTarget === "results" ? "results" : "popular";
  const toggleActiveCategory = (cat: string) => {
    const next = activeCategoryFilter.includes(cat)
      ? activeCategoryFilter.filter((currentCategory) => currentCategory !== cat)
      : [...activeCategoryFilter, cat];
    updateCategoryFilter(activeCategoryTarget, next);
  };

  const trimmedQuery = query.trim();
  // Keep the input controlled by the immediate query, but let React schedule
  // the catalogue-wide matching/ranking pass at lower priority. This keeps
  // the iOS keyboard and text field responsive when the live catalogue is
  // large, while the result heading/list/empty state all move together on the
  // same deferred query snapshot.
  const deferredTrimmedQuery = useDeferredValue(trimmedQuery);
  const [searchNow] = useState(() => Date.now());

  // Brand discovery is only visible for a typed query or an active brand
  // scope. Avoid building the full brand index on every overlay open while
  // the user is still at the empty-query/popular view.
  const shouldBuildBrandSummaries = shouldRenderOverlay
    && (activeBrandKey !== null || deferredTrimmedQuery.length >= 3);
  const searchBrandSummaries = useMemo(() => {
    if (!shouldBuildBrandSummaries) return EMPTY_BRAND_SUMMARIES;
    return buildBrandSummaries(products, selectedStores);
  }, [products, selectedStores, shouldBuildBrandSummaries]);
  const activeBrandSummary = useMemo(
    () => findBrandByKey(searchBrandSummaries, activeBrandKey),
    [activeBrandKey, searchBrandSummaries],
  );
  const brandSuggestion = useMemo(
    () => activeBrandKey || deferredTrimmedQuery.length < 3
      ? null
      : findBrandSuggestion(deferredTrimmedQuery, searchBrandSummaries),
    [activeBrandKey, deferredTrimmedQuery, searchBrandSummaries],
  );
  const activeCategoryIntent = findCategoryBrowseIntent(activeCategoryIntentId);
  const categoryBrowseSuggestion = useMemo<CategoryBrowseSummary | null>(() => {
    if (!shouldBuildBrandSummaries || activeCategoryIntentId || brandSuggestion || deferredTrimmedQuery.length < 3) return null;
    const intent = findCategoryBrowseSuggestion(deferredTrimmedQuery);
    return intent ? buildCategoryBrowseSummary(products, intent, selectedStores) : null;
  }, [activeCategoryIntentId, brandSuggestion, deferredTrimmedQuery, products, selectedStores, shouldBuildBrandSummaries]);

  // The old dedicated "reset show-all expansion" effect that used to live
  // here (keyed on this exact same dep list: trimmedQuery, selectedStores,
  // resultsSortBy, priceFilter, resultsCategoryFilter) is gone, 2026-08-21 --
  // this bug is exactly why: it called `setIsSearchResultsExpanded`, a
  // setter removed when useInfiniteReveal.ts replaced that state, and this
  // effect was missed at the time (a case-sensitive grep for leftover
  // `isSearchResultsExpanded` references doesn't match `setIsSearchResults
  // Expanded` -- capital I after "set" -- see project.md's 2026-08-21
  // (cont. 6) entry). Not just deleted-and-left-broken: no replacement
  // needed either, because `useInfiniteReveal`'s own `resetKey:
  // sortedProducts` already resets the reveal whenever the result set
  // changes for any reason -- and `sortedProducts` is itself recomputed
  // from this EXACT same dep list (query/store/sort/price/category), so
  // this effect was fully subsumed, not just broken.

  // This overlay stays mounted globally so its input state survives route
  // changes. Avoid doing catalogue-wide derivation while it is hidden; the
  // first visible render will recompute these values from the current shared
  // catalogue without competing with Check Deals or background refreshes.
  // When the category sheet is open, build its category data and the
  // available supermarket pills from one catalogue pass. Keep the lighter
  // shared store-only path while the sheet is closed.
  const categoryDealFilter = dealFilter;
  const searchFilterData = useMemo(() => {
    if (!shouldRenderOverlay || categorySheetTarget === null) {
      return {
        availableStoreKeys: EMPTY_AVAILABLE_STORE_KEYS,
        homeCategories: EMPTY_SEARCH_CATEGORIES,
        categoryDealCounts: EMPTY_CATEGORY_DEAL_COUNTS,
      };
    }
    const presentStores = new Set<string>();
    const categories = new Set<string>();
    const categoryDealCounts = new Map<string, number>();
    for (const product of products) {
      let hasMatchingDeal = false;
      for (const deal of product.currentDeals) {
        presentStores.add(normalizeStoreKey(deal.store));
        if (!hasMatchingDeal && matchesAnySelectedStore(deal.store, selectedStores) && matchesDealFilter(deal, categoryDealFilter)) {
          hasMatchingDeal = true;
        }
      }
      const cat = groupCategory(product.category, product.name);
      if (!cat) continue;
      categories.add(cat);
      if (hasMatchingDeal) categoryDealCounts.set(cat, (categoryDealCounts.get(cat) ?? 0) + 1);
    }
    return {
      availableStoreKeys: STORE_PILL_ORDER.filter((key) => [...presentStores].some((store) => store.includes(key))),
      homeCategories: [...categories].sort(),
      categoryDealCounts,
    };
  }, [products, selectedStores, categoryDealFilter, shouldRenderOverlay, categorySheetTarget]);
  const availableStoreKeys = useMemo(
    () => {
      if (!shouldRenderOverlay) return EMPTY_AVAILABLE_STORE_KEYS;
      if (categorySheetTarget !== null) return searchFilterData.availableStoreKeys;
      return deriveAvailableStoreKeys(products);
    },
    [categorySheetTarget, products, searchFilterData.availableStoreKeys, shouldRenderOverlay],
  );
  const availableStores = useMemo(
    () => availableStoreKeys.map((key) => ({ id: key, label: STORE_DISPLAY_FALLBACK[key] || key })),
    [availableStoreKeys],
  );
  const { homeCategories, categoryDealCounts } = searchFilterData;

  const handleStoreToggle = useCallback((storeId: string) => {
    const currentScrollTop = scrollContainerRef.current?.scrollTop ?? lastScrollTopRef.current;
    toolbarScrollAnchorRef.current = currentScrollTop;
    lastScrollTopRef.current = currentScrollTop;
    toolbarStoreSelectionGuardRef.current = true;
    if (toolbarStoreSelectionTimeoutRef.current) clearTimeout(toolbarStoreSelectionTimeoutRef.current);
    toolbarStoreSelectionTimeoutRef.current = setTimeout(() => {
      toolbarStoreSelectionGuardRef.current = false;
      const latestScrollTop = scrollContainerRef.current?.scrollTop ?? lastScrollTopRef.current;
      toolbarScrollAnchorRef.current = latestScrollTop;
      lastScrollTopRef.current = latestScrollTop;
    }, TOOLBAR_TRANSITION_MS + 50);
    setToolbarVisible(true);

    const selectionWillChange = storeId !== "all"
      || selectedStores.length !== 1
      || selectedStores[0] !== "all";
    if (selectionWillChange) clearBrowseContext();
    toggleStore(storeId);
  }, [clearBrowseContext, selectedStores, setToolbarVisible, toggleStore]);

  const newSpecialDealKeySet = useMemo(
    () => (sessionNewSpecialDealKeys?.length ? new Set(sessionNewSpecialDealKeys) : null),
    [sessionNewSpecialDealKeys],
  );
  const hasExplicitBrowseScope = (!focusSearchOnOpen && !hasUserTypedInSession)
    || activeBrandKey !== null
    || activeCategoryIntent !== null
    || newSpecialDealKeySet !== null
    || popularCategoryFilter.length > 0;
  const shouldShowPopularBrowseResults = trimmedQuery.length === 0 && hasExplicitBrowseScope;
  const shouldShowQuickCategoryLanding = trimmedQuery.length === 0 && !shouldShowPopularBrowseResults;
  // Exact-key searches can also come from discovery cards. Only the explicit
  // New to you entry point should show unread labels/badges or mark the batch
  // reviewed; other exact scopes should behave like ordinary filtered search.
  const isNewToYouMode = newSpecialDealKeySet !== null && newSpecialsShowTab;
  const showNewToYouTab = isNewToYouMode;

  // Popular specials -- the same filtered, cheapest deal per product used by
  // Check Deals. Shown before a query only for explicit browse entries or an
  // active category/brand scope; direct search entry shows quick categories.
  const popularSpecials = useMemo<PopularEntry[]>(() => {
    if (!shouldRenderOverlay || !shouldShowPopularBrowseResults) return EMPTY_POPULAR_ENTRIES;
    const out: PopularEntry[] = [];
    for (const product of products) {
      if (activeCategoryIntent && !productMatchesCategoryBrowseIntent(product, activeCategoryIntent)) continue;
      if (activeBrandKey && !brandMatchesProduct(product, activeBrandKey)) continue;
      if (newSpecialDealKeySet) {
        const qualifyingDeals = applicableDigestDeals(product, selectedStores, dealFilter, newSpecialDealKeySet);
        if (qualifyingDeals.length === 0) continue;
        for (const deal of qualifyingDeals) out.push({ product, bestDeal: deal });
        continue;
      }
      const bestDeal = cheapestApplicableDeal(product, selectedStores, dealFilter);
      if (!bestDeal) continue;
      out.push({ product, bestDeal });
    }
    return out;
  }, [activeBrandKey, activeCategoryIntent, products, selectedStores, dealFilter, newSpecialDealKeySet, shouldRenderOverlay, shouldShowPopularBrowseResults]);

  const popularCategoryFilterSet = useMemo(() => new Set(popularCategoryFilter), [popularCategoryFilter]);
  const sortedPopularSpecials = useMemo(() => {
    const sorted: PopularEntry[] = [];
    for (const entry of popularSpecials) {
      const category = groupCategory(entry.product.category, entry.product.name);
      if (popularCategoryFilterSet.size > 0 && !popularCategoryFilterSet.has(category)) continue;
      sorted.push(entry);
    }
    const categoryStrengthByProductId = new Map<string, number>();
    if (activeCategoryIntent) {
      for (const entry of sorted) {
        if (!categoryStrengthByProductId.has(entry.product.id)) {
          categoryStrengthByProductId.set(
            entry.product.id,
            getCategoryBrowseMatchStrength(entry.product, activeCategoryIntent),
          );
        }
      }
    }
    const sortByDeal = (a: PopularEntry, b: PopularEntry) => {
      if (popularSortBy === "latest") return compareLatestSpecials(a.bestDeal, b.bestDeal);
      if (popularSortBy === "price-asc") return a.bestDeal.price - b.bestDeal.price;
      if (popularSortBy === "biggest-saver" || popularSortBy === "worst-dodgy") {
        return (getDealSortScore(b.bestDeal, popularSortBy) ?? Number.NEGATIVE_INFINITY)
          - (getDealSortScore(a.bestDeal, popularSortBy) ?? Number.NEGATIVE_INFINITY);
      }
      return 0;
    };
    if (activeCategoryIntent) {
      sorted.sort((a, b) => {
        const strengthDifference = (categoryStrengthByProductId.get(b.product.id) ?? 0)
          - (categoryStrengthByProductId.get(a.product.id) ?? 0);
        return strengthDifference || sortByDeal(a, b);
      });
    } else if (popularSortBy === "latest") {
      sorted.sort((a, b) => compareLatestSpecials(a.bestDeal, b.bestDeal));
    } else if (popularSortBy === "price-asc") {
      sorted.sort((a, b) => a.bestDeal.price - b.bestDeal.price);
    } else if (popularSortBy === "biggest-saver" || popularSortBy === "worst-dodgy") {
      sorted.sort(
        (a, b) =>
          (getDealSortScore(b.bestDeal, popularSortBy) ?? Number.NEGATIVE_INFINITY) -
          (getDealSortScore(a.bestDeal, popularSortBy) ?? Number.NEGATIVE_INFINITY)
      );
    }
    return sorted;
  }, [activeCategoryIntent, popularSpecials, popularSortBy, popularCategoryFilterSet]);

  const popularPageSize = dealFilter === "dodgy" ? POPULAR_PAGE_SIZE_DODGY : POPULAR_PAGE_SIZE_SPECIALS;
  const popularRevealPersistenceKey = useMemo(
    () => [
      "full-search:popular",
      activeCategoryIntentId ?? "all-categories",
      dealFilter,
      selectedStores.join(","),
      popularSortBy,
      popularCategoryFilter.join(","),
      activeBrandKey ?? "all-brands",
      sessionNewSpecialDealKeys?.join(",") ?? "all",
    ].join("|"),
    [activeBrandKey, activeCategoryIntentId, dealFilter, popularCategoryFilter, popularSortBy, selectedStores, sessionNewSpecialDealKeys],
  );
  // Infinite-scroll reveal replaced the old "Show all N deals" button,
  // 2026-08-21 -- see useInfiniteReveal.ts's own doc comment. `resetKey:
  // sortedPopularSpecials` restarts the reveal at the top whenever the tab,
  // filters, or sort change (it's already recomputed from all of those).
  // The persistence key keeps that reveal count across the overlay's hidden
  // transition, so returning from a deal does not restore a deep scroll
  // position against only the first result chunk.
  const {
    visibleCount: visiblePopularCount,
    sentinelRef: popularSentinelRef,
    isCapped: isPopularCapped,
  } = useInfiniteReveal({
    totalCount: sortedPopularSpecials.length,
    chunkSize: popularPageSize,
    maxItems: INFINITE_REVEAL_MAX_ITEMS,
    resetKey: sortedPopularSpecials,
    persistenceKey: popularRevealPersistenceKey,
  });
  const visiblePopularSpecials = useMemo(
    () => sortedPopularSpecials.slice(0, visiblePopularCount),
    [sortedPopularSpecials, visiblePopularCount],
  );
  // 3+ character results -- tokenized AND search across brand/name/category,
  // followed by store/deal filters and relevance sorting. The matcher lives
  // in shared code so browser and mobile surfaces cannot drift apart.
  const sortedSearchEntries = useMemo<SearchResultEntry[]>(() => {
    if (!shouldRenderOverlay || deferredTrimmedQuery.length < 3) return [];
    const resultCategorySet = new Set(resultsCategoryFilter);
    const categorySuggestion = findCategoryBrowseSuggestion(deferredTrimmedQuery);
    const matched: Array<SearchResultEntry & { bestPrice: number }> = [];

    for (const product of products) {
      if (categorySuggestion?.id === "milk"
        && !productMatchesCategoryBrowseIntent(product, categorySuggestion)
        && !productNameOrBrandHasToken(product, "milk")) continue;
      if (activeCategoryIntent && !productMatchesCategoryBrowseIntent(product, activeCategoryIntent)) continue;
      if (activeBrandKey && !brandMatchesProduct(product, activeBrandKey)) continue;
      if (!productMatchesSearch(product, deferredTrimmedQuery)) continue;
      const matchingDeals = applicableDigestDeals(product, selectedStores, dealFilter, newSpecialDealKeySet);
      if (matchingDeals.length === 0) continue;
      if (resultCategorySet.size > 0 && !resultCategorySet.has(groupCategory(product.category, product.name))) continue;

      const bestDeal = resultsSortBy === "relevance"
        ? cheapestDeal(matchingDeals)
        : representativeDeal(matchingDeals, resultsSortBy);
      let latestStart = Number.NEGATIVE_INFINITY;
      let hasNewSpecial = false;
      for (const deal of matchingDeals) {
        const start = new Date(deal.saleStartedAt || 0).getTime();
        if (Number.isNaN(start)) latestStart = Number.NaN;
        else if (!Number.isNaN(latestStart) && start > latestStart) latestStart = start;
        if (isNewSpecial(deal, searchNow)) hasNewSpecial = true;
      }
      matched.push({
        product,
        matchingDeals,
        bestDeal,
        relevance: getProductSearchRelevance(product, deferredTrimmedQuery),
        categoryMatchStrength: categorySuggestion
          ? getCategoryBrowseMatchStrength(product, categorySuggestion)
          : 0,
        bestPrice: bestDeal.price,
        latestStart,
        hasNewSpecial,
      });
    }

    matched.sort((a, b) => {
      if (resultsSortBy === "relevance") {
        const categoryDifference = b.categoryMatchStrength - a.categoryMatchStrength;
        if (categoryDifference !== 0) return categoryDifference;
        if (b.relevance !== a.relevance) return b.relevance - a.relevance;
      }
      if (resultsSortBy === "price-asc") {
        const priceDifference = a.bestPrice - b.bestPrice;
        if (priceDifference !== 0) return priceDifference;
      }
      if (resultsSortBy === "biggest-saver" || resultsSortBy === "worst-dodgy") {
        const sortDifference = (
          getDealSortScore(b.bestDeal, resultsSortBy) ?? Number.NEGATIVE_INFINITY
        ) - (
          getDealSortScore(a.bestDeal, resultsSortBy) ?? Number.NEGATIVE_INFINITY
        );
        if (sortDifference !== 0) return sortDifference;
      }
      if (resultsSortBy === "latest") {
        const latestDifference = b.latestStart - a.latestStart;
        if (latestDifference !== 0) return latestDifference;
      }
      if (resultsSortBy !== "relevance" && b.relevance !== a.relevance) return b.relevance - a.relevance;
      const newFirst = Number(b.hasNewSpecial) - Number(a.hasNewSpecial);
      if (newFirst !== 0) return newFirst;
      return b.latestStart - a.latestStart;
    });
    return matched;
  }, [activeBrandKey, activeCategoryIntent, products, deferredTrimmedQuery, selectedStores, resultsSortBy, dealFilter, resultsCategoryFilter, newSpecialDealKeySet, searchNow, shouldRenderOverlay]);

  const sortedProducts = useMemo(
    () => sortedSearchEntries.map(({ product }) => product),
    [sortedSearchEntries],
  );

  // Infinite-scroll reveal replaced the old "Show all N items" button,
  // 2026-08-21 -- see useInfiniteReveal.ts's own doc comment. `resetKey:
  // sortedProducts` restarts the reveal at the top whenever the query,
  // store/category/price filter, or sort changes.
  const searchResultsRevealPersistenceKey = useMemo(
    () => [
      "full-search:results",
      deferredTrimmedQuery,
      activeCategoryIntentId ?? "all-categories",
      dealFilter,
      selectedStores.join(","),
      resultsSortBy,
      resultsCategoryFilter.join(","),
      activeBrandKey ?? "all-brands",
      sessionNewSpecialDealKeys?.join(",") ?? "all",
    ].join("|"),
    [activeBrandKey, activeCategoryIntentId, dealFilter, deferredTrimmedQuery, resultsCategoryFilter, resultsSortBy, selectedStores, sessionNewSpecialDealKeys],
  );
  const {
    visibleCount: visibleSearchResultsCount,
    sentinelRef: searchResultsSentinelRef,
    isCapped: isSearchResultsCapped,
  } = useInfiniteReveal({
    totalCount: sortedProducts.length,
    chunkSize: SEARCH_RESULTS_PAGE_SIZE,
    maxItems: INFINITE_REVEAL_MAX_ITEMS,
    resetKey: sortedProducts,
    persistenceKey: searchResultsRevealPersistenceKey,
  });
  // The ranking pass already selected each result's matching deals and best
  // offer. Slice those entries directly so reveal/scroll updates do not scan
  // each product's currentDeals again.
  const visibleSearchEntries = useMemo(
    () => sortedSearchEntries.slice(0, visibleSearchResultsCount),
    [sortedSearchEntries, visibleSearchResultsCount],
  );
  const visiblePopularCards = useMemo(
    () => visiblePopularSpecials.map(({ product, bestDeal }) => ({
      product,
      bestDeal,
      relatedStores: alsoSpecialStoresForPopular(product, bestDeal, newSpecialDealKeySet),
      onNavigate: () => pauseForDealNavigation(product.id, bestDeal.store),
    })),
    [newSpecialDealKeySet, pauseForDealNavigation, visiblePopularSpecials],
  );
  const visibleSearchCards = useMemo(
    () => visibleSearchEntries.map(({ product, matchingDeals, bestDeal }) => ({
      product,
      bestDeal,
      matchingDeals,
      relatedStores: alsoSpecialStoresForResults(matchingDeals, bestDeal),
      onNavigate: () => pauseForDealNavigation(product.id, bestDeal.store),
    })),
    [pauseForDealNavigation, visibleSearchEntries],
  );
  const displayedNewDealKeys = useMemo(() => {
    if (!shouldRenderOverlay || !newSpecialDealKeySet) return [];
    const keys = new Set<string>();
    if (deferredTrimmedQuery.length >= 3) {
      for (const { product, matchingDeals } of visibleSearchCards) {
        for (const deal of matchingDeals) {
          keys.add(getNewSpecialDealKey(product.id, deal.store));
        }
      }
    } else {
      for (const { product, bestDeal } of visiblePopularSpecials) {
        keys.add(getNewSpecialDealKey(product.id, bestDeal.store));
      }
    }
    return [...keys];
  }, [deferredTrimmedQuery, newSpecialDealKeySet, shouldRenderOverlay, visiblePopularSpecials, visibleSearchCards]);

  // Do not clear the unread cue when navigation starts. Keep it until the
  // exact-key search has actually produced a result, so a failed load or a
  // deal that ended between detection and navigation can be retried.
  useEffect(() => {
    if (!isOpen || loading || !newSpecialDealKeySet || !isNewToYouMode) return;
    if (displayedNewDealKeys.length === 0) return;
    markReviewed(displayedNewDealKeys, dealFilter);
  }, [dealFilter, displayedNewDealKeys, isNewToYouMode, isOpen, loading, markReviewed, newSpecialDealKeySet]);

  const handleQueryChange = useCallback((value: string) => {
    setQuery(value);
    if (value.trim()) {
      setHasUserTypedInSession(true);
      if (activeBrandKey) setActiveBrandKey(null);
      if (activeCategoryIntentId) setActiveCategoryIntentId(null);
    }
  }, [activeBrandKey, activeCategoryIntentId, setQuery]);
  const handleClearText = useCallback(() => {
    setQuery("");
    setActiveBrandKey(null);
    setActiveCategoryIntentId(null);
  }, [setQuery]);
  const handleBrandSelect = useCallback((brand: BrandSummary) => {
    fullSearchInputRef.current?.blur();
    setQuery("");
    setActiveBrandKey(brand.key);
    setActiveCategoryIntentId(null);
    setDealFilter("all");
    setPopularSortBy(getDefaultDealSort("all"));
    setResultsSortBy("relevance");
    setPopularCategoryFilter([]);
    setResultsCategoryFilter([]);
    setCategorySheetTarget(null);
    clearNewSpecialsFilter();
    setSessionNewSpecialDealKeys(null);
    resetSearchScrollForCategoryChange();
  }, [clearNewSpecialsFilter, resetSearchScrollForCategoryChange, setDealFilter, setQuery]);
  const handleCategoryBrowseSelect = useCallback((intentId: string) => {
    fullSearchInputRef.current?.blur();
    setQuery("");
    setActiveBrandKey(null);
    setActiveCategoryIntentId(intentId);
    setDealFilter("all");
    setPopularSortBy(getDefaultDealSort("all"));
    setResultsSortBy("relevance");
    setPopularCategoryFilter([]);
    setResultsCategoryFilter([]);
    setCategorySheetTarget(null);
    clearNewSpecialsFilter();
    setSessionNewSpecialDealKeys(null);
    resetSearchScrollForCategoryChange();
  }, [clearNewSpecialsFilter, resetSearchScrollForCategoryChange, setDealFilter, setQuery]);
  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    fullSearchInputRef.current?.blur();
  };
  const handleBack = () => {
    closeSearch();
  };

  const handleShowAllDeals = () => {
    clearNewSpecialsFilter();
    setSessionNewSpecialDealKeys(null);
    setPopularSortBy(getDefaultDealSort(dealFilter));
    setResultsSortBy("relevance");
  };

  const dealFilterTintClass =
    dealFilter === "real" ? "deal-filter-real-surface" : dealFilter === "dodgy" ? "deal-filter-dodgy-surface" : "";

  /** Shared Categories + native Sort row, used above both the popular list
   * and typed search results. */
  const renderToolbarFilters = (target: "popular" | "results") => {
    const categoryFilter = target === "results" ? resultsCategoryFilter : popularCategoryFilter;
    const sortBy = target === "results" ? resultsSortBy : popularSortBy;
    const categoryLabel = categoryFilter.length === 0
      ? "Category"
      : categoryFilter.length === 1
        ? categoryFilter[0]
        : `${categoryFilter.length} Categories`;

    return (
      <div className="grid min-w-0 grid-cols-[minmax(0,1.35fr)_minmax(0,1.1fr)_minmax(0,0.65fr)] gap-1.5 overflow-hidden">
        <SupermarketPicker
          selectedStoreIds={selectedStores}
          stores={availableStores}
          onToggleStore={handleStoreToggle}
        />
        <FilterTrigger
          label={categoryLabel}
          active={categoryFilter.length > 0}
          onOpen={() => setCategorySheetTarget(target)}
          onClear={() => updateCategoryFilter(target, [])}
          ariaLabel={`Filter by category: ${categoryLabel}`}
          fill
        />
        <NativeSelectFilter
          value={sortBy}
          defaultValue={target === "results" ? "relevance" : getDefaultDealSort(dealFilter)}
          onChange={(value) =>
            target === "results"
              ? handleResultsSortChange(value as ResultsSortBy)
              : handleSortChange(value as PopularSortBy, setPopularSortBy)
          }
          options={target === "results" ? RESULTS_SORT_OPTIONS : CHECK_DEALS_SORT_OPTIONS}
          ariaLabel="Sort deals"
          fill
        />
      </div>
    );
  };

  return (
        <motion.div
          // Opacity-only (no x/y), matching Prototype/index.html's own
          // comment on this exact animation: a `transform` on any ancestor
          // of the sticky toolbars below (tab track + StorePill row, see
          // their own doc comments further down) breaks `position: sticky`
          // for them in every browser, so this deliberately stays a plain
          // fade.
          // `max-w-[480px] mx-auto` cap (2026-08-12, per Jay's report that
          // this screen "stretches the entire width of the browser" on
          // desktop, unlike every other screen): `body` in globals.css is
          // capped at `max-width: 480px` and centered, but that only
          // constrains normal-flow content -- `position: fixed` is
          // positioned against the real browser viewport regardless of
          // `body`'s own box, so this overlay needs its own matching cap.
          // The 2026-08-09 fix removed an earlier cap outright because it
          // used `max-w-md` (448px), a different value than body's 480px,
          // which produced a visibly narrower, off-by-32px column instead
          // of lining up with the rest of the app. Using the *same* 480px
          // value here (not a different Tailwind breakpoint) avoids that
          // mismatch: `inset-0` still sets left:0/right:0 against the real
          // viewport (needed for `mx-auto` to center a fixed element at
          // all), `w-full` fills up to the cap, and `max-w-[480px]` stops
          // it there -- so on any window wider than 480px this now matches
          // the same locked mobile column every other screen already has,
          // instead of true edge-to-edge full-viewport coverage.
          initial={{ opacity: 0 }}
          animate={{ opacity: shouldRenderOverlay ? 1 : 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          style={{ willChange: "opacity", pointerEvents: shouldRenderOverlay ? "auto" : "none" }}
          aria-hidden={!shouldRenderOverlay}
          inert={!shouldRenderOverlay}
          className={`fixed inset-0 mx-auto flex w-full max-w-[480px] flex-col transition-[background-color] duration-300 ease-out ${
            dealFilterTintClass || "page-paper-surface"
          } ${categorySheetTarget !== null ? "z-[70]" : "z-50"}`}
        >
          {/* Keep the same frosted fade behind the global floating nav while
              full-screen search is open. The overlay sits above the global
              backdrop, so it needs its own copy for search results to blur
              beneath the nav as they do on Check Deals. */}
          <div className="app-bottom-nav-backdrop" aria-hidden="true" />
          {/* `border-b` dropped (2026-08-12, per Jay's ask) -- was
              `border-b border-stone-200`, gave this bar a hard bottom edge
              against the results below it; `shadow-xs` alone still reads as
              a distinct top bar without the line. Re-confirmed still gone
              2026-08-17 (Jay: "remove the bottom border line from the top
              nav bar" on this same full search screen) -- no `border-b` was
              present on this div to remove, this bar has had none since
              2026-08-12; the shadow got the requested upgrade instead, see
              `shadow-xs` -> `shadow-sm` below.

              `shadow-xs` -> `shadow-sm` (2026-08-17, same ask, "add the same
              drop shadow" -- i.e. the tight `shadow-sm` `SearchBar.tsx`'s
              pill and `DealCard.tsx`/`ProductListCard.tsx`'s cards all use,
              see `SearchBar.tsx`'s own doc comment). Applied to this outer
              bar (the back-button + pill row), not the pill itself.

              `shadow-sm` dropped entirely (2026-08-17, later same day, Jay:
              "still has a drop shadow or bottom border, remove it please") --
              the shadow added just above still visibly read as a hard edge
              along this bar's bottom, the exact same thing `border-b` was
              removed for back in 2026-08-12. This bar now has neither: no
              border, no shadow, `backdrop-blur-md` alone (see just below)
              is the only thing separating it from the content scrolling
              underneath.

              `bg-white` swapped for `backdrop-blur-md` (2026-08-14, Jay:
              "add the same blur effect and no background fill for the full
              screen search bar" -- same ask, same day, as `SearchBar.tsx`'s
              own `blurred` variant, and given the same treatment: no
              background-color class at all, just the blur, so this reads
              as one consistent "docked bar" look across both the home
              screen's bar and this overlay's own bar. Worth flagging a
              real structural difference from `SearchBar.tsx`, though: that
              bar is `sticky` *inside* its page's scrolling container, so
              content genuinely scrolls underneath it and the blur has
              something to blur. This bar is a plain `flex-shrink-0` row
              sibling of the results below (see the scrollable `overflow-
              y-auto` div right after this one) -- results scroll *within*
              that sibling, never underneath this bar itself, so there's
              nothing moving behind it for `backdrop-blur-md` to visibly
              act on (same "translucent layer over a static background
              looks flat" issue `BottomNav.tsx`'s own doc comment already
              hit once, see its "I can't see this effect" note). Applied as
              asked rather than restructuring this bar to overlay the
              scroll area (a bigger, unrequested layout change) -- flagged
              here in case the effect reads as invisible in practice and a
              follow-up ask to make it truly overlay scrolling content
              turns out to be what was actually wanted. */}
          <div className="flex h-16 flex-shrink-0 items-center gap-2.5 px-4 backdrop-blur-md">
            <button
              type="button"
              onClick={handleBack}
              id="close-search-btn"
              aria-label="Back"
              className="flex h-11 w-11 flex-shrink-0 cursor-pointer items-center justify-center rounded-full border border-stone-300 bg-white text-stone-800 transition-colors hover:bg-stone-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-200"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            {/* `border border-stone-300 bg-white` (2026-08-12, per Jay's "the
                search bar when active should be a light fill, not grey") --
                was `bg-ink-50` (`#f6f5f3`), a solid tinted fill that read as
                grey against this bar's plain white background. Now matches
                `SearchBar.tsx`'s own docked bar exactly: white fill, a light
                border for definition instead of a colored fill.

                `border-stone-300` -> `border-transparent` + `focus-within:
                ring-2 focus-within:ring-ink-200` -> `focus-within:border-
                stone-900` (2026-08-17, per Jay: "remove the border lines
                around the top nav bar search container" + "when the full
                screen search bar is active or focused, use a black border
                line, 1px") -- this is the exact drift `SearchBar.tsx`'s own
                doc comment flagged on 2026-08-17 ("flagging the drift in
                case matching the pill here to SearchBar.tsx's new
                black-border focus state turns out to be wanted too") --
                it was. Now matches `SearchBar.tsx`'s pill exactly: no resting
                border (`border-transparent`, base `border` utility kept so
                there's a 1px border to recolor on focus, not a ring), a
                solid `border-stone-900` (this app's "black", see
                `SearchBar.tsx`'s own comment on why not raw `border-black`)
                on focus-within instead of a soft brand-tinted glow. */}
            {/* `pr-2` -> `pr-3` on this form + the clear button's icon
                `h-4 w-4` -> `h-5 w-5`, 2026-08-20, per Jay: "The X icon in
                the search bar when typing, should be larger, and not so
                close to the right edge." This is the input that's actually
                on-screen while a user is typing (`SearchBar.tsx`'s own
                docked bar unmounts the instant a query exists -- see that
                file's own doc comment, "Renders null while the full-screen
                overlay is open" -- so THIS bar is the one Jay means by
                "when typing"). Bumped the icon to match `Search`'s own
                `h-5 w-5` a few px to its left, rather than leaving the clear
                `X` visibly smaller than the icon that opens the same row.
                `pr-2` (8px) -> `pr-3` (12px) gives the now-larger icon the
                same clearance off the pill's rounded edge the old, smaller
                icon had -- matches `pl-5` (20px) on the input's own leading
                edge better than the original asymmetric 20px/8px split did.
                Same fix mirrored onto `SearchBar.tsx`'s own idle-state
                clear button below for consistency -- that file's own doc
                comment already documents the two bars as deliberately
                matching pill styling "exactly," and this codebase's
                established precedent (2026-08-20, tab-fill stacking-context
                fix) is to apply the same visual fix to every component that
                shares the pattern, not just the one currently being looked
                at. */}
            <form onSubmit={handleSearchSubmit} className="dd-search-control flex h-11 min-w-0 flex-1 items-center rounded-full border border-stone-300 bg-white px-4 shadow-none transition-colors focus-within:border-stone-900">
              {/* Mascot mark replaces lucide's `Search` icon here (2026-08-20,
                  per Jay: "In the active search bar state, replace the search
                  icon with the dodgy man icon") -- same `/logo.svg` mark
                  `AppHeader.tsx`/`AuthSheet.tsx` already use for their own
                  top-left brand mark. Enlarged slightly to 24px while keeping
                  the existing `mr-3` spacing, so the input row's layout stays
                  stable. Scoped to just this bar --
                  this is the one search input that's actually on-screen
                  while typing (see the comment above on why `SearchBar.tsx`'s
                  own docked bar is never "active" at the same time this one
                  is); this was `Search`'s only usage in this file, so it's
                  dropped from the `lucide-react` import above rather than
                  left there unused. */}
              <Image src="/logo.svg" alt="" width={32} height={32} className="theme-logo mr-3 h-8 w-8 flex-shrink-0" />
              <input
                id="full-search-input"
                ref={fullSearchInputRef}
                autoFocus={shouldRenderOverlay && focusSearchOnOpen}
                className="mobile-zoom-safe-input h-11 w-full border-none bg-transparent font-sans text-base text-stone-500 placeholder:text-stone-500 focus:outline-none"
                placeholder="Search for products & brands"
                type="text"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                enterKeyHint="search"
              />
              {query && (
                <button
                  type="button"
                  onClick={handleClearText}
                  id="clear-search-btn"
                  title="Clear search"
                  aria-label="Clear search"
                  className="flex h-11 w-11 flex-shrink-0 cursor-pointer items-center justify-center rounded-full text-stone-400 transition-colors hover:bg-ink-100 hover:text-ink-600"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </form>
          </div>

          <div
            ref={scrollContainerRef}
            onScroll={(e) => {
              const scrollTop = e.currentTarget.scrollTop;
              // iOS reports alternating scroll positions while the results
              // scroller rubber-bands at its bottom edge. Anchor there and
              // leave the toolbar state alone so those compositor events do
              // not make the sticky tabs/pills flicker or vibrate.
              if (isNearScrollBottom(e.currentTarget, scrollTop)) {
                toolbarScrollAnchorRef.current = scrollTop;
                lastScrollTopRef.current = scrollTop;
                return;
              }
              // Muted while our own collapse/expand transition is still
              // settling -- see `toolbarAnimationGuardRef`'s own comment
              // for why (scroll-anchoring feedback loop). Anchor/last-
              // scroll refs still get updated every event even while
              // muted, so the moment the guard lifts, the next real
              // comparison starts from a fresh baseline instead of a
              // stale pre-transition one.
              if (toolbarAnimationGuardRef.current) {
                toolbarScrollAnchorRef.current = scrollTop;
                lastScrollTopRef.current = scrollTop;
                return;
              }
              if (toolbarStoreSelectionGuardRef.current) {
                toolbarScrollAnchorRef.current = scrollTop;
                lastScrollTopRef.current = scrollTop;
                return;
              }
              if (scrollTop <= TOOLBAR_SHOW_AT_TOP) {
                setToolbarVisible(true);
                toolbarScrollAnchorRef.current = scrollTop;
              } else {
                const delta = scrollTop - toolbarScrollAnchorRef.current;
                if (delta > TOOLBAR_SCROLL_DELTA) {
                  setToolbarVisible(false); // scrolled down past the anchor -- hide
                  toolbarScrollAnchorRef.current = scrollTop;
                } else if (delta < -TOOLBAR_SCROLL_DELTA) {
                  setToolbarVisible(true); // scrolled up past the anchor -- show
                  toolbarScrollAnchorRef.current = scrollTop;
                }
                // else: still within the deadzone of the anchor -- leave the
                // anchor where it is so small same-direction events keep
                // accumulating against it instead of resetting each time.
              }
              lastScrollTopRef.current = scrollTop;
            }}
            className="mobile-scroll-surface relative flex-1 space-y-6 overflow-y-auto px-5 pb-safe-nav"
          >
            <LoadingMascot loading={loading} overlay />
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: loading ? 0 : 1 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
            >
            {error && (
              // `-mx-5` cancels this scroll container's own `px-5` before
              // ErrorState re-applies its own `mx-5` -- same cancel/reapply
              // pattern this file's pill rows already use (see their own
              // comment above) -- so the card sits at the same inset as it
              // does everywhere else ErrorState is used, not double-indented.
              <div className="-mx-5 pt-4">
                <ErrorState message="Couldn't load specials." detail={error} onRetry={retry} />
              </div>
            )}

            {!loading && !error && deferredTrimmedQuery.length < 3 && (
              // `space-y-8` -> plain div, spacing moved to explicit
              // `mb-8`/`mt-8` on the individual blocks below (2026-08-17,
              // peer review catch on the toolbar's sticky fix just below):
              // `space-y-8` gives `margin-top` to every non-first child,
              // which would land on the sticky toolbar wrapper itself
              // whenever the "Keep typing..." block above it is showing
              // (`query.length > 0`) but NOT when it isn't (empty query,
              // toolbar is the first child) -- margin on a `position:
              // sticky` element's own box shifts where it docks, so the
              // toolbar would sit flush at the very top of the scroll
              // container in one state (empty query) and offset by 32px in
              // the other (1-2 characters typed), an inconsistency `space-
              // y-8` silently introduced. Explicit margins on each
              // non-sticky sibling instead keep the same visual gaps
              // without ever putting margin on the sticky element itself.
              <div>
                {trimmedQuery.length > 0 && (
                  <div className="mb-8 space-y-1.5 py-4 text-center">
                    <Image src="/logo.svg" alt="" width={40} height={40} className="theme-logo mascot-wave mx-auto h-10 w-10" />
                    <p className="dd-type-meta text-stone-500">Keep typing...</p>
                    <p className="dd-type-secondary text-stone-500">Enter at least 3 characters to see suggested items</p>
                  </div>
                )}

                {shouldShowPopularBrowseResults && (
                  <>
                {/* Tab track + StorePill row wrapped together and pinned
                    (2026-08-17, per Jay's scroll show/hide ask, see
                    `isToolbarVisible`'s own comment above; corrected same
                    day, Jay: "the pills and categories are not showing
                    sticky at the top of the screen, carefully fix again") --
                    first version of this wrapper only collapsed height, it
                    was never actually `position: sticky`, so re-showing it
                    on scroll-up just re-expanded it back at its own normal
                    place in the document flow -- invisible whenever that
                    flow position had already scrolled above the viewport
                    (i.e. exactly the "long list, scrolled down a while"
                    case Jay described), not pinned to the current top of
                    screen the way a persistent toolbar needs to be. `sticky
                    top-0` now lives on this SAME wrapper, alongside its
                    existing `grid-template-rows` 1fr/0fr collapse -- both on
                    one element is safe (unlike wrapping a sticky child
                    inside a separate collapsing ancestor, which starves it
                    of room to visibly dock, see the results section's own
                    version of this wrapper below for the long-form
                    reasoning): once this box's flow position scrolls above
                    the container's top edge, `sticky` pins its rendered
                    box at `top: 0` for as long as this wrapper's immediate
                    parent (tall -- it also contains the whole
                    popular-specials list) keeps scrolling underneath it,
                    regardless of how deep into that list the user has
                    scrolled; collapsing it to `0fr` while stuck just makes
                    it a zero-height pinned strip, and expanding it back
                    while still stuck grows it back into view at that same
                    pinned position instead of wherever it used to sit in
                    the flow. `-mx-5`/`px-5`/`bg-stone-50` move from the
                    inner StorePill row (their old location) to this outer
                    wrapper -- a sticky/pinned bar needs its own opaque
                    background and full-bleed width, same as the results
                    section's sticky row already has, not just the row
                    inside it. `grid` rather than `AnimatePresence`/`motion`
                    (already imported and used elsewhere in this file)
                    because unmounting this on hide would drop the
                    store-filter row's own internal scroll position each
                    time -- staying mounted at `0fr` avoids that, same "stay
                    mounted, animate a property" approach the file's own
                    header comment already uses for the whole overlay's
                    `isActive`. */}
                <div
                  className={`sticky top-0 z-20 -mx-5 grid overflow-hidden px-5 transition-[grid-template-rows,padding-top,background-color] duration-300 ease-out ${
                    dealFilterTintClass || "page-paper-surface"
                  } ${isToolbarVisible ? "pt-4" : "pt-0"}`}
                  style={{ gridTemplateRows: isToolbarVisible ? "1fr" : "0fr" }}
                >
                  {/* `pt-4` above is on this wrapper (the grid CONTAINER),
                      not the collapsing grid item below -- `grid-template-
                      rows: 0fr` only sizes the grid's ROW track, it has no
                      effect on the container's own padding, so a static
                      `pt-4` here would leave a permanent ~16px gap between
                      the search bar and the results even once fully
                      collapsed (2026-08-17 peer-review-style catch, Jay:
                      "items get cropped a bit lower down" than the search
                      bar). Made conditional and added to the transitioned
                      property list alongside `grid-template-rows` so it
                      animates away in step with the collapse instead of
                      snapping.

                      `pb-2` on the grid ITEM below had the exact same bug,
                      just missed in that first pass (2026-08-19, Jay: "the
                      point at which the tabs are cut/cropped on scroll
                      needs to be moved higher by a fraction", pointing at
                      this element's collapsed-state classes) -- even with
                      the explicit `min-h-0` needed for the 0fr track, the
                      item's own `padding-bottom` kept adding a flat 8px
                      underneath the collapsed track no matter what --
                      exactly the "extra space below the search bar top bar"
                      Jay flagged, and the reason the crop point sat 8px
                      lower than the search bar itself.
                      Made conditional (`pb-2` shown / `pb-0` collapsed) and
                      transitioned on this item directly, same treatment as
                      `pt-4` above. */}
                  <div
                    className={`min-h-0 min-w-0 space-y-4 transition-[padding-bottom] duration-300 ease-out ${
                      isToolbarVisible ? "pb-2" : "pb-0"
                    }`}
                  >
                    {/* `bg-stone-100` -> `border border-stone-200 bg-white`
                        (2026-08-14, Jay: "make the non active state for tabs
                        white, not grey") -- see `app/page.tsx`'s own Trending/
                        My List tab track for the full reasoning; same pattern,
                        same fix, applied here and to the results section's
                        matching tab track below.

                        Active-tab fill animated 2026-08-20, per Jay: "use the
                        same effect for when switching tabs in all tab
                        components" -- same `BottomNav.tsx`/`app/page.tsx`
                        pop-in (their own doc comments have the full
                        reasoning), applied verbatim here and to the results
                        section's matching tab track below: fill moved off
                        this button's own conditional class into an absolutely
                        positioned `motion.span` (`zIndex: -1`, behind the
                        label), mounted/unmounted via `AnimatePresence` on
                        `popularTab === tab.id`, spring scale-in from 0.5,
                        symmetric exit. Text color stays a plain CSS
                        `transition-colors`, same as those two.

                        BUG FIX 2026-08-20 (cont.), per Jay: "The tabs should
                        animate the black fill into view, currently the
                        selected tab is white, and cant be seen" -- the fill
                        was invisible. Root cause: `relative` alone is
                        `position: relative` + `z-index: auto`, which does
                        NOT establish a stacking context, so the negative-
                        `zIndex` fill escaped to the nearest ancestor that
                        DOES (static wrappers all the way up), painting
                        behind unrelated background instead of behind this
                        button's label. Confirmed empirically with an
                        offline Playwright pixel sample: unfixed markup
                        sampled white at the fill's location, `z-0` added
                        alongside `relative` sampled exactly `bg-stone-900`'s
                        rgb. Fix: add `z-0` so the button establishes its
                        own local stacking context and the fill resolves
                        against it, as intended -- same fix applied to
                        `AuthSheet.tsx`, this file's other tab track below,
                        `BottomNav.tsx`, `app/page.tsx` (see their own doc
                        comments). */}
                    {/* Track border -> shadow-sm, 2026-08-21, per Jay's
                        pills/tabs/sort/category no-border ask -- see
                        `app/page.tsx`'s Home tab track for the full
                        cross-reference. */}
                    <DealFilterTabs
                      value={dealFilter}
                      onChange={handleDealFilterChange}
                      allLabel={showNewToYouTab ? "New to you" : undefined}
                    />

                    {renderToolbarFilters("popular")}
                  </div>
                </div>

                {browseContextTitle && (
                  <div className={`mt-4 rounded-2xl px-4 py-3 ${dealFilter === "dodgy" ? "bg-dodgy-50" : "bg-fair-50"}`}>
                    <h2 className={`dd-type-section truncate ${dealFilter === "dodgy" ? "text-dodgy-900" : "text-fair-900"}`}>
                      {browseContextTitle}
                    </h2>
                    {browseContextDescription && (
                      <p className="dd-type-meta mt-0.5 text-stone-600">{browseContextDescription}</p>
                    )}
                  </div>
                )}

                {activeBrandSummary && (
                  <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-fair-50 px-4 py-3">
                    <div className="min-w-0">
                      <h2 className="dd-type-section truncate text-fair-900">{activeBrandSummary.name}</h2>
                      <p className="dd-type-meta mt-0.5 text-stone-600">All current specials from this brand</p>
                    </div>
                  </div>
                )}
                {activeCategoryIntent && (
                  <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-fair-50 px-4 py-3">
                    <div className="min-w-0">
                      <h2 className="dd-type-section truncate text-fair-900">{activeCategoryIntent.label} specials</h2>
                      <p className="dd-type-meta mt-0.5 text-stone-600">All current {activeCategoryIntent.label.toLowerCase()} specials</p>
                    </div>
                  </div>
                )}

                {!browseContextTitle && !((activeBrandSummary || activeCategoryIntent) && dealFilter === "all") && (
                  <div className="mt-4">
                    <DealFilterSummary filter={dealFilter} />
                  </div>
                )}

                {sortedPopularSpecials.length > 0 ? (
                  <div className="mt-4 space-y-3">
                    <div className="flex items-center justify-center gap-2 text-center">
                      {/* Was a static "Dodgy deals now" / "Popular specials
                          now" label -- now shows the live count (matches
                          `sortedPopularSpecials.length`, the same number the
                          "Show all N deals" button below counts), set in
                          `font-display` (the Manrope brand display face used
                          elsewhere for headings, e.g. the "Results for..."
                          heading below, vs. this label's previous default
                          `font-sans`/Geist -- `font-sans` is Inter as of the
                          2026-08-13 UI tidy-up, see globals.css), and
                          darkened from `text-stone-400` to `text-stone-500`
                          per Jay's ask.

                          `font-display` -> `font-sans` + `text-[11px]` ->
                          `text-[13px] leading-4` + `text-stone-500` -> `text-stone-600`
                          (2026-08-17, per Jay: "should be font Inter and a
                          bit darker grey and larger font") -- `font-sans` is
                          Inter (see globals.css's `@theme inline` block,
                          same rationale the comment above already gives for
                          why `font-sans` reads as Inter app-wide), swapped
                          in place of the Manrope `font-display` face this
                          label used specifically. `text-xs` matches
                          the sibling "N items found" label the results
                          section below already uses at this same spot
                          (`text-[13px] leading-4 font-bold text-stone-500`) rather than a
                          smaller one-off arbitrary bump, so both "found"
                          counts read at the same size. `stone-600` one notch
                          darker than the 500 this label already sat at.

                          `tracking-widest` -> `tracking-normal` (2026-08-17,
                          later same day, Jay: "has too large letter spacing,
                          reduce to normal") -- this label carried over
                          `tracking-widest` from its old all-caps-micro-label
                          styling (the same treatment `text-[10px]` micro-
                          labels use elsewhere in this app, e.g. the
                          Categories sheet's section headers below), but at
                          this label's new larger `text-[13px]` size the
                          extra-wide letter-spacing read as too loose --
                          dropped to Tailwind's `tracking-normal` (the
                          default, `letter-spacing: normal`) rather than a
                          smaller positive tracking value, since Jay asked
                          for "normal" specifically, not just "less wide." */}
                      <div className="flex items-center justify-center gap-3">
                        <h3 className="dd-type-control text-stone-600">
                          {isNewToYouMode ? `${sortedPopularSpecials.length} new since your last visit` : `${sortedPopularSpecials.length} deals`}
                        </h3>
                        {isNewToYouMode && (
                          <button
                            type="button"
                            onClick={handleShowAllDeals}
                            className="dd-type-control cursor-pointer font-extrabold text-ink-900 underline decoration-2 underline-offset-4 transition-colors hover:text-fair-700"
                          >
                            Show all deals
                          </button>
                        )}
                      </div>
                    </div>
                    <div className={isGridLayout ? "grid grid-cols-2 gap-3" : "space-y-4"}>
                      {visiblePopularCards.map(({ product, bestDeal, relatedStores, onNavigate }, index) => (
                        <ProductListCard
                          key={`${product.id}-${bestDeal.store}`}
                          product={product}
                          deal={bestDeal}
                          imageLoading={index < 2 ? "eager" : "lazy"}
                          storeLinePrefix={null}
                          alsoSpecialStores={relatedStores}
                          isNew={isNewToYouMode}
                          onNavigate={onNavigate}
                        />
                      ))}
                    </div>
                    {/* Sentinel -- see TrendingSection's own copy of this
                        comment (page.tsx) for the full reasoning; same
                        pattern, unmounts once there's nothing left to
                        reveal so the observer naturally stops firing. */}
                    {visiblePopularCount < sortedPopularSpecials.length && !isPopularCapped && (
                      <div ref={popularSentinelRef} aria-hidden="true" className="h-px w-full" />
                    )}
                    {isPopularCapped && (
                      <p className="py-2 text-center dd-type-secondary text-stone-500">
                        Showing top {INFINITE_REVEAL_MAX_ITEMS} of {sortedPopularSpecials.length} — narrow with a store or
                        category filter to see more.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="mt-8 space-y-2 rounded-2xl border border-stone-200 bg-white px-4 py-6 text-center">
                    <AlertCircle className="mx-auto h-10 w-10 text-stone-300" aria-hidden="true" />
                    <p className="dd-type-control dd-type-control-strong text-stone-800">
                      {getSearchEmptyStateTitle(dealFilter)}
                    </p>
                    <p className="dd-type-secondary mt-1 text-stone-500">{SEARCH_EMPTY_STATE_HELP}</p>
                  </div>
                )}
                  </>
                )}

                {shouldShowQuickCategoryLanding && (
                  <div className="pt-4">
                    <p className="dd-type-secondary text-center text-stone-500">
                      Search current specials or browse a popular category.
                    </p>
                    <QuickCategoryPills
                      products={products}
                      newDealKeys={digest?.allDealKeys ?? []}
                      selectedStores={selectedStores}
                      onSelect={handleCategoryBrowseSelect}
                      className="mt-4"
                    />
                  </div>
                )}
              </div>
            )}

            {!loading && !error && deferredTrimmedQuery.length >= 3 && (
              <>
                <section className="py-4 text-center">
                  {browseContextTitle ? (
                    <>
                      <h2 id="search-title" className="dd-type-section text-stone-900">{browseContextTitle}</h2>
                      {browseContextDescription && <p className="mt-1 dd-type-meta text-stone-600">{browseContextDescription}</p>}
                      <p className="mt-1 dd-type-secondary text-stone-600">Results for &lsquo;{deferredTrimmedQuery}&rsquo;</p>
                    </>
                  ) : (
                    <h2 id="search-title" className="dd-type-section text-stone-900">
                      Results for &lsquo;{deferredTrimmedQuery}&rsquo;
                    </h2>
                  )}
                </section>

                {/* One container (not split) so the sticky toolbar below
                    keeps docking against this whole results block, not just
                    a short filter row above it -- same reasoning as
                    Prototype/index.html's own comment at this exact spot. */}
                <section className="flex flex-col gap-4">
                  {/* Tab track + StorePill row pinned together
                      (2026-08-17, per Jay's scroll show/hide ask, corrected
                      same day per his "not showing sticky at the top of the
                      screen, carefully fix again" -- see the pre-3-char
                      toolbar's matching comment above for the full story on
                      why). Originally split into two pieces here -- a
                      plain (non-sticky) collapsing tab track, then a
                      separately `sticky` pill row below it -- reasoning
                      that combining them under one collapsing ancestor
                      would starve the sticky row of room to dock. True as
                      far as it went, but it missed that the tab track
                      itself, never being `sticky`, could only ever
                      reappear at its own place in the document flow on
                      scroll-up -- invisible once that flow position had
                      already scrolled above the viewport, i.e. exactly the
                      "long list, scrolled down a while" case this whole
                      feature is for. Fix: make the WHOLE toolbar (tab track
                      + pill row together) the one sticky, collapsing
                      element, rather than splitting sticky/non-sticky
                      across two children -- `sticky`/`overflow-hidden` on
                      the same node is safe (it's only wrapping a sticky
                      child inside a SEPARATE collapsing ancestor that
                      starves it of room), so there's no conflict putting
                      both concerns on this one wrapper. `bg-stone-100` ->
                      `border border-stone-200 bg-white` on the tab track
                      itself is the same change as the Popular tab track
                      above -- 2026-08-14, Jay: "make the non active state
                      for tabs white, not grey". */}
                  {/* `pt-1` conditional, not static, same fix and same
                      reason as the browse-view toolbar above (2026-08-17,
                      Jay: "items get cropped a bit lower down" than the
                      search bar) -- a static top-padding on this grid
                      CONTAINER survives the `grid-template-rows: 0fr`
                      collapse untouched (that only sizes the row track,
                      not the container's own box model), leaving a
                      permanent gap under the search bar even fully
                      collapsed. */}
                  <div
                    // `border-b` itself also moved fully into the
                    // conditional (peer review catch, 2026-08-17) -- it was
                    // previously present in BOTH branches with only its
                    // color toggling (`border-stone-200` vs `border-
                    // transparent`), which still reserves the border's own
                    // 1px of box height even when "hidden," the same class
                    // of bug `pt-1`/`pt-4` just above had with padding.
                    // Dropped to no border at all when collapsed.
                    className={`sticky top-0 z-20 -mx-5 grid overflow-hidden px-5 transition-[grid-template-rows,padding-top,background-color] duration-300 ease-out ${
                      dealFilterTintClass || "page-paper-surface"
                    } ${
                      isToolbarVisible ? "border-b border-stone-200 pt-1" : "border-none pt-0"
                    }`}
                    style={{ gridTemplateRows: isToolbarVisible ? "1fr" : "0fr" }}
                  >
                    {/* `space-y-4`, matching the pre-3-char toolbar's own
                        gap between its tab track and pill row (peer review
                        catch, 2026-08-17) -- the merge into one wrapper had
                        left this at `space-y-2`, a noticeably tighter gap
                        than the pre-3-char version's `space-y-4` for what's
                        meant to be the same toolbar look in both places.

                        `pb-2` conditional + transitioned, same fix as the
                        browse-view toolbar above and for the same reason
                        (2026-08-19, Jay: "the point at which the tabs are
                        cut/cropped on scroll needs to be moved higher by a
                        fraction" -- a static `pb-2` here survived the
                        `grid-template-rows: 0fr` collapse untouched,
                        leaving a flat 8px gap under the search bar even
                        fully collapsed). */}
                    <div
                      className={`min-h-0 min-w-0 space-y-4 transition-[padding-bottom] duration-300 ease-out ${
                        isToolbarVisible ? "pb-2" : "pb-0"
                      }`}
                    >
                      {/* Active-tab fill animated 2026-08-20, per Jay: "use
                          the same effect for when switching tabs in all tab
                          components" -- same pop-in as this file's other tab
                          track above / `app/page.tsx` / `BottomNav.tsx` (their
                          own doc comments have the full reasoning), applied
                          verbatim: `motion.span` fill, `AnimatePresence`
                          keyed on `priceFilter === tab.id`, spring scale-in
                          from 0.5, symmetric exit, text color left as a plain
                          CSS transition.

                          BUG FIX 2026-08-20 (cont.), per Jay: "The tabs
                          should animate the black fill into view, currently
                          the selected tab is white, and cant be seen" --
                          same root cause as the tab track above: `relative`
                          alone doesn't establish a stacking context, so the
                          negative-`zIndex` fill escaped past this button to
                          a distant static ancestor and painted invisibly.
                          Confirmed via the same offline Playwright pixel
                          sample as the track above (white -> exact
                          `bg-stone-900` rgb once `z-0` added). Fix: `z-0`
                          alongside `relative`, matching `AuthSheet.tsx`,
                          this file's other track above, `BottomNav.tsx`,
                          `app/page.tsx`. */}
                      {/* Track border -> shadow-sm, 2026-08-21, per Jay's
                          pills/tabs/sort/category no-border ask -- see
                          `app/page.tsx`'s Home tab track for the full
                          cross-reference. */}
                      <DealFilterTabs
                        value={dealFilter}
                        onChange={handleDealFilterChange}
                        buttonIdPrefix="price-filter"
                        allLabel={showNewToYouTab ? "New to you" : undefined}
                      />

                      {renderToolbarFilters("results")}
                    </div>
                  </div>

                  <DealFilterSummary filter={dealFilter} />

                  {brandSuggestion && (
                    <div>
                      <BrandSearchTile brand={brandSuggestion} onSelect={handleBrandSelect} />
                    </div>
                  )}
                  {categoryBrowseSuggestion && (
                    <div>
                      <CategorySearchTile category={categoryBrowseSuggestion} onSelect={handleCategoryBrowseSelect} />
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-3 text-center">
                    <span className="dd-type-meta dd-type-meta-strong text-stone-500">
                      {sortedProducts.length} {sortedProducts.length === 1 ? "item" : "items"}
                    </span>
                    {isNewToYouMode && (
                      <button
                        type="button"
                        onClick={handleShowAllDeals}
                        className="dd-type-control cursor-pointer font-extrabold text-ink-900 underline decoration-2 underline-offset-4 transition-colors hover:text-fair-700"
                      >
                        Show all deals
                      </button>
                    )}
                  </div>

                  <div className={isGridLayout ? "grid grid-cols-2 gap-3" : "space-y-4"}>
                    {sortedProducts.length > 0 ? (
                      visibleSearchCards.map(({ product, bestDeal, relatedStores, onNavigate }, index) => (
                          <ProductListCard
                            key={product.id}
                            product={product}
                            deal={bestDeal}
                            imageLoading={index < 2 ? "eager" : "lazy"}
                            storeLinePrefix={null}
                            alsoSpecialStores={relatedStores}
                            isNew={isNewToYouMode}
                            onNavigate={onNavigate}
                          />
                      ))
                    ) : (
                      <div className="col-span-full w-full space-y-2 rounded-2xl border border-stone-200 bg-white px-4 py-6 text-center">
                        <AlertCircle className="mx-auto h-10 w-10 text-stone-300" aria-hidden="true" />
                        <p className="dd-type-control dd-type-control-strong text-stone-800">
                          {getSearchEmptyStateTitle(dealFilter)}
                        </p>
                        <p className="dd-type-secondary text-stone-500">
                          {SEARCH_EMPTY_STATE_HELP}
                        </p>
                      </div>
                    )}
                    {/* Sentinel -- see TrendingSection's own copy of this
                        comment (page.tsx) for the full reasoning. */}
                    {visibleSearchResultsCount < sortedProducts.length && !isSearchResultsCapped && (
                      <div ref={searchResultsSentinelRef} aria-hidden="true" className="h-px w-full" />
                    )}
                    {isSearchResultsCapped && (
                      <p className="py-2 text-center dd-type-secondary text-stone-500">
                        Showing top {INFINITE_REVEAL_MAX_ITEMS} of {sortedProducts.length} — narrow your search or filters to
                        see more.
                      </p>
                    )}
                  </div>
                </section>
              </>
            )}
            </motion.div>
          </div>
          <BackToTopButton scrollRef={scrollContainerRef} enabled={isOpen} />

          {/* Category sheet -- rebuilt 2026-08-12, three of Jay's asks
              together:
               (1) Grey out/disable categories with zero dodgy results
                   right now (`categoryDealCounts`, computed above) --
                   `disabled`, no `onClick`, and a distinct grey style so
                   it doesn't read as just another unselected option.
               (2) Full page width, not the old `max-w-md` (448px) --
                   dropped that cap entirely since the scrim wrapper
                   around it already caps at `max-w-[480px]` and this
                   panel is `w-full` inside it, so it now fills exactly
                   as wide as the rest of the app's column.
               (3) Real slide-up/down animation -- this sheet previously
                   had NO enter/exit animation at all (a plain
                   `{condition && (...)}`, popping instantly), unlike
                   every other bottom sheet in this app (`ScannerModal.tsx`,
                   the deal-assessment page's "Cheaper Alternative Options"
                   sheet). Rebuilt on that same established pattern:
                   `AnimatePresence` wrapping a fading scrim + a
                   spring-animated panel sliding in from `y: "100%"`, both
                   independently `fixed` (not nested in a flex `items-end`
                   wrapper the way this used to be) so the panel's own
                   transform animates freely. */}
          <BottomSheetPortal open={categorySheetTarget !== null}>
            <AnimatePresence>
              {categorySheetTarget !== null && (
                <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setCategorySheetTarget(null)}
                  className="dd-bottom-sheet-backdrop fixed inset-0 z-[60] mx-auto w-full max-w-[480px] bg-stone-900/40"
                />
                <motion.div
                  initial={{ y: "100%" }}
                  animate={{ y: 0 }}
                  exit={{ y: "100%" }}
                  transition={{ type: "spring", damping: 25, stiffness: 220 }}
                  className="dd-bottom-sheet dd-bottom-sheet-surface fixed inset-x-0 bottom-0 z-[61] mx-auto flex min-h-[45vh] max-h-[92dvh] w-full max-w-[480px] flex-col rounded-t-3xl shadow-2xl"
                >
                  <div className="dd-bottom-sheet-titlebar flex flex-shrink-0 items-center justify-between border-b border-stone-100 px-5 pb-3 pt-4">
                    {/* Bottom-sheet title style unified app-wide 2026-08-19
                        -- was text-sm, now text-lg, same class every bottom
                        sheet's top title uses (see app/page.tsx's Sort sheet
                        for the full cross-reference). */}
                    <h3 className="dd-type-sheet-title text-stone-900">Categories</h3>
                    <div className="flex items-center gap-1">
                      {activeCategoryFilter.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateCategoryFilter(activeCategoryTarget, [])}
                          className="inline-flex min-h-11 cursor-pointer items-center px-2 py-2 dd-type-control text-ink-600 hover:text-ink-800 hover:underline"
                        >
                          Clear all
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCategorySheetTarget(null)}
                        aria-label="Close"
                        className="dd-bottom-sheet-close cursor-pointer text-stone-500 hover:bg-stone-100"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <div className="space-y-6 overflow-y-auto px-5 py-4">
                    <button
                      type="button"
                      onClick={() => updateCategoryFilter(activeCategoryTarget, [])}
                      className={`dd-category-sheet-pill rounded-full px-3 py-2 dd-type-control transition-colors ${
                        activeCategoryFilter.length === 0
                          ? "dd-category-sheet-pill-selected cursor-pointer bg-ink-600 text-white"
                          : "cursor-pointer bg-white text-stone-600 hover:bg-stone-50"
                      }`}
                    >
                      All
                    </button>
                    {CATEGORY_SECTIONS.map((section) => {
                      const sectionCats = section.categories.filter((c) => homeCategories.includes(c));
                      if (!sectionCats.length) return null;
                      return (
                        <div key={section.title} className="space-y-2">
                          <h4 className="dd-type-meta dd-type-meta-strong text-stone-500">{section.title}</h4>
                          <div className="flex flex-wrap gap-2">
                            {sectionCats.map((cat) => {
                              const isSelected = activeCategoryFilter.includes(cat);
                              const hasMatchingResults = (categoryDealCounts.get(cat) ?? 0) > 0;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  disabled={!hasMatchingResults}
                                  aria-disabled={!hasMatchingResults}
                                  title={hasMatchingResults ? undefined : "No matching deals in this category right now"}
                                  onClick={() => toggleActiveCategory(cat)}
                                  className={`dd-category-sheet-pill rounded-full px-3 py-2 dd-type-control transition-colors ${
                                    !hasMatchingResults
                                      ? "dd-category-sheet-pill-disabled cursor-not-allowed bg-stone-50 text-stone-300"
                                      : isSelected
                                        ? "dd-category-sheet-pill-selected cursor-pointer bg-ink-600 text-white"
                                        : "cursor-pointer bg-white text-stone-600 hover:bg-stone-50"
                                  }`}
                                >
                                  {cat}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="dd-sheet-cta-footer flex-shrink-0 border-t border-stone-100 px-5 pt-3">
                    <button
                      type="button"
                      onClick={() => setCategorySheetTarget(null)}
                      className="dd-sheet-cta w-full cursor-pointer rounded-xl bg-stone-900 py-3 dd-type-control text-white transition-colors hover:bg-ink-600"
                    >
                      Done
                    </button>
                  </div>
                </motion.div>
                </>
              )}
            </AnimatePresence>
          </BottomSheetPortal>

        </motion.div>
  );
}
