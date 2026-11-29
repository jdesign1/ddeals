import { groupCategory, matchesAnySelectedStore, type ProductCard, type RecentSpecialPriceDrop } from "@dodgey-deals/shared";
import type { DidYouKnowSearchTarget } from "./did-you-know.ts";
import { getNewSpecialDealKey } from "./new-specials.ts";
import { isVerifiedNinetyDayLow, matchesPublishedPriceDrop } from "./market-watch-evidence.ts";

export interface MarketWatchCollection {
  id: string;
  title: string;
  description: string;
  count: number;
  previews: Pick<ProductCard, "id" | "name" | "image">[];
  search: DidYouKnowSearchTarget;
  /** No scrape timestamps: only newly qualifying offers/prices should flag new content. */
  facts: string[];
}
export interface MarketWatchStats {
  cheaper: MarketWatchCollection | null;
  lows: MarketWatchCollection | null;
  dodgy: MarketWatchCollection | null;
  categories: MarketWatchCollection[];
  updatedAt: string | null;
}

function collection(id: string, title: string, description: string, filter: DidYouKnowSearchTarget["filter"], category = ""): MarketWatchCollection {
  return { id, title, description, count: 0, previews: [], facts: [], search: { filter, category, sortBy: filter === "dodgy" ? "worst-dodgy" : "biggest-saver", dealKeys: [], preserveSelectedStores: true } };
}

/** One catalogue pass; offer counts match exact-key Search; product previews are deduplicated. */
export function buildMarketWatchStats(
  products: readonly ProductCard[],
  selectedStores: readonly string[] = ["all"],
  recentPriceDrops: readonly RecentSpecialPriceDrop[] = [],
  now = Date.now(),
): MarketWatchStats {
  const cheaper = collection("cheaper", "Cheaper than last special", "These specials cost less than their last recorded special.", "all");
  cheaper.search.sortBy = "latest";
  const lows = collection("lows", "At a 90-day low", "Their lowest recorded price in 90 days.", "real");
  const dodgy = collection("dodgy", "Dodgy specials", "These have been cheaper before.", "dodgy");
  const categories = new Map<string, { card: MarketWatchCollection; assessed: number }>();
  const keys = new Map<MarketWatchCollection, Set<string>>();
  const drops = new Map(recentPriceDrops.filter((drop) => {
    const changedAt = Date.parse(drop.changedAt);
    return changedAt <= now && changedAt >= now - 7 * 86400000;
  }).map((drop) => [JSON.stringify([drop.productId, drop.storeId]), drop]));
  let latest = 0;
  const storeFilters = [...selectedStores];
  function add(card: MarketWatchCollection, product: ProductCard, key: string, price: number) {
    const seenKeys = keys.get(card) ?? new Set<string>();
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    keys.set(card, seenKeys);
    card.search.dealKeys!.push(key);
    card.count++;
    // Category rows use artwork and have no unread indicator. Avoid building
    // thousands of unused fingerprints and preview bookkeeping for those rows.
    if (!card.search.category) {
      card.facts.push(JSON.stringify([key, price]));
      if (card.previews.length < 3 && !card.previews.some((preview) => preview.id === product.id)) {
        card.previews.push({ id: product.id, name: product.name, image: product.image });
      }
    }
  }
  const assessedKeys = new Set<string>();
  for (const product of products) {
    const category = groupCategory(product.category, product.name);
    for (const deal of product.currentDeals) {
      if (!matchesAnySelectedStore(deal.store, storeFilters) || deal.isOnSpecial === false) continue;
      if (!Number.isFinite(deal.price) || deal.price <= 0) continue;
      const key = getNewSpecialDealKey(product.id, deal.store);
      const drop = drops.size && deal.sourceProductId && deal.sourceStoreId
        ? drops.get(JSON.stringify([deal.sourceProductId, deal.sourceStoreId]))
        : undefined;
      if (matchesPublishedPriceDrop(deal, drop)) add(cheaper, product, key, deal.price);
      if (!["Real Deal", "Fair Price", "Dodgy Deal"].includes(deal.dealType)) continue;
      const observed = Date.parse(deal.specialsVerifiedAt ?? deal.scrapedAt ?? "");
      if (Number.isFinite(observed)) latest = Math.max(latest, observed);
      let bucket = categories.get(category);
      if (!bucket) {
        bucket = { card: collection(`category:${category}`, category, "Explore Real Savers", "real", category), assessed: 0 };
        categories.set(category, bucket);
      }
      if (!assessedKeys.has(key)) { bucket.assessed++; assessedKeys.add(key); }
      if (deal.dealType === "Real Deal") add(bucket.card, product, key, deal.price);
      if (isVerifiedNinetyDayLow(deal)) add(lows, product, key, deal.price);
      if (deal.dealType === "Dodgy Deal") add(dodgy, product, key, deal.price);
    }
  }
  const ranked = [...categories.values()].filter(({ card }) => card.count > 0)
    .sort((a, b) => {
      // Adequate samples lead; tiny categories cannot win on one good offer.
      const qualified = Number(b.assessed >= 20) - Number(a.assessed >= 20);
      return qualified || (b.card.count / b.assessed - a.card.count / a.assessed)
        || b.card.count - a.card.count || a.card.title.localeCompare(b.card.title);
    }).map(({ card }) => card);
  return { cheaper: cheaper.count ? cheaper : null, lows: lows.count ? lows : null, dodgy: dodgy.count ? dodgy : null, categories: ranked, updatedAt: latest ? new Date(latest).toISOString() : null };
}

export function hasNewMarketWatchFacts(collection: MarketWatchCollection, seen: readonly string[] = []): boolean {
  const previous = new Set(seen);
  return collection.facts.some((fact) => !previous.has(fact));
}
