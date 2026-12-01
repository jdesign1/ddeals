"use client";

import { Check, ChevronLeft, LockKeyhole, Star, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { fetchPriceHistory90d, getAssessmentVerdict, type PriceHistoryPoint } from "@dodgey-deals/shared";
import { holdDailyGameAvailability, recheckDailyGameAvailability } from "@/lib/daily-game-availability";
import DailyGameFreshnessGate from "@/components/DailyGameFreshnessGate";
import CompactProductInfoCard from "@/components/CompactProductInfoCard";
import DealDetectiveConfetti from "@/components/DealDetectiveConfetti";
import PriceHistoryChart from "@/components/PriceHistoryChart";
import ProductImage from "@/components/ProductImage";
import StoreLogoBadge from "@/components/StoreLogoBadge";
import { fetchCommunityProfileSummary } from "@/lib/community-notes-api";
import { getCommunityDetectiveRank } from "@/lib/community-reputation";
import { supabaseConfig } from "@/lib/config";
import {
  issueDealDetectiveChallenge,
  submitDealDetectiveQuiz,
  dealDetectivePairKeyForCase,
  type DealDetectiveQuizCandidate,
  type DealDetectiveQuizCase,
  type DealDetectiveQuizChallenge,
  type DealDetectiveQuizResult,
  type DealDetectiveQuizSide,
} from "@/lib/deal-detective-quiz";
import { isQuizChallengeFresh, readVerifiedDailyGameChallenge } from "@/lib/daily-game-challenge";
import { recordDealDetectiveStreak } from "@/lib/deal-detective-streak";

interface DealDetectiveQuizProps {
  quizCase: DealDetectiveQuizCase;
  accessToken: string | null;
  streakScope: string;
  onBack: () => void;
  onViewDeals: () => void;
  onDone: () => void;
  onAnswered: () => void;
  onPlayed: () => void;
  showViewDealsButton?: boolean;
  showBackButton?: boolean;
  onboardingMode?: boolean;
  hideTopImage?: boolean;
  initialChallenge?: DealDetectiveQuizChallenge;
}

// Give the answer result a little more room to land before the evidence chart
// replaces it. The history request still starts immediately after selection.
const PRICE_HISTORY_REVEAL_DELAY_MS = 1_700;

const STREAK_STARS = [
  { left: 10, x: -18, y: -18, rotate: -18, delay: 0 },
  { left: 24, x: -8, y: -28, rotate: 14, delay: 80 },
  { left: 38, x: 8, y: -20, rotate: -10, delay: 150 },
  { left: 52, x: -4, y: -34, rotate: 22, delay: 50 },
  { left: 66, x: 10, y: -22, rotate: -16, delay: 130 },
  { left: 80, x: 20, y: -30, rotate: 16, delay: 210 },
] as const;

interface SelectedPriceHistory {
  loading: boolean;
  points: PriceHistoryPoint[];
  error: string | null;
}

function onboardingPriceStatement(candidate: DealDetectiveQuizCandidate, points: PriceHistoryPoint[]): string {
  const price = candidate.deal.price;
  const historicalPrices = points
    .map((point) => point.price)
    .filter((pointPrice) => Number.isFinite(pointPrice) && pointPrice > 0);
  const lowestPrice = historicalPrices.length > 0 ? Math.min(...historicalPrices) : null;

  if (candidate.kind === "real") {
    if (lowestPrice != null && price <= lowestPrice + 0.005) {
      return `Real Saver — today’s $${price.toFixed(2)} is the lowest price we’ve seen in 90 days.`;
    }
    if (lowestPrice != null) {
      if (price <= lowestPrice * 1.05) {
        return `Real Saver — today’s $${price.toFixed(2)} is close to the 90-day low of $${lowestPrice.toFixed(2)}.`;
      }
      return `Real Saver — today’s $${price.toFixed(2)} is lower than usual, though we’ve seen it as low as $${lowestPrice.toFixed(2)}.`;
    }
    return "Real Saver — today’s price is lower than its usual price.";
  }

  if (lowestPrice != null && lowestPrice < price - 0.005) {
    const difference = price - lowestPrice;
    return `Dodgy Deal — we’ve seen it for $${lowestPrice.toFixed(2)} before. Today’s $${price.toFixed(2)} is $${difference.toFixed(2)} more.`;
  }
  return "Dodgy Deal — it has been cheaper during past specials, so today’s price is higher than a good special.";
}

function StreakStarBurst() {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 h-10 overflow-visible" aria-hidden="true">
      {STREAK_STARS.map((star, index) => (
        <Star
          key={index}
          className="deal-detective-streak-star absolute top-5 h-4 w-4 fill-amber-400 text-amber-500"
          style={{
            left: `${star.left}%`,
            "--streak-x": `${star.x}px`,
            "--streak-y": `${star.y}px`,
            "--streak-rotate": `${star.rotate}deg`,
            animationDelay: `${star.delay}ms`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

function DealDetectiveQuizSkeleton() {
  return (
    <div className="absolute inset-0 z-20 flex flex-col overflow-hidden rounded-t-3xl bg-[var(--color-paper)]" role="status" aria-label="Loading Deal Detective case">
      <div className="dd-skeleton-shimmer aspect-[1.1/1] w-full shrink-0 rounded-t-3xl" aria-hidden="true" />
      <div className="flex min-h-0 flex-1 flex-col px-5">
        <div className="mt-2 flex flex-col items-center gap-2" aria-hidden="true">
          <div className="dd-skeleton-shimmer h-6 w-56 rounded" />
          <div className="dd-skeleton-shimmer h-4 w-64 max-w-full rounded" />
        </div>
        <div className="mt-5 flex gap-3" aria-hidden="true">
          <div className="dd-skeleton-shimmer h-[14rem] min-w-0 flex-1 rounded-2xl" />
          <div className="dd-skeleton-shimmer h-[14rem] min-w-0 flex-1 rounded-2xl" />
        </div>
        <div className="mt-auto pb-6 pt-3" aria-hidden="true">
          <div className="dd-skeleton-shimmer h-14 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

function currency(value: number): string {
  return new Intl.NumberFormat("en-NZ", { style: "currency", currency: "NZD" }).format(value);
}

function choiceClass(selected: boolean, revealed: boolean, isCorrect: boolean, isSelected: boolean): string {
  if (!revealed) return selected ? "border-ink-900 bg-ink-50 ring-2 ring-ink-900/10" : "border-stone-200 bg-white hover:border-ink-300 hover:bg-stone-50";
  if (isCorrect) return "border-fair-500 bg-fair-50 ring-2 ring-fair-500/15";
  if (isSelected) return "border-alert-400 bg-alert-50 ring-2 ring-alert-400/15";
  return "border-stone-200 bg-stone-50 opacity-70";
}

function DealDetectiveQuizContent({
  quizCase,
  accessToken,
  streakScope,
  onBack,
  onViewDeals,
  onDone,
  onAnswered,
  onPlayed,
  showViewDealsButton = true,
  showBackButton = true,
  onboardingMode = false,
  hideTopImage = false,
  initialChallenge,
}: DealDetectiveQuizProps) {
  const [selectedSide, setSelectedSide] = useState<DealDetectiveQuizSide | null>(null);
  const [scoreResult, setScoreResult] = useState<DealDetectiveQuizResult | null>(null);
  const [currentRank, setCurrentRank] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingSide, setPendingSide] = useState<DealDetectiveQuizSide | null>(null);
  const [showPriceHistory, setShowPriceHistory] = useState(false);
  const [selectedPriceHistory, setSelectedPriceHistory] = useState<SelectedPriceHistory>({ loading: false, points: [], error: null });
  const [streakLength, setStreakLength] = useState(0);
  const [isMascotImageLoaded, setIsMascotImageLoaded] = useState(false);
  const [mascotImageFailed, setMascotImageFailed] = useState(false);
  const isMascotImageReady = hideTopImage || isMascotImageLoaded;
  const prefersReducedMotion = useReducedMotion();
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const onboardingHeadingRef = useRef<HTMLHeadingElement>(null);
  const priceHistoryRevealTimeoutRef = useRef<number | null>(null);
  const challengeNeedsRefreshRef = useRef(false);
  const historyRequestsRef = useRef(new Map<string, Promise<{ points: PriceHistoryPoint[]; error: string | null }>>());
  const questionKind = quizCase.questionKind ?? "real";
  const correctSide: DealDetectiveQuizSide = onboardingMode
    ? (quizCase.left.kind === "real" ? "left" : "right")
    : (quizCase.left.kind === questionKind ? "left" : "right");
  const answered = selectedSide !== null;
  const correct = selectedSide === correctSide;
  const rankLabel = accessToken ? scoreResult?.detective_rank ?? currentRank : null;
  const selectedCandidate = selectedSide === "left" ? quizCase.left : selectedSide === "right" ? quizCase.right : null;
  const onboardingPriceSummary = onboardingMode && selectedCandidate
    ? onboardingPriceStatement(selectedCandidate, selectedPriceHistory.points)
    : null;
  const isOnboardingHistory = onboardingMode && showPriceHistory && selectedCandidate !== null;
  const mascotAnimationKey = `${quizCase.caseNumber ?? "case"}-${questionKind}-${quizCase.left.dealKey}-${quizCase.right.dealKey}`;
  const streakCaseKey = `${dealDetectivePairKeyForCase(quizCase)}::${questionKind}`;

  useEffect(() => {
    if (!isMascotImageReady) return;
    backButtonRef.current?.focus();
  }, [isMascotImageReady]);

  useEffect(() => {
    if (onboardingMode && isMascotImageReady) onboardingHeadingRef.current?.focus();
  }, [isMascotImageReady, onboardingMode, showPriceHistory]);

  useEffect(() => () => {
    if (priceHistoryRevealTimeoutRef.current !== null) window.clearTimeout(priceHistoryRevealTimeoutRef.current);
  }, []);

  useEffect(() => {
    for (const candidate of [quizCase.left, quizCase.right]) {
      const { sourceProductId, sourceStoreId } = candidate.deal;
      if (!sourceProductId || !sourceStoreId) continue;
      const key = `${sourceProductId}::${sourceStoreId}`;
      if (historyRequestsRef.current.has(key)) continue;
      historyRequestsRef.current.set(key, fetchPriceHistory90d(supabaseConfig, sourceProductId, sourceStoreId)
        .then((points) => ({ points, error: null }))
        .catch(() => ({ points: [], error: "history-unavailable" })));
    }
  }, [quizCase.left, quizCase.right]);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    fetchCommunityProfileSummary(accessToken, controller.signal)
      .then((summary) => {
        setCurrentRank(getCommunityDetectiveRank(summary.tips_shared, summary.helpful_received, summary.deal_detective_quiz_correct).label);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
      });
    return () => controller.abort();
  }, [accessToken]);

  const recordStreak = (won: boolean) => {
    const streak = recordDealDetectiveStreak(streakScope, streakCaseKey, won);
    setStreakLength(streak.streak);
  };

  const loadSelectedPriceHistory = (candidate: DealDetectiveQuizCandidate) => {
    const { sourceProductId, sourceStoreId } = candidate.deal;
    if (!sourceProductId || !sourceStoreId) {
      setSelectedPriceHistory({ loading: false, points: [], error: "history-unavailable" });
      return;
    }

    setSelectedPriceHistory({ loading: true, points: [], error: null });
    const key = `${sourceProductId}::${sourceStoreId}`;
    const request = historyRequestsRef.current.get(key)
      ?? fetchPriceHistory90d(supabaseConfig, sourceProductId, sourceStoreId)
        .then((points) => ({ points, error: null }))
        .catch(() => ({ points: [], error: "history-unavailable" }));
    void request.then(({ points, error }) => setSelectedPriceHistory({ loading: false, points, error }));
  };

  const revealAnswer = (side: DealDetectiveQuizSide, historyStarted = false) => {
    const candidate = side === "left" ? quizCase.left : quizCase.right;
    setSelectedSide(side);
    if (!historyStarted) loadSelectedPriceHistory(candidate);
    if (priceHistoryRevealTimeoutRef.current !== null) {
      window.clearTimeout(priceHistoryRevealTimeoutRef.current);
    }
    priceHistoryRevealTimeoutRef.current = window.setTimeout(
      () => setShowPriceHistory(true),
      onboardingMode ? 1_100 : PRICE_HISTORY_REVEAL_DELAY_MS,
    );
  };

  const saveAnswer = async (side: DealDetectiveQuizSide) => {
    if (!accessToken || isSubmitting) return;
    const query = new URLSearchParams({ leftDealKey: quizCase.left.dealKey, rightDealKey: quizCase.right.dealKey, questionKind: quizCase.questionKind ?? "real" }).toString();
    const reusableChallenge = challengeNeedsRefreshRef.current
      ? readVerifiedDailyGameChallenge(query, correctSide, accessToken)
      : initialChallenge;
    holdDailyGameAvailability(query);
    setIsSubmitting(true);
    setPendingSide(side);
    setSaveError(null);
    loadSelectedPriceHistory(side === "left" ? quizCase.left : quizCase.right);
    try {
      const { challenge_token } = isQuizChallengeFresh(reusableChallenge)
        ? reusableChallenge
        : await issueDealDetectiveChallenge(quizCase, accessToken);
      const result = await submitDealDetectiveQuiz(quizCase, side, accessToken, challenge_token);
      if (result.already_recorded) {
        onPlayed();
        onDone();
        return;
      }
      setScoreResult(result);
      recordStreak(result.correct);
      onAnswered();
      onPlayed();
      revealAnswer(side, true);
    } catch (error) {
      challengeNeedsRefreshRef.current = true;
      recheckDailyGameAvailability(query);
      setSaveError(error instanceof Error ? error.message : "We couldn't save your score right now.");
    } finally {
      setIsSubmitting(false);
      setPendingSide(null);
    }
  };

  const chooseSide = (side: DealDetectiveQuizSide) => {
    if (answered || isSubmitting) return;
    if (!onboardingMode && accessToken) {
      void saveAnswer(side);
      return;
    }
    if (!onboardingMode) {
      onAnswered();
      onPlayed();
      recordStreak(side === correctSide);
    }
    revealAnswer(side);
  };

  const renderChoice = (side: DealDetectiveQuizSide) => {
    const candidate = side === "left" ? quizCase.left : quizCase.right;
    const isSelected = selectedSide === side;
    const isCorrect = correctSide === side;
    const verdictLabel = candidate.kind === "real" ? "Real Saver" : "Dodgy Deal";
    const verdictBadgeClass = candidate.kind === "dodgy" || (isSelected && !isCorrect)
      ? "bg-alert-100 text-alert-900"
      : "bg-fair-100 text-fair-900";

    return (
      <button
        key={side}
        type="button"
        disabled={answered || isSubmitting}
        aria-pressed={isSelected || pendingSide === side}
        onClick={() => chooseSide(side)}
        className={`flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border text-left transition-[border-color,background-color,opacity,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2 disabled:cursor-default ${pendingSide === side ? "border-ink-900 bg-stone-50" : choiceClass(isSelected, answered, isCorrect, isSelected)}`}
      >
        <div className="relative flex h-32 items-center justify-center bg-stone-50 p-2.5">
          <ProductImage src={candidate.product.image} alt="" width={128} height={128} sizes="128px" className="h-full w-full object-contain" />
          <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2 py-1 dd-type-meta dd-type-meta-strong text-stone-700 shadow-xs">{side === "left" ? "A" : "B"}</span>
        </div>
        <div className="flex min-h-28 flex-1 flex-col p-3">
          <p className="mt-2 min-h-12 dd-type-control text-stone-900">{candidate.product.name}</p>
          <div className="mt-auto pt-1.5">
            <div className="flex items-center gap-2">
              <p className="text-lg font-black tabular-nums text-stone-900">{currency(candidate.deal.price)}</p>
              <StoreLogoBadge store={candidate.deal.store} variant="compact" />
            </div>
            {answered && (
              <span className={`mt-2 inline-flex w-fit items-center gap-1 rounded-full px-2 py-1 dd-type-meta dd-type-meta-strong ${verdictBadgeClass}`}>
                {isCorrect ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : isSelected ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                {verdictLabel}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="relative flex min-h-full flex-1 flex-col" aria-busy={!isMascotImageReady}>
      {!isMascotImageReady && <DealDetectiveQuizSkeleton />}
      <motion.div
        initial={false}
        animate={isMascotImageReady ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.28, ease: "easeOut" }}
        aria-hidden={!isMascotImageReady}
        inert={!isMascotImageReady ? true : undefined}
        className="relative flex min-h-full flex-1 flex-col"
      >
      {!onboardingMode && correct && answered && <DealDetectiveConfetti key={selectedSide} />}

      {showBackButton && (
        <div className="pointer-events-none sticky top-0 z-40 h-0">
          <button ref={backButtonRef} type="button" onClick={onBack} aria-label="Back" className="pointer-events-auto absolute left-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-ink-900 text-white shadow-md transition-colors hover:bg-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2">
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </button>
          {rankLabel && !showPriceHistory && (
            <span className="absolute left-16 top-3 inline-flex items-center rounded-full border border-fair-200 bg-white px-3 py-2 dd-type-meta dd-type-meta-strong text-fair-800">
              Rank: {rankLabel}
            </span>
          )}
        </div>
      )}

      {!showBackButton && rankLabel && !showPriceHistory && (
        <div className="pointer-events-none sticky top-0 z-40 h-0">
          <span className="absolute left-3 top-3 inline-flex items-center rounded-full border border-fair-200 bg-white px-3 py-2 dd-type-meta dd-type-meta-strong text-fair-800">
            Rank: {rankLabel}
          </span>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {showPriceHistory && selectedCandidate ? (
          onboardingMode ? null : (
            <motion.div
              key="selected-product-context"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.28, ease: "easeOut" }}
              className="pt-14"
            >
              <CompactProductInfoCard
                productName={selectedCandidate.product.name}
                productBrand={selectedCandidate.product.brand}
                productImage={selectedCandidate.product.image}
                productUnit={selectedCandidate.product.unit}
                currentStore={selectedCandidate.deal.store}
                currentPrice={selectedCandidate.deal.price}
              />
            </motion.div>
          )
        ) : hideTopImage ? null : (
          <div
            key={mascotAnimationKey}
            className="relative flex aspect-[1.1/1] justify-center overflow-hidden rounded-t-3xl bg-stone-50"
          >
            {!mascotImageFailed && (
              <Image
                src="/deal-detective-case-mascot-wide.webp"
                alt="Dodgy Deal mascot comparing two deal case files at headquarters"
                width={1315}
                height={1196}
                sizes="(max-width: 480px) 100vw, 432px"
                priority
                unoptimized
                onLoad={() => setIsMascotImageLoaded(true)}
                onError={() => {
                  setMascotImageFailed(true);
                  setIsMascotImageLoaded(true);
                }}
                className="absolute inset-0 block h-full w-full max-w-none object-cover object-top"
              />
            )}
          </div>
        )}
      </AnimatePresence>

      <div className={`flex flex-1 flex-col px-5 ${hideTopImage && (!showPriceHistory || onboardingMode) ? (onboardingMode ? "pt-14" : "pt-20") : ""} ${hideTopImage && !showPriceHistory ? "justify-center" : ""}`}>
        {!showPriceHistory ? (
          <div className="text-center">
            <h2
              ref={onboardingHeadingRef}
              id="new-specials-title"
              tabIndex={onboardingMode ? -1 : undefined}
              data-onboarding-focus={onboardingMode ? "true" : undefined}
              className="mt-1 font-display text-xl font-extrabold text-stone-900 outline-none"
            >
              {onboardingMode
                ? "Which special do you think is really cheaper?"
                : questionKind === "real" ? "Which one is the Real Saver?" : "Which one is the Dodgy Deal?"}
            </h2>
            <p id="new-specials-description" className={`mt-2 text-stone-600 ${onboardingMode ? "text-[1.0625rem] leading-6" : "dd-type-secondary leading-5"}`}>
              {onboardingMode
                ? "Tap the one you think is a real saving."
                : questionKind === "real"
                  ? "Use your deal detective instincts and guess which deal is real"
                  : "Use your deal detective instincts and guess which deal is dodgy"}
            </p>
          </div>
        ) : (
          <>
            <h2
              ref={onboardingHeadingRef}
              id="new-specials-title"
              tabIndex={onboardingMode ? -1 : undefined}
              data-onboarding-focus={onboardingMode ? "true" : undefined}
              className="sr-only"
            >
              {onboardingMode ? "Price history is the clue" : "Deal Detective price evidence"}
            </h2>
            <p id="new-specials-description" className="sr-only">Review the selected item&apos;s current price against its 90-day price history.</p>
          </>
        )}
        <div className={isOnboardingHistory ? "my-auto flex flex-col gap-4" : "contents"}>
        {isOnboardingHistory && selectedCandidate && (
          <div className="overflow-hidden rounded-2xl border border-stone-200/80 bg-white shadow-xs">
            <div className="px-3 pb-2 pt-3">
              <span className={`inline-flex rounded-full px-3 py-1 dd-type-secondary dd-type-secondary-strong ${selectedCandidate.kind === "dodgy" ? "bg-alert-100 text-alert-900" : "bg-fair-100 text-fair-900"}`}>
                {selectedCandidate.kind === "dodgy" ? "Dodgy Deal" : "Real Saver"}
              </span>
            </div>
            <CompactProductInfoCard
              productName={selectedCandidate.product.name}
              productBrand={selectedCandidate.product.brand}
              productImage={selectedCandidate.product.image}
              productUnit={selectedCandidate.product.unit}
              currentStore={selectedCandidate.deal.store}
              currentPrice={selectedCandidate.deal.price}
              embedded
            />
          </div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          {answered && !showPriceHistory ? (
            <motion.div
              key="answer-result"
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" }}
              className={`mt-5 flex min-h-[8rem] flex-col justify-center rounded-2xl border px-5 py-4 text-center ${correct ? "border-fair-200 bg-fair-50" : "border-alert-200 bg-alert-50"}`}
              role="status"
              aria-live="polite"
            >
              <p className={`dd-type-control dd-type-control-strong ${correct ? "text-fair-900" : "text-alert-900"}`}>
                {onboardingMode
                  ? correct ? "Good spotting!" : "Not quite!"
                  : correct ? "Good spotting!" : "Not quite!"}
              </p>
              <p className={`mt-2 text-stone-600 ${onboardingMode ? "dd-type-secondary" : "dd-type-meta leading-4"}`}>
                {onboardingMode && selectedCandidate
                  ? selectedCandidate.kind === "real"
                    ? "Real Saver — it’s cheaper than its recent prices."
                    : "Dodgy Deal — it’s been cheaper before."
                  : accessToken
                    ? "Answer saved."
                    : <><LockKeyhole className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Sign in to save your detective score.</>}
              </p>
            </motion.div>
          ) : answered && selectedCandidate ? (
            <motion.section
              key="selected-price-history"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.36, ease: "easeOut" }}
              className={`${onboardingMode ? "mt-0" : "mt-5"} rounded-2xl border border-stone-200 bg-white p-3 shadow-xs`}
              aria-label={`Price history evidence for ${selectedCandidate.product.name}`}
            >
              {onboardingMode ? (
                <div className="px-1 pb-2 text-center">
                  <p className="font-display text-lg font-extrabold text-stone-900">Price history is the clue</p>
                </div>
              ) : (
                <p className="px-1 pb-2 text-center dd-type-meta dd-type-meta-strong uppercase tracking-[0.1em] text-stone-500">
                  Price history evidence
                </p>
              )}
              <PriceHistoryChart
                points={selectedPriceHistory.points}
                currentPrice={selectedCandidate.deal.price}
                currentStore={selectedCandidate.deal.store}
                currentIsSpecial={selectedCandidate.deal.isOnSpecial}
                comparisonPrice={selectedCandidate.deal.originalPrice}
                loading={selectedPriceHistory.loading}
                error={selectedPriceHistory.error}
                verdict={getAssessmentVerdict(selectedCandidate.deal)}
                animateOnMount
                compact={onboardingMode}
              />
              {onboardingPriceSummary && (
                <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-left" role="status" aria-live="polite">
                  <p className="dd-type-secondary leading-5 text-stone-700">{onboardingPriceSummary}</p>
                </div>
              )}
              {!onboardingMode && streakLength >= 2 && (
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.32, ease: "easeOut" }}
                  className="relative mt-3 overflow-visible rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center"
                  role="status"
                  aria-live="polite"
                >
                  <StreakStarBurst />
                  <p className="relative dd-type-control dd-type-control-strong text-amber-900">You&apos;re on a streak</p>
                </motion.div>
              )}
            </motion.section>
          ) : (
            <motion.div
              key="answer-choices"
              initial={{ opacity: 1 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" }}
              className="mt-5 flex gap-3"
              role="group"
              aria-label="Deal Detective case choices"
            >
              {renderChoice("left")}
              {renderChoice("right")}
            </motion.div>
          )}
        </AnimatePresence>
        {!answered && !onboardingMode && accessToken && (isSubmitting || saveError) && (
          <p className={`mt-3 text-center dd-type-meta ${saveError ? "text-alert-700" : "text-stone-600"}`} role={saveError ? "alert" : "status"}>
            {saveError ? `${saveError} Tap a choice to try again.` : "Checking your answer…"}
          </p>
        )}
        </div>

        {showViewDealsButton ? (
          <div className="sticky bottom-0 z-30 -mx-5 mt-auto bg-[var(--color-paper)] px-5 pb-6 pt-3">
            <button type="button" onClick={answered ? onDone : onViewDeals} className="dd-btn dd-btn-primary min-h-14 w-full cursor-pointer">
              {answered ? "Close case" : "Skip to new deals"}
            </button>
            {!showPriceHistory && <p className="mt-2 text-center dd-type-meta dd-type-meta-strong text-stone-500">Case #{quizCase.caseNumber ?? 1}</p>}
          </div>
        ) : (
          <div className={`sticky bottom-0 z-30 -mx-5 bg-[var(--color-paper)] px-5 pb-6 pt-3 ${isOnboardingHistory ? "" : "mt-auto"}`}>
            <div className="relative h-14">
              <AnimatePresence initial={false} mode="sync">
                {onboardingMode ? (
                  <motion.button
                    key={showPriceHistory ? "continue-onboarding" : "skip-onboarding"}
                    type="button"
                    onClick={onDone}
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: "easeOut" }}
                    className={showPriceHistory
                      ? "dd-btn dd-btn-primary absolute inset-0 w-full cursor-pointer"
                      : "absolute bottom-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-semibold text-stone-500 underline underline-offset-4 transition-colors hover:text-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2"}
                  >
                    {showPriceHistory ? "Continue" : "Skip"}
                  </motion.button>
                ) : answered ? (
                  <motion.button
                    key="close-case"
                    type="button"
                    onClick={onDone}
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: "easeOut" }}
                    className="dd-btn dd-btn-primary absolute inset-0 w-full cursor-pointer"
                  >
                    Close case
                  </motion.button>
                ) : (
                  <motion.p
                    key="case-label"
                    initial={{ opacity: 1 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.16, ease: "easeOut" }}
                    className="absolute inset-0 flex items-center justify-center dd-type-meta dd-type-meta-strong text-stone-500"
                  >
                    Case #{quizCase.caseNumber ?? 1}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
      </motion.div>
    </div>
  );
}

export default function DealDetectiveQuiz(props: DealDetectiveQuizProps) {
  if (props.onboardingMode) return <DealDetectiveQuizContent {...props} />;
  const params = new URLSearchParams({
    leftDealKey: props.quizCase.left.dealKey,
    rightDealKey: props.quizCase.right.dealKey,
    questionKind: props.quizCase.questionKind ?? "real",
  });
  const expectedSide = props.quizCase.left.kind === (props.quizCase.questionKind ?? "real") ? "left" : "right";
  return <DailyGameFreshnessGate key={JSON.stringify([params.toString(), props.accessToken])} query={params.toString()} expectedSide={expectedSide} accessToken={props.accessToken} onClose={props.onDone}>
    {(challenge) => <DealDetectiveQuizContent {...props} initialChallenge={challenge} />}
  </DailyGameFreshnessGate>;
}
