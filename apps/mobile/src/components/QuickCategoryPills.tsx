"use client";

import { memo } from "react";
import { QUICK_CATEGORY_BROWSE_INTENTS } from "@/lib/category-browse";

function QuickCategoryPills({
  onSelect,
  className = "",
}: {
  onSelect: (intentId: string) => void;
  className?: string;
}) {
  return (
    <section className={`space-y-2 ${className}`.trim()} aria-label="Popular category searches">
      <h2 className="dd-type-meta dd-type-meta-strong text-stone-600">Popular categories</h2>
      <div className="flex flex-wrap gap-2">
        {QUICK_CATEGORY_BROWSE_INTENTS.map((intent) => (
          <button
            key={intent.id}
            type="button"
            onClick={() => onSelect(intent.id)}
            aria-label={`Browse ${intent.label} specials`}
            className="min-h-10 cursor-pointer whitespace-nowrap rounded-full border border-stone-200 bg-white px-4 py-2 dd-type-control text-stone-700 shadow-sm transition-colors hover:bg-fair-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fair-700"
          >
            {intent.label}
          </button>
        ))}
      </div>
    </section>
  );
}

export default memo(QuickCategoryPills);
