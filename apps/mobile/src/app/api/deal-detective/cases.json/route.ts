import {
  buildMatchIndex,
  buildProductCardsFromSpecials,
  fetchCataloguePublicationInfo,
  filterRecentlyVerifiedSpecials,
  MIN_REGULAR_HISTORY_DAYS,
  MIN_REGULAR_PRICE_SAMPLES,
  PUMP_INFLATION_THRESHOLD,
  splitUnsafeMatchGroups,
  type CurrentDeal,
  type DodgyDealsRow,
  type ProductCard,
} from "@dodgey-deals/shared";
import { supabaseConfig } from "@/lib/config";
import {
  buildCurrentDealDetectiveQuizCasePool,
  type DealDetectiveQuizCandidate,
  type DealDetectiveQuizCase,
} from "@/lib/deal-detective-quiz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CASE_POOL_SIZE = 32;
// Pools are immutable for a publication key; retain warm results long enough
// to avoid rebuilding the same small case set for each app launch.
const CASE_POOL_TTL_MS = 5 * 60_000;
const DAILY_GAME_ROW_SELECT = [
  "product_id", "store_id", "product_name", "brand", "category", "store_name",
  "sale_price", "normal_price", "saving_pct", "inflate_pct", "sale_unit_price",
  "sale_unit_label", "unit_price_change_pct", "unit_price_samples", "unit_price_coverage_days",
  "unit_price_max_span_days", "history_days", "special_label", "was_price", "special_end_date",
  "image_url", "unit_size", "sale_started_at", "product_url", "verdict", "reason",
  "price_history_90d_low", "price_history_90d_high", "price_history_90d_avg",
  "price_history_90d_samples", "price_history_90d_special_samples", "price_history_90d_price_changes",
  "price_history_90d_days_tracked", "price_history_90d_special_days", "regular_price_samples",
  "regular_history_days", "evidence_status", "evidence_strength", "store_history_ready",
  "classifier_version", "cache_refreshed_at", "specials_verified_at",
].join(",");
const DAILY_GAME_LEGACY_SELECT = [
  "product_id", "store_id", "product_name", "brand", "category", "store_name",
  "sale_price", "normal_price", "saving_pct", "history_days", "special_label", "was_price",
  "special_end_date", "image_url", "unit_size", "sale_started_at", "product_url", "verdict",
  "reason", "price_history_90d_samples", "specials_verified_at",
].join(",");

interface CasePool {
  publicationKey: string;
  cases: ReturnType<typeof buildCurrentDealDetectiveQuizCasePool>;
  generatedAt: string;
}

let casePoolCache: { publicationKey: string; expiresAt: number; promise: Promise<CasePool> } | null = null;

function compactCandidate(candidate: DealDetectiveQuizCandidate): DealDetectiveQuizCandidate {
  const sourceDeal = candidate.deal;
  const deal: CurrentDeal = {
    sourceProductId: sourceDeal.sourceProductId ?? null,
    sourceStoreId: sourceDeal.sourceStoreId ?? null,
    store: sourceDeal.store,
    price: sourceDeal.price,
    originalPrice: sourceDeal.originalPrice,
    discountPercentage: sourceDeal.discountPercentage,
    dealType: sourceDeal.dealType,
    wasArtificiallyInflated: sourceDeal.wasArtificiallyInflated,
    isDodgyReviewCandidate: sourceDeal.isDodgyReviewCandidate,
    reason: sourceDeal.reason,
    explanation: sourceDeal.explanation,
    isOnSpecial: sourceDeal.isOnSpecial,
    saleStartedAt: sourceDeal.saleStartedAt,
    specialEndDate: sourceDeal.specialEndDate,
    ninetyDayLow: null,
    ninetyDayHigh: null,
    ninetyDayAvg: null,
    ninetyDaySamples: null,
    ninetyDaySpecialSamples: null,
    ninetyDayDaysTracked: null,
    ninetyDaySpecialDays: null,
  };
  const product: ProductCard = {
    id: candidate.product.id,
    brand: candidate.product.brand,
    name: candidate.product.name,
    category: candidate.product.category,
    image: candidate.product.image,
    standardPrice: candidate.product.standardPrice,
    unit: candidate.product.unit,
    currentDeals: [deal],
    priceHistory: [],
    description: "",
  };
  return { ...candidate, product, deal };
}

function compactCase(quizCase: DealDetectiveQuizCase): DealDetectiveQuizCase {
  return {
    ...quizCase,
    left: compactCandidate(quizCase.left),
    right: compactCandidate(quizCase.right),
  };
}

type CandidateRowGroup = "GENUINE" | "DODGY" | "REAL_CANDIDATE" | "INFLATED_UNKNOWN_CANDIDATE";

function stableHash(value: string): number {
  let hash = 2_166_136_261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  return hash >>> 0;
}

async function fetchRows(
  group: CandidateRowGroup,
  category: string | null,
  limit: number,
  publicationKey: string,
): Promise<DodgyDealsRow[]> {
  const fetchRowsWithSelect = async (select: string) => {
    const direction = stableHash(`${publicationKey}:${group}:${category ?? "all"}`) % 2 === 0 ? "asc" : "desc";
    const params = new URLSearchParams({
      select,
      verdict: group === "REAL_CANDIDATE"
        ? "in.(GENUINE,MARGINAL,UNKNOWN)"
        : group === "INFLATED_UNKNOWN_CANDIDATE"
          ? "eq.UNKNOWN"
          : `eq.${group}`,
      order: `product_id.${direction},store_id.${direction}`,
      limit: String(limit),
    });
    if (category !== null) params.set("category", `eq.${category}`);
    if (group === "INFLATED_UNKNOWN_CANDIDATE") {
      params.set("evidence_status", "eq.EARLY");
      params.set("inflate_pct", `gte.${PUMP_INFLATION_THRESHOLD}`);
      params.set("regular_price_samples", `gte.${MIN_REGULAR_PRICE_SAMPLES}`);
      params.set("regular_history_days", `gte.${MIN_REGULAR_HISTORY_DAYS}`);
    }
    const response = await fetch(`${supabaseConfig.url}/rest/v1/published_dodgy_deals_cache?${params.toString()}`, {
      cache: "no-store",
      headers: {
        apikey: supabaseConfig.anonKey,
        Authorization: `Bearer ${supabaseConfig.anonKey}`,
        "Range-Unit": "items",
        Range: `0-${limit - 1}`,
      },
    });
    if (!response.ok) throw new Error(`Daily game candidates -> HTTP ${response.status}`);
    return await response.json() as DodgyDealsRow[];
  };

  try {
    return await fetchRowsWithSelect(DAILY_GAME_ROW_SELECT);
  } catch (error) {
    if (!(error instanceof Error) || !/HTTP 400/.test(error.message)) throw error;
    if (group === "INFLATED_UNKNOWN_CANDIDATE") return [];
    return fetchRowsWithSelect(DAILY_GAME_LEGACY_SELECT);
  }
}

async function buildCasePool(publicationKey: string): Promise<CasePool> {
  // The compact query only reads verified candidate verdicts and UI fields.
  // It avoids building or transferring the full 10K-product catalogue for a
  // two-product daily game.
  const [dodgyRows, inflatedUnknownRows] = await Promise.all([
    fetchRows("DODGY", null, 200, publicationKey),
    fetchRows("INFLATED_UNKNOWN_CANDIDATE", null, 100, publicationKey),
  ]);
  const potentialDodgyRows = [...dodgyRows, ...inflatedUnknownRows];
  const categories = [...new Set(potentialDodgyRows.map((row) => row.category).filter((value): value is string => Boolean(value)))];
  let genuineRows = categories.length
    ? (await Promise.all([
        Promise.all(categories.map((category) => fetchRows("REAL_CANDIDATE", category, 80, publicationKey)))
          .then((rows) => rows.flat()),
        fetchRows("REAL_CANDIDATE", null, 200, publicationKey),
      ])).flat()
    : await fetchRows("REAL_CANDIDATE", null, 300, publicationKey);

  const toProducts = async (rows: DodgyDealsRow[]) => {
    const matchIndex = await buildMatchIndex(supabaseConfig, rows.map((row) => row.product_id));
    const byGroup = new Map<string, DodgyDealsRow[]>();
    for (const row of rows) {
      const groupId = matchIndex.find(row.product_id);
      const groupRows = byGroup.get(groupId) ?? [];
      groupRows.push(row);
      byGroup.set(groupId, groupRows);
    }
    return filterRecentlyVerifiedSpecials(
      buildProductCardsFromSpecials(splitUnsafeMatchGroups([...byGroup.entries()])),
    );
  };

  let products = await toProducts([...potentialDodgyRows, ...genuineRows]);
  let cases = buildCurrentDealDetectiveQuizCasePool(products, CASE_POOL_SIZE).map(compactCase);
  if (!cases.length && categories.length) {
    // A sampled category slice can miss a valid cross-category partner. A
    // bounded fallback keeps the daily game available without scanning the
    // whole published catalogue.
    genuineRows = await fetchRows("REAL_CANDIDATE", null, 600, publicationKey);
    products = await toProducts([...potentialDodgyRows, ...genuineRows]);
    cases = buildCurrentDealDetectiveQuizCasePool(products, CASE_POOL_SIZE).map(compactCase);
  }

  return { publicationKey, cases, generatedAt: new Date().toISOString() };
}

function successHeaders(isExactPublication: boolean): Record<string, string> {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": isExactPublication ? "public, max-age=60" : "no-store",
    ...(isExactPublication ? {
      "CDN-Cache-Control": "public, s-maxage=300, must-revalidate",
      "Vercel-CDN-Cache-Control": "public, s-maxage=300, must-revalidate",
      "Vercel-Cache-Tag": "catalogue,deal-detective",
    } : {}),
    "X-Content-Type-Options": "nosniff",
  };
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const stages: Record<string, number> = {};
  const requestedPublication = new URL(request.url).searchParams.get("publication");
  try {
    const publicationStartedAt = Date.now();
    const publication = await fetchCataloguePublicationInfo(supabaseConfig);
    stages.publicationMs = Date.now() - publicationStartedAt;
    if (publication.sourceUpdatedAt === null) {
      return Response.json({ error: "The current case is not ready yet." }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }

    const publicationKey = String(publication.sourceUpdatedAt);
    const isExactPublication = requestedPublication === publicationKey;
    if (requestedPublication && !isExactPublication) {
      return Response.json(
        { publicationKey, cases: [] },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }
    let pool: CasePool;
    if (casePoolCache?.publicationKey === publicationKey && casePoolCache.expiresAt > Date.now()) {
      pool = await casePoolCache.promise;
      stages.poolCache = 1;
    } else {
      const poolStartedAt = Date.now();
      const promise = buildCasePool(publicationKey);
      casePoolCache = { publicationKey, expiresAt: Date.now() + CASE_POOL_TTL_MS, promise };
      try {
        pool = await promise;
        stages.poolBuildMs = Date.now() - poolStartedAt;
      } catch (error) {
        if (casePoolCache?.promise === promise) casePoolCache = null;
        throw error;
      }
    }

    console.info(JSON.stringify({
      level: "info",
      message: "daily game case pool served",
      route: "/api/deal-detective/cases.json",
      publicationKey,
      caseCount: pool.cases.length,
      durationMs: Date.now() - startedAt,
      stages,
    }));
    const serverTiming = Object.entries(stages)
      .filter(([name]) => name.endsWith("Ms"))
      .map(([name, duration]) => `${name.replace(/Ms$/, "")};dur=${duration}`)
      .concat(`total;dur=${Date.now() - startedAt}`)
      .join(", ");
    return Response.json(pool, { headers: { ...successHeaders(isExactPublication), "Server-Timing": serverTiming } });
  } catch (error) {
    console.error(JSON.stringify({
      level: "error",
      message: "daily game case pool unavailable",
      route: "/api/deal-detective/cases.json",
      error: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt,
    }));
    return Response.json({ error: "Today’s game is unavailable right now." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
