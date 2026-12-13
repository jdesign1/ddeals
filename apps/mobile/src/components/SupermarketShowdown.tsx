"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Pointer } from "lucide-react";
import { fetchPriceHistory90d, getAssessmentVerdict } from "@dodgey-deals/shared";
import type { DealDetectiveQuizChallenge, DealDetectiveQuizResult, DealDetectiveQuizSide, SupermarketShowdownCase } from "@/lib/deal-detective-quiz";
import { DailyGameRequestError, dealDetectiveDealKey, issueSupermarketShowdownChallenge, submitSupermarketShowdown, supermarketShowdownQuizQuery } from "@/lib/deal-detective-quiz";
import { isQuizChallengeFresh } from "@/lib/daily-game-challenge";
import { holdDailyGameAvailability, recheckDailyGameAvailability, requestDailyGameCatalogueRefresh } from "@/lib/daily-game-availability";
import DailyGameFreshnessGate from "@/components/DailyGameFreshnessGate";
import DealDetectiveConfetti from "@/components/DealDetectiveConfetti";
import DetectiveRankBadge from "@/components/DetectiveRankBadge";
import PriceHistoryChart, { ALL_STORES_VALUE, type PriceHistorySeries } from "@/components/PriceHistoryChart";
import ProductImage from "@/components/ProductImage";
import StoreLogoBadge from "@/components/StoreLogoBadge";
import { supabaseConfig } from "@/lib/config";
import { useDetectiveRank } from "@/hooks/useDetectiveRank";

interface SupermarketShowdownProps {
  showdownCase: SupermarketShowdownCase;
  accessToken: string | null;
  onDone: () => void;
  onPlayed: (showdownCase: SupermarketShowdownCase) => void;
  initialChallenge?: DealDetectiveQuizChallenge;
}

function currency(price: number): string {
  return `$${price.toFixed(2)}`;
}

interface ShowdownPriceHistoryState {
  loading: boolean;
  error: boolean;
  series: PriceHistorySeries[];
  unavailableStoreCount: number;
}

const PRICE_HISTORY_REVEAL_DELAY_MS = 1_700;

function SupermarketShowdownContent({ showdownCase, accessToken, onDone, onPlayed, initialChallenge }: SupermarketShowdownProps) {
  const [selectedDealKey, setSelectedDealKey] = useState<string | null>(null);
  const [pendingDealKey, setPendingDealKey] = useState<string | null>(null);
  const [showPriceHistory, setShowPriceHistory] = useState(false);
  const [priceHistoryState, setPriceHistoryState] = useState<ShowdownPriceHistoryState>({ loading: false, error: false, series: [], unavailableStoreCount: 0 });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scoreResult, setScoreResult] = useState<DealDetectiveQuizResult | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [caseNeedsRefresh, setCaseNeedsRefresh] = useState(false);
  const activeChallengeRef = useRef<DealDetectiveQuizChallenge | null>(initialChallenge ?? null);
  const prefersReducedMotion = useReducedMotion();
  const answered = selectedDealKey !== null;
  const { rankLabel, refreshRank } = useDetectiveRank(accessToken);
  const selectedSide: DealDetectiveQuizSide | null = selectedDealKey === showdownCase.correctDealKey ? "left" : answered ? "right" : null;
  const cheaperStore = showdownCase.leftDeal.store;
  const cheaperPrice = showdownCase.leftDeal.price;
  const lowestChoicePrice = Math.min(...showdownCase.choices.map((deal) => deal.price));
  useEffect(() => {
    if (!answered) return;
    let cancelled = false;
    const historyRequests = showdownCase.choices.flatMap((deal) => {
      if (!deal.sourceProductId || !deal.sourceStoreId) return [];
      return [{
        deal,
        request: fetchPriceHistory90d(supabaseConfig, deal.sourceProductId, deal.sourceStoreId),
      }];
    });
    if (historyRequests.length === 0) {
      return () => { cancelled = true; };
    }

    void Promise.allSettled(historyRequests.map(async ({ deal, request }) => ({
      deal,
      points: await request,
    }))).then((results) => {
      if (cancelled) return;
      const series = results.flatMap((result) => {
        if (result.status !== "fulfilled" || result.value.points.length === 0) return [];
        const { deal, points } = result.value;
        return [{
          store: deal.store,
          points,
          currentPrice: deal.price,
          currentIsSpecial: deal.isOnSpecial,
          verdict: getAssessmentVerdict(deal),
        }];
      });
      const unavailableStoreCount = showdownCase.choices.length - series.length;
      setPriceHistoryState({
        loading: false,
        error: series.length === 0,
        series,
        unavailableStoreCount,
      });
    });

    return () => { cancelled = true; };
  }, [answered, showdownCase.choices]);

  useEffect(() => {
    if (!answered) return;
    const revealTimer = window.setTimeout(() => setShowPriceHistory(true), PRICE_HISTORY_REVEAL_DELAY_MS);
    return () => window.clearTimeout(revealTimer);
  }, [answered]);

  const verdictByDealKey = useMemo(() => {
    const prices = showdownCase.choices.map((deal) => deal.price);
    const lowestPrice = Math.min(...prices);
    const highestPrice = Math.max(...prices);
    return new Map(showdownCase.choices.map((deal) => {
      const isBest = deal.price <= lowestPrice + 0.005;
      const isWorst = deal.price >= highestPrice - 0.005;
      return [
        dealDetectiveDealKey(showdownCase.product.id, deal.store),
        isBest
          ? { label: "Best", className: "bg-fair-100 text-fair-900" }
          : isWorst
            ? { label: "Worst", className: "bg-alert-100 text-alert-900" }
            : { label: "High", className: "bg-stone-100 text-stone-700" },
      ] as const;
    }));
  }, [showdownCase.choices, showdownCase.product.id]);

  const saveAnswer = async (dealKey: string) => {
    if (!accessToken || isSubmitting) return;
    const query = supermarketShowdownQuizQuery(showdownCase);
    const activeChallenge = activeChallengeRef.current;
    const reusableChallenge = isQuizChallengeFresh(activeChallenge) ? activeChallenge : initialChallenge;
    holdDailyGameAvailability(query);

    setIsSubmitting(true);
    setPendingDealKey(dealKey);
    setSaveError(null);
    try {
      const challenge = isQuizChallengeFresh(reusableChallenge)
        ? reusableChallenge
        : await issueSupermarketShowdownChallenge(showdownCase, accessToken);
      activeChallengeRef.current = challenge;
      const side = dealKey === showdownCase.correctDealKey ? "left" : "right";
      const result = await submitSupermarketShowdown(showdownCase, side, accessToken, challenge.challenge_token);
      if (result.already_recorded) {
        onPlayed(showdownCase);
        onDone();
        return;
      }
      setScoreResult(result);
      refreshRank();
      onPlayed(showdownCase);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We couldn’t save your answer right now.";
      const requestError = error instanceof DailyGameRequestError ? error : null;
      if (requestError?.status === 409 && /played this game today/i.test(message)) {
        onPlayed(showdownCase);
        onDone();
        return;
      }
      if (/game has updated/i.test(message)) {
        setCaseNeedsRefresh(true);
        activeChallengeRef.current = null;
        requestDailyGameCatalogueRefresh();
        setSaveError("This comparison has changed. Close and reopen today’s games to load the latest one.");
      } else {
        recheckDailyGameAvailability(query);
        setSaveError(message);
      }
    } finally {
      setIsSubmitting(false);
      setPendingDealKey(null);
    }
  };

  const chooseStore = (dealKey: string) => {
    if (answered || isSubmitting) return;
    const historyAvailable = showdownCase.choices.some((deal) => deal.sourceProductId && deal.sourceStoreId);
    setPriceHistoryState({
      loading: historyAvailable,
      error: !historyAvailable,
      series: [],
      unavailableStoreCount: historyAvailable ? 0 : showdownCase.choices.length,
    });
    if (accessToken) {
      setSelectedDealKey(dealKey);
      void saveAnswer(dealKey);
    } else {
      onPlayed(showdownCase);
      setSelectedDealKey(dealKey);
    }
  };

  const renderStoreChoice = (deal: SupermarketShowdownCase["leftDeal"], index: number) => {
    const dealKey = dealDetectiveDealKey(showdownCase.product.id, deal.store);
    const isCorrect = dealKey === showdownCase.correctDealKey;
    const isSelected = dealKey === selectedDealKey;
    const verdict = verdictByDealKey.get(dealKey) ?? { label: "High", className: "bg-stone-100 text-stone-700" };
    return (
      <button
        key={dealKey}
        type="button"
        disabled={answered || isSubmitting}
        aria-pressed={isSelected || pendingDealKey === dealKey}
        onClick={() => void chooseStore(dealKey)}
        className={`flex h-full min-h-[9rem] min-w-0 flex-col items-center justify-center gap-2 rounded-2xl border p-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2 disabled:cursor-default sm:p-3 ${pendingDealKey === dealKey ? "border-ink-900 bg-stone-50" : answered && isCorrect ? "border-fair-500 bg-fair-50" : answered && isSelected ? "border-alert-300 bg-alert-50" : "border-stone-200 bg-white hover:bg-stone-50"}`}
      >
        <motion.div
          key={answered ? `revealed-${dealKey}` : `covered-${dealKey}`}
          initial={answered && !prefersReducedMotion ? { rotateY: 88, opacity: 0.25 } : false}
          animate={{ rotateY: 0, opacity: 1 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.42, delay: index * 0.055, ease: [0.22, 0.7, 0.25, 1] }}
          style={{ transformPerspective: 900, backfaceVisibility: "hidden" }}
          className="flex h-full w-full flex-col items-center justify-center gap-1"
        >
          <StoreLogoBadge store={deal.store} variant="showdown" decorative />
          <span className="line-clamp-2 min-h-9 dd-type-meta dd-type-meta-strong text-stone-900">{deal.store}</span>
          {answered
            ? <span className="font-display text-lg font-extrabold tabular-nums text-stone-900">{currency(deal.price)}</span>
            : null}
          {answered && (
            <span className={`inline-flex items-center rounded-full px-2.5 py-1 dd-type-meta dd-type-meta-strong ${verdict.className}`}>
              {verdict.label}
            </span>
          )}
        </motion.div>
      </button>
    );
  };

  return (
    <div className="relative isolate flex min-h-full flex-1 flex-col px-5 pt-16" aria-busy={isSubmitting}>
      {rankLabel && (
        <div className="pointer-events-none sticky top-0 z-40 h-0">
          <DetectiveRankBadge rankLabel={rankLabel} className="absolute left-0 top-3" />
        </div>
      )}
      {answered && !showPriceHistory && selectedSide === showdownCase.correctSide && (!accessToken || Boolean(scoreResult?.correct)) && <DealDetectiveConfetti key={selectedDealKey} />}
      <AnimatePresence mode="wait" initial={false}>
        {showPriceHistory ? (
          <motion.div
            key="showdown-price-history"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3, ease: "easeOut" }}
            className="flex flex-1 flex-col"
          >
            <div className="mb-3 flex items-center gap-3 rounded-2xl border border-stone-200 bg-white p-3 shadow-xs">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-stone-50 p-1.5">
                <ProductImage src={showdownCase.product.image} alt="" width={64} height={64} sizes="64px" className="h-full w-full object-contain mix-blend-multiply" />
              </div>
              <div className="min-w-0">
                <h2 id="new-specials-title" className="font-display text-lg font-extrabold text-stone-900">90-day price history</h2>
                <p id="new-specials-description" className="mt-1 line-clamp-2 dd-type-secondary text-stone-600">{showdownCase.product.name}</p>
              </div>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-white px-3 py-4 shadow-xs">
              <PriceHistoryChart
                points={[]}
                currentPrice={showdownCase.choices[0].price}
                currentStore={showdownCase.choices[0].store}
                currentIsSpecial={showdownCase.choices[0].isOnSpecial}
                loading={priceHistoryState.loading}
                error={priceHistoryState.error ? "history-unavailable" : null}
                verdict={getAssessmentVerdict(showdownCase.choices[0])}
                historySeries={priceHistoryState.series}
                selectedStore={ALL_STORES_VALUE}
                animateOnMount
                showdownLayout
              />
              <section className="mt-4 border-t border-stone-100 pt-2" aria-label="Supermarket price comparison">
                <ul className="divide-y divide-stone-100">
                  {showdownCase.choices.map((deal) => {
                    const difference = Math.max(0, deal.price - lowestChoicePrice);
                    const isLowest = difference < 0.005;
                    return (
                      <li key={deal.store} className="flex min-h-12 items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <span className="truncate dd-type-secondary dd-type-secondary-strong text-stone-800">{deal.store}</span>
                        </div>
                        <div className="flex shrink-0 items-baseline gap-2">
                          <span className="font-display text-base font-extrabold tabular-nums text-stone-900">{currency(deal.price)}</span>
                          <span className={`dd-type-meta dd-type-meta-strong ${isLowest ? "text-fair-800" : "text-stone-500"}`}>
                            {isLowest ? "Lowest" : `+${currency(difference)}`}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
              {priceHistoryState.unavailableStoreCount > 0 && priceHistoryState.series.length > 0 && (
                <p className="mt-2 text-center dd-type-meta text-stone-500" role="status">
                  History isn’t available for {priceHistoryState.unavailableStoreCount} {priceHistoryState.unavailableStoreCount === 1 ? "supermarket" : "supermarkets"}.
                </p>
              )}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="showdown-choice-step"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -5 }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: "easeOut" }}
            className="flex flex-1 flex-col"
          >
            <div className="mb-4 flex flex-col items-center text-center">
              <h2 id="new-specials-title" className="font-display text-xl font-extrabold text-stone-900">Which store has the better price?</h2>
              <p id="new-specials-description" className="sr-only">Pick a supermarket to reveal today’s prices.</p>
            </div>

            <div className="mb-4 flex flex-col items-center rounded-2xl border border-stone-200 bg-white px-4 py-3 text-center shadow-xs">
              <div className="flex h-36 w-36 items-center justify-center overflow-hidden rounded-xl bg-stone-50 p-2">
                <ProductImage src={showdownCase.product.image} alt="" width={144} height={144} sizes="144px" className="h-full w-full object-contain mix-blend-multiply" />
              </div>
              <p className="mt-2 dd-type-control dd-type-control-strong text-stone-900">{showdownCase.product.name}</p>
            </div>

            <div
              className="grid gap-2"
              style={{ gridTemplateColumns: `repeat(${showdownCase.choices.length}, minmax(0, 1fr))` }}
              role="group"
              aria-label={`Choose the cheapest supermarket from ${showdownCase.choices.length} stores`}
            >
              {showdownCase.choices.map(renderStoreChoice)}
            </div>

            {!answered && !isSubmitting && !saveError && (
              <p className="mt-3 inline-flex items-center justify-center gap-1.5 text-center dd-type-secondary dd-type-secondary-strong text-stone-600">
                <Pointer className="h-4 w-4 shrink-0" aria-hidden="true" />
                Tap to pick an option
              </p>
            )}
            {!answered && accessToken && (isSubmitting || saveError) && (
              <p className={`mt-3 text-center dd-type-meta ${saveError ? "text-alert-700" : "text-stone-600"}`} role={saveError ? "alert" : "status"}>
                {saveError ? `${saveError} Tap a store to try again.` : "Checking your answer…"}
              </p>
            )}

            <AnimatePresence>
              {answered && (
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 7 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.22, ease: "easeOut" }}
                  className="mt-4 flex min-h-[8rem] flex-col justify-center rounded-2xl border border-stone-200 bg-white px-5 py-4 text-center shadow-xs"
                  role="status"
                  aria-live="polite"
                >
                  <p className={`dd-type-control dd-type-control-strong ${selectedSide === showdownCase.correctSide ? "text-fair-900" : "text-alert-900"}`}>
                    {selectedSide === showdownCase.correctSide ? "Good spotting!" : "Not quite!"}
                  </p>
                  <p className="mt-2 dd-type-secondary leading-5 text-stone-700">
                    {cheaperStore} is cheaper at {currency(cheaperPrice)}.
                  </p>
                  {accessToken && scoreResult && <p className="mt-2 dd-type-meta text-stone-500">{scoreResult.points_awarded > 0 ? "+1 detective point" : "Your score is up to date."}</p>}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="sticky bottom-0 z-30 -mx-5 mt-auto bg-[var(--color-paper)] px-5 pb-safe-sm pt-3">
        <button type="button" disabled={!answered || isSubmitting} onClick={onDone} className="dd-btn dd-btn-primary min-h-12 w-full cursor-pointer disabled:cursor-default disabled:opacity-50">
          {answered ? caseNeedsRefresh ? "Close and refresh case" : "Done" : "Choose a supermarket"}
        </button>
        {accessToken && (isSubmitting || saveError) && (
          <div className="mt-2 flex flex-col items-center gap-1 text-center" role={saveError ? "alert" : "status"}>
            <p className={`dd-type-meta ${saveError ? "text-alert-700" : "text-stone-600"}`}>
              {saveError ?? "Saving your score…"}
            </p>
            {saveError && selectedDealKey && !caseNeedsRefresh && (
              <button type="button" onClick={() => void saveAnswer(selectedDealKey)} className="dd-type-meta dd-type-meta-strong text-ink-800 underline underline-offset-2">
                Try saving again
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function SupermarketShowdown(props: SupermarketShowdownProps) {
  const query = supermarketShowdownQuizQuery(props.showdownCase);
  return <DailyGameFreshnessGate key={JSON.stringify([query, props.accessToken])} query={query} expectedSide={props.showdownCase.correctSide} accessToken={props.accessToken} onClose={props.onDone}>
    {(challenge) => <SupermarketShowdownContent {...props} initialChallenge={challenge} />}
  </DailyGameFreshnessGate>;
}
