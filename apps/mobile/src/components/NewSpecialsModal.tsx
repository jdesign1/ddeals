"use client";

import dynamic from "next/dynamic";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, Check, ChevronLeft, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { DealFilter } from "@/lib/deal-filters";
import BottomSheetPortal from "@/components/BottomSheetPortal";
import DealDetectiveEntryCard from "@/components/DealDetectiveEntryCard";
import DailyGamesMascotArtwork from "@/components/DailyGamesMascotArtwork";
import DetectiveRankBadge from "@/components/DetectiveRankBadge";
import { useDetectiveRank } from "@/hooks/useDetectiveRank";
import type { LeaderboardEntry } from "@/components/DealDetectiveStreakLeaderboard";
import MascotImage from "@/components/MascotImage";
import type { DealDetectiveQuizCase, SupermarketShowdownCase } from "@/lib/deal-detective-quiz";
import { readDealDetectiveStreak, type DealDetectiveStreakState } from "@/lib/deal-detective-streak";
import type { NewSpecialsSummary } from "@/lib/new-specials";

const CLOSE_COMPLETION_FALLBACK_MS = 650;

function GameScreenLoading() {
  return (
    <div className="flex min-h-full flex-1 items-center justify-center px-5 pt-16 pb-6" role="status" aria-label="Loading game">
      <span className="dd-type-control dd-type-control-strong text-stone-600">Loading game…</span>
    </div>
  );
}

function LeaderboardScreenLoading() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading streak leaderboard" aria-live="polite">
      <p className="dd-type-secondary text-stone-600">Loading public streaks…</p>
      {[0, 1, 2].map((item) => (
        <div key={item} className="flex min-h-16 items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3 py-3 shadow-xs motion-safe:animate-pulse" aria-hidden="true">
          <span className="h-4 w-7 rounded bg-stone-100" />
          <span className="h-10 w-10 rounded-full bg-stone-100" />
          <span className="flex-1 space-y-2">
            <span className="block h-3 w-2/3 rounded bg-stone-100" />
            <span className="block h-3 w-1/3 rounded bg-stone-100" />
          </span>
          <span className="h-6 w-7 rounded bg-stone-100" />
        </div>
      ))}
    </div>
  );
}

function PublicProfileScreenLoading() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading shopper profile" aria-live="polite">
      <p className="dd-type-secondary text-stone-600">Loading shopper profile…</p>
      <div className="h-14 rounded-2xl border border-stone-200 bg-white motion-safe:animate-pulse" aria-hidden="true" />
      <div className="h-28 rounded-2xl border border-stone-200 bg-white motion-safe:animate-pulse" aria-hidden="true" />
    </div>
  );
}

const DealDetectiveQuiz = dynamic(() => import("@/components/DealDetectiveQuiz"), {
  ssr: false,
  loading: GameScreenLoading,
});

const SupermarketShowdown = dynamic(() => import("@/components/SupermarketShowdown"), {
  ssr: false,
  loading: GameScreenLoading,
});

const DealDetectiveStreakLeaderboard = dynamic(() => import("@/components/DealDetectiveStreakLeaderboard"), {
  ssr: false,
  loading: LeaderboardScreenLoading,
});

const DealDetectiveStreakProfile = dynamic(() => import("@/components/DealDetectiveStreakProfile"), {
  ssr: false,
  loading: PublicProfileScreenLoading,
});

interface NewSpecialsModalProps {
  open: boolean;
  summary: NewSpecialsSummary | null;
  onClose: () => void;
  onSelectFilter: (filter: DealFilter, dealKeys: string[]) => void;
  onSelectAllNewDeals: (dealKeys: string[]) => void;
  quizCase: DealDetectiveQuizCase | null;
  detectiveStreakScope: string;
  accessToken: string | null;
  onPlayed: (quizCase?: DealDetectiveQuizCase) => void;
  onSupermarketShowdownPlayed: (showdownCase: SupermarketShowdownCase) => void;
  canOpenDetectiveCase?: boolean;
  canOpenSupermarketShowdown?: boolean;
  showdownCase?: SupermarketShowdownCase | null;
  gameOnly?: boolean;
  dailyGamesOnly?: boolean;
}

function NewSpecialsModal({
  open,
  summary,
  onClose,
  onSelectFilter,
  onSelectAllNewDeals,
  quizCase,
  detectiveStreakScope,
  accessToken,
  onPlayed,
  onSupermarketShowdownPlayed,
  canOpenDetectiveCase = false,
  canOpenSupermarketShowdown = false,
  showdownCase = null,
  gameOnly = false,
  dailyGamesOnly = false,
}: NewSpecialsModalProps) {
  const prefersReducedMotion = useReducedMotion();
  // The portal unlocks as soon as `open` flips false. The exiting backdrop and
  // panel still cover the page visually, while the pending navigation action
  // waits for the animation to finish (or the fallback timer below).
  const [showQuiz, setShowQuiz] = useState(gameOnly);
  const [showShowdown, setShowShowdown] = useState(false);
  const [showStreakLeaderboard, setShowStreakLeaderboard] = useState(false);
  const [selectedStreakProfile, setSelectedStreakProfile] = useState<LeaderboardEntry | null>(null);
  const [displayedShowdownCase, setDisplayedShowdownCase] = useState<SupermarketShowdownCase | null>(null);
  const [displayedQuizCase, setDisplayedQuizCase] = useState<DealDetectiveQuizCase | null>(quizCase);
  const [consumedQuizCaseKey, setConsumedQuizCaseKey] = useState<string | null>(null);
  const hasNewSpecials = (summary?.total ?? 0) > 0;
  const hasRatedSpecials = (summary?.realDeals ?? 0) > 0 || (summary?.dodgyDeals ?? 0) > 0;
  const isGameScreen = Boolean((showQuiz && displayedQuizCase) || (showShowdown && displayedShowdownCase));
  const { rankLabel, refreshRank } = useDetectiveRank(open && (dailyGamesOnly || gameOnly || isGameScreen) ? accessToken : null);
  const gameBackButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const streakBackButtonRef = useRef<HTMLButtonElement>(null);
  const quizTriggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const pendingCloseActionRef = useRef<(() => void) | null>(null);
  const closeCompletionTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  const onSelectFilterRef = useRef(onSelectFilter);
  const onSelectAllNewDealsRef = useRef(onSelectAllNewDeals);
  const quizCaseKey = quizCase
    ? `${quizCase.caseNumber ?? "case"}-${quizCase.questionKind ?? "real"}-${quizCase.left.dealKey}-${quizCase.right.dealKey}`
    : null;
  const dailyStreak = useMemo<DealDetectiveStreakState | null>(() => (
    open && dailyGamesOnly && !showQuiz && !showShowdown && !showStreakLeaderboard
      ? readDealDetectiveStreak(detectiveStreakScope)
      : null
  ), [dailyGamesOnly, detectiveStreakScope, open, showQuiz, showShowdown, showStreakLeaderboard]);

  useEffect(() => {
    if (!open || !showQuiz || !displayedQuizCase || gameOnly || dailyGamesOnly) return;
    const frame = window.requestAnimationFrame(() => gameBackButtonRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open, showQuiz, displayedQuizCase, gameOnly, dailyGamesOnly]);

  useEffect(() => {
    onCloseRef.current = onClose;
    onSelectFilterRef.current = onSelectFilter;
    onSelectAllNewDealsRef.current = onSelectAllNewDeals;
  }, [onClose, onSelectAllNewDeals, onSelectFilter]);

  useEffect(() => {
    if (!open || !dailyGamesOnly) return;
    // Warm the game and leaderboard screens while the shopper is choosing.
    // The dynamic components reuse these module requests on navigation.
    void import("@/components/DealDetectiveQuiz").catch(() => {});
    void import("@/components/SupermarketShowdown").catch(() => {});
    void import("@/components/DealDetectiveStreakLeaderboard").catch(() => {});
  }, [dailyGamesOnly, open]);

  useEffect(() => {
    const syncTimer = window.setTimeout(() => {
      if (!open) {
        setShowQuiz(false);
        setShowShowdown(false);
        setShowStreakLeaderboard(false);
        setSelectedStreakProfile(null);
        setDisplayedShowdownCase(null);
        setDisplayedQuizCase(null);
        setConsumedQuizCaseKey(null);
        return;
      }
      if (!gameOnly || !quizCase) return;
      // A case is a short, self-contained session. Keep the first valid case
      // that opened this sheet, even if a catalogue refresh changes the parent
      // prop while the shopper is deciding.
      setDisplayedQuizCase((currentCase) => currentCase ?? quizCase);
      setShowQuiz(true);
    }, 0);
    return () => window.clearTimeout(syncTimer);
  }, [gameOnly, open, quizCase]);

  const completeClose = useCallback(() => {
    if (closeCompletionTimerRef.current !== null) {
      window.clearTimeout(closeCompletionTimerRef.current);
      closeCompletionTimerRef.current = null;
    }
    const pendingCloseAction = pendingCloseActionRef.current;
    pendingCloseActionRef.current = null;
    pendingCloseAction?.();
  }, []);

  const beginClose = useCallback((pendingCloseAction: (() => void) | null = null) => {
    pendingCloseActionRef.current = pendingCloseAction;
    onCloseRef.current();
    if (closeCompletionTimerRef.current !== null) window.clearTimeout(closeCompletionTimerRef.current);
    closeCompletionTimerRef.current = window.setTimeout(completeClose, CLOSE_COMPLETION_FALLBACK_MS);
  }, [completeClose]);

  const handleClose = useCallback(() => {
    beginClose();
  }, [beginClose]);

  const handleSelectFilter = useCallback((filter: DealFilter, dealKeys: string[]) => {
    beginClose(() => onSelectFilterRef.current(filter, dealKeys));
  }, [beginClose]);

  const handleSelectAllNewDeals = useCallback((dealKeys: string[]) => {
    beginClose(() => onSelectAllNewDealsRef.current(dealKeys));
  }, [beginClose]);

  useEffect(() => () => {
    if (closeCompletionTimerRef.current !== null) window.clearTimeout(closeCompletionTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (closeCompletionTimerRef.current !== null) {
      window.clearTimeout(closeCompletionTimerRef.current);
      closeCompletionTimerRef.current = null;
    }
    pendingCloseActionRef.current = null;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      handleClose();
    };
    window.addEventListener("keydown", handleEscape);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", handleEscape);
      if (previouslyFocusedRef.current && document.contains(previouslyFocusedRef.current)) {
        previouslyFocusedRef.current.focus();
      } else {
        document.getElementById("global-header-menu-btn")?.focus();
      }
    };
  }, [handleClose, open]);

  useEffect(() => {
    if (!open || !dailyGamesOnly || !showStreakLeaderboard || !selectedStreakProfile) return;
    const frame = window.requestAnimationFrame(() => streakBackButtonRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [dailyGamesOnly, open, selectedStreakProfile, showStreakLeaderboard]);

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])") ?? [],
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    /* The modal remains mounted through its exit animation, but the portal
       lock follows the visible/open state. Keeping the lock active during
       exit would leave the whole app inert if the callback is interrupted. */
    <BottomSheetPortal open={open}>
      <AnimatePresence
        onExitComplete={() => {
          if (!open) completeClose();
        }}
      >
        {open && (
          <>
            <motion.div
              key="new-specials-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={handleClose}
              className="dd-bottom-sheet-backdrop fixed inset-0 mx-auto w-full max-w-[480px] bg-stone-900/50 backdrop-blur-xs"
            />
            <motion.div
              key="new-specials-modal"
              initial={{ opacity: 0, y: 16, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.97 }}
              transition={{ type: "spring", damping: 25, stiffness: 260 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-specials-title"
              aria-describedby="new-specials-description"
              ref={dialogRef}
              onKeyDown={handleDialogKeyDown}
              onClick={(event) => event.stopPropagation()}
              className={`dd-bottom-sheet dd-bottom-sheet-surface fixed inset-x-4 top-2 bottom-2 mx-auto flex h-auto max-h-none w-auto max-w-[27rem] translate-y-0 flex-col overflow-y-auto rounded-3xl border border-stone-200 shadow-2xl ${(showQuiz && displayedQuizCase) || showShowdown || dailyGamesOnly ? "p-0" : "px-5 pb-6 pt-4"}`}
            >
              <div className={isGameScreen
                ? `sticky top-0 z-40 flex h-16 shrink-0 items-center border-b border-stone-200 bg-[var(--color-paper)] pr-16 ${showQuiz && !gameOnly && !dailyGamesOnly ? "pl-16" : "pl-5"}`
                : "pointer-events-none sticky top-0 z-40 h-0"}>
                {isGameScreen && <DetectiveRankBadge rankLabel={rankLabel} className="max-w-full" />}
                {isGameScreen && showQuiz && !gameOnly && !dailyGamesOnly && (
                  <button
                    ref={gameBackButtonRef}
                    type="button"
                    onClick={() => {
                      setShowQuiz(false);
                      setDisplayedQuizCase(null);
                      window.requestAnimationFrame(() => quizTriggerRef.current?.focus());
                    }}
                    aria-label="Back"
                    className="pointer-events-auto absolute left-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-ink-900 text-white shadow-md transition-colors hover:bg-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2"
                  >
                    <ChevronLeft className="h-6 w-6" aria-hidden="true" />
                  </button>
                )}
                {dailyGamesOnly && showStreakLeaderboard && (
                  <button
                    ref={streakBackButtonRef}
                    type="button"
                    onClick={() => {
                      if (selectedStreakProfile) {
                        setSelectedStreakProfile(null);
                      } else {
                        setShowStreakLeaderboard(false);
                      }
                    }}
                    aria-label={selectedStreakProfile ? "Back to streak leaderboard" : "Back to today’s games"}
                    className="pointer-events-auto absolute left-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-ink-900 text-white shadow-md transition-colors hover:bg-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2"
                  >
                    <ChevronLeft className="h-6 w-6" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label={dailyGamesOnly ? "Close today’s games" : gameOnly ? "Close Deal Detective case" : "Close new specials message"}
                  ref={closeButtonRef}
                  className={`pointer-events-auto absolute border-0 ${gameOnly || dailyGamesOnly || (showQuiz && displayedQuizCase) || showShowdown ? "right-3 top-3" : "-right-2 -top-2"} flex h-11 w-11 items-center justify-center rounded-full bg-ink-900 text-white shadow-none outline-none transition-colors hover:bg-ink-800 focus:outline-none focus-visible:outline-none focus-visible:ring-0`}
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {showShowdown && displayedShowdownCase ? (
                <SupermarketShowdown
                  key={`${displayedShowdownCase.leftDealKey}-${displayedShowdownCase.rightDealKey}`}
                  showdownCase={displayedShowdownCase}
                  accessToken={accessToken}
                  onDone={() => {
                    setShowShowdown(false);
                    setDisplayedShowdownCase(null);
                  }}
                  onPlayed={onSupermarketShowdownPlayed}
                  onRankChanged={refreshRank}
                />
              ) : showQuiz && displayedQuizCase ? (
                <DealDetectiveQuiz
                  key={`${displayedQuizCase.caseNumber ?? "case"}-${displayedQuizCase.questionKind ?? "real"}-${displayedQuizCase.left.dealKey}-${displayedQuizCase.right.dealKey}`}
                  quizCase={displayedQuizCase}
                  accessToken={accessToken}
                  streakScope={detectiveStreakScope}
                  onViewDeals={() => {
                    if (gameOnly || !summary) {
                      handleClose();
                      return;
                    }
                    handleSelectAllNewDeals(summary.allDealKeys);
                  }}
                  onDone={() => {
                    if (dailyGamesOnly) {
                      setShowQuiz(false);
                      setDisplayedQuizCase(null);
                    } else {
                      handleClose();
                    }
                  }}
                  onAnswered={() => setConsumedQuizCaseKey(quizCaseKey)}
                  onPlayed={() => onPlayed(displayedQuizCase)}
                  hideTopImage={dailyGamesOnly || gameOnly}
                  showViewDealsButton={false}
                  onRankChanged={refreshRank}
                />
              ) : dailyGamesOnly ? (
                <AnimatePresence mode="wait" initial={false}>
                  {showStreakLeaderboard ? (
                    <motion.div
                      key="daily-game-streak-leaderboard"
                      initial={{ opacity: 0, x: 32 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -24 }}
                      transition={{ duration: 0.24, ease: "easeOut" }}
                      className="flex min-h-full flex-1 flex-col pt-14"
                    >
                      <div className="flex min-h-14 items-center border-b border-stone-200 px-5">
                        <h2 id="new-specials-title" className="font-display text-lg font-extrabold text-stone-900">
                          {selectedStreakProfile ? "Shopper profile" : "Streak leaderboard"}
                        </h2>
                      </div>
                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                        <AnimatePresence mode="wait" initial={false}>
                          {selectedStreakProfile ? (
                            <motion.div
                              key={`streak-profile-${selectedStreakProfile.user_id}`}
                              initial={prefersReducedMotion ? false : { opacity: 0, x: 18 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={prefersReducedMotion ? undefined : { opacity: 0, x: -12 }}
                              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.22, ease: "easeOut" }}
                            >
                              <p id="new-specials-description" className="sr-only">Public Deal Detective profile details and community activity.</p>
                              <DealDetectiveStreakProfile entry={selectedStreakProfile} />
                            </motion.div>
                          ) : (
                            <motion.div
                              key="streak-rankings"
                              initial={prefersReducedMotion ? false : { opacity: 0, x: 18 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={prefersReducedMotion ? undefined : { opacity: 0, x: -12 }}
                              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.22, ease: "easeOut" }}
                            >
                              <p id="new-specials-description" className="mb-4 dd-type-secondary text-stone-600">See who is leading around NZ with the most winning streaks</p>
                              <DealDetectiveStreakLeaderboard
                                accessToken={accessToken}
                                onSelectProfile={setSelectedStreakProfile}
                              />
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </motion.div>
                  ) : (
                <motion.div
                  key="daily-games-menu"
                  initial={{ opacity: 0, x: -24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 28 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="flex min-h-full flex-1 flex-col px-5 pb-6 pt-14"
                >
                  <DailyGamesMascotArtwork />
                  <div className="mb-5">
                    <h2 id="new-specials-title" className="mt-1 font-display text-2xl font-extrabold text-stone-900">Today’s games</h2>
                    <p id="new-specials-description" className="sr-only">Choose one of today’s deal-spotting games.</p>
                  </div>
                  <div className="flex flex-col gap-3">
                    {canOpenDetectiveCase && quizCase && (
                      <DealDetectiveEntryCard
                        onClick={() => {
                          setDisplayedQuizCase(quizCase);
                          setShowQuiz(true);
                        }}
                        title="Deal Detective"
                        description="Spot the Real or Dodgy deal."
                        buttonLabel="Play"
                        eyebrow="CASE 01"
                        variant="detective"
                      />
                    )}
                    {canOpenSupermarketShowdown && showdownCase && (
                      <DealDetectiveEntryCard
                        onClick={() => {
                          setDisplayedShowdownCase(showdownCase);
                          setShowShowdown(true);
                        }}
                        title="Supermarket Showdown"
                        description="Guess the lowest price"
                        buttonLabel="Play"
                        eyebrow="CASE 02"
                        variant="showdown"
                      />
                    )}
                  </div>
                  {!canOpenDetectiveCase && !canOpenSupermarketShowdown && (
                    <div className="mt-4 rounded-2xl border border-stone-200 bg-stone-50 px-4 py-5 text-center" role="status">
                      <motion.span
                        initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.2 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.75, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
                        className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-fair-100 text-fair-800"
                        aria-hidden="true"
                      >
                        <Check className="h-7 w-7" strokeWidth={3} />
                      </motion.span>
                      <p className="dd-type-control dd-type-control-strong text-stone-900">You’re all done for today</p>
                    </div>
                  )}
                  {dailyStreak && dailyStreak.streak >= 2 && dailyStreak.lastResult === "win" && (
                    <button type="button" onClick={() => setShowStreakLeaderboard(true)} className="group mt-4 flex min-h-16 w-full items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-left shadow-xs transition-colors hover:bg-amber-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 focus-visible:ring-offset-2">
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white text-amber-700 shadow-xs" aria-hidden="true">🔥</span>
                      <span className="min-w-0 flex-1">
                        <span className="block dd-type-control dd-type-control-strong text-amber-950">{dailyStreak.streak}-win streak!</span>
                        <span className="mt-0.5 block dd-type-meta text-amber-900/75">Personal best: {dailyStreak.bestStreak} wins</span>
                      </span>
                      <ArrowRight className="h-5 w-5 shrink-0 text-amber-800 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </button>
                  )}
                  <button type="button" onClick={handleClose} className="dd-btn dd-btn-outline-muted mt-auto min-h-12 w-full cursor-pointer">Close</button>
                </motion.div>
                  )}
                </AnimatePresence>
              ) : (
                <>
                  <div className="-mx-5 -mt-4 aspect-square w-[calc(100%+2.5rem)] overflow-hidden rounded-t-3xl bg-stone-100">
                    <MascotImage
                      src="/new-specials-mascot.webp"
                      darkSrc="/new-specials-mascot.webp"
                      alt="Dodgy Deal mascot investigating new supermarket specials"
                      width={1024}
                      height={1024}
                      sizes="(max-width: 480px) calc(100vw - 16px), 480px"
                      unoptimized
                      className="h-full w-full max-w-none object-cover"
                    />
                  </div>

                  <div className="mt-5 text-center">
                    <h2 id="new-specials-title" className="font-display text-xl font-extrabold text-stone-900">
                      {!hasNewSpecials
                        ? "All caught up"
                        : `${summary?.total ?? 0} new deals to inspect`}
                    </h2>
                    {!hasNewSpecials ? (
                      <p id="new-specials-description" className="mt-3 text-sm leading-6 text-stone-600">No fresh deals just yet.</p>
                    ) : (
                      <span id="new-specials-description" className="sr-only">Choose Real Savers or Dodgy Deals to inspect.</span>
                    )}
                  </div>

                  {hasNewSpecials && summary && (
                    <div className="mt-5 flex flex-col gap-5">
                      {hasRatedSpecials && (
                        <div className="grid grid-cols-2 divide-x divide-stone-200/80 overflow-hidden rounded-2xl border border-stone-200/80 bg-fair-50 shadow-xs" role="group" aria-label="Filter new deals by verdict">
                          {summary.realDeals > 0 && (
                            <button
                              type="button"
                              aria-label={`See ${summary.realDeals} new Real Savers`}
                              onClick={() => handleSelectFilter("real", summary.realDealKeys)}
                              className="group flex min-w-0 cursor-pointer flex-col items-center gap-2 px-2 py-5 text-center transition-colors hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fair-700 focus-visible:ring-inset"
                            >
                              <span className="dd-type-control dd-type-control-strong text-fair-700">Real Savers</span>
                              <span className="flex items-center gap-1 text-xl font-black leading-none tabular-nums text-fair-800">
                                {summary.realDeals}
                                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                              </span>
                            </button>
                          )}
                          {summary.dodgyDeals > 0 && (
                            <button
                              type="button"
                              aria-label={`See ${summary.dodgyDeals} new Dodgy Deals`}
                              onClick={() => handleSelectFilter("dodgy", summary.dodgyDealKeys)}
                              className="group flex min-w-0 cursor-pointer flex-col items-center gap-2 px-2 py-5 text-center transition-colors hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-alert-700 focus-visible:ring-inset"
                            >
                              <span className="dd-type-control dd-type-control-strong text-alert-600">Dodgy Deals</span>
                              <span className="flex items-center gap-1 text-xl font-black leading-none tabular-nums text-alert-600">
                                {summary.dodgyDeals}
                                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                              </span>
                            </button>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSelectAllNewDeals(summary.allDealKeys)}
                        className="dd-btn dd-btn-primary min-h-14 w-full cursor-pointer"
                      >
                        <span>See all {summary.total} new specials</span>
                      </button>
                      {quizCase && consumedQuizCaseKey !== quizCaseKey && (
                        <DealDetectiveEntryCard
                          buttonRef={quizTriggerRef}
                          onClick={() => {
                            setDisplayedQuizCase(quizCase);
                            setShowQuiz(true);
                          }}
                          className="mt-4"
                        />
                      )}
                    </div>
                  )}
                  {!hasNewSpecials && (
                    <button
                      type="button"
                      onClick={handleClose}
                      className="dd-btn dd-btn-primary mt-6 min-h-14 w-full cursor-pointer"
                    >
                      Back to deals
                    </button>
                  )}
                </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </BottomSheetPortal>
  );
}

export default memo(NewSpecialsModal);
