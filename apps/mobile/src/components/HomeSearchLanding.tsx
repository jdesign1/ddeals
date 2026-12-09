"use client";

import { memo, useCallback, useEffect, useState } from "react";
import WinkMascot from "@/components/WinkMascot";
import QuickCategoryPills from "@/components/QuickCategoryPills";
import { subscribeToHomeSearchDocked } from "@/lib/scroll-events";
import { useSearchCatalogue, useSearchInput, useSearchNavigation } from "@/lib/search-context";

function HomeSearchLanding() {
  const { products } = useSearchCatalogue();
  const { query, setQuery, openSearch } = useSearchInput();
  const { openSearchForFilter } = useSearchNavigation();
  const [isDocked, setIsDocked] = useState(false);

  useEffect(() => subscribeToHomeSearchDocked(setIsDocked), []);

  const handleCategorySelect = useCallback((categoryIntentId: string) => {
    openSearchForFilter("all", { focus: false, categoryIntentId });
  }, [openSearchForFilter]);

  return (
    <section className="bg-stone-100 px-5 pb-10 pt-10" aria-label="Search current specials">
      <div className="relative">
        <label
          data-home-search-dock-target
          data-onboarding="search-bar"
          aria-hidden={isDocked}
          inert={isDocked}
          className={`dd-search-control flex h-14 items-center rounded-full border border-stone-200 bg-white pl-4 pr-5 shadow-sm transition-[border-color,opacity] duration-150 focus-within:border-stone-900 ${isDocked ? "pointer-events-none opacity-0" : ""}`}
        >
          <WinkMascot className="wink-mascot--search mascot-wave mr-3 h-8 w-8 shrink-0" />
          <input
            id="home-landing-search-input"
            type="search"
            value={query}
            onChange={(event) => {
              const value = event.target.value;
              setQuery(value);
              if (value.length > 0) openSearch();
            }}
            onFocus={openSearch}
            aria-label="Search specials"
            placeholder="Search specials"
            className="mobile-zoom-safe-input h-12 min-w-0 flex-1 border-none bg-transparent p-0 font-sans text-base text-stone-700 placeholder:text-stone-400 focus:outline-none"
            enterKeyHint="search"
          />
        </label>
      </div>

      <QuickCategoryPills products={products} onSelect={handleCategorySelect} className="mt-4" />
    </section>
  );
}

export default memo(HomeSearchLanding);
