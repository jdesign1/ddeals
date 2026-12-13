"use client";

import Link from "next/link";
import { ArrowRight, X } from "lucide-react";

export interface HomeVisitSummaryCategory {
  category: string;
  count: number;
}

export default function HomeVisitSummaryCard({
  watchlistUpdateCount,
  categories,
  onOpenCategory,
  onDismiss,
}: {
  watchlistUpdateCount: number;
  categories: HomeVisitSummaryCategory[];
  onOpenCategory: (category: string) => void;
  onDismiss: () => void;
}) {
  if (watchlistUpdateCount === 0 && categories.length === 0) return null;

  return (
    <section
      className="dd-home-section mx-5 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs"
      aria-labelledby="home-visit-summary-title"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="home-visit-summary-title" className="dd-type-section text-stone-900">
          Since your last visit
        </h2>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss visit summary"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-700"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-2">
        {watchlistUpdateCount > 0 && (
          <Link
            href="/lists?updates=1"
            className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-stone-50 px-3 py-2 transition-colors hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-700"
          >
            <span className="min-w-0">
              <span className="block dd-type-control text-stone-900">Watchlist</span>
              <span className="block dd-type-secondary text-stone-600">
                {watchlistUpdateCount} {watchlistUpdateCount === 1 ? "item has an update" : "items have updates"}
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-stone-600" aria-hidden="true" />
          </Link>
        )}

        {categories.map(({ category, count }) => (
          <button
            key={category}
            type="button"
            onClick={() => onOpenCategory(category)}
            className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl bg-stone-50 px-3 py-2 text-left transition-colors hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-700"
          >
            <span className="min-w-0">
              <span className="block dd-type-control text-stone-900">{category}</span>
              <span className="block dd-type-secondary text-stone-600">
                {count} new Real {count === 1 ? "Saver" : "Savers"}
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-stone-600" aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
}
