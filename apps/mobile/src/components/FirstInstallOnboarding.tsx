"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DealDetectiveQuizCase } from "@/lib/deal-detective-quiz";

type OnboardingStep = "welcome" | "case-loading" | "case" | "ready";

const DealDetectiveQuiz = dynamic(() => import("@/components/DealDetectiveQuiz"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[100dvh] w-full flex-col bg-[#faf8f4]" role="status" aria-label="Loading Deal Detective case">
      <h2 id="new-specials-title" className="sr-only">Your first Deal Detective case</h2>
      <p id="new-specials-description" className="sr-only">Loading a pair of current specials to compare.</p>
      <div className="flex flex-1 flex-col px-5 pt-14">
        <div className="mx-auto dd-skeleton-shimmer h-7 w-64 max-w-full rounded" aria-hidden="true" />
        <div className="mx-auto mt-3 dd-skeleton-shimmer h-5 w-56 max-w-full rounded" aria-hidden="true" />
        <div className="mt-5 flex gap-3" aria-hidden="true">
          <div className="dd-skeleton-shimmer h-56 min-w-0 flex-1 rounded-2xl" />
          <div className="dd-skeleton-shimmer h-56 min-w-0 flex-1 rounded-2xl" />
        </div>
        <div className="mt-auto pb-safe-sm pt-4" aria-hidden="true">
          <div className="dd-skeleton-shimmer h-12 w-full rounded-full" />
        </div>
      </div>
    </div>
  ),
});

const noop = () => undefined;

export default function FirstInstallOnboarding({
  quizCase,
  isQuizCaseLoading,
  onComplete,
  onStartTour,
}: {
  quizCase: DealDetectiveQuizCase | null;
  isQuizCaseLoading: boolean;
  onComplete: () => void;
  onStartTour: () => void;
}) {
  const [step, setStep] = useState<OnboardingStep>("welcome");
  const [activeQuizCase, setActiveQuizCase] = useState<DealDetectiveQuizCase | null>(null);
  const [isWelcomeImageLoaded, setIsWelcomeImageLoaded] = useState(false);
  const [isWelcomeOverlaySourceLoaded, setIsWelcomeOverlaySourceLoaded] = useState(false);
  const [isWelcomeInitialBlinkComplete, setIsWelcomeInitialBlinkComplete] = useState(false);
  const [isInspectImageLoaded, setIsInspectImageLoaded] = useState(false);
  const [isInspectOverlaySourceLoaded, setIsInspectOverlaySourceLoaded] = useState(false);
  const [isInspectInitialBlinkComplete, setIsInspectInitialBlinkComplete] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const dialogRef = useRef<HTMLDivElement>(null);
  const visibleStep: OnboardingStep = step === "case-loading"
    ? quizCase ? "case" : isQuizCaseLoading ? "case-loading" : "ready"
    : step;
  const displayCase = activeQuizCase ?? (step === "case-loading" ? quizCase : null);
  const isWelcome = visibleStep === "welcome";
  const leftDealKey = quizCase?.left.dealKey;
  const rightDealKey = quizCase?.right.dealKey;

  useEffect(() => {
    if (!leftDealKey || !rightDealKey) return;
    // Warm the existing game code while the welcome screen is on screen, so
    // opening the first case doesn't wait on a cold chunk.
    void import("@/components/DealDetectiveQuiz").catch(() => undefined);
  }, [leftDealKey, rightDealKey]);

  useEffect(() => {
    const heading = dialogRef.current?.querySelector<HTMLElement>("[data-onboarding-focus], h1");
    heading?.focus();
  }, [visibleStep]);

  useEffect(() => {
    const keepFocusInsideDialog = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const heading = dialog.querySelector<HTMLElement>("[data-onboarding-focus], h1");
      if (event.shiftKey && (document.activeElement === first || document.activeElement === heading)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", keepFocusInsideDialog);
    return () => document.removeEventListener("keydown", keepFocusInsideDialog);
  }, []);

  const showExample = useCallback(() => {
    if (quizCase) {
      setActiveQuizCase(quizCase);
      setStep("case");
    } else if (isQuizCaseLoading) {
      setStep("case-loading");
    } else {
      setStep("ready");
    }
  }, [isQuizCaseLoading, quizCase]);
  const continueToReady = useCallback(() => setStep("ready"), []);
  const skipCaseLoading = useCallback(() => setStep("ready"), []);

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[100] flex justify-center bg-[#faf8f4] text-stone-900"
      role="dialog"
      aria-modal="true"
      aria-labelledby={visibleStep === "case" ? "new-specials-title" : visibleStep === "case-loading" ? "first-install-loading-title" : "first-install-title"}
      aria-describedby={visibleStep === "case" ? "new-specials-description" : visibleStep === "case-loading" ? undefined : "first-install-description"}
    >
      <AnimatePresence mode="wait" initial={false}>
        {visibleStep === "case" && displayCase ? (
          <motion.div
            key="first-case"
            className="h-full max-h-[100dvh] w-full overflow-y-auto"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: "easeOut" }}
          >
            <DealDetectiveQuiz
              quizCase={displayCase}
              accessToken={null}
              streakScope="first-install"
              onBack={noop}
              onViewDeals={continueToReady}
              onDone={continueToReady}
              onAnswered={noop}
              onPlayed={noop}
              showViewDealsButton={false}
              showBackButton={false}
              hideTopImage
              onboardingMode
            />
          </motion.div>
        ) : visibleStep === "case-loading" ? (
          <motion.div
            key="case-loading"
            className="flex h-full max-h-[100dvh] w-full flex-col bg-[#faf8f4]"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: "easeOut" }}
          >
            <h1 id="first-install-loading-title" className="sr-only">Preparing your first case</h1>
            <div className="flex flex-1 flex-col px-5 pt-14">
              <p className="text-center dd-type-body text-stone-600" role="status" aria-live="polite">
                Getting a case ready…
              </p>
              <div className="mx-auto dd-skeleton-shimmer h-7 w-64 max-w-full rounded" aria-hidden="true" />
              <div className="mx-auto mt-3 dd-skeleton-shimmer h-5 w-56 max-w-full rounded" aria-hidden="true" />
              <div className="mt-5 flex gap-3">
                <div className="dd-skeleton-shimmer h-56 min-w-0 flex-1 rounded-2xl" aria-hidden="true" />
                <div className="dd-skeleton-shimmer h-56 min-w-0 flex-1 rounded-2xl" aria-hidden="true" />
              </div>
              <div className="mt-auto flex justify-end pb-safe-sm pt-4">
                <button
                  type="button"
                  onClick={skipCaseLoading}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-3 text-sm font-semibold text-stone-500 underline underline-offset-4 transition-colors hover:text-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2"
                  aria-label="Skip the first case"
                >
                  Skip
                </button>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key={visibleStep}
            className="flex h-full max-h-[100dvh] w-full flex-col"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: "easeOut" }}
          >
            <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto">
              <div className="relative aspect-square w-full shrink-0 overflow-hidden">
                <Image
                  src="/first-install-welcome.webp"
                  alt={isWelcome ? "The Dodgy Deal mascot thoughtfully comparing specials in a supermarket aisle" : ""}
                  aria-hidden={!isWelcome}
                  fill
                  sizes="100vw"
                  preload
                  onLoad={() => setIsWelcomeImageLoaded(true)}
                  className={`object-cover transition-opacity duration-300 ease-out motion-reduce:transition-none ${isWelcome ? "opacity-100" : "opacity-0"}`}
                />
                <Image
                  src="/first-install-inspect.webp"
                  alt={!isWelcome ? "The Dodgy Deal mascot inspecting a supermarket special with a magnifying glass" : ""}
                  aria-hidden={isWelcome}
                  fill
                  sizes="100vw"
                  preload
                  onLoad={() => setIsInspectImageLoaded(true)}
                  className={`object-cover transition-opacity duration-300 ease-out motion-reduce:transition-none ${!isWelcome ? "opacity-100" : "opacity-0"}`}
                />
                {isWelcome && !prefersReducedMotion && (
                  <svg
                    className={`pointer-events-none absolute inset-0 h-full w-full ${isWelcomeImageLoaded && isWelcomeOverlaySourceLoaded ? "" : "invisible mascot-image-animation-pending"}`}
                    viewBox="0 0 1254 1254"
                    aria-hidden="true"
                  >
                    <defs>
                      <image
                        id="first-install-welcome-eye-source"
                        href="/first-install-welcome.webp"
                        width="1254"
                        height="1254"
                        onLoad={() => setIsWelcomeOverlaySourceLoaded(true)}
                      />
                      <clipPath id="first-install-welcome-left-eye-clip" clipPathUnits="userSpaceOnUse">
                        <ellipse cx="542" cy="648" rx="91" ry="89" />
                      </clipPath>
                      <clipPath id="first-install-welcome-right-eye-clip" clipPathUnits="userSpaceOnUse">
                        <ellipse cx="728" cy="606" rx="83" ry="88" />
                      </clipPath>
                    </defs>
                    <g transform="rotate(-11 542 648)">
                      <ellipse className="first-install-welcome-eye-mask" cx="542" cy="648" rx="91" ry="89" />
                      <g
                        className={`first-install-welcome-eye-copy first-install-welcome-eye-copy--left ${isWelcomeInitialBlinkComplete ? "" : "first-install-welcome-eye-copy--initial"}`}
                        clipPath="url(#first-install-welcome-left-eye-clip)"
                        onAnimationEnd={() => setIsWelcomeInitialBlinkComplete(true)}
                      >
                        <use href="#first-install-welcome-eye-source" />
                      </g>
                    </g>
                    <g transform="rotate(-11 728 606)">
                      <ellipse className="first-install-welcome-eye-mask" cx="728" cy="606" rx="83" ry="88" />
                      <g
                        className={`first-install-welcome-eye-copy first-install-welcome-eye-copy--right ${isWelcomeInitialBlinkComplete ? "" : "first-install-welcome-eye-copy--initial"}`}
                        clipPath="url(#first-install-welcome-right-eye-clip)"
                      >
                        <use href="#first-install-welcome-eye-source" />
                      </g>
                    </g>
                  </svg>
                )}
                {!isWelcome && !prefersReducedMotion && (
                  <svg
                    className={`pointer-events-none absolute inset-0 h-full w-full ${isInspectImageLoaded && isInspectOverlaySourceLoaded ? "" : "invisible mascot-image-animation-pending"}`}
                    viewBox="0 0 1254 1254"
                    aria-hidden="true"
                  >
                    <defs>
                      <image
                        id="first-install-inspect-eye-source"
                        href="/first-install-inspect.webp"
                        width="1254"
                        height="1254"
                        onLoad={() => setIsInspectOverlaySourceLoaded(true)}
                      />
                      <clipPath id="first-install-inspect-left-eye-clip" clipPathUnits="userSpaceOnUse">
                        <path d="M617 568 C644 568 670 580 687 600 C701 616 702 640 697 658 C692 683 678 703 658 715 C640 726 616 728 595 719 C573 710 558 691 552 668 C546 648 550 625 559 606 C570 584 592 570 617 568 Z" />
                      </clipPath>
                      <clipPath id="first-install-inspect-right-eye-clip" clipPathUnits="userSpaceOnUse">
                        <path d="M756 552 C776 552 795 566 805 584 C814 600 814 622 808 641 C801 662 789 678 773 686 C756 692 738 688 724 678 C709 667 701 648 700 629 C699 609 705 589 716 574 C726 560 741 552 756 552 Z" />
                      </clipPath>
                    </defs>
                    <path
                      className="first-install-inspect-eye-mask"
                      d="M617 568 C644 568 670 580 687 600 C701 616 702 640 697 658 C692 683 678 703 658 715 C640 726 616 728 595 719 C573 710 558 691 552 668 C546 648 550 625 559 606 C570 584 592 570 617 568 Z"
                    />
                    <path
                      className="first-install-inspect-eye-mask"
                      d="M756 552 C776 552 795 566 805 584 C814 600 814 622 808 641 C801 662 789 678 773 686 C756 692 738 688 724 678 C709 667 701 648 700 629 C699 609 705 589 716 574 C726 560 741 552 756 552 Z"
                    />
                    <g
                      className={`first-install-inspect-eye-copy first-install-inspect-eye-copy--left ${isInspectInitialBlinkComplete ? "" : "first-install-inspect-eye-copy--initial"}`}
                      clipPath="url(#first-install-inspect-left-eye-clip)"
                      onAnimationEnd={() => setIsInspectInitialBlinkComplete(true)}
                    >
                      <use href="#first-install-inspect-eye-source" />
                    </g>
                    <g
                      className={`first-install-inspect-eye-copy first-install-inspect-eye-copy--right ${isInspectInitialBlinkComplete ? "" : "first-install-inspect-eye-copy--initial"}`}
                      clipPath="url(#first-install-inspect-right-eye-clip)"
                    >
                      <use href="#first-install-inspect-eye-source" />
                    </g>
                  </svg>
                )}
                {!isWelcome && !prefersReducedMotion && isInspectImageLoaded && (
                  <div className="first-install-inspect-focus" aria-hidden="true" />
                )}
                <div className="first-install-exclamation-layer" aria-hidden="true">
                  {isWelcome && (
                    <div className="first-install-exclamation-mask">
                      <span className="first-install-exclamation-mask--one" />
                      <span className="first-install-exclamation-mask--two" />
                      <span className="first-install-exclamation-mask--three" />
                    </div>
                  )}
                  <span className="first-install-exclamation first-install-exclamation--one" />
                  <span className="first-install-exclamation first-install-exclamation--two" />
                  <span className="first-install-exclamation first-install-exclamation--three" />
                </div>
              </div>

              <div className="mt-4 w-full shrink-0 px-5 text-center" aria-live="polite">
                <AnimatePresence mode="wait" initial={false}>
                  {isWelcome ? (
                    <motion.div
                      key="welcome"
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: "easeOut" }}
                    >
                      <h1 id="first-install-title" tabIndex={-1} className="mt-1 font-display text-2xl leading-tight font-extrabold text-ink-900 outline-none">
                        Welcome, Deal Detective
                      </h1>
                      <p id="first-install-description" className="mt-3 dd-type-body text-stone-700">
                        Specials aren&apos;t always a saving. We check recent prices to see if today&apos;s deals are actually cheaper for you.
                      </p>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="ready"
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: "easeOut" }}
                    >
                      <h1 id="first-install-title" tabIndex={-1} className="mt-1 font-display text-2xl leading-tight font-extrabold text-ink-900 outline-none">
                        Ready to investigate?
                      </h1>
                      <p id="first-install-description" className="mt-2 dd-type-body text-stone-700">
                        Browse today&apos;s supermarket specials or take a quick tour.
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div className="shrink-0 px-5 pt-3 pb-safe-sm">
              <AnimatePresence mode="wait" initial={false}>
                {isWelcome ? (
                  <motion.div
                    key="welcome-action"
                    className="flex flex-col gap-3"
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: "easeOut" }}
                  >
                    <button type="button" onClick={showExample} className="dd-btn dd-btn-primary min-h-12 w-full">
                      Continue
                    </button>
                  </motion.div>
                ) : (
                  <motion.div
                    key="ready-actions"
                    className="flex flex-col gap-4"
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: "easeOut" }}
                  >
                    <button type="button" onClick={onComplete} className="dd-btn dd-btn-primary min-h-12 w-full">
                      Browse deals
                    </button>
                    <button type="button" onClick={onStartTour} className="dd-btn dd-btn-outline min-h-12 w-full">
                      Take a quick tour
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
