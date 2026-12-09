import type { SupabaseClient } from "./supabase.ts";
import {
  fetchByIds,
  STORE_DISPLAY_FALLBACK,
  titleCase,
  productTitleCase,
  FALLBACK_PRODUCT_IMAGE,
  VIEW_VERDICT_TO_DEAL_TYPE,
  VIEW_VERDICT_SHORT_REASON,
  resolvePublishedDealAssessment,
  type SupabaseRestConfig,
  type ProductCard,
  type CurrentDeal,
  type PublishedAssessmentRow,
} from "./data.ts";
import { isVerifiedLiveSpecial } from "./specials-freshness.ts";

/**
 * Real, persisted shopping lists — backs S1 "My Lists" (project.md Stitch
 * inventory). Schema: /migrations/20260808_lists_and_list_items.sql.
 *
 * Deliberately uses `@supabase/supabase-js` (via `createSupabaseClient` in
 * ./supabase.ts) for these functions, NOT the raw-fetch `fetchAllRows`/
 * `fetchByIds` pattern `data.ts` uses for the public catalogue reads. That
 * pattern exists there to port the prototype's proven read path 1:1; writes
 * here are new, RLS-gated, and need a signed-in user's JWT attached to every
 * request, which is exactly what an authenticated supabase-js client does
 * for you (session storage, refresh, `Authorization` header) — reimplementing
 * that by hand over raw fetch would just be redoing what the library exists
 * for. Summary computation below (public current_prices/dodgy_deals reads,
 * no auth required) DOES use the existing fetchByIds pattern, for
 * consistency with the rest of the public read path.
 */

export interface ListRow {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface ListItemRow {
  id: string;
  list_id: string;
  product_id: string;
  quantity: number;
  added_at: string;
}

/** Browser event name used to invalidate Home's My List rail after a list
 * item/list mutation completes in another mounted component. */
export const LIST_MEMBERSHIP_CHANGED_EVENT = "dodgey-deals:list-membership-changed";

export async function fetchUserLists(client: SupabaseClient): Promise<ListRow[]> {
  const { data, error } = await client
    .from("lists")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`fetchUserLists: ${error.message}`);
  return (data as ListRow[]) ?? [];
}

/**
 * List creation, simplified: name only. The full S2/S6 "Create New List"
 * modal (store selection, import shortcuts, price-alerts toggle) is not
 * built this session — this is the minimum needed to make S1 real rather
 * than perpetually empty. `userId` must be the caller's own
 * `auth.uid()`; RLS's `WITH CHECK (auth.uid() = user_id)` rejects anything
 * else regardless, this is just for a clean error path client-side.
 */
export async function createList(
  client: SupabaseClient,
  userId: string,
  name: string
): Promise<ListRow> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("createList: list name is required");
  const { data, error } = await client
    .from("lists")
    .insert({ user_id: userId, name: trimmed })
    .select()
    .single();
  if (error) throw new Error(`createList: ${error.message}`);
  return data as ListRow;
}

export async function deleteList(client: SupabaseClient, listId: string): Promise<void> {
  const { error } = await client.from("lists").delete().eq("id", listId);
  if (error) throw new Error(`deleteList: ${error.message}`);
}

/**
 * Renames an existing list (2026-08-15, Jay: "allow lists to be edited").
 * lists.ts previously had no update path at all -- only create/delete.
 * Assumes `lists`' RLS covers UPDATE the same way it already covers INSERT/
 * DELETE (both scoped to `auth.uid() = user_id`, per this file's own
 * `createList` comment) -- couldn't confirm this against the live schema
 * this session (no DB access from this environment), so flagged here
 * rather than silently assumed solid: if a real rename ever fails with an
 * RLS-shaped error, the fix is a `USING (auth.uid() = user_id)` UPDATE
 * policy on `lists`, not a bug in this function.
 */
export async function updateListName(
  client: SupabaseClient,
  listId: string,
  name: string
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("updateListName: list name is required");
  // `.select().single()` (peer review catch, 2026-08-15) -- without it, a
  // 0-row update (e.g. RLS silently blocking the UPDATE the doc comment
  // above already worried about, or a stale/already-deleted `listId`)
  // still comes back with no `error`, since PostgREST's plain UPDATE
  // response doesn't fail just because it matched nothing. `createList`
  // above already selects its inserted row back for the same reason.
  // `.single()` turns "0 rows" into a real thrown error here instead of a
  // silent no-op that `saveName()` (lists/page.tsx) would otherwise treat
  // as a successful rename.
  const { error } = await client.from("lists").update({ name: trimmed }).eq("id", listId).select().single();
  if (error) throw new Error(`updateListName: ${error.message}`);
}

export async function fetchListItems(
  client: SupabaseClient,
  listId: string
): Promise<ListItemRow[]> {
  const { data, error } = await client
    .from("list_items")
    .select("*")
    .eq("list_id", listId);
  if (error) throw new Error(`fetchListItems: ${error.message}`);
  return (data as ListItemRow[]) ?? [];
}

/** All items across all of the caller's lists in one round trip, for the S1 grid's per-card summaries. */
export async function fetchItemsForLists(
  client: SupabaseClient,
  listIds: string[]
): Promise<ListItemRow[]> {
  if (!listIds.length) return [];
  const { data, error } = await client.from("list_items").select("*").in("list_id", listIds);
  if (error) throw new Error(`fetchItemsForLists: ${error.message}`);
  return (data as ListItemRow[]) ?? [];
}

/**
 * Adds a product to a list. `onConflict` matches the `UNIQUE(list_id,
 * product_id)` constraint — re-adding an already-listed product bumps its
 * quantity instead of erroring or duplicating a row.
 */
export async function addItemToList(
  client: SupabaseClient,
  listId: string,
  productId: string,
  quantity = 1
): Promise<ListItemRow> {
  const { data, error } = await client
    .from("list_items")
    .upsert(
      { list_id: listId, product_id: productId, quantity },
      { onConflict: "list_id,product_id" }
    )
    .select()
    .single();
  if (error) throw new Error(`addItemToList: ${error.message}`);
  return data as ListItemRow;
}

export async function removeItemFromList(
  client: SupabaseClient,
  listId: string,
  productId: string
): Promise<void> {
  const { error } = await client
    .from("list_items")
    .delete()
    .eq("list_id", listId)
    .eq("product_id", productId);
  if (error) throw new Error(`removeItemFromList: ${error.message}`);
}

/**
 * List IDs (among the caller's own lists) that already contain this
 * product -- added 2026-08-20 for `AddToListButton.tsx`'s own "already
 * saved" state (per Jay: "Items already on your list should show a
 * ticked icon on their product cards, not an Add icon"), which needs to
 * know a product's list membership up front, not just track adds made
 * during the current button session the way its `addedTo` state used to.
 *
 * A plain `.eq("product_id", ...)` against `list_items` with no explicit
 * `list_id` filter, relying on `list_items_select_own`'s RLS policy
 * (migrations/20260808_lists_and_list_items.sql) to scope the result to
 * only rows whose `list_id` belongs to a list this caller owns -- the
 * same trust-RLS-not-a-client-side-filter pattern every other list_items
 * read in this file already uses (`fetchListItems`/`fetchItemsForLists`
 * both trust their own `list_id`/`in("list_id", ...)` filters combined
 * with that same policy, not an extra `user_id` check here). An
 * unauthenticated/anon-key call gets zero rows by construction either way
 * (that policy's own comment: `auth.uid()` is NULL for anon, `NULL =
 * user_id` is never true) -- not this function's concern to re-guard.
 */
export async function fetchListIdsContainingProduct(
  client: SupabaseClient,
  productId: string
): Promise<string[]> {
  const { data, error } = await client.from("list_items").select("list_id").eq("product_id", productId);
  if (error) throw new Error(`fetchListIdsContainingProduct: ${error.message}`);
  return ((data as { list_id: string }[]) ?? []).map((row) => row.list_id);
}

export interface CurrentPriceLookupRow {
  product_id: string;
  store_id: string;
  price: number;
  is_special: boolean | null;
  regular_seen_at?: string | null;
}

interface DodgyDealsLookupRow extends PublishedAssessmentRow {
  product_id: string;
  store_id: string;
  sale_unit_price?: number | null;
  sale_unit_label?: string | null;
  special_end_date?: string | null;
  product_url?: string | null;
  sale_started_at?: string | null;
  cache_refreshed_at?: string | null;
  specials_verified_at?: string | null;
  regular_price_samples?: number | null;
  regular_history_days?: number | null;
  unit_price_coverage_days?: number | null;
  unit_price_max_span_days?: number | null;
}

export interface ListSummary {
  itemCount: number;
  /** Sum of each item's cheapest current price (quantity-weighted), across any store. Null only for an empty list. */
  totalPrice: number | null;
  /** True once every product in the list has a current price row. */
  hasPriceData: boolean;
  /**
   * The single store that could fill the ENTIRE list, if one exists — only
   * populated when every item in the list has a current price at that
   * store. Real multi-category lists routinely have no such store; rather
   * than show a misleading "best store" computed from partial coverage,
   * this is left null and the S1 card omits the chip. Historic Low label
   * and the Retailer Synergy/savings-goal cards from the Stitch mock are
   * NOT computed here — deferred, see project.md, not faked.
   */
  bestPriceStore: { store: string; total: number } | null;
  /** True if paying the badge's `savingsAmount` would need `savingsAmount > 0` to be shown, false = show "CHECKING PRICES…" per the Stitch spec's own two-state badge. */
  hasSavingsData: boolean;
  savingsAmount: number;
  /** True if at least one item's cheapest current price is a real (non-DODGY, non-UNKNOWN) verified special. */
  hasVerifiedSpecial: boolean;
}

const EMPTY_SUMMARY: ListSummary = {
  itemCount: 0,
  totalPrice: null,
  hasPriceData: true,
  bestPriceStore: null,
  hasSavingsData: false,
  savingsAmount: 0,
  hasVerifiedSpecial: false,
};

/**
 * Shared price/deal lookups for one or more lists' worth of product ids.
 * Split out from `computeListSummary` (2026-08-08, egress pass) so a
 * caller with MULTIPLE lists -- like S1's own list grid -- can fetch this
 * ONCE for the union of every list's product ids instead of once per list.
 * Before this split, a user with N lists that shared even one product
 * triggered N separate `current_prices`/`dodgy_deals` round trips that
 * re-fetched overlapping rows -- real, avoidable egress on a free-tier
 * project, and pure waste since the data doesn't differ per list.
 */
export interface ListPriceLookups {
  cheapestByProduct: Map<string, CurrentPriceLookupRow>;
  /** Every current price row per product, including regular prices. */
  pricesByProduct?: Map<string, CurrentPriceLookupRow[]>;
  /** Cheapest currently-special price per product, when any store has one. */
  specialByProduct?: Map<string, CurrentPriceLookupRow>;
  /** Every verified live special per product, ordered with the primary offer first. */
  specialsByProduct?: Map<string, CurrentPriceLookupRow[]>;
  dealByProductStore: Map<string, DodgyDealsLookupRow>;
  storesByProduct: Map<string, Set<string>>;
  priceAtStore: Map<string, number>;
  allStoreIds: Set<string>;
}

const EMPTY_LOOKUPS: ListPriceLookups = {
  cheapestByProduct: new Map(),
  pricesByProduct: new Map(),
  specialByProduct: new Map(),
  specialsByProduct: new Map(),
  dealByProductStore: new Map(),
  storesByProduct: new Map(),
  priceAtStore: new Map(),
  allStoreIds: new Set(),
};

export async function fetchListPriceLookups(
  config: SupabaseRestConfig,
  productIds: string[]
): Promise<ListPriceLookups> {
  const ids = [...new Set(productIds)];
  if (!ids.length) return EMPTY_LOOKUPS;

  const [allPriceRows, dealRows] = await Promise.all([
    fetchByIds<CurrentPriceLookupRow>(config, "current_prices", "product_id", "product_id,store_id,price,is_special,regular_seen_at", ids),
    // 2026-08-12 (peer review, "efficiency deep dive" session): was
    // "dodgy_deals" (the live, non-materialized view) -- caught as a real
    // remaining gap after that session's dodgy_deals_cache fix, because
    // this ?product_id=in.(...) filter almost certainly can't be pushed
    // down into the view's CTEs (pre_sale/sale_start are each referenced
    // 2+ times downstream, so Postgres materializes them rather than
    // inlining -- the filter can only apply to the CTEs' already-computed
    // output, not narrow what they scan). Every Lists-page load was still
    // paying the view's full ~0.5-3.4s+ cost regardless of how few product
    // ids were actually requested. Read through the verified-membership view
    // over the same 15-minute materialized cache.
    fetchByIds<DodgyDealsLookupRow>(
      config,
      "published_dodgy_deals_cache",
      "product_id",
      [
        "product_id,store_id,verdict,normal_price,sale_price,saving_pct,reason",
        "sale_started_at,special_end_date,product_url,sale_unit_price,sale_unit_label",
        "unit_price_change_pct,unit_price_samples,unit_price_coverage_days,unit_price_max_span_days",
        "price_history_90d_low,price_history_90d_high,price_history_90d_avg",
        "price_history_90d_samples,price_history_90d_special_samples,price_history_90d_price_changes",
        "price_history_90d_days_tracked,price_history_90d_special_days",
        "regular_price_samples,regular_history_days,evidence_status,evidence_strength",
        "store_history_ready,classifier_version,cache_refreshed_at,specials_verified_at",
      ].join(","),
      ids,
    ),
  ]);

  const dealByProductStore = new Map<string, DodgyDealsLookupRow>();
  for (const row of dealRows) dealByProductStore.set(`${row.product_id}:${row.store_id}`, row);

  // A Chemist Warehouse row becomes a usable regular price only after a
  // product page confirms it and `regular_seen_at` is fresh. Until then the
  // stored amount may still be its last sale price, so don't use it for list
  // totals or fallbacks.
  const now = Date.now();
  const priceRows = allPriceRows.filter((row) => {
    if (row.store_id !== "chemistwarehouse") return true;
    const deal = dealByProductStore.get(`${row.product_id}:${row.store_id}`);
    if (row.is_special === true) return isVerifiedLiveSpecial(row, deal);
    const seenAt = Date.parse(row.regular_seen_at ?? "");
    return row.is_special === false
      && Number.isFinite(seenAt)
      && seenAt <= now + 5 * 60 * 1000
      && now - seenAt <= 35 * 24 * 60 * 60 * 1000;
  });

  // Cheapest current price per product, across any store.
  const cheapestByProduct = new Map<string, CurrentPriceLookupRow>();
  const pricesByProduct = new Map<string, CurrentPriceLookupRow[]>();
  for (const row of priceRows) {
    const productRows = pricesByProduct.get(row.product_id) ?? [];
    productRows.push(row);
    pricesByProduct.set(row.product_id, productRows);
    const existing = cheapestByProduct.get(row.product_id);
    if (!existing || row.price < existing.price) cheapestByProduct.set(row.product_id, row);
  }

  // A list item's deal availability must match the same verified live deal
  // source the deal-assessment page uses. `current_prices.is_special` alone
  // can be stale after a partial source run.
  // Keep every price that has both a current special flag and a matching live
  // deal row. The stable ordering prevents equal-price offers moving between
  // supermarket sections from one refresh to the next.
  const specialsByProduct = new Map<string, CurrentPriceLookupRow[]>();
  for (const row of priceRows) {
    if (!isVerifiedLiveSpecial(row, dealByProductStore.get(`${row.product_id}:${row.store_id}`))) continue;
    const rows = specialsByProduct.get(row.product_id) ?? [];
    rows.push(row);
    specialsByProduct.set(row.product_id, rows);
  }

  const specialByProduct = new Map<string, CurrentPriceLookupRow>();
  for (const [productId, rows] of specialsByProduct) {
    rows.sort((a, b) => {
      const priceDifference = a.price - b.price;
      if (priceDifference !== 0) return priceDifference;

      const dealA = dealByProductStore.get(`${productId}:${a.store_id}`);
      const dealB = dealByProductStore.get(`${productId}:${b.store_id}`);
      const savingA = Math.max(0, (dealA?.normal_price ?? a.price) - a.price);
      const savingB = Math.max(0, (dealB?.normal_price ?? b.price) - b.price);
      const savingDifference = savingB - savingA;
      if (savingDifference !== 0) return savingDifference;

      return a.store_id.localeCompare(b.store_id);
    });
    specialByProduct.set(productId, rows[0]);
  }

  const storesByProduct = new Map<string, Set<string>>();
  const priceAtStore = new Map<string, number>(); // `${productId}:${storeId}` -> price
  for (const row of priceRows) {
    if (!storesByProduct.has(row.product_id)) storesByProduct.set(row.product_id, new Set());
    storesByProduct.get(row.product_id)!.add(row.store_id);
    priceAtStore.set(`${row.product_id}:${row.store_id}`, row.price);
  }
  const allStoreIds = new Set(priceRows.map((r) => r.store_id));

  return { cheapestByProduct, pricesByProduct, specialByProduct, specialsByProduct, dealByProductStore, storesByProduct, priceAtStore, allStoreIds };
}

/** Pure -- no network calls -- computes one list's summary from lookups already fetched (possibly shared across several lists via `fetchListPriceLookups`). */
export function computeListSummaryFromLookups(items: ListItemRow[], lookups: ListPriceLookups): ListSummary {
  if (!items.length) return EMPTY_SUMMARY;

  const productIds = [...new Set(items.map((i) => i.product_id))];
  const quantityByProduct = new Map(items.map((i) => [i.product_id, i.quantity]));
  const { cheapestByProduct, dealByProductStore, storesByProduct, priceAtStore, allStoreIds } = lookups;

  let totalPrice = 0;
  let baselineTotal = 0;
  let sawAnyBaseline = false;
  let hasVerifiedSpecial = false;
  const hasPriceData = productIds.every((productId) => cheapestByProduct.has(productId));

  for (const productId of productIds) {
    const cheapest = cheapestByProduct.get(productId);
    if (!cheapest) continue; // no current price found for this product at all -- excluded from totals, not assumed $0
    const qty = quantityByProduct.get(productId) ?? 1;
    totalPrice += cheapest.price * qty;

    const deal = dealByProductStore.get(`${productId}:${cheapest.store_id}`);
    if (deal && deal.normal_price != null) {
      baselineTotal += deal.normal_price * qty;
      sawAnyBaseline = true;
    } else {
      baselineTotal += cheapest.price * qty; // no known "was" price -- assume no saving for this item, not a fabricated one
    }

    if (isVerifiedLiveSpecial(cheapest, deal) && deal && deal.verdict !== "DODGY" && deal.verdict !== "UNKNOWN") {
      hasVerifiedSpecial = true;
    }
  }

  // Best single-store total: only for stores with a price on every item in
  // THIS list. `storesByProduct`/`priceAtStore`/`allStoreIds` may contain
  // other lists' products too when lookups came from `fetchListPriceLookups`
  // over a multi-list union -- harmless, since every lookup here is keyed by
  // this list's own `productIds`, never iterated broadly.
  let bestPriceStore: ListSummary["bestPriceStore"] = null;
  for (const storeId of allStoreIds) {
    const coversEveryItem = productIds.every((pid) => storesByProduct.get(pid)?.has(storeId));
    if (!coversEveryItem) continue;
    const storeTotal = productIds.reduce((sum, pid) => {
      const qty = quantityByProduct.get(pid) ?? 1;
      return sum + (priceAtStore.get(`${pid}:${storeId}`) ?? 0) * qty;
    }, 0);
    if (!bestPriceStore || storeTotal < bestPriceStore.total) {
      bestPriceStore = { store: STORE_DISPLAY_FALLBACK[storeId] || titleCase(storeId), total: storeTotal };
    }
  }

  return {
    itemCount: items.length,
    totalPrice,
    hasPriceData,
    bestPriceStore,
    hasSavingsData: sawAnyBaseline,
    savingsAmount: Math.max(0, Math.round((baselineTotal - totalPrice) * 100) / 100),
    hasVerifiedSpecial,
  };
}

/** Product columns `buildListItemProductCard` below needs beyond the
 * `id,name,brand` `apps/mobile`'s `loadListsData` originally fetched for
 * each item's plain-text name label -- `category`/`image_url`/`unit_size`,
 * same 3 extra columns `fetchNonSpecialProductCards` already pulls from
 * `products` for its own similar "build a card from a lookup, not the
 * specials view" case just above in this file. */
export interface ListItemProductMeta {
  name: string;
  brand: string | null;
  category: string | null;
  image_url: string | null;
  unit_size: string | null;
}

/** Cheapest currently-listed price and its supermarket for one list item. */
export interface ListItemLowestPrice {
  price: number;
  store: string;
}

function buildListCurrentDeal(
  displayedPrice: CurrentPriceLookupRow,
  dealRow: DodgyDealsLookupRow | undefined,
  isOnLiveSpecial: boolean,
): CurrentDeal {
  // Only resolve a published assessment when the matching price is currently
  // special. A stale cache row must not make a regular Watchlist price look
  // like an active deal.
  const assessment = isOnLiveSpecial && dealRow
    ? resolvePublishedDealAssessment({ ...dealRow, sale_price: displayedPrice.price })
    : null;
  const verdict = assessment?.verdict ?? (isOnLiveSpecial ? "UNKNOWN" : null);
  const dealType: CurrentDeal["dealType"] = verdict
    ? verdict === "UNKNOWN" ? "Unverified Deal" : VIEW_VERDICT_TO_DEAL_TYPE[verdict]
    : "Fair Price";

  const originalPrice = dealRow?.normal_price ?? displayedPrice.price;
  const discountPercentage =
    originalPrice > displayedPrice.price ? Math.round((1 - displayedPrice.price / originalPrice) * 100) : 0;

  return {
    sourceProductId: displayedPrice.product_id,
    sourceStoreId: displayedPrice.store_id,
    store: STORE_DISPLAY_FALLBACK[displayedPrice.store_id] || titleCase(displayedPrice.store_id),
    price: displayedPrice.price,
    originalPrice,
    discountPercentage,
    dealType,
    wasArtificiallyInflated: dealType === "Dodgy Deal",
    reason: verdict ? VIEW_VERDICT_SHORT_REASON[verdict] : "Regular Price",
    explanation: dealRow?.reason ?? null,
    isOnSpecial: isOnLiveSpecial,
    saleStartedAt: dealRow?.sale_started_at ?? null,
    specialEndDate: dealRow?.special_end_date ?? null,
    scrapedAt: dealRow?.cache_refreshed_at ?? null,
    specialsVerifiedAt: dealRow?.specials_verified_at ?? null,
    productUrl: dealRow?.product_url ?? null,
    ninetyDayLow: dealRow?.price_history_90d_low ?? null,
    ninetyDayHigh: dealRow?.price_history_90d_high ?? null,
    ninetyDayAvg: dealRow?.price_history_90d_avg ?? null,
    ninetyDaySamples: dealRow?.price_history_90d_samples ?? null,
    ninetyDaySpecialSamples: dealRow?.price_history_90d_special_samples ?? null,
    ninetyDayPriceChanges: dealRow?.price_history_90d_price_changes ?? null,
    ninetyDayDaysTracked: dealRow?.price_history_90d_days_tracked ?? null,
    ninetyDaySpecialDays: dealRow?.price_history_90d_special_days ?? null,
    regularPriceSamples: dealRow?.regular_price_samples ?? null,
    regularHistoryDays: dealRow?.regular_history_days ?? null,
    evidenceStatus: dealRow?.evidence_status ?? null,
    evidenceStrength: dealRow?.evidence_strength ?? null,
    storeHistoryReady: dealRow?.store_history_ready ?? null,
    classifierVersion: dealRow?.classifier_version ?? null,
    unitPriceSamples: dealRow?.unit_price_samples ?? null,
    unitPriceCoverageDays: dealRow?.unit_price_coverage_days ?? null,
    unitPriceMaxSpanDays: dealRow?.unit_price_max_span_days ?? null,
    saleUnitPrice: dealRow?.sale_unit_price ?? null,
    saleUnitLabel: dealRow?.sale_unit_label ?? null,
    assessmentBasis: assessment?.assessmentBasis ?? null,
    isDodgyReviewCandidate: assessment?.isDodgyReviewCandidate ?? false,
  };
}

/**
 * Builds a full `ProductCard` for a single Watchlist product
 * item's product, reusing the exact `cheapestByProduct`/`dealByProductStore`
 * lookups `computeListSummaryFromLookups` just above already consumes for a
 * list's aggregate summary badge/total -- no extra network round trip
 * beyond the caller widening its own `products` select from `id,name,brand`
 * to also carry `category,image_url,unit_size` (see `ListItemProductMeta`
 * just above).
 *
 * Added 2026-08-20, Lists-page UX audit (Jay: "Ok proceed with these" on
 * "item rows are bare text, no image/price/verdict, unlike every other
 * product card in this app" / "split view items from rename" / "item tap
 * should open the deal page") -- lets `apps/mobile`'s list-item rows use
 * `ListItemProductCard.tsx` (a compact sibling of `ProductListCard.tsx`,
 * not a retrofit of it -- see that new file's own doc comment for why a
 * separate component rather than extending `ProductListCard` itself) for
 * the same image+price+verdict-badge treatment `ProductListCard` already
 * gives every OTHER product surface in this app (Home, Specials, search),
 * instead of the plain `<span>{name}</span>` row this replaces.
 *
 * The first `currentDeals` entry is the primary Watchlist offer; subsequent
 * entries are other verified live specials for the same product. When no
 * live special exists, the sole entry keeps the cheapest current price so
 * the greyed row remains useful. `priceHistory` and `description` stay
 * intentionally compact, while the deal/evidence fields are carried through
 * from the published cache so the Watchlist badge and deal page share one
 * assessment basis.
 *
 * Returns `null` when the product has no current price at all -- matches
 * `computeListSummaryFromLookups`'s own "excluded from totals, not assumed
 * $0" handling for that same case just above. The caller falls back to a
 * plain-text row for that one item rather than a card with a fabricated
 * price.
 */
export function buildListItemProductCard(
  productId: string,
  meta: ListItemProductMeta | undefined,
  lookups: ListPriceLookups
): ProductCard | null {
  if (!meta) return null;
  const cheapest = lookups.cheapestByProduct.get(productId);
  if (!cheapest) return null;

  const legacyPrimarySpecial = lookups.specialByProduct?.get(productId);
  const liveSpecials = lookups.specialsByProduct?.get(productId)
    ?? (legacyPrimarySpecial ? [legacyPrimarySpecial] : []);
  const rowsByStore = new Map<string, CurrentPriceLookupRow>();
  for (const row of lookups.pricesByProduct?.get(productId) ?? []) rowsByStore.set(row.store_id, row);
  // Keep the pure card-builder tests and older callers useful when they only
  // provide the derived special maps rather than the new all-store map.
  for (const row of liveSpecials) rowsByStore.set(row.store_id, row);
  rowsByStore.set(cheapest.store_id, cheapest);

  const currentRows = [...rowsByStore.values()];
  const verifiedSpecialRows = currentRows.filter((row) => (
    isVerifiedLiveSpecial(row, lookups.dealByProductStore.get(`${productId}:${row.store_id}`))
  ));
  const verifiedSpecialStoreIds = new Set(verifiedSpecialRows.map((row) => row.store_id));
  // Preserve the legacy pure-builder contract: callers that omit the derived
  // special map are asking us to trust the raw special flag, so an unmatched
  // row remains visibly unverified. The live fetch path always supplies the
  // map, allowing an orphaned special flag to fall back to a regular price.
  const legacyUnverifiedSpecialStoreIds = lookups.specialByProduct === undefined
    ? new Set(currentRows.filter((row) => row.is_special === true).map((row) => row.store_id))
    : new Set<string>();
  const regularRows = currentRows.filter((row) => !verifiedSpecialStoreIds.has(row.store_id));
  const sortByPriceThenStore = (a: CurrentPriceLookupRow, b: CurrentPriceLookupRow) =>
    a.price - b.price || a.store_id.localeCompare(b.store_id);
  verifiedSpecialRows.sort((a, b) => {
    const priceDifference = sortByPriceThenStore(a, b);
    if (priceDifference !== 0) return priceDifference;
    const dealA = lookups.dealByProductStore.get(`${productId}:${a.store_id}`);
    const dealB = lookups.dealByProductStore.get(`${productId}:${b.store_id}`);
    return Math.max(0, (dealB?.normal_price ?? b.price) - b.price)
      - Math.max(0, (dealA?.normal_price ?? a.price) - a.price);
  });
  regularRows.sort(sortByPriceThenStore);
  const orderedRows = [...verifiedSpecialRows, ...regularRows];
  const displayedPrice = orderedRows[0] ?? cheapest;
  const currentDeals = orderedRows.map((row) => buildListCurrentDeal(
    row,
    lookups.dealByProductStore.get(`${productId}:${row.store_id}`),
    verifiedSpecialStoreIds.has(row.store_id) || legacyUnverifiedSpecialStoreIds.has(row.store_id),
  ));

  return {
    id: productId,
    brand: titleCase(meta.brand) || "Unbranded",
    name: productTitleCase(meta.name),
    category: meta.category || "Grocery",
    image: meta.image_url || FALLBACK_PRODUCT_IMAGE,
    standardPrice: displayedPrice.price,
    unit: meta.unit_size || "",
    currentDeals,
    priceHistory: [],
    description: "",
  };
}

/**
 * Convenience single-list wrapper over `fetchListPriceLookups` +
 * `computeListSummaryFromLookups`, for callers with just one list (e.g. a
 * detail view). S1's own list grid does NOT use this -- it fetches lookups
 * once for all lists and calls `computeListSummaryFromLookups` directly per
 * list, via `loadListsPageData` just below.
 */
export async function computeListSummary(
  config: SupabaseRestConfig,
  items: ListItemRow[]
): Promise<ListSummary> {
  if (!items.length) return EMPTY_SUMMARY;
  const productIds = items.map((i) => i.product_id);
  const lookups = await fetchListPriceLookups(config, productIds);
  return computeListSummaryFromLookups(items, lookups);
}

/** Everything S1's own list grid (`apps/mobile/src/app/lists/page.tsx`) needs for one render pass -- see `loadListsPageData` just below. */
export interface ListsPageData {
  rows: ListRow[];
  grouped: Map<string, ListItemRow[]>;
  summaries: Map<string, ListSummary>;
  productMeta: Map<string, ListItemProductMeta>;
  itemCards: Map<string, ProductCard>;
  /** All current per-store offers needed for exact cross-supermarket comparisons. */
  pricesByProduct: Map<string, CurrentPriceLookupRow[]>;
  lowestPriceByProduct: Map<string, ListItemLowestPrice>;
}

interface ListsPageCacheEntry {
  promise: Promise<ListsPageData>;
  resolvedAt: number | null;
}

/** Exported for tests only, not part of the public API surface -- same convention `data.ts`'s own `__liveProductsCache` already established for its own request-dedup cache. */
export const __listsPageCache = new Map<string, ListsPageCacheEntry>();

const LISTS_PAGE_CACHE_TTL_MS = 60_000;

/**
 * Returns a resolved page snapshot for instant rendering on route return.
 * It deliberately includes expired entries: callers can paint that snapshot
 * while starting a normal `loadListsPageData(..., { forceRefresh: true })`
 * revalidation in the background.
 */
export function getCachedListsPageData(
  userId: string
): { promise: Promise<ListsPageData>; isFresh: boolean } | null {
  const cached = __listsPageCache.get(userId);
  if (!cached || cached.resolvedAt === null) return null;
  return {
    promise: cached.promise,
    isFresh: Date.now() - cached.resolvedAt < LISTS_PAGE_CACHE_TTL_MS,
  };
}

/**
 * The actual composite fetch -- moved here verbatim (2026-08-20, per Jay:
 * "Can we cache the lists in a smart way? so they don't need to be loaded
 * each time you select the lists tab") from what used to be
 * `apps/mobile/src/app/lists/page.tsx`'s own page-local `loadListsData`
 * callback. Same 5-step shape that file's own doc comment already
 * describes in detail (fetch the user's lists, fetch every list's items in
 * one round trip, fetch price lookups for the union of every item's
 * product id, fetch product meta for the same union, build one
 * `ProductCard` per item that currently has a price) -- moved, not
 * rewritten, so this is a caching wrapper around existing behavior, not a
 * new data pipeline.
 */
async function loadListsPageDataUncached(
  client: SupabaseClient,
  config: SupabaseRestConfig
): Promise<ListsPageData> {
  const rows = await fetchUserLists(client);

  const items = await fetchItemsForLists(
    client,
    rows.map((l) => l.id)
  );
  const grouped = new Map<string, ListItemRow[]>();
  for (const item of items) {
    if (!grouped.has(item.list_id)) grouped.set(item.list_id, []);
    grouped.get(item.list_id)!.push(item);
  }

  const productIds = [...new Set(items.map((item) => item.product_id))];
  const [lookups, productRows] = await Promise.all([
    fetchListPriceLookups(config, productIds),
    fetchByIds<{ id: string } & ListItemProductMeta>(
      config,
      "products",
      "id",
      "id,name,brand,category,image_url,unit_size",
      productIds
    ),
  ]);
  const summaries = new Map<string, ListSummary>(
    rows.map((list) => [list.id, computeListSummaryFromLookups(grouped.get(list.id) ?? [], lookups)])
  );

  const productMeta = new Map(
    productRows.map((p) => [
      p.id,
      { name: p.name, brand: p.brand, category: p.category, image_url: p.image_url, unit_size: p.unit_size },
    ])
  );

  const itemCards = new Map<string, ProductCard>();
  const lowestPriceByProduct = new Map<string, ListItemLowestPrice>();
  for (const productId of productIds) {
    const lowestPrice = lookups.cheapestByProduct.get(productId);
    if (lowestPrice) {
      lowestPriceByProduct.set(productId, {
        price: lowestPrice.price,
        store: STORE_DISPLAY_FALLBACK[lowestPrice.store_id] || titleCase(lowestPrice.store_id),
      });
    }
    const card = buildListItemProductCard(productId, productMeta.get(productId), lookups);
    if (card) itemCards.set(productId, card);
  }

  return { rows, grouped, summaries, productMeta, itemCards, pricesByProduct: lookups.pricesByProduct ?? new Map(), lowestPriceByProduct };
}

/**
 * Short-TTL, in-memory, per-user request-dedup cache around
 * `loadListsPageDataUncached` -- same `{promise, resolvedAt}` shape
 * `data.ts`'s own `loadLiveProductsDeduped` already established for the
 * exact same reason (collapse overlapping/rapid-repeat callers into one
 * fetch), keyed per `userId` here instead of per `(url, anonKey)` since
 * this data is user-scoped, not a shared public catalogue.
 *
 * `TTL = 60s` is a backstop, not the primary freshness mechanism -- the
 * primary mechanism is `invalidateListsPageCache` (just below), which
 * every mutator that touches `lists`/`list_items` calls right after a
 * successful write: `handleCreate`/`handleDelete`/`handleRename`/
 * `handleRemoveItem` in `lists/page.tsx` (via that file's own `reload()`),
 * and `AddToListButton.tsx`'s `handleToggle` (add/remove from Home/Search
 * cards, which mutates the exact same `list_items` rows this cache is
 * built from, even though that component never renders this page). Without
 * that second call site's invalidation, adding/removing an item from a
 * product card elsewhere in the app would leave a stale item count/total on
 * this page for up to the full 60s TTL after the user next opens it --
 * flagged here so a future new mutator of `list_items` doesn't miss it.
 * The 60s TTL exists only to self-heal if some future write path is ever
 * added without also calling the invalidator, same reasoning
 * `loadLiveProductsDeduped`'s own TTL comment gives for its 30s value,
 * just longer here since this data changes only on this user's own actions
 * (no external nightly-scrape-style refresh to guard against).
 */
export function loadListsPageData(
  client: SupabaseClient,
  config: SupabaseRestConfig,
  userId: string,
  options: { forceRefresh?: boolean } = {}
): Promise<ListsPageData> {
  const now = Date.now();
  const cached = __listsPageCache.get(userId);
  if (!options.forceRefresh && cached && (cached.resolvedAt === null || now - cached.resolvedAt < LISTS_PAGE_CACHE_TTL_MS)) {
    return cached.promise;
  }

  const promise = loadListsPageDataUncached(client, config);
  const entry: ListsPageCacheEntry = { promise, resolvedAt: null };
  __listsPageCache.set(userId, entry);
  promise.then(
    () => {
      entry.resolvedAt = Date.now();
    },
    () => {
      // Don't cache failures -- only evict if this is still the current
      // entry for this user (a newer call may have already replaced it).
      if (__listsPageCache.get(userId) === entry) __listsPageCache.delete(userId);
    }
  );
  return promise;
}

/**
 * Clears one user's cached lists-page data (or, with no argument, every
 * user's -- not expected to matter in a single-user browser session, kept
 * for symmetry/tests) so the next `loadListsPageData` call for that user
 * fetches fresh instead of serving a stale in-flight/resolved entry. Call
 * this immediately after any successful write to `lists`/`list_items` --
 * see `loadListsPageData`'s own doc comment above for the full list of
 * call sites this session wired it into.
 */
export function invalidateListsPageCache(userId?: string): void {
  if (userId) __listsPageCache.delete(userId);
  else __listsPageCache.clear();
}
