"use client";

import { memo, useMemo, useState } from "react";
import Image from "next/image";
import { ArrowRight, ShieldAlert } from "lucide-react";
import ProductImage from "@/components/ProductImage";
import { formatCompactUpdatedText } from "@/lib/check-deals-home";
import { getCategoryImageSrc } from "@/lib/category-images";
import type { DidYouKnowSearchTarget } from "@/lib/did-you-know";
import { hasNewMarketWatchFacts, type MarketWatchCollection, type MarketWatchStats } from "@/lib/market-watch";

type Seen = Record<string, string[]>;
function readSeen(key: string): Seen {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, facts]) => Array.isArray(facts) && facts.every((fact) => typeof fact === "string")));
  } catch { return {}; }
}
const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2";

function MarketWatchPanel({ stats, onBrowse, seenScope }: {
  stats: MarketWatchStats;
  onBrowse: (target: DidYouKnowSearchTarget) => void;
  seenScope: string;
}) {
  const storageKey = `dd-market-watch-seen-v1:${seenScope}`;
  // This panel is client-only (dynamic ssr:false); no server/client storage mismatch.
  const [seen, setSeen] = useState<Seen>(() => readSeen(storageKey));
  const [showAllCategories, setShowAllCategories] = useState(false);
  const updated = formatCompactUpdatedText(stats.updatedAt);
  const unread = useMemo(() => ({
    cheaper: !!stats.cheaper && hasNewMarketWatchFacts(stats.cheaper, seen.cheaper),
    lows: !!stats.lows && hasNewMarketWatchFacts(stats.lows, seen.lows),
    dodgy: !!stats.dodgy && hasNewMarketWatchFacts(stats.dodgy, seen.dodgy),
  }), [stats, seen]);
  function open(card: MarketWatchCollection) {
    if (!card.search.dealKeys?.length) return;
    if (!card.id.startsWith("category:")) {
      const next = { ...seen, [card.id]: card.facts };
      setSeen(next);
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Browsing still works when storage is unavailable. */ }
    }
    onBrowse(card.search);
  }
  const empty = !stats.cheaper && !stats.lows && !stats.dodgy && !stats.categories.length;
  return (
    <div className="flex flex-col gap-5">
      <header className="px-1 pt-2">
        <h1 className="dd-type-section text-stone-900">Market Watch</h1>
        <p className="mt-1 dd-type-secondary text-stone-600">Find good prices and see what&rsquo;s changed.</p>
        <p className="mt-2 dd-type-meta text-stone-500">For your selected supermarkets{updated ? ` · Updated ${updated === "now" ? "just now" : `${updated} ago`}` : ""}</p>
      </header>
      {empty && <div className="rounded-2xl border border-stone-200 bg-white p-5"><p className="dd-type-control text-stone-900">No matching specials right now</p><p className="mt-1 dd-type-secondary text-stone-600">Try more supermarkets in Search, or check back for fresh specials.</p></div>}
      {stats.cheaper && <CollectionCard card={stats.cheaper} isNew={unread.cheaper} onOpen={open} />}
      {stats.categories.length > 0 && <section className="rounded-2xl border border-stone-200 bg-white p-4" aria-labelledby="market-categories-title">
        <h2 id="market-categories-title" className="dd-type-section text-stone-900">Good value by category</h2>
        <p className="mt-1 dd-type-secondary text-stone-600">Find genuine specials in each category.</p>
        <div className="mt-3 flex flex-col divide-y divide-stone-100">
          {(showAllCategories ? stats.categories : stats.categories.slice(0, 4)).map((card) => <button key={card.id} type="button" onClick={() => open(card)} className={`flex min-h-20 w-full cursor-pointer items-center gap-3 rounded-xl py-3 text-left ${focus}`}>
            <Image src={getCategoryImageSrc(card.title)} alt="" width={56} height={56} sizes="56px" className="h-14 w-14 shrink-0 object-contain" />
            <span className="min-w-0 flex-1"><span className="block dd-type-control dd-type-control-strong text-stone-900">{card.title}</span><span className="mt-1 block dd-type-secondary text-stone-600">{card.count} Real Saver{card.count === 1 ? "" : "s"}</span></span>
            <ArrowRight className="h-5 w-5 shrink-0 text-stone-900" aria-hidden="true" />
          </button>)}
        </div>
        {stats.categories.length > 4 && <button type="button" aria-expanded={showAllCategories} onClick={() => setShowAllCategories((value) => !value)} className={`mt-2 min-h-11 cursor-pointer rounded-lg px-2 dd-type-control text-stone-900 underline underline-offset-4 ${focus}`}>{showAllCategories ? "Show fewer categories" : "Show all categories"}</button>}
      </section>}
      {stats.lows && <CollectionCard card={stats.lows} isNew={unread.lows} onOpen={open} />}
      {stats.dodgy && <CollectionCard card={stats.dodgy} isNew={unread.dodgy} onOpen={open} compact />}
      {!empty && <p className="px-1 text-center dd-type-meta text-stone-500">Based on the specials and price history we track. Prices can vary by store.</p>}
    </div>
  );
}

function CollectionCard({ card, isNew, onOpen, compact = false }: { card: MarketWatchCollection; isNew: boolean; onOpen: (card: MarketWatchCollection) => void; compact?: boolean }) {
  return <section aria-label={card.title}>
    <button type="button" onClick={() => onOpen(card)} className={`block w-full cursor-pointer rounded-2xl border p-4 text-left transition-colors ${compact ? "border-dodgy-200 bg-dodgy-50 hover:bg-dodgy-100/70" : "border-stone-200 bg-fair-50 hover:bg-fair-100/60"} ${focus}`}>
      <span className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2">{compact && <ShieldAlert className="h-5 w-5 shrink-0 text-dodgy-900" aria-hidden="true" />}<span className="dd-type-section text-stone-900">{card.title}</span></span>
        {isNew && <span className="mt-0.5 shrink-0 rounded-full bg-alert-600 px-2 py-1 text-xs font-bold leading-none text-white">New</span>}
      </span>
      <span className="mt-1 block dd-type-secondary text-stone-600">{card.description}</span>
      {!compact && <span className="mt-4 flex gap-3" aria-hidden="true">{card.previews.map((product) => <span key={product.id} className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-stone-100 bg-white p-2"><ProductImage src={product.image} alt="" width={48} height={48} sizes="48px" className="h-12 w-12 object-contain" /></span>)}</span>}
      <span className="mt-4 flex min-h-6 items-center justify-between gap-3 dd-type-control text-stone-900"><span>See {card.count} {card.count === 1 ? "special" : "specials"}</span><ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" /></span>
    </button>
  </section>;
}

export default memo(MarketWatchPanel);
