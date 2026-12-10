"use client";

import { memo, useMemo } from "react";
import ProductImage from "@/components/ProductImage";
import { getCategoryImageSrc } from "@/lib/category-images";
import {
  QUICK_CATEGORY_BROWSE_INTENTS,
  productMatchesCategoryBrowseIntent,
} from "@/lib/category-browse";
import { matchesAnySelectedStore, type ProductCard } from "@dodgey-deals/shared";
import { getNewSpecialDealKey } from "@/lib/new-specials";

const CATEGORY_ILLUSTRATION_BY_INTENT: Record<string, string> = {
  milk: "Dairy & Eggs",
  butter: "Dairy & Eggs",
  coffee: "Pantry",
  bread: "Bakery",
  eggs: "Dairy & Eggs",
};

interface QuickCategoryPillData {
  representativeImages: Map<string, string>;
  intentsWithNewDeals: Set<string>;
}

const QUICK_CATEGORY_DATA_CACHE = new WeakMap<readonly ProductCard[], Map<string, QuickCategoryPillData>>();

function getQuickCategoryPillData(
  products: readonly ProductCard[],
  newDealKeys: readonly string[],
  selectedStores: readonly string[],
): QuickCategoryPillData {
  let productCache = QUICK_CATEGORY_DATA_CACHE.get(products);
  if (!productCache) {
    productCache = new Map();
    QUICK_CATEGORY_DATA_CACHE.set(products, productCache);
  }

  const cacheKey = JSON.stringify([
    [...new Set(selectedStores)].sort(),
    [...new Set(newDealKeys)].sort(),
  ]);
  const cached = productCache.get(cacheKey);
  if (cached) return cached;

  const images = new Map<string, string>();
  const newIntents = new Set<string>();
  const newDealKeySet = new Set(newDealKeys);
  const unreadProductIds = new Set(newDealKeys.map((key) => key.slice(0, key.lastIndexOf("::"))));

  for (const product of products) {
    const mayHaveUnreadDeal = unreadProductIds.has(product.id);
    const needsRepresentativeImage = images.size < QUICK_CATEGORY_BROWSE_INTENTS.length;
    if (!mayHaveUnreadDeal && !needsRepresentativeImage && unreadProductIds.size === 0) break;

    const currentDeals = product.currentDeals.filter((deal) => (
      deal.isOnSpecial !== false
      && (selectedStores.length === 0 || matchesAnySelectedStore(deal.store, selectedStores))
    ));
    if (mayHaveUnreadDeal) unreadProductIds.delete(product.id);
    if (currentDeals.length === 0) continue;
    const hasUnreadDeal = mayHaveUnreadDeal
      && currentDeals.some((deal) => newDealKeySet.has(getNewSpecialDealKey(product.id, deal.store)));
    if (!needsRepresentativeImage && !hasUnreadDeal) continue;

    for (const intent of QUICK_CATEGORY_BROWSE_INTENTS) {
      if (!productMatchesCategoryBrowseIntent(product, intent)) continue;
      if (hasUnreadDeal) newIntents.add(intent.id);
      if (needsRepresentativeImage && !images.has(intent.id) && product.image && !product.image.includes("placehold.co")) {
        images.set(intent.id, product.image);
      }
    }
  }

  const data = { representativeImages: images, intentsWithNewDeals: newIntents };
  productCache.set(cacheKey, data);
  if (productCache.size > 6) {
    const oldestKey = productCache.keys().next().value;
    if (typeof oldestKey === "string") productCache.delete(oldestKey);
  }
  return data;
}

function QuickCategoryPills({
  onSelect,
  products,
  newDealKeys,
  selectedStores,
  className = "",
}: {
  onSelect: (intentId: string) => void;
  products: readonly ProductCard[];
  newDealKeys: readonly string[];
  selectedStores: readonly string[];
  className?: string;
}) {
  const { representativeImages, intentsWithNewDeals } = useMemo(
    () => getQuickCategoryPillData(products, newDealKeys, selectedStores),
    [newDealKeys, products, selectedStores],
  );

  return (
    <section className={`min-w-0 space-y-2 ${className}`.trim()} aria-label="Quick specials">
      <h2 className="dd-type-meta dd-type-meta-strong text-stone-600">Quick specials</h2>
      <div
        className="hide-scrollbar -mx-5 flex min-w-0 snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain scroll-pl-5 pl-5 pr-0 pb-1"
        role="region"
        aria-label="Swipe to browse quick specials"
        tabIndex={0}
      >
        {QUICK_CATEGORY_BROWSE_INTENTS.map((intent) => {
          const hasNewDeals = intentsWithNewDeals.has(intent.id);
          return (
            <button
              key={intent.id}
              type="button"
              onClick={() => onSelect(intent.id)}
              aria-label={`Browse ${intent.id === "butter" ? "Butter" : intent.label} specials${hasNewDeals ? ", new specials available" : ""}`}
              className={`relative flex min-h-10 shrink-0 snap-start cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-stone-200 bg-white py-2 pl-3 ${hasNewDeals ? "pr-6" : "pr-3"} dd-type-control text-stone-700 transition-colors hover:bg-fair-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fair-700`}
            >
              {hasNewDeals && (
                <span className="dd-new-indicator-dot absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-alert-600 ring-1 ring-white" aria-hidden="true" />
              )}
              <ProductImage
                src={representativeImages.get(intent.id) ?? getCategoryImageSrc(CATEGORY_ILLUSTRATION_BY_INTENT[intent.id] ?? "Pantry")}
                alt=""
                width={24}
                height={24}
                sizes="24px"
                className="h-6 w-6 shrink-0 object-contain mix-blend-multiply"
                aria-hidden="true"
              />
              {intent.id === "butter" ? "Butter" : intent.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export default memo(QuickCategoryPills);
