"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import Image from "next/image";
import InsightCarousel from "@/components/InsightCarousel";
import { getCategoryImageSrc } from "@/lib/category-images";
import {
  createDidYouKnowSeenState,
  getDidYouKnowCardKey,
  hasNewDidYouKnowCardData,
  markDidYouKnowCardSeen,
  readDidYouKnowSeenState,
  writeDidYouKnowSeenState,
  type DidYouKnowAccent,
  type DidYouKnowCard,
} from "@/lib/did-you-know";

interface DidYouKnowCarouselProps {
  cards: readonly DidYouKnowCard[];
  publicationKey: string | null;
  publicationComplete: boolean;
  storageScope: string;
  launchSeed: number | null;
  onBrowse: (card: DidYouKnowCard) => void;
}

const ACCENT_STYLES: Record<DidYouKnowAccent, {
  card: string;
  metric: string;
  detail: string;
}> = {
  fair: {
    card: "border-fair-100 bg-fair-50",
    metric: "text-fair-900",
    detail: "text-fair-900/75",
  },
  neutral: {
    card: "border-stone-200 bg-stone-100",
    metric: "text-stone-900",
    detail: "text-stone-700",
  },
  alert: {
    card: "border-alert-200 bg-alert-50",
    metric: "text-alert-900",
    detail: "text-alert-900/75",
  },
};

interface StoredDidYouKnowOrder {
  launchSeed: number;
  firstCardKey: string;
}

const DID_YOU_KNOW_ORDER_STORAGE_PREFIX = "dodgey-deals:did-you-know-order:v1";

function readStoredOrder(storageScope: string): StoredDidYouKnowOrder | null {
  try {
    const raw = window.localStorage.getItem(`${DID_YOU_KNOW_ORDER_STORAGE_PREFIX}:${storageScope}`);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const order = value as Partial<StoredDidYouKnowOrder>;
    return Number.isInteger(order.launchSeed) && typeof order.firstCardKey === "string"
      ? { launchSeed: order.launchSeed as number, firstCardKey: order.firstCardKey }
      : null;
  } catch {
    return null;
  }
}

function writeStoredOrder(storageScope: string, order: StoredDidYouKnowOrder): void {
  try {
    window.localStorage.setItem(`${DID_YOU_KNOW_ORDER_STORAGE_PREFIX}:${storageScope}`, JSON.stringify(order));
  } catch {
    // The per-launch shuffle still works in memory when storage is unavailable.
  }
}

function shuffleCards<T>(cards: readonly T[], launchSeed: number, groupSalt: number): T[] {
  const shuffled = [...cards];
  let state = (launchSeed ^ groupSalt) >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  const nextRandom = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(nextRandom() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function orderDidYouKnowCards(
  cards: readonly DidYouKnowCard[],
  newCardKeys: ReadonlySet<string>,
  launchSeed: number,
  previousOrder: StoredDidYouKnowOrder | null,
): DidYouKnowCard[] {
  const unreadCards = cards.filter((card) => newCardKeys.has(getDidYouKnowCardKey(card)));
  const readCards = cards.filter((card) => !newCardKeys.has(getDidYouKnowCardKey(card)));
  const ordered = [
    ...shuffleCards(unreadCards, launchSeed, 0x9e3779b9),
    ...shuffleCards(readCards, launchSeed, 0x85ebca6b),
  ];
  if (ordered.length < 2 || previousOrder?.launchSeed === launchSeed) return ordered;

  const firstCardKey = getDidYouKnowCardKey(ordered[0]);
  if (firstCardKey !== previousOrder?.firstCardKey) return ordered;

  // Keep unread cards first while avoiding the same lead card on consecutive launches.
  const firstIsUnread = newCardKeys.has(firstCardKey);
  const replacementIndex = ordered.findIndex((card, index) => (
    index > 0 && newCardKeys.has(getDidYouKnowCardKey(card)) === firstIsUnread
  ));
  if (replacementIndex > 0) [ordered[0], ordered[replacementIndex]] = [ordered[replacementIndex], ordered[0]];
  return ordered;
}

function formatMetric(card: DidYouKnowCard): string {
  const value = new Intl.NumberFormat("en-NZ", {
    useGrouping: false,
    maximumFractionDigits: card.metricFormat === "percentage" ? 1 : 0,
  }).format(card.metric);
  return card.metricFormat === "percentage" ? `${value}%` : value;
}

export function DidYouKnowCarouselSkeleton() {
  return (
    <section className="dd-home-section flex flex-col gap-3 bg-white" aria-hidden="true">
      <div className="mx-5">
        <div className="dd-skeleton-shimmer h-6 w-36 rounded" />
      </div>
      <div className="hide-scrollbar -mx-5 flex gap-3 overflow-hidden px-5">
        <div className="dd-skeleton-shimmer h-[11rem] w-[92%] shrink-0 rounded-3xl" />
        <div className="dd-skeleton-shimmer h-[11rem] w-[92%] shrink-0 rounded-3xl" />
      </div>
      <div className="mt-3 flex h-1.5 items-center justify-center gap-1.5" aria-hidden="true">
        <div className="dd-skeleton-shimmer h-1.5 w-4 rounded-full" />
        <div className="dd-skeleton-shimmer h-1.5 w-1.5 rounded-full" />
      </div>
    </section>
  );
}

const DidYouKnowCardView = memo(function DidYouKnowCardView({ card, hasNewData, onBrowse }: { card: DidYouKnowCard; hasNewData: boolean; onBrowse: (card: DidYouKnowCard) => void }) {
  const styles = ACCENT_STYLES[card.accent];
  const categoryImage = getCategoryImageSrc(card.category);

  return (
    <button
      type="button"
      onClick={() => onBrowse(card)}
      aria-label={`${hasNewData ? "New insight. " : ""}${card.supportingText} Explore ${card.category} deals.`}
      className={`group relative flex h-[11rem] w-full cursor-pointer flex-col rounded-3xl border px-5 py-4 text-left shadow-xs transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2 ${styles.card}`}
    >
      {hasNewData && (
        <span className="dd-new-indicator-dot absolute right-4 top-4 h-2.5 w-2.5 rounded-full bg-alert-600 ring-4 ring-white/80" aria-hidden="true" />
      )}
      <span className="flex h-14 w-14 shrink-0 items-center">
        <Image
          src={categoryImage}
          alt=""
          width={56}
          height={56}
          className="h-14 w-14 object-contain"
          aria-hidden="true"
        />
      </span>

      <span className="mt-1 line-clamp-2 dd-type-control text-stone-900">
        {card.supportingText}
      </span>

      <span className="mt-2 flex items-end justify-between gap-3">
        <span className="flex min-w-0 items-end gap-2">
          <span className={`dd-type-display leading-none tabular-nums ${styles.metric}`}>{formatMetric(card)}</span>
          <span className={`pb-0.5 dd-type-control font-extrabold leading-tight ${styles.detail}`}>{card.metricLabel}</span>
        </span>
        <ArrowRight className={`h-6 w-6 shrink-0 transition-transform group-active:translate-x-0.5 ${styles.detail}`} strokeWidth={2.5} aria-hidden="true" />
      </span>
    </button>
  );
});

function DidYouKnowCarousel({ cards, publicationKey, publicationComplete, storageScope, launchSeed, onBrowse }: DidYouKnowCarouselProps) {
  const [seenState, setSeenState] = useState<ReturnType<typeof readDidYouKnowSeenState>>(null);
  const [previousOrder, setPreviousOrder] = useState<StoredDidYouKnowOrder | null>(null);
  const [storageReady, setStorageReady] = useState(false);

  // These effects hydrate and initialise a localStorage-backed unread cue.
  // The state writes are the subscription bridge for that external store.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setStorageReady(false);
    let nextSeenState = readDidYouKnowSeenState(storageScope);
    if (!nextSeenState && publicationComplete && publicationKey && cards.length > 0) {
      nextSeenState = createDidYouKnowSeenState(cards, publicationKey);
      writeDidYouKnowSeenState(nextSeenState, storageScope);
    }
    setSeenState(nextSeenState);
    setPreviousOrder(readStoredOrder(storageScope));
    setStorageReady(true);
  }, [cards, publicationComplete, publicationKey, storageScope]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const newCardKeys = useMemo(() => new Set(
    storageReady && publicationComplete && publicationKey && seenState
      ? cards.filter((card) => hasNewDidYouKnowCardData(card, seenState)).map(getDidYouKnowCardKey)
      : [],
  ), [cards, publicationComplete, publicationKey, seenState, storageReady]);
  const orderedCards = useMemo(
    () => launchSeed === null ? [] : orderDidYouKnowCards(cards, newCardKeys, launchSeed, previousOrder),
    [cards, launchSeed, newCardKeys, previousOrder],
  );

  useEffect(() => {
    if (!storageReady || launchSeed === null || orderedCards.length === 0) return;
    writeStoredOrder(storageScope, {
      launchSeed,
      firstCardKey: getDidYouKnowCardKey(orderedCards[0]),
    });
  }, [launchSeed, orderedCards, storageReady, storageScope]);

  const markSeen = useCallback((card: DidYouKnowCard) => {
    if (!storageReady || !publicationComplete || !publicationKey) return;
    const nextState = markDidYouKnowCardSeen(seenState, card, publicationKey);
    if (writeDidYouKnowSeenState(nextState, storageScope)) setSeenState(nextState);
  }, [publicationComplete, publicationKey, seenState, storageReady, storageScope]);
  const handleBrowse = useCallback((card: DidYouKnowCard) => {
    markSeen(card);
    onBrowse(card);
  }, [markSeen, onBrowse]);

  if (cards.length === 0) return null;
  if (!storageReady || launchSeed === null || orderedCards.length === 0) return <DidYouKnowCarouselSkeleton />;

  return (
    <section className="dd-home-section flex flex-col gap-3 bg-white" aria-labelledby="did-you-know-title">
      <div className="mx-5 flex items-center gap-3">
        <h2 id="did-you-know-title" className="flex items-center gap-2 dd-type-section text-stone-900">
          Did you know?
        </h2>
      </div>
      <InsightCarousel
        ariaLabel="Did you know discovery cards"
        slideWidthClassName="w-[92%]"
        trackPaddingClassName="px-5"
      >
        {orderedCards.map((card) => (
          <DidYouKnowCardView key={`${card.id}-${card.category}`} card={card} hasNewData={newCardKeys.has(getDidYouKnowCardKey(card))} onBrowse={handleBrowse} />
        ))}
      </InsightCarousel>
    </section>
  );
}

export default memo(DidYouKnowCarousel);
