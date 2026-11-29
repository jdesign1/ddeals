import assert from "node:assert/strict";
import test from "node:test";
import type { CurrentDeal, ProductCard, RecentSpecialPriceDrop } from "@dodgey-deals/shared";
import { buildMarketWatchStats, hasNewMarketWatchFacts } from "./market-watch.ts";
import { getNewSpecialDealKey } from "./new-specials.ts";
const NOW = Date.parse("2026-11-29T12:00:00Z");
function deal(overrides: Partial<CurrentDeal> = {}): CurrentDeal {
  return { store: "New World", price: 5, originalPrice: 6, discountPercentage: 17, dealType: "Real Deal", wasArtificiallyInflated: false, reason: "", explanation: null, isOnSpecial: true, saleStartedAt: null, specialEndDate: null, ninetyDayLow: 5, ninetyDayHigh: 7, ninetyDayAvg: 6, ninetyDaySamples: 10, ninetyDayDaysTracked: 90, storeHistoryReady: true, ...overrides } as CurrentDeal;
}
function product(id: string, deals: CurrentDeal[], category = "Pantry"): ProductCard {
  return { id, brand: "Test", name: "Test product", category, image: "", standardPrice: 6, unit: "each", currentDeals: deals, priceHistory: [], description: "" };
}
function build(products: ProductCard[], drops: RecentSpecialPriceDrop[] = [], stores = ["all"]) {
  return buildMarketWatchStats(products, stores, drops, NOW);
}
test("collections count qualifying offers like exact-key Search and deduplicate previews", () => {
  const stats = build([product("one", [deal(), deal({ store: "Woolworths" }), deal({ store: "PAK'nSAVE", dealType: "Unverified Deal" })])]);
  assert.equal(stats.lows?.count, 2);
  assert.equal(stats.lows?.search.category, "");
  assert.deepEqual(stats.lows?.search.dealKeys, [getNewSpecialDealKey("one", "New World"), getNewSpecialDealKey("one", "Woolworths")]);
  assert.equal(stats.categories[0].count, 2);
  assert.equal(stats.lows?.previews.length, 1);
});
test("90-day claim excludes short, weak and non-special history", () => {
  const variants: Partial<CurrentDeal>[] = [{ ninetyDayDaysTracked: 89 }, { ninetyDaySamples: 5 }, { storeHistoryReady: false }, { ninetyDayLow: 0 }, { price: 5.1 }, { isOnSpecial: false }, { dealType: "Fair Price" }];
  assert.equal(build(variants.map((v, i) => product(String(i), [deal(v)]))).lows, null);
});
test("store scope applies to cards, counts, previews and search destinations", () => {
  const stats = build([product("one", [deal(), deal({ store: "Woolworths", dealType: "Dodgy Deal" })])], [], ["woolworths"]);
  assert.equal(stats.lows, null);
  assert.equal(stats.categories.length, 0);
  assert.deepEqual(stats.dodgy?.search.dealKeys, [getNewSpecialDealKey("one", "Woolworths")]);
  assert.equal(stats.dodgy?.search.preserveSelectedStores, true);
});
test("price drops join source IDs and reject stale, future or changed prices", () => {
  const p = product("group", [deal({ sourceProductId: "source", sourceStoreId: "newworld" })]);
  const drop = { productId: "source", storeId: "newworld", currentPrice: 5, changedAt: "2026-11-28T12:00:00Z" };
  assert.equal(build([p], [drop]).cheaper?.count, 1);
  for (const override of [{ currentPrice: 4 }, { productId: "wrong" }, { changedAt: "2026-11-01T12:00:00Z" }, { changedAt: "2026-12-01T12:00:00Z" }]) {
    assert.equal(build([p], [{ ...drop, ...override }]).cheaper, null);
  }
});
test("Dodgy excludes unverified review candidates and regular prices", () => {
  const stats = build([product("one", [deal({ dealType: "Unverified Deal", isDodgyReviewCandidate: true } as Partial<CurrentDeal>)]), product("two", [deal({ dealType: "Dodgy Deal", isOnSpecial: false })])]);
  assert.equal(stats.dodgy, null);
});
test("category rows use shared normalisation and retain all categories for expansion", () => {
  const stats = build([product("one", [deal()], "Fridge, Deli & Eggs > Milk > Fresh Milk")]);
  assert.equal(stats.categories[0].title, "Dairy & Eggs");
  assert.equal(stats.categories[0].search.category, "Dairy & Eggs");
});
test("New indicators ignore catalogue timestamps, ordering and removals", () => {
  const original = build([product("one", [deal()]), product("two", [deal()])]).lows!;
  assert.equal(hasNewMarketWatchFacts(original), true);
  assert.equal(hasNewMarketWatchFacts(original, original.facts), false);
  const removed = build([product("one", [deal({ scrapedAt: "2026-11-29T12:00:00Z" })])]).lows!;
  assert.equal(hasNewMarketWatchFacts(removed, original.facts), false);
  const changed = build([product("one", [deal({ price: 4.5, ninetyDayLow: 4.5 })])]).lows!;
  assert.equal(hasNewMarketWatchFacts(changed, original.facts), true);
});
test("empty collection does not produce a broad-search destination", () => {
  assert.deepEqual(build([]), { cheaper: null, lows: null, dodgy: null, categories: [], updatedAt: null });
});
