"use client";

import { memo, useMemo } from "react";
import ProductImage from "@/components/ProductImage";
import { getCategoryImageSrc } from "@/lib/category-images";
import {
  QUICK_CATEGORY_BROWSE_INTENTS,
  productMatchesCategoryBrowseIntent,
} from "@/lib/category-browse";
import type { ProductCard } from "@dodgey-deals/shared";

const CATEGORY_ILLUSTRATION_BY_INTENT: Record<string, string> = {
  milk: "Dairy & Eggs",
  butter: "Dairy & Eggs",
  coffee: "Pantry",
  bread: "Bakery",
  eggs: "Dairy & Eggs",
};

function QuickCategoryPills({
  onSelect,
  products,
  className = "",
}: {
  onSelect: (intentId: string) => void;
  products: readonly ProductCard[];
  className?: string;
}) {
  const representativeImages = useMemo(() => {
    const images = new Map<string, string>();

    for (const product of products) {
      if (!product.image || product.image.includes("placehold.co")) continue;
      if (!product.currentDeals.some((deal) => deal.isOnSpecial !== false)) continue;

      for (const intent of QUICK_CATEGORY_BROWSE_INTENTS) {
        if (!images.has(intent.id) && productMatchesCategoryBrowseIntent(product, intent)) {
          images.set(intent.id, product.image);
        }
      }

      if (images.size === QUICK_CATEGORY_BROWSE_INTENTS.length) break;
    }

    return images;
  }, [products]);

  return (
    <section className={`min-w-0 space-y-2 ${className}`.trim()} aria-label="Quick categories">
      <h2 className="dd-type-meta dd-type-meta-strong text-stone-600">Quick categories</h2>
      <div
        className="hide-scrollbar -mx-5 flex min-w-0 snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain scroll-pl-5 pl-5 pr-0 pb-1"
        role="region"
        aria-label="Swipe to browse quick categories"
        tabIndex={0}
      >
        {QUICK_CATEGORY_BROWSE_INTENTS.map((intent) => (
          <button
            key={intent.id}
            type="button"
            onClick={() => onSelect(intent.id)}
            aria-label={`Browse ${intent.id === "butter" ? "Butter" : intent.label} specials`}
            className="flex min-h-10 shrink-0 snap-start cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-stone-200 bg-white px-3 py-2 dd-type-control text-stone-700 transition-colors hover:bg-fair-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fair-700"
          >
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
        ))}
      </div>
    </section>
  );
}

export default memo(QuickCategoryPills);
