"use client";

import { memo } from "react";
import { ShoppingBasket } from "lucide-react";
import ProductImage from "@/components/ProductImage";
import type { CategoryBrowseSummary } from "@/lib/category-browse";

function CategorySearchTile({
  category,
  onSelect,
}: {
  category: CategoryBrowseSummary;
  onSelect: (intentId: string) => void;
}) {
  const itemLabel = category.currentSpecialCount === 1 ? "item" : "items";
  const saverLabel = category.realSaverCount === 1 ? "Real Saver" : "Real Savers";

  return (
    <button
      type="button"
      onClick={() => onSelect(category.intentId)}
      className="flex w-full cursor-pointer items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-sm transition-colors hover:bg-fair-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fair-700"
      aria-label={`Browse all ${category.label.toLowerCase()} specials`}
    >
      <div className="dd-browse-image-tile flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-fair-50 ring-1 ring-fair-100">
        {category.representativeImage ? (
          <ProductImage
            src={category.representativeImage}
            alt=""
            width={48}
            height={48}
            sizes="48px"
            className="h-full w-full object-contain mix-blend-multiply"
          />
        ) : (
          <ShoppingBasket className="dd-browse-image-fallback h-6 w-6 text-fair-800" aria-hidden="true" />
        )}
      </div>
      <span className="min-w-0 flex-1">
        <span className="block dd-type-control font-extrabold text-stone-900">
          Browse all {category.label.toLowerCase()} specials
        </span>
        <span className="mt-0.5 block dd-type-meta text-stone-500">
          {category.currentSpecialCount} {itemLabel} · {category.realSaverCount} {saverLabel} · {category.supermarketCount} supermarkets
        </span>
      </span>
      <span className="shrink-0 text-lg text-fair-800" aria-hidden="true">→</span>
    </button>
  );
}

export default memo(CategorySearchTile);
