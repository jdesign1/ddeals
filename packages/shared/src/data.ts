/**
 * Live-catalogue data layer — direct TypeScript port of the fetch/grouping
 * pipeline in `Prototype/index.html` (ported 2026-08-08, matches the
 * "specials-only dodgy_deals architecture" as of commit `fa2abf70`).
 *
 * Source functions ported 1:1: `fetchAllRows`, `fetchByIds`, `buildMatchIndex`,
 * `mergeProductMeta`, `buildProductCardsFromSpecials`, `fetchNonSpecialProductCards`,
 * `loadLiveProducts`. Now includes both of the prototype's egress-saving
 * layers: the persistent, cross-session IndexedDB catalogue cache
 * (`catalogue-cache.ts`, ported 2026-08-08 after Jay asked specifically
 * about egress efficiency) AND `loadLiveProducts()`'s own short-TTL
 * in-memory request cache (added the same day, for a different reason --
 * real production 500s traced to concurrent callers, see its own doc
 * comment). The two compose: IndexedDB avoids re-fetching across page
 * loads/sessions, the in-memory layer avoids re-fetching across
 * *simultaneous* callers within one session when IndexedDB itself misses.
 *
 * Uses raw REST fetch against PostgREST (same pattern as the prototype),
 * not the `@supabase/supabase-js` client — kept consistent with the proven
 * live code path rather than introducing a second data-access pattern.
 *
 * Keep in sync with `Prototype/index.html` (source of truth) whenever the
 * view shape or grouping logic changes there.
 */

import {
  readCatalogueCache,
  readCatalogueCacheMetadata,
  writeCatalogueCache,
  writeCatalogueCacheMetadata,
  writeCataloguePublicationCheck,
} from "./catalogue-cache.ts";
import {
  createCatalogueArtifact,
  parseCatalogueArtifact,
  parseCatalogueVersion,
  type CatalogueArtifact,
  type CatalogueVersion,
} from "./catalogue-artifact.ts";
import { filterRecentlyVerifiedSpecials, missingVerifiedCoreSupermarketIds } from "./specials-freshness.ts";
import {
  INFLATED_REFERENCE_MIN_APPARENT_SAVING,
  MATERIAL_OVER_NORMAL_THRESHOLD,
  MIN_REGULAR_HISTORY_DAYS,
  MIN_REGULAR_PRICE_SAMPLES,
  PUMP_INFLATION_THRESHOLD,
  REAL_SAVER_THRESHOLD,
  SHRINKFLATION_THRESHOLD,
  type EvidenceStrength,
} from "./classify.ts";

export interface DodgyDealsRow {
  product_id: string;
  store_id: string;
  product_name: string | null;
  brand: string | null;
  category: string | null;
  store_name: string | null;
  sale_price: number;
  normal_price: number | null;
  saving_pct: number | null;
  /** Structured unit-price evidence emitted by the dodgy_deals view. */
  inflate_pct?: number | null;
  sale_unit_price?: number | null;
  sale_unit_label?: string | null;
  unit_price_change_pct?: number | null;
  unit_price_samples?: number | null;
  unit_price_coverage_days?: number | null;
  unit_price_max_span_days?: number | null;
  history_days?: number | null;
  special_label: string | null;
  was_price: number | null;
  special_end_date: string | null;
  image_url: string | null;
  unit_size: string | null;
  sale_started_at: string | null;
  product_url?: string | null;
  verdict: "DODGY" | "GENUINE" | "MARGINAL" | "UNKNOWN";
  reason: string | null;
  // Price History Insights (2026-08-19) -- real 90-day-calendar-window
  // stats from the dodgy_deals view's new `history_90d` CTE. See that
  // view's own "Feature (2026-08-19)" header comment for the NULL
  // contract: price_history_90d_samples is the single gate (NULL = no
  // price_history rows in the window, skip the insight); when it's
  // non-null the other columns are populated, and special_samples may
  // legitimately be 0 ("never on special" -- a real fact, not missing
  // data). REQUIRES migrations/20260819_dodgy_deals_price_history_
  // insights.sql to be applied to the live database BEFORE (or in the same
  // deploy as) this file's `select=` change below -- PostgREST 400s a
  // request for a column it doesn't recognize, and this same query backs
  // every page (Home, Specials, the deal page), not just the new carousel.
  // See project.md's 2026-08-19 session entry for deploy-order notes.
  price_history_90d_low?: number | null;
  price_history_90d_high?: number | null;
  price_history_90d_avg?: number | null;
  price_history_90d_samples?: number | null;
  price_history_90d_special_samples?: number | null;
  /** Count of distinct price changes in the rolling 90-day window (not scrape rows or special-flag flips). */
  price_history_90d_price_changes?: number | null;
  // Duration-weighted frequency (2026-08-20) -- see dodgy_deals_view.sql's
  // "Fix (2026-08-20)" header comment: price_history_90d_samples/
  // _special_samples above COUNT transition rows, not days -- misleading
  // as a "how often is this on special" stat (a single price-change event
  // 5 days ago reads as "100% of checks" even though it's only been
  // discounted 5 of the last 90 days). These two are duration-weighted --
  // actual days covered / actual days on special -- and are the columns
  // the UI's frequency stat should read, not the _samples pair. SAME
  // deploy-order requirement as above: REQUIRES migrations/20260820_
  // dodgy_deals_time_weighted_history.sql applied live before (or with)
  // adding these two names to the `select=` string below.
  price_history_90d_days_tracked?: number | null;
  price_history_90d_special_days?: number | null;
  /** Evidence metadata emitted by the classifier. */
  regular_price_samples?: number | null;
  regular_history_days?: number | null;
  evidence_status?: "SUFFICIENT" | "EARLY" | "INSUFFICIENT" | "LIMITED" | null;
  evidence_strength?: EvidenceStrength | null;
  store_history_ready?: boolean | null;
  classifier_version?: string | null;
  /** Timestamp of the materialized cache refresh that produced this row. */
  cache_refreshed_at?: string | null;
  /** Per-store verification timestamp used to expire cached specials safely. */
  specials_verified_at?: string | null;
}

export interface CurrentDeal {
  /** Exact retailer row identifiers used for low-egress detail revalidation. */
  sourceProductId?: string | null;
  sourceStoreId?: string | null;
  store: string;
  price: number;
  originalPrice: number;
  discountPercentage: number;
  dealType: "Dodgy Deal" | "Real Deal" | "Fair Price" | "Unverified Deal";
  wasArtificiallyInflated: boolean;
  /** A strong price-gap signal with duration-only evidence; not confirmed. */
  isDodgyReviewCandidate?: boolean;
  reason: string;
  explanation: string | null;
  isOnSpecial: boolean;
  saleStartedAt: string | null;
  specialEndDate: string | null;
  /** Timestamp of the catalogue scrape that produced this current deal. */
  scrapedAt?: string | null;
  /** When this store's complete specials snapshot was verified. */
  specialsVerifiedAt?: string | null;
  /** Canonical retailer product page URL, when the scraper captured one. */
  productUrl?: string | null;
  /** Price History Insights (2026-08-19) -- see DodgyDealsRow's own doc
   * comment for the NULL contract. All null/0 on cards built by
   * fetchNonSpecialProductCards (no dodgy_deals row backs those). */
  ninetyDayLow: number | null;
  ninetyDayHigh: number | null;
  ninetyDayAvg: number | null;
  ninetyDaySamples: number | null;
  ninetyDaySpecialSamples: number | null;
  /** Distinct recorded price transitions in this product/store's last 90 days. */
  ninetyDayPriceChanges?: number | null;
  /** Duration-weighted frequency (2026-08-20) -- see DodgyDealsRow's own
   * doc comment. Use these for "how often is this on special" display,
   * not ninetyDaySamples/ninetyDaySpecialSamples (event counts). */
  ninetyDayDaysTracked: number | null;
  ninetyDaySpecialDays: number | null;
  /** Regular-price evidence used by the classifier for this supermarket. */
  regularPriceSamples?: number | null;
  regularHistoryDays?: number | null;
  /** Evidence metadata used to keep incomplete-history specials neutral. */
  evidenceStatus?: "SUFFICIENT" | "EARLY" | "INSUFFICIENT" | "LIMITED" | null;
  evidenceStrength?: EvidenceStrength | null;
  storeHistoryReady?: boolean | null;
  classifierVersion?: string | null;
  unitPriceSamples?: number | null;
  unitPriceCoverageDays?: number | null;
  unitPriceMaxSpanDays?: number | null;
  /** Retailer-provided comparative price for the current sale unit. */
  saleUnitPrice?: number | null;
  saleUnitLabel?: string | null;
  /** The assessment was refined by an independent 90-day price signal. */
  assessmentBasis?: HistoricalAssessmentBasis | null;
}

export type HistoricalAssessmentBasis =
  | "NINETY_DAY_LOW"
  | "NINETY_DAY_NEAR_LOW"
  | "NINETY_DAY_ESTABLISHED_FAIR"
  | "NINETY_DAY_ABOVE_AVERAGE";

/** A sparse price/special-state transition from the retailer history table. */
export interface PriceHistoryPoint {
  price: number;
  isSpecial: boolean;
  scrapedAt: string;
}

export interface ProductCard {
  id: string;
  brand: string;
  name: string;
  category: string;
  image: string;
  standardPrice: number;
  unit: string;
  currentDeals: CurrentDeal[];
  priceHistory: [];
  description: string;
}

export interface SupabaseRestConfig {
  url: string;
  anonKey: string;
  /** Optional public JSON endpoint served through a CDN or Vercel CDN route. */
  catalogueUrl?: string;
  /** Small CDN-cached publication marker; the full catalogue is fetched only when it changes. */
  catalogueVersionUrl?: string;
  /** Temporary migration escape hatch; keep disabled on the launch path. */
  allowDirectCatalogueFallback?: boolean;
}

/** A current, published special that is cheaper than its previous recorded special price. */
export interface RecentSpecialPriceDrop {
  productId: string;
  storeId: string;
  currentPrice: number;
  changedAt: string;
}

export const STORE_DISPLAY_FALLBACK: Record<string, string> = {
  newworld: "New World",
  paknsave: "PAK'nSAVE",
  woolworths: "Woolworths",
  foursquare: "Four Square",
  supervalue: "SuperValue",
  chemistwarehouse: "Chemist Warehouse",
};

export const FALLBACK_PRODUCT_IMAGE = "https://placehold.co/300x300?text=No+Image";

// Keyed on exactly the non-UNKNOWN verdict values (not a loose Record<string, ...>) so
// that if a new verdict value is ever added to the `dodgy_deals` view, TypeScript flags
// every lookup site instead of silently producing `dealType: undefined` at runtime — pure
// type-level tightening, does not change the ported runtime behavior below.
export const VIEW_VERDICT_TO_DEAL_TYPE: Record<
  Exclude<DodgyDealsRow["verdict"], "UNKNOWN">,
  CurrentDeal["dealType"]
> = {
  DODGY: "Dodgy Deal",
  GENUINE: "Real Deal",
  MARGINAL: "Fair Price",
};

export const VIEW_VERDICT_SHORT_REASON: Record<string, string> = {
  DODGY: "Artificial Discount (Was-Is Trap)",
  GENUINE: "Genuine Sale",
  MARGINAL: "Fair Price",
  UNKNOWN: "Not Enough History",
};

/**
 * A deliberately separate review threshold for duration-only evidence. This
 * does not change the upstream verdict: it only identifies a narrow group of
 * unknown rows worth showing in the Dodgy review filter. A single long-held
 * baseline can be stale, so the price gap must be materially larger than the
 * normal 5% Dodgy threshold before we surface it for more checking.
 */
export const DODGY_REVIEW_OVER_NORMAL_THRESHOLD = 15;

/** Minimum observations before a 90-day low can independently support a read. */
export const HISTORICAL_SAVER_MIN_SAMPLES = 6;
/** Require either repeated special-state observations or a held current low. */
export const HISTORICAL_SAVER_MIN_SPECIAL_SAMPLES = 2;
/** A current low held for two tracked days is not treated as a one-off dip. */
export const HISTORICAL_SAVER_MIN_CURRENT_LOW_DAYS = 2;
/** Minimum duration of usable 90-day tracking before a historical low is trusted. */
export const HISTORICAL_SAVER_MIN_TRACKED_DAYS = 45;
/** Require a meaningful regular-price window, not a catalogue made up of specials. */
export const HISTORICAL_SAVER_MIN_REGULAR_DAYS = 14;
/** The current low must beat the 90-day average by at least this percentage. */
export const HISTORICAL_SAVER_MIN_AVERAGE_DISCOUNT = 5;
/** The current low must sit materially below the observed 90-day high. */
export const HISTORICAL_SAVER_MIN_HIGH_DISCOUNT = 10;
/** A near-low fair price can sit slightly above the recorded low. */
export const HISTORICAL_FAIR_MAX_LOW_GAP = 3;
/** A near-low fair price still needs a meaningful 90-day average discount. */
export const HISTORICAL_FAIR_MIN_AVERAGE_DISCOUNT = 3;
/** A near-low fair price must remain below a materially higher 90-day peak. */
export const HISTORICAL_FAIR_MIN_HIGH_DISCOUNT = 5;
/** Allow a one-cent rounding difference between the current price and the recorded low. */
export const HISTORICAL_SAVER_LOW_TOLERANCE = 0.01;
/** A broader Fair Price read needs more observations than a near-low read. */
export const HISTORICAL_ESTABLISHED_FAIR_MIN_SAMPLES = 8;
/** Minimum published 90-day samples for a cautious history-only Fair Price read. */
export const HISTORICAL_OBSERVED_FAIR_MIN_SAMPLES = 4;
/** A modest average premium is still fair when the independent history is robust. */
export const HISTORICAL_ESTABLISHED_FAIR_MIN_AVERAGE_DISCOUNT = -5;
/** Keep the fair read below a meaningfully higher observed high. */
export const HISTORICAL_ESTABLISHED_FAIR_MIN_HIGH_DISCOUNT = 5;
/** Keep Fair Price below the material 5% over-normal Dodgy threshold. */
export const HISTORICAL_ESTABLISHED_FAIR_MAX_NORMAL_PREMIUM = 5;
/** A fair-history signal needs more than one special observation. */
export const HISTORICAL_ESTABLISHED_FAIR_MIN_SPECIAL_SAMPLES = 2;
/** Do not call a price fair when it sits in the top quarter of its observed range. */
export const HISTORICAL_ESTABLISHED_FAIR_MAX_RANGE_POSITION = 0.75;
/** A genuine recent discount is not a Real Saver when it is this far above the 90-day average. */
export const HISTORICAL_ABOVE_AVERAGE_MIN_GAP = 5;

/**
 * The published fields required to resolve a user-facing verdict. This is
 * intentionally a structural subset rather than `DodgyDealsRow`: the
 * Watchlist cache has no need to fetch product presentation fields, while
 * the deal page receives the complete row. Keeping the resolver's input
 * narrow lets both surfaces use exactly the same assessment rules.
 */
export type PublishedAssessmentRow = {
  verdict: DodgyDealsRow["verdict"];
  sale_price?: number | null;
  normal_price?: number | null;
  saving_pct?: number | null;
  reason?: string | null;
  sale_started_at?: string | null;
  /** Pre-sale lift signal; historical refinement stays conservative when present. */
  inflate_pct?: number | null;
  /** Published older regular baseline used by the narrow inflated-reference promotion. */
  was_price?: number | null;
  regular_price_samples?: number | null;
  regular_history_days?: number | null;
  /** Structured unit-price signal; historical refinement must not override it. */
  unit_price_change_pct?: number | null;
  unit_price_samples?: number | null;
  classifier_version?: string | null;
  evidence_status?: DodgyDealsRow["evidence_status"];
  evidence_strength?: DodgyDealsRow["evidence_strength"];
  store_history_ready?: boolean | null;
  price_history_90d_low?: number | null;
  price_history_90d_high?: number | null;
  price_history_90d_avg?: number | null;
  price_history_90d_samples?: number | null;
  price_history_90d_special_samples?: number | null;
  price_history_90d_price_changes?: number | null;
  price_history_90d_days_tracked?: number | null;
  price_history_90d_special_days?: number | null;
};

type HistoricalAssessmentRow = Pick<PublishedAssessmentRow, "verdict">
  & Partial<Omit<PublishedAssessmentRow, "verdict">>;

/**
 * Produces an independent historical signal for published rows when the
 * rolling history can refine the primary classifier. This is deliberately narrower than "current
 * price is below the 90-day high": it needs a sustained observation window,
 * a real regular-price period, a meaningful average/high separation, and a
 * current price at or near the recorded low. A separate established-Fair
 * branch permits a wider position in the observed range when the current
 * normal reference or a sustained, repeated 90-day price pattern supports
 * that interpretation. It allows a modest average premium (up to 5%) because
 * a product can still be a fair buy without being close to its absolute low.
 * A separate above-average branch keeps a robust but non-standout price out of the "Needs more history"
 * state, including when the primary classifier is still UNKNOWN. The
 * published aggregate does not expose low-specific recurrence yet, so the
 * low/near-low gate uses repeated special-state observations or a current low
 * held for at least two calendar days. A one-off low remains neutral.
 */
function getHistoricalAssessmentBasis(row: HistoricalAssessmentRow): HistoricalAssessmentBasis | null {
  if (
    row.verdict === "DODGY"
  ) {
    return null;
  }

  const salePrice = Number(row.sale_price);
  const low = Number(row.price_history_90d_low);
  const high = Number(row.price_history_90d_high);
  const average = Number(row.price_history_90d_avg);
  const samples = Number(row.price_history_90d_samples);
  const specialSamples = row.price_history_90d_special_samples == null ? null : Number(row.price_history_90d_special_samples);
  const trackedDays = Number(row.price_history_90d_days_tracked);
  const specialDays = row.price_history_90d_special_days == null ? NaN : Number(row.price_history_90d_special_days);
  const priceChanges = row.price_history_90d_price_changes == null ? null : Number(row.price_history_90d_price_changes);
  const normalPrice = row.normal_price == null ? null : Number(row.normal_price);
  const saleStartedAt = row.sale_started_at ? Date.parse(row.sale_started_at) : NaN;
  const currentLowDays = Number.isFinite(saleStartedAt)
    ? Math.max(0, (Date.now() - saleStartedAt) / (24 * 60 * 60 * 1000))
    : null;

  if (
    ![salePrice, low, high, average, samples, trackedDays, specialDays].every(Number.isFinite)
    || salePrice <= 0
    || low <= 0
    || high <= low
    || average <= 0
  ) return null;

  // The backend view excludes any long-history refinement when the current
  // unit-price evidence indicates shrinkflation. Keep the client resolver in
  // lockstep so Watchlist/deal-card reads cannot turn a known unit-value trap
  // into Fair Price merely because the 90-day aggregate looks attractive.
  const savingPct = row.saving_pct == null ? null : Number(row.saving_pct);
  const inflatePct = row.inflate_pct == null ? null : Number(row.inflate_pct);
  const unitPriceChangePct = row.unit_price_change_pct == null ? null : Number(row.unit_price_change_pct);
  if (
    savingPct != null
    && Number.isFinite(savingPct)
    && savingPct >= 3
    && unitPriceChangePct != null
    && Number.isFinite(unitPriceChangePct)
    && unitPriceChangePct > -SHRINKFLATION_THRESHOLD
  ) {
    return null;
  }
  // The published row does not expose the pump signal's repeated-lift detail,
  // so be conservative when its aggregate pre-sale lift is already material:
  // the backend only promotes this class when the saving is a real-saver-sized
  // discount or when repeated-lift checks prove it is safe.
  if (
    savingPct != null
    && Number.isFinite(savingPct)
    && savingPct < REAL_SAVER_THRESHOLD
    && inflatePct != null
    && Number.isFinite(inflatePct)
    && inflatePct >= PUMP_INFLATION_THRESHOLD
  ) {
    return null;
  }

  const currentIsAtLow = salePrice <= low + HISTORICAL_SAVER_LOW_TOLERANCE;
  const hasRepeatedOrHeldLow =
    (specialSamples != null && specialSamples >= HISTORICAL_SAVER_MIN_SPECIAL_SAMPLES)
    || (currentLowDays != null && currentLowDays >= HISTORICAL_SAVER_MIN_CURRENT_LOW_DAYS);
  const averageDiscount = ((average - salePrice) / average) * 100;
  const highDiscount = ((high - salePrice) / high) * 100;
  const lowGapPct = ((salePrice - low) / low) * 100;
  const rangePosition = (salePrice - low) / (high - low);

  // Some stores provide enough 90-day price-state history to describe a
  // fair price even when the recent regular-price baseline is missing. Keep
  // this fallback Fair-only: require repeated specials, at least two price
  // changes, meaningful regular-price duration, and a current price in the
  // lower 75% of a non-flat range. It must not override a known Dodgy or
  // recent unit-price/pump signal.
  const hasReliableObservedFairHistory =
    row.verdict === "UNKNOWN"
    && (row.evidence_status === "EARLY"
      || row.evidence_status === "INSUFFICIENT"
      || row.evidence_status === "LIMITED")
    && row.store_history_ready === true
    && samples >= HISTORICAL_OBSERVED_FAIR_MIN_SAMPLES
    && trackedDays >= HISTORICAL_SAVER_MIN_TRACKED_DAYS
    && specialDays >= 0
    && specialDays <= trackedDays
    && trackedDays - specialDays >= HISTORICAL_SAVER_MIN_REGULAR_DAYS
    && specialSamples != null
    && Number.isFinite(specialSamples)
    && specialSamples >= HISTORICAL_SAVER_MIN_SPECIAL_SAMPLES
    && priceChanges != null
    && Number.isFinite(priceChanges)
    && priceChanges >= 2
    && salePrice > low + HISTORICAL_SAVER_LOW_TOLERANCE
    && high > low
    && rangePosition <= HISTORICAL_ESTABLISHED_FAIR_MAX_RANGE_POSITION
    && averageDiscount >= HISTORICAL_ESTABLISHED_FAIR_MIN_AVERAGE_DISCOUNT
    && highDiscount >= HISTORICAL_ESTABLISHED_FAIR_MIN_HIGH_DISCOUNT
    && (normalPrice == null
      || (Number.isFinite(normalPrice)
        && normalPrice > 0
        && salePrice <= normalPrice * (1 + HISTORICAL_ESTABLISHED_FAIR_MAX_NORMAL_PREMIUM / 100)));
  if (hasReliableObservedFairHistory) return "NINETY_DAY_ESTABLISHED_FAIR";

  if (
    samples < HISTORICAL_SAVER_MIN_SAMPLES
    || trackedDays < HISTORICAL_SAVER_MIN_TRACKED_DAYS
    || specialDays < 0
    || specialDays > trackedDays
    || trackedDays - specialDays < HISTORICAL_SAVER_MIN_REGULAR_DAYS
    || (specialSamples != null && (!Number.isFinite(specialSamples) || specialSamples < 0))
    // A missing transition count means we cannot tell whether this is a
    // repeatable low or simply one sparse observation. Do not promote legacy
    // rows until the rolling-history aggregate is complete.
    || priceChanges == null
    || !Number.isFinite(priceChanges)
    || priceChanges < 2
  ) {
    return null;
  }

  if (hasRepeatedOrHeldLow) {
    if (
      currentIsAtLow
      && averageDiscount >= HISTORICAL_SAVER_MIN_AVERAGE_DISCOUNT
      && highDiscount >= HISTORICAL_SAVER_MIN_HIGH_DISCOUNT
    ) {
      return "NINETY_DAY_LOW";
    }

    if (
      lowGapPct >= 0
      && lowGapPct <= HISTORICAL_FAIR_MAX_LOW_GAP
      && averageDiscount >= HISTORICAL_FAIR_MIN_AVERAGE_DISCOUNT
      && highDiscount >= HISTORICAL_FAIR_MIN_HIGH_DISCOUNT
    ) {
      return "NINETY_DAY_NEAR_LOW";
    }
  }

  if (
    samples >= HISTORICAL_ESTABLISHED_FAIR_MIN_SAMPLES
    && specialSamples != null
    && specialSamples >= HISTORICAL_ESTABLISHED_FAIR_MIN_SPECIAL_SAMPLES
    && normalPrice != null
    && Number.isFinite(normalPrice)
    && normalPrice > 0
    && salePrice <= normalPrice * (1 + HISTORICAL_ESTABLISHED_FAIR_MAX_NORMAL_PREMIUM / 100)
    && rangePosition <= HISTORICAL_ESTABLISHED_FAIR_MAX_RANGE_POSITION
    && averageDiscount >= HISTORICAL_ESTABLISHED_FAIR_MIN_AVERAGE_DISCOUNT
    && highDiscount >= HISTORICAL_ESTABLISHED_FAIR_MIN_HIGH_DISCOUNT
  ) {
    return "NINETY_DAY_ESTABLISHED_FAIR";
  }

  // Keep the older above-average tempering rule conservative: unlike the
  // established-Fair branch above it still needs a repeated/held special
  // signal, so a sparse legacy row cannot be re-labelled from one aggregate.
  if (!hasRepeatedOrHeldLow) return null;

  if (
    averageDiscount <= -HISTORICAL_ABOVE_AVERAGE_MIN_GAP
    && highDiscount >= HISTORICAL_ESTABLISHED_FAIR_MIN_HIGH_DISCOUNT
    && rangePosition <= HISTORICAL_ESTABLISHED_FAIR_MAX_RANGE_POSITION
    && (normalPrice == null
      || (Number.isFinite(normalPrice)
        && normalPrice > 0
        && salePrice <= normalPrice * (1 + MATERIAL_OVER_NORMAL_THRESHOLD / 100)))
  ) {
    return "NINETY_DAY_ABOVE_AVERAGE";
  }

  return null;
}

export function isStrongHistoricalSaver(row: HistoricalAssessmentRow): boolean {
  return getHistoricalAssessmentBasis(row) === "NINETY_DAY_LOW";
}

export function isStrongHistoricalFairPrice(row: HistoricalAssessmentRow): boolean {
  const basis = getHistoricalAssessmentBasis(row);
  return basis === "NINETY_DAY_NEAR_LOW"
    || basis === "NINETY_DAY_ESTABLISHED_FAIR"
    || basis === "NINETY_DAY_ABOVE_AVERAGE";
}

/**
 * Identifies a possible Dodgy signal without converting it into a confirmed
 * Dodgy verdict. Every condition is required so early, incomplete, legacy,
 * and store-history-not-ready rows remain neutral.
 */
export function isDodgyReviewCandidate(row: PublishedAssessmentRow): boolean {
  if (
    row.verdict !== "UNKNOWN" ||
    row.evidence_status !== "SUFFICIENT" ||
    row.evidence_strength !== "DURATION_ONLY" ||
    row.store_history_ready !== true ||
    row.normal_price == null ||
    row.normal_price <= 0
  ) {
    return false;
  }

  return row.sale_price != null
    && row.sale_price > row.normal_price * (1 + DODGY_REVIEW_OVER_NORMAL_THRESHOLD / 100);
}

/**
 * Promotes the narrow inflated-reference signal for published rows while the
 * upstream cache rolls forward to the matching classifier. The row must carry
 * an established older baseline, a measured pre-sale lift, and a retailer
 * reference price that is both short-lived and materially above the current
 * price. This deliberately does not treat a price above the 90-day average as
 * Dodgy on its own.
 */
function hasInflatedReferencePriceSignal(row: PublishedAssessmentRow): boolean {
  if (row.verdict !== "UNKNOWN" || row.evidence_status !== "EARLY") return false;
  if (row.store_history_ready === false) return false;

  const salePrice = Number(row.sale_price);
  const olderNormalPrice = Number(row.normal_price);
  const referencePrice = Number(row.was_price);
  const inflatePct = Number(row.inflate_pct);
  const regularSamples = Number(row.regular_price_samples);
  const regularDays = Number(row.regular_history_days);
  if (![salePrice, olderNormalPrice, referencePrice, inflatePct, regularSamples, regularDays].every(Number.isFinite)) return false;
  if (salePrice <= 0 || olderNormalPrice <= 0 || referencePrice <= 0) return false;
  if (regularSamples < MIN_REGULAR_PRICE_SAMPLES || regularDays < MIN_REGULAR_HISTORY_DAYS) return false;

  const referenceLiftPct = ((referencePrice - olderNormalPrice) / olderNormalPrice) * 100;
  const apparentSavingPct = ((referencePrice - salePrice) / referencePrice) * 100;
  return inflatePct >= PUMP_INFLATION_THRESHOLD
    && referenceLiftPct >= PUMP_INFLATION_THRESHOLD
    && apparentSavingPct >= INFLATED_REFERENCE_MIN_APPARENT_SAVING
    && salePrice > olderNormalPrice * (1 + MATERIAL_OVER_NORMAL_THRESHOLD / 100)
    // The published row does not expose the exact recent span. A measured
    // inflate_pct is required, while the regular-history gates above keep a
    // single sparse baseline from being promoted.
    && referencePrice > salePrice;
}

/**
 * Keeps client-side compatibility during the view/cache rollout. Evidence-aware
 * rows trust the backend's reason-specific verdict. Older evidence-aware cache
 * rows that called a duration-only unit signal Dodgy are downgraded until the
 * new unit coverage fields arrive; genuinely above-normal prices remain Dodgy.
 * Completely legacy rows retain their old text fallback until they are replaced.
 */
function effectiveViewVerdict(row: PublishedAssessmentRow): DodgyDealsRow["verdict"] {
  if (hasInflatedReferencePriceSignal(row)) return "DODGY";
  // Rows from the migration window have no evidence_status at all; preserve
  // their legacy verdict contract. Once the field is present, only SUFFICIENT
  // evidence may publish a directional verdict.
  if (row.evidence_status != null && row.evidence_status !== "SUFFICIENT") return "UNKNOWN";
  if (row.verdict !== "DODGY" || row.normal_price == null || row.normal_price <= 0 || row.sale_price == null) return row.verdict;

  if (
    row.evidence_status != null &&
    row.evidence_strength === "DURATION_ONLY" &&
    row.unit_price_samples == null &&
    row.classifier_version !== "20260830-v2" &&
    row.classifier_version !== "20260830-v3" &&
    row.classifier_version !== "20260830-v4" &&
    row.sale_price <= row.normal_price * (1 + MATERIAL_OVER_NORMAL_THRESHOLD / 100)
  ) {
    return row.saving_pct != null && row.saving_pct >= REAL_SAVER_THRESHOLD ? "GENUINE" : "MARGINAL";
  }

  const reason = (row.reason || "").toLowerCase();
  // Prefer the structured numeric signal so future retailer wording changes
  // cannot hide a shrinkflation verdict. The text check remains only for old
  // cache rows that predate unit_price_change_pct, including Woolworths' legacy
  // "price per ... / smaller pack" wording.
  const hasStructuredShrinkflationSignal =
    row.saving_pct != null &&
    row.saving_pct > 0 &&
    row.unit_price_change_pct != null &&
    row.unit_price_change_pct > -SHRINKFLATION_THRESHOLD;
  const hasLegacyTextDodgySignal =
    row.evidence_status == null &&
    /pack size|smaller pack|unit price|price per|\$\/unit|raised|inflated|pump/.test(reason);
  const hasIndependentDodgySignal = hasStructuredShrinkflationSignal || hasLegacyTextDodgySignal;

  const increasePct = ((row.sale_price - row.normal_price) / row.normal_price) * 100;

  if (!hasIndependentDodgySignal && increasePct <= MATERIAL_OVER_NORMAL_THRESHOLD) return "MARGINAL";
  return row.verdict;
}

export interface PublishedDealAssessment {
  verdict: DodgyDealsRow["verdict"];
  assessmentBasis: HistoricalAssessmentBasis | null;
  isDodgyReviewCandidate: boolean;
}

/**
 * Single source of truth for the published deal assessment. Catalogue rows,
 * Watchlist rows, and any future compact product surface should call this
 * before mapping a verdict to display copy.
 */
export function resolvePublishedDealAssessment(row: PublishedAssessmentRow): PublishedDealAssessment {
  const inflatedReferenceSignal = hasInflatedReferencePriceSignal(row);
  const assessmentBasis = inflatedReferenceSignal ? null : getHistoricalAssessmentBasis(row);
  const verdict = inflatedReferenceSignal
    ? "DODGY"
    : assessmentBasis === "NINETY_DAY_LOW"
    ? "GENUINE"
    : assessmentBasis === "NINETY_DAY_NEAR_LOW"
      || assessmentBasis === "NINETY_DAY_ESTABLISHED_FAIR"
      || assessmentBasis === "NINETY_DAY_ABOVE_AVERAGE"
      ? "MARGINAL"
      : effectiveViewVerdict(row);

  return {
    verdict,
    assessmentBasis,
    isDodgyReviewCandidate: isDodgyReviewCandidate(row),
  };
}

export const titleCase = (s: string | null | undefined): string =>
  (s || "").replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Product names use title case for catalogue readability, but the generic
 * word-boundary rule also turns possessives such as "Banana's" into
 * "Banana'S". Keep apostrophe names such as "Pak'Nsave" intact while fixing
 * the common lowercase possessive suffix.
 */
export const productTitleCase = (s: string | null | undefined): string =>
  titleCase(s).replace(/(['’])S(?=$|[\s.,;:!?()[\]{}])/g, "$1s");

/**
 * PostgREST can cap responses (commonly at 1000 rows) even when the caller
 * requests a larger range. Fetches page 1 with `Prefer: count=exact`, then
 * uses the number of rows actually returned as the real page size before
 * firing the remaining pages in parallel. This matters when callers ask for
 * 20,000 rows but the API returns only 1,000: the old implementation treated
 * that short response as complete and silently dropped everything after row
 * 1,000.
 */
export async function fetchAllRows<T = Record<string, unknown>>(
  config: SupabaseRestConfig,
  path: string,
  pageSize = 1000,
  signal?: AbortSignal
): Promise<T[]> {
  const page = pageSize;
  const MAX_PAGES = 100; // safety cap based on the number of rows the server actually returns per page

  const fetchPage = async (start: number, count: number, extraHeaders?: Record<string, string>) => {
    const res = await fetch(`${config.url}/rest/v1/${path}`, {
      cache: "no-store",
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${config.anonKey}`,
        "Range-Unit": "items",
        Range: `${start}-${start + count - 1}`,
        ...extraHeaders,
      },
      signal,
    });
    if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
    return res;
  };

  const firstRes = await fetchPage(0, page, { Prefer: "count=exact" });
  const firstData = (await firstRes.json()) as T[];
  const contentRange = firstRes.headers.get("content-range"); // e.g. "0-999/12702"
  const returnedRange = contentRange?.split("/")[0];
  const [returnedStart, returnedEnd] = returnedRange?.split("-").map(Number) ?? [0, firstData.length - 1];
  const actualPageSize = returnedEnd >= returnedStart ? returnedEnd - returnedStart + 1 : firstData.length;
  const total =
    contentRange && contentRange.includes("/") ? parseInt(contentRange.split("/")[1], 10) : NaN;

  if (!Number.isFinite(total) || actualPageSize <= 0 || total <= firstData.length) {
    return firstData; // no exact count available, or that one page was everything
  }

  const remainingPages = Math.ceil((total - firstData.length) / actualPageSize);
  if (remainingPages > MAX_PAGES - 1) {
    throw new Error(`${path} -> response exceeds safe pagination limit of ${MAX_PAGES * actualPageSize} rows`);
  }
  const restResponses = await Promise.all(
    Array.from({ length: remainingPages }, (_, i) => fetchPage(firstData.length + actualPageSize * i, page))
  );
  const restData = await Promise.all(restResponses.map((res) => res.json() as Promise<T[]>));
  return firstData.concat(...restData);
}

/**
 * Fetch current specials that became cheaper than their previous recorded
 * special price during the last seven days. The database view does the
 * indexed history comparison; the caller intersects these source IDs and
 * prices with the loaded catalogue before showing or linking any offer.
 */
export async function fetchRecentSpecialPriceDrops(
  config: SupabaseRestConfig,
  signal?: AbortSignal,
): Promise<RecentSpecialPriceDrop[]> {
  const rows = await fetchAllRows<{
    product_id: string | null;
    store_id: string | null;
    current_price: number | string | null;
    changed_at: string | null;
  }>(
    config,
    "recent_special_price_drops?select=product_id,store_id,current_price,changed_at&order=changed_at.desc",
    1000,
    signal,
  );

  return rows.flatMap((row) => {
    const currentPrice = Number(row.current_price);
    const changedAt = row.changed_at ? Date.parse(row.changed_at) : NaN;
    if (
      !row.product_id
      || !row.store_id
      || !Number.isFinite(currentPrice)
      || currentPrice <= 0
      || !Number.isFinite(changedAt)
    ) return [];
    return [{ productId: row.product_id, storeId: row.store_id, currentPrice, changedAt: row.changed_at as string }];
  });
}

/** Batched `in.(...)` lookups, chunked to stay under PostgREST/URL length limits. */
export async function fetchByIds<T = Record<string, unknown>>(
  config: SupabaseRestConfig,
  path: string,
  column: string,
  select: string,
  ids: string[],
  chunkSize = 100
): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const url = `${config.url}/rest/v1/${path}?select=${select}&${column}=in.(${chunk.join(",")})`;
      const res = await fetch(url, {
        cache: "no-store",
        headers: { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` },
      });
      if (!res.ok) throw new Error(`${path} in-lookup -> HTTP ${res.status}`);
      return res.json() as Promise<T[]>;
    })
  );
  return results.flat();
}

export interface MatchIndex {
  find: (x: string) => string;
  edgeCount: number;
}

/**
 * Union-find over `products.canonical_product_id` only. This is the identity
 * boundary for a product card: an explicit canonical link means the retailer
 * rows represent the same product. `app_comparable_family_links` is a looser
 * "fair to compare" relationship and must not be used here; transitive
 * family links can otherwise merge unrelated products into one card and send
 * a shopper to the wrong retailer URL.
 *
 * `union()`'s root choice is deliberately deterministic -- always keeps
 * whichever of the two roots sorts lexicographically FIRST, rather than
 * "whichever id the row order happened to union in last" (traced this
 * session, 2026-08-20, as the real root cause of "products already on your
 * list still show a Plus icon instead of a tick on Home/Search" -- see
 * `AddToListButton.tsx`'s own doc comment for the symptom). `find(x)`'s
 * returned root becomes `ProductCard.id` (`buildProductCardsFromSpecials`
 * below), which is exactly what gets written to `list_items.product_id`
 * when a product is added to a list. The products query has no `ORDER BY`
 * (`select=...` with no `order=`), so Postgres/PostgREST doesn't guarantee
 * row order is identical between calls -- and
 * in practice it doesn't need to be malicious to actually change: the
 * 15-minute `dodgy_deals_cache` refresh, ordinary autovacuum, or simply a
 * different physical scan plan is enough. With the OLD "last union() call
 * wins" rule, that meant the SAME real-world matched product could resolve
 * to a different `find()` root on two different page loads -- so a product
 * added to a list under root A could later render, on a fresh fetch that
 * happened to union the same group into root B instead, with `addedTo`
 * empty for root B and the trigger icon stuck on Plus even though the
 * product genuinely was saved (just under A). Deterministic min-of-group
 * rooting fixes this at the source: for any fixed *set* of union edges
 * (which doesn't depend on fetch order, only on which rows exist), always
 * re-rooting to the lexicographically smaller id converges to the same
 * global-minimum root for every id in a connected component regardless of
 * the order those edges were unioned in -- verified by hand for both
 * processing orders of a 3-node chain before relying on it here, also
 * covered by `data.test.ts`'s new
 * "buildMatchIndex: find() is stable regardless of row fetch order" test.
 * Flagged, not silently left implicit: any list item ALREADY saved under a
 * pre-fix, non-deterministic root (this session's own test data included)
 * can still mismatch once against this new deterministic root the first
 * time it's re-resolved -- there's no way to migrate `list_items.product_id`
 * retroactively from here, this only guarantees stability GOING FORWARD.
 */
export async function buildMatchIndex(config: SupabaseRestConfig, productIds?: string[]): Promise<MatchIndex> {
  const scopedProductIds = productIds ? [...new Set(productIds)].filter(Boolean) : null;
  const canonicalRows = scopedProductIds
    ? await fetchByIds<{ id: string; canonical_product_id: string }>(
        config,
        "products",
        "id",
        "id,canonical_product_id",
        scopedProductIds,
        500
      )
    : await fetchAllRows<{ id: string; canonical_product_id: string }>(
        config,
        "products?select=id,canonical_product_id&canonical_product_id=not.is.null"
      );

  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    let cur = x;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur) as string;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // Deterministic: the lexicographically SMALLER root always wins,
    // regardless of which of a/b was passed first or which order union()
    // is called in -- see this function's own top-of-file doc comment for
    // why that determinism is the actual fix, not a style preference.
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  // The old full-table query filtered out null canonical_product_id values.
  // Keep that contract for scoped lookups too; null is not a product ID and
  // must never become a union-find node or count as an edge.
  const usableCanonicalRows = canonicalRows.filter((row) => row.canonical_product_id);
  for (const row of usableCanonicalRows) union(row.id, row.canonical_product_id);
  return { find, edgeCount: usableCanonicalRows.length };
}

interface ProductMetaInput {
  name: string | null;
  brand: string | null;
  category: string | null;
  image_url: string | null;
  unit_size: string | null;
}

/**
 * Field-by-field merge across every retailer's own product row in a match
 * group, so a group still displays a full card even if e.g. only one
 * retailer's listing has an image_url or category set.
 */
export function mergeProductMeta(memberMetas: ProductMetaInput[]): ProductMetaInput {
  const pick = (field: keyof ProductMetaInput) =>
    memberMetas.map((m) => m && m[field]).find((v) => v != null && v !== "") ?? null;
  return {
    name: pick("name"),
    brand: pick("brand"),
    category: pick("category"),
    image_url: pick("image_url"),
    unit_size: pick("unit_size"),
  };
}

function currentDealFromRow(row: DodgyDealsRow): CurrentDeal {
  const assessment = resolvePublishedDealAssessment(row);
  const { verdict, assessmentBasis } = assessment;
  return {
    sourceProductId: row.product_id,
    sourceStoreId: row.store_id,
    store: row.store_name || STORE_DISPLAY_FALLBACK[row.store_id] || titleCase(row.store_id),
    price: row.sale_price,
    originalPrice: row.normal_price ?? row.was_price ?? row.sale_price,
    discountPercentage: Math.max(0, Math.round(row.saving_pct ?? 0)),
    dealType: verdict === "UNKNOWN" ? "Unverified Deal" : VIEW_VERDICT_TO_DEAL_TYPE[verdict],
    wasArtificiallyInflated: verdict === "DODGY",
    isDodgyReviewCandidate: assessment.isDodgyReviewCandidate,
    reason: VIEW_VERDICT_SHORT_REASON[verdict] || "Standard Special",
    explanation: row.reason,
    isOnSpecial: true,
    saleStartedAt: row.sale_started_at || null,
    specialEndDate: row.special_end_date || null,
    scrapedAt: row.cache_refreshed_at ?? null,
    specialsVerifiedAt: row.specials_verified_at ?? null,
    productUrl: row.product_url ?? null,
    ninetyDayLow: row.price_history_90d_low ?? null,
    ninetyDayHigh: row.price_history_90d_high ?? null,
    ninetyDayAvg: row.price_history_90d_avg ?? null,
    ninetyDaySamples: row.price_history_90d_samples ?? null,
    ninetyDaySpecialSamples: row.price_history_90d_special_samples ?? null,
    ninetyDayPriceChanges: row.price_history_90d_price_changes ?? null,
    ninetyDayDaysTracked: row.price_history_90d_days_tracked ?? null,
    ninetyDaySpecialDays: row.price_history_90d_special_days ?? null,
    regularPriceSamples: row.regular_price_samples ?? null,
    regularHistoryDays: row.regular_history_days ?? null,
    evidenceStatus: row.evidence_status ?? null,
    evidenceStrength: row.evidence_strength ?? null,
    storeHistoryReady: row.store_history_ready ?? null,
    classifierVersion: row.classifier_version ?? null,
    unitPriceSamples: row.unit_price_samples ?? null,
    unitPriceCoverageDays: row.unit_price_coverage_days ?? null,
    unitPriceMaxSpanDays: row.unit_price_max_span_days ?? null,
    saleUnitPrice: row.sale_unit_price ?? null,
    saleUnitLabel: row.sale_unit_label ?? null,
    assessmentBasis,
  };
}

/**
 * Groups current-special rows by resolved match-group id and builds one
 * product card per group. Dedupes to the best (lowest) price per store
 * within a group — the identity-matching pipeline occasionally links two
 * distinct retailer catalogue rows from the *same* store into one group, a
 * known upstream data-quality quirk.
 */
export function buildProductCardsFromSpecials(
  groupEntries: [string, DodgyDealsRow[]][]
): ProductCard[] {
  const products: ProductCard[] = [];
  for (const [groupId, rows] of groupEntries) {
    const meta = mergeProductMeta(
      rows.map((r) => ({
        name: r.product_name,
        brand: r.brand,
        category: r.category,
        image_url: r.image_url,
        unit_size: r.unit_size,
      }))
    );
    if (!meta.name) continue;

    const currentDeals: CurrentDeal[] = rows.map(currentDealFromRow);

    const bestDealByStore = new Map<string, CurrentDeal>();
    for (const deal of currentDeals) {
      const storeKey = canonicalStoreKey(deal.store);
      const existing = bestDealByStore.get(storeKey);
      if (!existing || deal.price < existing.price) bestDealByStore.set(storeKey, deal);
    }
    const dedupedDeals = [...bestDealByStore.values()];
    if (!dedupedDeals.length) continue;

    const normalPrices = rows.map((r) => r.normal_price).filter((p): p is number => p != null);

    products.push({
      id: groupId,
      brand: titleCase(meta.brand) || "Unbranded",
      name: productTitleCase(meta.name),
      category: meta.category || "Grocery",
      image: meta.image_url || FALLBACK_PRODUCT_IMAGE,
      standardPrice: normalPrices.length
        ? Math.min(...normalPrices)
        : Math.min(...rows.map((r) => r.sale_price)),
      unit: meta.unit_size || "",
      currentDeals: dedupedDeals,
      priceHistory: [],
      description: "",
    });
  }
  return products;
}

const PRODUCT_IDENTITY_GENERIC_TOKENS = new Set([
  "and",
  "assorted",
  "bag",
  "bags",
  "bar",
  "block",
  "bottle",
  "bottles",
  "can",
  "cans",
  "chocolate",
  "each",
  "family",
  "jar",
  "jars",
  "l",
  "liquid",
  "pack",
  "packs",
  "product",
  "range",
  "size",
  "sports",
  "toothpaste",
  "variety",
  "drink",
]);

function productIdentityTokens(value: string | null | undefined, brand: string | null | undefined): string[] {
  const brandTokens = new Set(normalizeIdentityText(brand));
  return normalizeIdentityText(value).filter(
    (token) => !brandTokens.has(token) && !PRODUCT_IDENTITY_GENERIC_TOKENS.has(token) && !/^\d+$/.test(token)
  );
}

function normalizeIdentityText(value: string | null | undefined): string[] {
  return (value || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Conservative guard for the identity data used to build a product card.
 * Canonical links are the preferred signal, but a bad upstream link must not
 * make the UI present unrelated products as different supermarket prices.
 * Exact token aliases remain valid; generic category words alone do not.
 */
export function isLikelySameProduct(
  left: Pick<DodgyDealsRow, "product_name" | "brand">,
  right: Pick<DodgyDealsRow, "product_name" | "brand">
): boolean {
  const leftBrand = normalizeIdentityText(left.brand).join(" ");
  const rightBrand = normalizeIdentityText(right.brand).join(" ");
  if (leftBrand && rightBrand && leftBrand !== rightBrand) return false;

  const leftName = normalizeIdentityText(left.product_name).join(" ");
  const rightName = normalizeIdentityText(right.product_name).join(" ");
  if (leftName && leftName === rightName) return true;

  const leftRaw = productIdentityTokens(left.product_name, left.brand);
  const rightRaw = productIdentityTokens(right.product_name, right.brand);
  if (!leftRaw.length || !rightRaw.length) return false;

  const leftRawSet = new Set(leftRaw);
  const rightRawSet = new Set(rightRaw);
  if (leftRawSet.size === rightRawSet.size && [...leftRawSet].every((token) => rightRawSet.has(token))) return true;

  const leftDistinctive = leftRaw.filter((token) => !PRODUCT_IDENTITY_GENERIC_TOKENS.has(token));
  const rightDistinctive = rightRaw.filter((token) => !PRODUCT_IDENTITY_GENERIC_TOKENS.has(token));
  const rightSet = new Set(rightDistinctive);
  const sharedDistinctive = [...new Set(leftDistinctive)].filter((token) => rightSet.has(token));
  // Missing brand metadata is common in broad Four Square rows. Require a
  // stronger name overlap in that case so a generic category row cannot be
  // treated as the same SKU merely because it shares two words such as
  // "craft" and "sausages".
  const minimumSharedTokens = leftBrand && rightBrand ? 2 : 3;
  const minimumTokenCount = Math.min(leftDistinctive.length, rightDistinctive.length);
  return sharedDistinctive.length >= minimumSharedTokens
    && minimumTokenCount > 0
    && sharedDistinctive.length / minimumTokenCount >= 0.75;
}

/**
 * Splits a canonical match group when its current retailer rows do not have
 * enough product identity in common. This keeps the safety fix data-driven:
 * one bad link cannot contaminate every future card in the same component.
 */
export function splitUnsafeMatchGroups(groupEntries: [string, DodgyDealsRow[]][]): [string, DodgyDealsRow[]][] {
  const safeGroups: [string, DodgyDealsRow[]][] = [];
  for (const [, rows] of groupEntries) {
    const representatives = new Map<string, DodgyDealsRow>();
    for (const row of rows) if (!representatives.has(row.product_id)) representatives.set(row.product_id, row);
    const ids = [...representatives.keys()];
    const parent = new Map<string, string>(ids.map((id) => [id, id]));
    const find = (id: string): string => {
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root) as string;
      let current = id;
      while (parent.get(current) !== root) {
        const next = parent.get(current) as string;
        parent.set(current, root);
        current = next;
      }
      return root;
    };
    const union = (left: string, right: string) => {
      const leftRoot = find(left);
      const rightRoot = find(right);
      if (leftRoot === rightRoot) return;
      if (leftRoot < rightRoot) parent.set(rightRoot, leftRoot);
      else parent.set(leftRoot, rightRoot);
    };

    for (let leftIndex = 0; leftIndex < ids.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < ids.length; rightIndex += 1) {
        const leftId = ids[leftIndex];
        const rightId = ids[rightIndex];
        if (isLikelySameProduct(representatives.get(leftId)!, representatives.get(rightId)!)) union(leftId, rightId);
      }
    }

    const rowsBySafeRoot = new Map<string, DodgyDealsRow[]>();
    for (const row of rows) {
      const root = find(row.product_id);
      if (!rowsBySafeRoot.has(root)) rowsBySafeRoot.set(root, []);
      rowsBySafeRoot.get(root)!.push(row);
    }
    for (const [root, safeRows] of rowsBySafeRoot) safeGroups.push([root, safeRows]);
  }
  return safeGroups;
}

function storeKeysInProducts(products: ProductCard[]): Set<string> {
  const storeKeys = new Set<string>();
  for (const product of products) {
    for (const deal of product.currentDeals) {
      storeKeys.add(canonicalStoreKey(deal.store));
    }
  }
  return storeKeys;
}

/**
 * A newly published catalogue can temporarily omit one retailer while the
 * database keeps the last verified snapshot inside its outage grace period.
 * Keep that retailer's still-eligible cached deals alongside the fresh stores
 * instead of replacing a healthy local catalogue with a retailer-shaped hole.
 * The normal verification filter still runs after this merge, so cached deals
 * cannot outlive the same seven-day freshness contract as the database view.
 */
export function mergeMissingStoreDeals(
  freshProducts: ProductCard[],
  cachedProducts: ProductCard[],
  verifiedStoreIds?: readonly string[] | null,
): ProductCard[] {
  const freshStoreKeys = storeKeysInProducts(freshProducts);
  const cachedStoreKeys = storeKeysInProducts(cachedProducts);
  const verifiedStoreKeys = verifiedStoreIds == null ? null : new Set(verifiedStoreIds.map(canonicalStoreKey));
  const missingStoreKeys = new Set(
    [...cachedStoreKeys].filter((storeKey) => !freshStoreKeys.has(storeKey) && !verifiedStoreKeys?.has(storeKey)),
  );
  if (!missingStoreKeys.size) return freshProducts;

  const merged = freshProducts.map((product) => ({
    ...product,
    currentDeals: [...product.currentDeals],
  }));
  const freshByProductId = new Map(merged.map((product) => [product.id, product]));

  for (const cachedProduct of cachedProducts) {
    const missingDeals = cachedProduct.currentDeals.filter((deal) => (
      missingStoreKeys.has(canonicalStoreKey(deal.store))
    ));
    if (!missingDeals.length) continue;

    const freshProduct = freshByProductId.get(cachedProduct.id);
    if (!freshProduct) {
      merged.push({
        ...cachedProduct,
        currentDeals: missingDeals,
        standardPrice: Math.min(
          cachedProduct.standardPrice,
          ...missingDeals.map((deal) => deal.originalPrice),
        ),
      });
      continue;
    }

    const existingStoreKeys = new Set(
      freshProduct.currentDeals.map((deal) => canonicalStoreKey(deal.store)),
    );
    const additions = missingDeals.filter((deal) => (
      !existingStoreKeys.has(canonicalStoreKey(deal.store))
    ));
    if (!additions.length) continue;
    freshProduct.currentDeals.push(...additions);
    freshProduct.standardPrice = Math.min(
      freshProduct.standardPrice,
      ...additions.map((deal) => deal.originalPrice),
    );
  }

  return merged;
}

interface LiveProductsLoadResult {
  products: ProductCard[];
  /** Cache refresh timestamp from the exact rows used to build these cards. */
  sourceUpdatedAt: number | null;
  verifiedStoreIds: string[] | null;
}

/**
 * Loads current specials only (per the 2026-08-07 scope decision) — the app
 * searches/browses current specials, using history purely to rank them, not
 * full-catalogue browsing. Sourced from `published_dodgy_deals_cache` (see below),
 * grouped into real cross-store match groups via the union-find matchIndex.
 */
async function loadLiveProductsUncached(config: SupabaseRestConfig): Promise<LiveProductsLoadResult> {
  const [specialRows, publication] = await Promise.all([fetchSpecialRows(config), fetchCataloguePublicationInfo(config)]);
  const rowsTimestamp = specialRows.reduce<number | null>((latest, row) => {
    const timestamp = row.cache_refreshed_at ? Date.parse(row.cache_refreshed_at) : NaN;
    if (!Number.isFinite(timestamp)) return latest;
    return latest === null ? timestamp : Math.max(latest, timestamp);
  }, null);
  const sourceUpdatedAt = publication.sourceUpdatedAt ?? rowsTimestamp;
  if (!specialRows.length) {
    assertVerifiedCoreStoreCoverage([], publication.verifiedStoreIds);
    return { products: [], sourceUpdatedAt, verifiedStoreIds: publication.verifiedStoreIds };
  }

  const matchIndex = await buildMatchIndex(config, specialRows.map((row) => row.product_id));
  /*
   * The full match index used to fetch every product row on every cold
   * catalogue refresh. The app only needs canonical links for products that
   * are present in this specials snapshot; comparable links remain a compact
   * two-column approved-link read so their transitive grouping semantics are
   * unchanged.
   */
  const byGroup = new Map<string, DodgyDealsRow[]>();
  for (const row of specialRows) {
    const groupId = matchIndex.find(row.product_id);
    if (!byGroup.has(groupId)) byGroup.set(groupId, []);
    byGroup.get(groupId)!.push(row);
  }

  const products = buildProductCardsFromSpecials(splitUnsafeMatchGroups([...byGroup.entries()]));
  assertVerifiedCoreStoreCoverage(products, publication.verifiedStoreIds);
  return { products, sourceUpdatedAt, verifiedStoreIds: publication.verifiedStoreIds };
}

function assertVerifiedCoreStoreCoverage(
  products: readonly ProductCard[],
  verifiedStoreIds: readonly string[] | null | undefined,
): void {
  const missingStores = missingVerifiedCoreSupermarketIds(products, verifiedStoreIds);
  if (missingStores.length > 0) {
    throw new Error(`Incomplete catalogue snapshot: missing offers for verified supermarkets (${missingStores.join(", ")})`);
  }
}

interface LiveProductsCacheEntry {
  promise: Promise<LiveProductsLoadResult>;
  resolvedAt: number | null;
}

const CATALOGUE_SPECIALS_SELECT =
  "published_dodgy_deals_cache?select=product_id,store_id,product_name,brand,category,store_name,sale_price,normal_price,saving_pct,inflate_pct,sale_unit_price,sale_unit_label,unit_price_change_pct,unit_price_samples,unit_price_coverage_days,unit_price_max_span_days,history_days,special_label,was_price,special_end_date,image_url,unit_size,sale_started_at,product_url,verdict,reason,price_history_90d_low,price_history_90d_high,price_history_90d_avg,price_history_90d_samples,price_history_90d_special_samples,price_history_90d_price_changes,price_history_90d_days_tracked,price_history_90d_special_days,regular_price_samples,regular_history_days,evidence_status,evidence_strength,store_history_ready,classifier_version,cache_refreshed_at,specials_verified_at";

const LEGACY_CATALOGUE_SPECIALS_SELECT =
  "published_dodgy_deals_cache?select=product_id,store_id,product_name,brand,category,store_name,sale_price,normal_price,saving_pct,inflate_pct,sale_unit_price,sale_unit_label,unit_price_change_pct,history_days,special_label,was_price,special_end_date,image_url,unit_size,sale_started_at,product_url,verdict,reason,price_history_90d_samples,specials_verified_at";

const ENRICHED_SPECIALS_SELECT =
  "published_dodgy_deals_cache?select=product_id,store_id,product_name,brand,category,store_name,sale_price,normal_price,saving_pct,inflate_pct,sale_unit_price,sale_unit_label,unit_price_change_pct,unit_price_samples,unit_price_coverage_days,unit_price_max_span_days,history_days,special_label,was_price,special_end_date,image_url,unit_size,sale_started_at,product_url,verdict,reason,price_history_90d_low,price_history_90d_high,price_history_90d_avg,price_history_90d_samples,price_history_90d_special_samples,price_history_90d_price_changes,price_history_90d_days_tracked,price_history_90d_special_days,regular_price_samples,regular_history_days,evidence_status,evidence_strength,store_history_ready,classifier_version,cache_refreshed_at,specials_verified_at";

const LEGACY_SPECIALS_SELECT =
  "published_dodgy_deals_cache?select=product_id,store_id,product_name,brand,category,store_name,sale_price,normal_price,saving_pct,inflate_pct,sale_unit_price,sale_unit_label,unit_price_change_pct,history_days,special_label,was_price,special_end_date,image_url,unit_size,sale_started_at,product_url,verdict,reason,price_history_90d_low,price_history_90d_high,price_history_90d_avg,price_history_90d_samples,price_history_90d_special_samples,price_history_90d_days_tracked,price_history_90d_special_days,specials_verified_at";

/** A detail-page validation is tiny compared with the full catalogue fetch. */
export const TARGETED_DEAL_VALIDATION_COOLDOWN_MS = 5 * 60 * 1000;

export interface CurrentDealValidationResult {
  row: DodgyDealsRow | null;
  refreshed: boolean;
  throttled: boolean;
  retryAfterMs: number;
}

interface TargetedDealValidationEntry {
  promise: Promise<CurrentDealValidationResult> | null;
  lastValidatedAt: number | null;
  row: DodgyDealsRow | null;
}

/** Exported for tests only; the app should use validateCurrentDeal(). */
export const __targetedDealValidations = new Map<string, TargetedDealValidationEntry>();

async function fetchFirstRow<T>(config: SupabaseRestConfig, path: string, signal?: AbortSignal): Promise<T | null> {
  const response = await fetch(`${config.url}/rest/v1/${path}`, {
    cache: "no-store",
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
      "Range-Unit": "items",
      Range: "0-0",
    },
    signal,
  });
  if (!response.ok) throw new Error(`${path} -> HTTP ${response.status}`);
  const rows = (await response.json()) as T[];
  return rows[0] ?? null;
}

/**
 * Cheap catalogue revalidation marker. `catalogue_publications.published_at`
 * changes only after the materialized-view refresh has succeeded and the
 * publication row has been updated. A failure is deliberately treated as
 * "unknown" by callers so a transient metadata outage never prevents the app
 * from using its last good catalogue.
 */
async function fetchLatestPublicationTimestamp(config: SupabaseRestConfig): Promise<number | null> {
  try {
    const row = await fetchFirstRow<{ published_at: string | null }>(
      config,
      "catalogue_publications?select=published_at&id=eq.live&limit=1"
    );
    if (row?.published_at) {
      const timestamp = Date.parse(row.published_at);
      if (Number.isFinite(timestamp)) return timestamp;
    }
  } catch {
    // Backward-compatible deployment window: older databases do not have
    // catalogue_publications yet. Continue through the older markers below.
  }

  try {
    const row = await fetchFirstRow<{ cache_refreshed_at: string | null }>(
      config,
      "dodgy_deals_cache?select=cache_refreshed_at&limit=1"
    );
    if (row?.cache_refreshed_at) {
      const timestamp = Date.parse(row.cache_refreshed_at);
      if (Number.isFinite(timestamp)) return timestamp;
    }
  } catch {
    // Backward-compatible deployment window: older databases do not have
    // cache_refreshed_at yet. Continue to the original current_prices marker.
  }

  try {
    const row = await fetchFirstRow<{ updated_at: string | null }>(
      config,
      "current_prices?select=updated_at&is_special=eq.true&order=updated_at.desc&limit=1"
    );
    if (!row?.updated_at) return null;
    const timestamp = Date.parse(row.updated_at);
    return Number.isFinite(timestamp) ? timestamp : null;
  } catch {
    return null;
  }
}

interface LatestSourceTimestampCacheEntry {
  promise: Promise<number | null>;
  resolvedAt: number | null;
}

export interface CataloguePublicationInfo {
  sourceUpdatedAt: number | null;
  verifiedStoreIds: string[] | null;
}

function parseVerifiedStoreIds(state: string | null | undefined): string[] | null {
  if (typeof state !== "string") return null;
  if (!state.trim()) return [];
  return [...new Set(state.split(",").map((entry) => entry.split(":", 1)[0]?.trim()).filter((id): id is string => Boolean(id)))];
}

export async function fetchCataloguePublicationInfo(config: SupabaseRestConfig): Promise<CataloguePublicationInfo> {
  try {
    const row = await fetchFirstRow<{ published_at: string | null; specials_freshness_state: string | null }>(
      config, "catalogue_publications?select=published_at,specials_freshness_state&id=eq.live&limit=1",
    );
    const timestamp = row?.published_at ? Date.parse(row.published_at) : NaN;
    return Number.isFinite(timestamp)
      ? { sourceUpdatedAt: timestamp, verifiedStoreIds: parseVerifiedStoreIds(row?.specials_freshness_state) }
      : { sourceUpdatedAt: null, verifiedStoreIds: null };
  } catch {
    // Older deployments may not expose the per-retailer freshness column.
    return { sourceUpdatedAt: await fetchLatestPublicationTimestampDeduped(config), verifiedStoreIds: null };
  }
}

const latestSourceTimestampCache = new Map<string, LatestSourceTimestampCacheEntry>();
const LATEST_SOURCE_TIMESTAMP_CACHE_TTL_MS = 30_000;
const publicationMarkerInvalidations = new Map<string, number>();

function fetchLatestPublicationTimestampDeduped(config: SupabaseRestConfig): Promise<number | null> {
  const key = `${config.url}::${config.anonKey}`;
  const now = Date.now();
  const existing = latestSourceTimestampCache.get(key);
  if (existing && (existing.resolvedAt === null || now - existing.resolvedAt < LATEST_SOURCE_TIMESTAMP_CACHE_TTL_MS)) {
    return existing.promise;
  }

  const promise = fetchLatestPublicationTimestamp(config);
  const entry: LatestSourceTimestampCacheEntry = { promise, resolvedAt: null };
  latestSourceTimestampCache.set(key, entry);
  promise.then(
    () => {
      entry.resolvedAt = Date.now();
    },
    () => {
      if (latestSourceTimestampCache.get(key) === entry) latestSourceTimestampCache.delete(key);
    }
  );
  return promise;
}

/** Server-side publisher helper for the small CDN-cached version endpoint. */
export function fetchCataloguePublicationTimestamp(config: SupabaseRestConfig): Promise<number | null> {
  return fetchLatestPublicationTimestampDeduped(config);
}

async function fetchCatalogueArtifact(
  catalogueUrl: string,
  cacheMode: "default" | "no-store" = "default"
): Promise<CatalogueArtifact> {
  const response = await fetch(catalogueUrl, { cache: cacheMode });
  if (!response.ok) throw new Error(`Catalogue artifact -> HTTP ${response.status}`);
  return parseCatalogueArtifact(await response.json());
}

async function fetchCatalogueVersion(
  catalogueVersionUrl: string,
  cacheMode: "default" | "no-store" = "default"
): Promise<CatalogueVersion> {
  const response = await fetch(catalogueVersionUrl, { cache: cacheMode });
  if (!response.ok) throw new Error(`Catalogue version -> HTTP ${response.status}`);
  return parseCatalogueVersion(await response.json());
}

/**
 * Gives every published snapshot its own CDN cache key. A client that has
 * observed a newer publication marker must never be sent an older catalogue
 * body from a stale cache entry for the unversioned URL.
 */
function catalogueUrlForPublication(catalogueUrl: string, sourceUpdatedAt: number | null): string {
  if (sourceUpdatedAt === null) return catalogueUrl;
  const [url, fragment] = catalogueUrl.split("#", 2);
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}publication=${encodeURIComponent(String(sourceUpdatedAt))}${fragment ? `#${fragment}` : ""}`;
}

/** Builds the public payload without using browser-only IndexedDB state. */
export async function buildCatalogueArtifact(config: SupabaseRestConfig): Promise<CatalogueArtifact> {
  const fresh = await loadLiveProductsUncached(config);
  return createCatalogueArtifact(filterRecentlyVerifiedSpecials(fresh.products), fresh.sourceUpdatedAt, undefined, fresh.verifiedStoreIds);
}

/**
 * An explicit publication invalidation means the marker cache must not
 * hide a newly published version. The timestamp also forces a fresh fetch if
 * an earlier asynchronous IndexedDB write has not completed yet.
 */
export function invalidateLiveProductsPublicationMarker(config: SupabaseRestConfig): void {
  const key = `${config.url}::${config.anonKey}`;
  latestSourceTimestampCache.delete(key);
  // An explicit invalidation is a request to ignore the resolved catalogue
  // promise as well as its marker. This also covers the tiny ordering window
  // where the promise has settled but its bookkeeping callback has not yet
  // marked the entry resolved.
  __liveProductsCache.delete(key);
  publicationMarkerInvalidations.set(key, Date.now());
}

async function fetchTargetedDealRow(
  config: SupabaseRestConfig,
  productId: string,
  storeId: string
): Promise<DodgyDealsRow | null> {
  const filters = `&product_id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}&limit=1`;
  try {
    return await fetchFirstRow<DodgyDealsRow>(config, `${ENRICHED_SPECIALS_SELECT}${filters}`);
  } catch (err) {
    // Preserve the migration-window fallback used by the full catalogue
    // request. It is only a compatibility path; live v2 rows include the
    // evidence metadata needed for the final verdict.
    if (!(err instanceof Error) || !/HTTP 400/.test(err.message)) throw err;
    return fetchFirstRow<DodgyDealsRow>(config, `${LEGACY_SPECIALS_SELECT}${filters}`);
  }
}

/**
 * Fetches the small, exact product/store history needed by the deal page's
 * 90-day chart. `price_history` is changes-only storage, so the latest row
 * before the window is included as a carry-in state; without it, the chart
 * could incorrectly imply that the item had no price/special state at the
 * start of the 90 days.
 */
export async function fetchPriceHistory90d(
  config: SupabaseRestConfig,
  productId: string,
  storeId: string,
  options: { signal?: AbortSignal } = {}
): Promise<PriceHistoryPoint[]> {
  interface PriceHistoryRow {
    price: number | null;
    is_special: boolean | null;
    scraped_at: string | null;
  }
  const start = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const base =
    "price_history?select=price,is_special,scraped_at" +
    `&product_id=eq.${encodeURIComponent(productId)}` +
    `&store_id=eq.${encodeURIComponent(storeId)}`;
  const [carryIn, recent] = await Promise.all([
    fetchFirstRow<PriceHistoryRow>(config, `${base}&scraped_at=lt.${encodeURIComponent(start)}&order=scraped_at.desc&limit=1`, options.signal),
    fetchAllRows<PriceHistoryRow>(
      config,
      `${base}&scraped_at=gte.${encodeURIComponent(start)}&order=scraped_at.asc`,
      1000,
      options.signal
    ),
  ]);

  return [carryIn, ...recent]
    // `special_ended` lifecycle rows intentionally have a NULL price. They
    // are state markers, not chart points; checking the value before Number()
    // matters because Number(null) is 0 and would create a false zero-price
    // dip in the iOS app.
    .filter((row): row is PriceHistoryRow => (
      row != null
      && row.price != null
      && Number(row.price) > 0
      && Number.isFinite(Number(row.price))
      && !!row.scraped_at
    ))
    .map((row) => ({
      price: Number(row.price),
      isSpecial: Boolean(row.is_special),
      scrapedAt: row.scraped_at as string,
    }));
}

/**
 * Revalidates one exact retailer product/store pair. Successful null results
 * are cached too, so a removed special cannot cause repeated requests while a
 * user navigates around the same detail page.
 */
export async function validateCurrentDeal(
  config: SupabaseRestConfig,
  productId: string,
  storeId: string,
  options: { forceRefresh?: boolean } = {},
): Promise<CurrentDealValidationResult> {
  const key = `${config.url}::${productId}::${storeId}`;
  if (options.forceRefresh) {
    const row = await fetchTargetedDealRow(config, productId, storeId);
    const entry = __targetedDealValidations.get(key) ?? {
      promise: null,
      lastValidatedAt: null,
      row: null,
    };
    entry.promise = null;
    entry.lastValidatedAt = Date.now();
    entry.row = row;
    __targetedDealValidations.set(key, entry);
    return { row, refreshed: true, throttled: false, retryAfterMs: 0 };
  }

  const existing = __targetedDealValidations.get(key);
  if (existing?.promise) return existing.promise;

  const now = Date.now();
  if (existing?.lastValidatedAt != null) {
    const elapsed = now - existing.lastValidatedAt;
    if (elapsed < TARGETED_DEAL_VALIDATION_COOLDOWN_MS) {
      return {
        row: existing.row,
        refreshed: false,
        throttled: true,
        retryAfterMs: TARGETED_DEAL_VALIDATION_COOLDOWN_MS - elapsed,
      };
    }
  }

  const entry: TargetedDealValidationEntry = existing ?? {
    promise: null,
    lastValidatedAt: null,
    row: null,
  };
  const promise = (async (): Promise<CurrentDealValidationResult> => {
    const row = await fetchTargetedDealRow(config, productId, storeId);
    entry.row = row;
    entry.lastValidatedAt = Date.now();
    return { row, refreshed: true, throttled: false, retryAfterMs: 0 };
  })();
  entry.promise = promise;
  __targetedDealValidations.set(key, entry);
  promise.then(
    () => {
      entry.promise = null;
    },
    () => {
      entry.promise = null;
      if (entry.lastValidatedAt === null && __targetedDealValidations.get(key) === entry) {
        __targetedDealValidations.delete(key);
      }
    }
  );
  return promise;
}

/** Applies a validated row to the cached catalogue without downloading it again. */
export function applyTargetedDealToProducts(
  products: ProductCard[],
  productId: string,
  storeId: string,
  row: DodgyDealsRow | null
): ProductCard[] {
  return products.flatMap((product) => {
    const dealIndex = product.currentDeals.findIndex(
      (deal) => deal.sourceProductId === productId && deal.sourceStoreId === storeId
    );
    if (dealIndex === -1) return [product];

    const nextDeals = [...product.currentDeals];
    if (row === null) nextDeals.splice(dealIndex, 1);
    else nextDeals[dealIndex] = currentDealFromRow(row);
    if (!nextDeals.length) return [];

    return [{
      ...product,
      standardPrice: Math.min(...nextDeals.map((deal) => deal.originalPrice)),
      currentDeals: nextDeals,
    }];
  });
}

async function fetchSpecialRows(config: SupabaseRestConfig): Promise<DodgyDealsRow[]> {
  try {
    return await fetchAllRows<DodgyDealsRow>(config, CATALOGUE_SPECIALS_SELECT, 20000);
  } catch (err) {
    // Keep the catalogue usable during the brief migration window while the
    // materialized view is being rebuilt. The fallback deliberately carries
    // no evidence metadata, so it cannot pretend that old rows were judged by
    // classifier v2; the next cache refresh will populate the new contract.
    if (!(err instanceof Error) || !/HTTP 400/.test(err.message)) throw err;
    console.warn("Evidence-aware deal fields are not live yet; using the legacy cache shape.");
    return fetchAllRows<DodgyDealsRow>(config, LEGACY_CATALOGUE_SPECIALS_SELECT, 20000);
  }
}

/** Exported for tests only, not part of the public API surface. */
export const __liveProductsCache = new Map<string, LiveProductsCacheEntry>();

/**
 * 2026-08-08: added after real production 500s were traced (via Supabase's
 * own API + Postgres logs, not guessed) to `canceling statement due to
 * statement timeout` cascades on `dodgy_deals`/`products`/
 * `app_comparable_family_links`, all clustered in one burst of concurrent
 * paginated requests. Root cause: `loadLiveProducts()` fires a full
 * multi-page fetch pipeline (this table's paginated rows + the separate
 * `buildMatchIndex()`'s canonical-product fetch) EVERY time it's called, and
 * once both Home and Specials called it independently on the same load (plus
 * React Strict Mode double-invoking effects in dev), several full pipelines
 * ran concurrently against the same free-tier Postgres instance.
 *
 * Fix: a short-TTL, in-memory, per-`(url, anonKey)` cache of the *promise*
 * itself, not just the resolved value -- so callers that overlap while a
 * fetch is still in flight (the exact failure pattern observed) share that
 * one in-flight request instead of each starting their own. `TTL = 30s`:
 * long enough to collapse simultaneous mounts/tab-switches/Strict-Mode
 * double-invokes into one fetch, short enough that this stays a
 * reliability fix, not a second stale-data layer -- the specials dataset
 * only changes via the nightly scrape, so 30s of staleness is
 * imperceptible, and this is explicitly NOT the persistent
 * cross-session IndexedDB cache flagged as a follow-up elsewhere in this
 * file's top comment (that's still not built; this is a narrower,
 * session-lifetime request dedup aimed specifically at the measured
 * concurrency bug, not a general caching layer).
 *
 * A failed fetch is never cached (removed from the map in the `.catch`
 * below) so a real outage doesn't get "cached" as permanently broken --
 * the next caller gets a clean retry.
 */
const LIVE_PRODUCTS_CACHE_TTL_MS = 30_000;

/**
 * Full catalogue refreshes are intentionally rate-limited. A pull gesture is
 * user initiated, but it must not turn into an unbounded multi-page Supabase
 * download when somebody repeatedly pulls the screen. The timestamp is also
 * persisted in the IndexedDB catalogue record, so reloads and extra tabs get
 * the same protection.
 */
export const LIVE_PRODUCTS_REFRESH_COOLDOWN_MS = 15 * 60 * 1000;

export interface RefreshLiveProductsResult {
  products: ProductCard[];
  refreshed: boolean;
  throttled: boolean;
  retryAfterMs: number;
}

interface RefreshLiveProductsEntry {
  promise: Promise<RefreshLiveProductsResult> | null;
  lastSuccessfulRefreshAt: number | null;
  products: ProductCard[] | null;
}

/** Exported for tests only, not part of the public API surface. */
export const __liveProductsRefreshes = new Map<string, RefreshLiveProductsEntry>();

const LIVE_PRODUCTS_AUTO_REFRESH_MS = 6 * 60 * 60 * 1000;

/**
 * Warm clients still need to re-check the publication marker at foreground
 * checkpoints so a newly published specials batch can reach the app promptly.
 * The marker endpoint is already CDN/browser-cacheable for 60 seconds, so
 * allowing this lightweight request through on each checkpoint does not turn
 * every route transition into a Supabase query. The old ten-minute local
 * gate made a new-deals popup wait behind a warm IndexedDB snapshot even
 * after a completed scrape.
 *
 * Manual refresh still bypasses the marker cache through
 * refreshLiveProducts().
 */
export const CATALOGUE_PUBLICATION_MARKER_COOLDOWN_MS = 0;

function loadLiveProductsDeduped(
  config: SupabaseRestConfig,
  forceRefresh = false
): Promise<LiveProductsLoadResult> {
  const cacheKey = `${config.url}::${config.anonKey}`;
  const now = Date.now();
  const cached = __liveProductsCache.get(cacheKey);
  if (cached && cached.resolvedAt === null) return cached.promise;
  if (!forceRefresh && cached && now - (cached.resolvedAt ?? 0) < LIVE_PRODUCTS_CACHE_TTL_MS) {
    return cached.promise;
  }

  const promise = loadLiveProductsUncached(config);
  const entry: LiveProductsCacheEntry = { promise, resolvedAt: null };
  __liveProductsCache.set(cacheKey, entry);
  promise.then(
    () => {
      entry.resolvedAt = Date.now();
    },
    () => {
      // Don't cache failures -- only evict if this is still the current
      // entry for the key (a newer call may have already replaced it).
      if (__liveProductsCache.get(cacheKey) === entry) __liveProductsCache.delete(cacheKey);
    }
  );
  return promise;
}

/**
 * 2026-08-08: layered on top of the in-memory dedup above after Jay asked
 * specifically about egress efficiency -- checks the persistent, cross-
 * session IndexedDB cache (`catalogue-cache.ts`, a direct port of
 * `Prototype/index.html`'s own egress fix) FIRST. A warm hit (same
 * browser, within its 6-hour TTL) skips the full catalogue network fetch while
 * the CDN/browser-cached version marker remains unchanged --
 * `dodgy_deals` AND `buildMatchIndex()`'s canonical-product fetch, not just
 * one of them. Only on a miss does this fall through to the in-memory
 * dedup + real network fetch, then best-effort writes the result back to
 * IndexedDB for the next load. The write is NOT awaited (matches the
 * prototype's own fire-and-forget pattern) -- `writeCatalogueCache` never
 * throws, so there's nothing useful to await for.
 *
 * This is every current caller of live specials data in apps/mobile
 * (Home and Specials both call this one function, nothing calls
 * `loadLiveProductsUncached`/`loadLiveProductsDeduped` directly) -- fixing
 * it here covers every page, not just the two that exist today.
 */
export async function loadLiveProducts(config: SupabaseRestConfig): Promise<ProductCard[]> {
  const cached = await readCatalogueCache();
  const cacheKey = `${config.url}::${config.anonKey}`;
  const markerInvalidated = publicationMarkerInvalidations.has(cacheKey);
  let markerAdvanced = false;
  const metadata = cached ? await readCatalogueCacheMetadata() : null;

  if (config.catalogueUrl) {
    const markerCheckedAt = metadata?.publicationCheckedAt ?? 0;
    if (
      cached
      && Date.now() - markerCheckedAt < CATALOGUE_PUBLICATION_MARKER_COOLDOWN_MS
      && !markerInvalidated
    ) {
      return filterRecentlyVerifiedSpecials(cached);
    }

    try {
      let expectedSourceUpdatedAt: number | null = null;
      if (config.catalogueVersionUrl) {
        try {
          const version = await fetchCatalogueVersion(config.catalogueVersionUrl);
          expectedSourceUpdatedAt = version.sourceUpdatedAt;
          if (
            cached
            && version.sourceUpdatedAt <= (metadata?.sourceUpdatedAt ?? 0)
          ) {
            await writeCataloguePublicationCheck(version.sourceUpdatedAt, Date.now(), version.verifiedStoreIds);
            publicationMarkerInvalidations.delete(cacheKey);
            return filterRecentlyVerifiedSpecials(cached);
          }
        } catch {
          // A warm client can safely retain its last good copy when the tiny
          // version endpoint is unavailable; do not turn this into a full
          // catalogue request against Supabase.
          if (cached) {
            await writeCataloguePublicationCheck(null);
            publicationMarkerInvalidations.delete(cacheKey);
            return filterRecentlyVerifiedSpecials(cached);
          }
        }
      }

      const artifact = await fetchCatalogueArtifact(
        catalogueUrlForPublication(config.catalogueUrl, expectedSourceUpdatedAt)
      );
      if (
        cached
        && expectedSourceUpdatedAt !== null
        && (artifact.sourceUpdatedAt === null || artifact.sourceUpdatedAt < expectedSourceUpdatedAt)
      ) {
        // The manifest and immutable/full-artifact caches can revalidate at
        // slightly different times. Do not replace a good local copy with an
        // artifact older than the version the manifest promised.
        return filterRecentlyVerifiedSpecials(cached);
      }
      if (
        cached
        && artifact.sourceUpdatedAt !== null
        && artifact.sourceUpdatedAt <= (metadata?.sourceUpdatedAt ?? 0)
      ) {
        await writeCataloguePublicationCheck(artifact.sourceUpdatedAt, Date.now(), artifact.verifiedStoreIds);
        publicationMarkerInvalidations.delete(cacheKey);
        return filterRecentlyVerifiedSpecials(cached);
      }
      assertVerifiedCoreStoreCoverage(artifact.products, artifact.verifiedStoreIds);
      if (artifact.products.length > 0) {
        const products = mergeMissingStoreDeals(artifact.products, cached ?? [], artifact.verifiedStoreIds);
        const displayableProducts = filterRecentlyVerifiedSpecials(products);
        assertVerifiedCoreStoreCoverage(displayableProducts, artifact.verifiedStoreIds);
        await writeCatalogueCache(products, artifact.sourceUpdatedAt, artifact.verifiedStoreIds);
        publicationMarkerInvalidations.delete(cacheKey);
        return displayableProducts;
      }
      if (cached) return filterRecentlyVerifiedSpecials(cached);
    } catch {
      // A CDN outage must not turn into a direct full-feed request storm for
      // warm clients. Cold clients only retain the Supabase migration fallback
      // when it has been explicitly enabled.
      if (cached) return filterRecentlyVerifiedSpecials(cached);
      if (!config.allowDirectCatalogueFallback) {
        throw new Error("Catalogue CDN unavailable; direct Supabase fallback is disabled");
      }
    }
  }

  if (cached) {
    const cachedMetadata = metadata ?? await readCatalogueCacheMetadata();
    const markerCheckedAt = cachedMetadata?.publicationCheckedAt ?? 0;
    if (
      Date.now() - markerCheckedAt < CATALOGUE_PUBLICATION_MARKER_COOLDOWN_MS
      && !markerInvalidated
    ) {
      return filterRecentlyVerifiedSpecials(cached);
    }
    const publication = await fetchCataloguePublicationInfo(config);
    const latestSourceUpdatedAt = publication.sourceUpdatedAt;
    // A marker outage is not evidence that the cached catalogue is stale.
    // Keep serving the last good, locally filtered snapshot instead of
    // turning a small metadata failure into a full-feed request storm. The
    // IndexedDB TTL and per-store verification filter still bound how long
    // this stale fallback can remain usable.
    if (latestSourceUpdatedAt === null) {
      // Persist failed checks too, so a metadata outage does not cause every
      // foreground event to repeat the same compatibility chain.
      await writeCataloguePublicationCheck(null);
      publicationMarkerInvalidations.delete(cacheKey);
      return filterRecentlyVerifiedSpecials(cached);
    }
    // With a known publication marker, the per-store verification timestamps
    // in the cache still serve only deals inside the database's publication
    // window.
    // A legacy record without a marker is treated as older than any known
    // server marker, so deploying this contract cannot leave old browsers
    // pinned to stale data for the remainder of the six-hour display TTL.
    if (latestSourceUpdatedAt !== null && latestSourceUpdatedAt <= (cachedMetadata?.sourceUpdatedAt ?? 0)) {
      await writeCataloguePublicationCheck(latestSourceUpdatedAt, Date.now(), publication.verifiedStoreIds);
      publicationMarkerInvalidations.delete(cacheKey);
      return filterRecentlyVerifiedSpecials(cached);
    }
    // Do not persist an advanced marker until its corresponding snapshot has
    // been fetched successfully. Otherwise a failed refresh could make the
    // next check believe the stale cache is current.
    markerAdvanced = true;
  }

  let fresh: LiveProductsLoadResult;
  try {
    fresh = await loadLiveProductsDeduped(config, markerAdvanced || markerInvalidated);
  } catch (error) {
    // If a publication changed while the new snapshot is unavailable, the
    // last good local copy is still more useful than an empty/error state.
    // This is deliberately only a fallback: when there is no cached copy,
    // preserve the original error so the UI can offer a retry.
    if (cached) return filterRecentlyVerifiedSpecials(cached);
    throw error;
  }
  const products = mergeMissingStoreDeals(fresh.products, cached ?? [], fresh.verifiedStoreIds);
  const displayableProducts = filterRecentlyVerifiedSpecials(products);
  try {
    assertVerifiedCoreStoreCoverage(displayableProducts, fresh.verifiedStoreIds);
  } catch (error) {
    if (cached) return filterRecentlyVerifiedSpecials(cached);
    throw error;
  }
  const sourceUpdatedAt = fresh.sourceUpdatedAt;
  publicationMarkerInvalidations.delete(cacheKey);
  // Wait for the validated snapshot to be persisted before returning. The
  // mobile new-specials detector uses the cache metadata as its publication
  // boundary, so returning first could make a cold load look incomplete and
  // skip the first new-deals batch until the next refresh.
  if (displayableProducts.length) await writeCatalogueCache(products, sourceUpdatedAt, fresh.verifiedStoreIds);
  return displayableProducts;
}

/** Returns true when an automatic six-hour refresh is due, without making a network request. */
export async function isLiveProductsRefreshDue(): Promise<boolean> {
  const metadata = await readCatalogueCacheMetadata();
  if (!metadata) return true;
  return Date.now() - metadata.savedAt >= LIVE_PRODUCTS_AUTO_REFRESH_MS;
}

/**
 * Bypasses the normal cache, but not the shared request/cooldown guards, and
 * fetches the latest catalogue. A throttled call returns the current cache so
 * the caller can update its screen without spending egress.
 */
export async function refreshLiveProducts(config: SupabaseRestConfig): Promise<RefreshLiveProductsResult> {
  const cacheKey = `${config.url}::${config.anonKey}`;
  const existing = __liveProductsRefreshes.get(cacheKey);
  if (existing?.promise) return existing.promise;

  const entry: RefreshLiveProductsEntry = {
    promise: null,
    lastSuccessfulRefreshAt: existing?.lastSuccessfulRefreshAt ?? null,
    products: existing?.products ?? null,
  };
  __liveProductsRefreshes.set(cacheKey, entry);
  invalidateLiveProductsPublicationMarker(config);

  const promise = (async (): Promise<RefreshLiveProductsResult> => {
    const metadata = await readCatalogueCacheMetadata();
    const inMemoryLast = entry.lastSuccessfulRefreshAt;
    const lastSuccessfulRefreshAt = Math.max(metadata?.savedAt ?? 0, inMemoryLast ?? 0) || null;
    const elapsed = lastSuccessfulRefreshAt === null ? Infinity : Date.now() - lastSuccessfulRefreshAt;

    if (elapsed < LIVE_PRODUCTS_REFRESH_COOLDOWN_MS) {
      const cached = await readCatalogueCache();
      return {
        // Empty is preferable to breaking the egress promise. In normal use
        // this is populated by IndexedDB or the in-memory fallback; it only
        // occurs when storage was evicted between two pull gestures.
        products: cached ?? filterRecentlyVerifiedSpecials(entry.products ?? []),
        refreshed: false,
        throttled: true,
        retryAfterMs: LIVE_PRODUCTS_REFRESH_COOLDOWN_MS - elapsed,
      };
    }

    let fresh: LiveProductsLoadResult;
    if (config.catalogueUrl) {
      const cached = await readCatalogueCache();
      try {
        let expectedSourceUpdatedAt: number | null = null;
        if (config.catalogueVersionUrl) {
          try {
            const version = await fetchCatalogueVersion(config.catalogueVersionUrl, "no-store");
            expectedSourceUpdatedAt = version.sourceUpdatedAt;
            const metadata = await readCatalogueCacheMetadata();
            if (cached && version.sourceUpdatedAt <= (metadata?.sourceUpdatedAt ?? 0)) {
              await writeCataloguePublicationCheck(version.sourceUpdatedAt, Date.now(), version.verifiedStoreIds);
              publicationMarkerInvalidations.delete(cacheKey);
              return { products: cached, refreshed: false, throttled: false, retryAfterMs: 0 };
            }
          } catch {
            if (cached) return { products: cached, refreshed: false, throttled: false, retryAfterMs: 0 };
          }
        }
        const artifact = await fetchCatalogueArtifact(
          catalogueUrlForPublication(config.catalogueUrl, expectedSourceUpdatedAt),
          "no-store"
        );
        if (
          cached
          && expectedSourceUpdatedAt !== null
          && (artifact.sourceUpdatedAt === null || artifact.sourceUpdatedAt < expectedSourceUpdatedAt)
        ) {
          return { products: cached, refreshed: false, throttled: false, retryAfterMs: 0 };
        }
        fresh = { products: artifact.products, sourceUpdatedAt: artifact.sourceUpdatedAt, verifiedStoreIds: artifact.verifiedStoreIds ?? null };
      } catch (error) {
        if (cached) {
          return { products: cached, refreshed: false, throttled: false, retryAfterMs: 0 };
        }
        throw error;
      }
    } else {
      fresh = await loadLiveProductsDeduped(config, true);
    }
    const cachedProducts = await readCatalogueCache();
    const products = mergeMissingStoreDeals(fresh.products, cachedProducts ?? [], fresh.verifiedStoreIds);
    const sourceUpdatedAt = fresh.sourceUpdatedAt;
    if (products.length) await writeCatalogueCache(products, sourceUpdatedAt, fresh.verifiedStoreIds);
    else await writeCatalogueCacheMetadata(Date.now(), sourceUpdatedAt, fresh.verifiedStoreIds);
    publicationMarkerInvalidations.delete(cacheKey);
    const refreshEntry = __liveProductsRefreshes.get(cacheKey);
    if (refreshEntry) {
      refreshEntry.lastSuccessfulRefreshAt = Date.now();
      refreshEntry.products = products;
    }
    return { products, refreshed: true, throttled: false, retryAfterMs: 0 };
  })();

  entry.promise = promise;
  promise.then(
    () => {
      entry.promise = null;
    },
    () => {
      if (__liveProductsRefreshes.get(cacheKey) === entry) __liveProductsRefreshes.delete(cacheKey);
    }
  );
  return promise;
}

export { LIVE_PRODUCTS_AUTO_REFRESH_MS };

interface CurrentPriceRow {
  product_id: string;
  store_id: string;
  price: number;
  is_special?: boolean | null;
  regular_seen_at?: string | null;
}

interface ProductRow {
  id: string;
  name: string | null;
  brand: string | null;
  category: string | null;
  image_url: string | null;
  unit_size: string | null;
}

/**
 * Small on-demand lookup for products NOT covered by the specials-only
 * dataset (e.g. tracked/list items that have rolled off special). No
 * `price_history` involved. Builds the same 'Fair Price'/non-special card
 * shape `buildProductCardsFromSpecials` produces for regular-priced rows,
 * fetched lazily for a specific handful of ids instead of eagerly for the
 * whole catalogue. Simplification carried over from the source: looks up
 * each id as its own single-store card rather than reconstructing its full
 * original cross-store match group.
 */
export async function fetchNonSpecialProductCards(
  config: SupabaseRestConfig,
  productIds: string[]
): Promise<ProductCard[]> {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return [];
  const [priceRows, productRows] = await Promise.all([
    fetchByIds<CurrentPriceRow>(config, "current_prices", "product_id", "product_id,store_id,price,is_special,regular_seen_at", ids),
    fetchByIds<ProductRow>(config, "products", "id", "id,name,brand,category,image_url,unit_size", ids),
  ]);
  const productById = new Map(productRows.map((p) => [p.id, p]));

  const now = Date.now();
  return priceRows
    .filter((row) => {
      if (row.store_id !== "chemistwarehouse") return true;
      const seenAt = Date.parse(row.regular_seen_at ?? "");
      return row.is_special === false
        && Number.isFinite(seenAt)
        && seenAt <= now + 5 * 60 * 1000
        && now - seenAt <= 35 * 24 * 60 * 60 * 1000;
    })
    .map((row): ProductCard | null => {
      const meta = productById.get(row.product_id);
      if (!meta || !meta.name) return null;
      return {
        id: row.product_id,
        brand: titleCase(meta.brand) || "Unbranded",
        name: productTitleCase(meta.name),
        category: meta.category || "Grocery",
        image: meta.image_url || FALLBACK_PRODUCT_IMAGE,
        standardPrice: row.price,
        unit: meta.unit_size || "",
        currentDeals: [
          {
            sourceProductId: row.product_id,
            sourceStoreId: row.store_id,
            store: STORE_DISPLAY_FALLBACK[row.store_id] || titleCase(row.store_id),
            price: row.price,
            originalPrice: row.price,
            discountPercentage: 0,
            dealType: "Fair Price",
            wasArtificiallyInflated: false,
            reason: "Regular Price",
            explanation: "Not currently on special -- this is the regular shelf price.",
            isOnSpecial: false,
            saleStartedAt: null,
            specialEndDate: null,
            // No dodgy_deals row backs this card (see this function's own
            // doc comment -- it's a current_prices/products lookup only),
            // so there's no real 90-day stat to report -- null, not
            // fabricated, same as every other "not enough data" case.
            ninetyDayLow: null,
            ninetyDayHigh: null,
            ninetyDayAvg: null,
            ninetyDaySamples: null,
            ninetyDaySpecialSamples: null,
            ninetyDayDaysTracked: null,
            ninetyDaySpecialDays: null,
          },
        ],
        priceHistory: [],
        description: "",
      };
    })
    .filter((p): p is ProductCard => p !== null);
}

/** Store pill filter, ported from the prototype's normalizeStoreKey/storeMatchesFilter. */
export const normalizeStoreKey = (s: string | null | undefined): string =>
  (s || "").toLowerCase().replace(/[^a-z]/g, "");

/** Stable store identity for deal lookup and per-store deduplication. */
export const canonicalStoreKey = (storeName: string | null | undefined): string => {
  const normalized = normalizeStoreKey(storeName);
  return Object.keys(STORE_DISPLAY_FALLBACK).find((knownStore) => normalized.includes(knownStore)) ?? normalized;
};

export const storeMatchesFilter = (storeName: string, filter: string): boolean =>
  filter === "all" || normalizeStoreKey(storeName).includes(filter);

/**
 * Multi-select version of `storeMatchesFilter` -- true if `storeName`
 * matches ANY of the selected filters (or `selectedStores` includes "all").
 * Extracted here 2026-08-21, per Jay's ask to let users select multiple
 * supermarket pills at once, not just one, on the "Check deals" (Home) and
 * search pages -- `FullScreenSearch.tsx`'s own multi-select toggle already
 * had this exact function defined locally (added 2026-08-10 for that
 * screen's own store-pill row); Home's own pill row was still single-select
 * (`storeFilter: string`) until this same ask. Rather than write a second,
 * page-local copy of the same 2-line function for Home (this codebase's own
 * established "kept in sync" convention flags exactly this kind of
 * near-duplicate as the next drift waiting to happen -- see e.g.
 * `SearchBar.tsx`'s own doc comment on `blurred`/`variant`), promoted the
 * ONE existing implementation here next to `storeMatchesFilter` itself and
 * pointed both call sites at it -- `FullScreenSearch.tsx`'s local copy
 * removed, its import list extended instead.
 */
export const matchesAnySelectedStore = (storeName: string, selectedStores: readonly string[]): boolean => {
  if (selectedStores.includes("all")) return true;
  const normalizedStoreName = normalizeStoreKey(storeName);
  return selectedStores.some((filter) => normalizedStoreName.includes(filter));
};

/**
 * Canonical store-pill order + "which of these are actually present in this
 * product list" — extracted (2026-08-09, full-screen search session) from
 * page.tsx's own inline `availableStoreKeys` memo (2026-08-09 Woolworths
 * pill-visibility fix, see project.md) so `/specials`, Home, and the new
 * full-screen search view share one copy instead of three separately
 * drifting ones. Substring match (`.includes`), NOT exact `.has()` — the DB
 * stores Woolworths' deals under "Woolworths NZ" (confirmed live via
 * `execute_sql`, 2026-08-09), which `normalizeStoreKey` turns into
 * "woolworthsnz", not "woolworths". Doing this extraction surfaced that
 * `specials/page.tsx`'s own pre-existing `present.has(key)` check had
 * exactly this exact-match bug independently (never fixed alongside Home's
 * own version of it) — its Woolworths filter pill was silently missing
 * there too until this refactor folded it into the shared, substring-
 * matching version.
 */
export const STORE_PILL_ORDER = ["newworld", "paknsave", "woolworths", "foursquare", "supervalue", "chemistwarehouse"];

export function deriveAvailableStoreKeys(
  products: ProductCard[],
  order: string[] = STORE_PILL_ORDER
): string[] {
  const present = new Set<string>();
  for (const product of products) {
    for (const deal of product.currentDeals) present.add(normalizeStoreKey(deal.store));
  }
  return order.filter((key) => [...present].some((p) => p.includes(key)));
}
