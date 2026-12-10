"use client";

import { memo, useCallback, useEffect, useState } from "react";
import { motion } from "motion/react";
import WinkMascot from "@/components/WinkMascot";
import QuickCategoryPills from "@/components/QuickCategoryPills";
import { subscribeToHomeSearchDocked } from "@/lib/scroll-events";
import { useSearchBrowse, useSearchCatalogue, useSearchInput, useSearchNavigation } from "@/lib/search-context";

function HomeSearchLanding({ newDealKeys }: { newDealKeys: readonly string[] }) {
  const { products } = useSearchCatalogue();
  const { selectedStores } = useSearchBrowse();
  const { query, setQuery, openSearch } = useSearchInput();
  const { openSearchForFilter } = useSearchNavigation();
  const [isDocked, setIsDocked] = useState(false);

  useEffect(() => subscribeToHomeSearchDocked(setIsDocked), []);

  const handleCategorySelect = useCallback((categoryIntentId: string) => {
    openSearchForFilter("all", { focus: false, categoryIntentId });
  }, [openSearchForFilter]);

  return (
    <section className="bg-stone-100 px-5 pb-12 pt-[30px]" aria-label="Search current specials">
      <div
        data-home-search-dock-target
        aria-hidden={isDocked}
        inert={isDocked}
        className="relative h-14"
      >
        {!isDocked && (
          <motion.label
            layoutId="home-search-field"
            transition={{ layout: { type: "spring", stiffness: 420, damping: 42 } }}
            data-onboarding="search-bar"
            className="dd-search-control absolute inset-0 flex h-14 items-center rounded-full border border-stone-300 bg-white pl-4 pr-5 transition-colors focus-within:border-stone-900"
          >
            <WinkMascot className="wink-mascot--search wink-mascot--prominent-search mascot-wave mr-3 h-9 w-9 shrink-0" />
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
              aria-label="Search for specials"
              placeholder="Search for specials"
              className="mobile-zoom-safe-input h-12 min-w-0 flex-1 border-none bg-transparent p-0 font-sans text-base text-stone-800 placeholder:text-stone-500 focus:outline-none"
              enterKeyHint="search"
            />
          </motion.label>
        )}
      </div>

      <QuickCategoryPills
        products={products}
        newDealKeys={newDealKeys}
        selectedStores={selectedStores}
        onSelect={handleCategorySelect}
        className="mt-4"
      />
    </section>
  );
}

export default memo(HomeSearchLanding);
