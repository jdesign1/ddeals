"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Image from "next/image";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { publishCheckDealsScrollToTop } from "@/lib/scroll-events";

export interface OnboardingTourProps {
  onClose: () => void;
  initialStepIndex?: number;
}

type TourStep = {
  href: string;
  target: string;
  title: string;
  body: string;
  position?: "top" | "search" | "target-below" | "bottom" | "middle" | "lower";
  welcome?: boolean;
  scrim?: "below-card";
  autoScroll?: boolean;
  scrollBlock?: "start" | "center" | "end";
};

const DEAL_ROUTE = "__deal__";

const TOUR_STEPS: TourStep[] = [
  {
    href: "/",
    target: "",
    title: "Welcome to Dodgy Deal",
    body: "Prices change so often it's hard to keep up! Dodgy Deal finds the best and worst deals for you from NZ supermarkets. We use pricing history to determine which specials are legitimate savers, and which to stay away from.",
    welcome: true,
  },
  {
    href: "/",
    target: '[data-onboarding="search-bar"]',
    title: "Find a product",
    body: "Search for grocery items to see current specials and compare across supermarkets.",
    position: "search",
  },
  {
    href: "/",
    target: '[data-onboarding="top-savings-deal-card"], [data-onboarding="dodgy-deal-card"]',
    title: "Check a deal",
    body: "Tap an item to see whether the special is Dodgy, Fair, or a Real Saver based on price history.",
    position: "top",
    autoScroll: true,
    scrollBlock: "end",
  },
  {
    href: DEAL_ROUTE,
    target: "",
    title: "Deal assessment",
    body: "This page brings together the current price, supermarket comparison, and verdict so you can see whether it’s a Dodgy Deal, Fair Price, or Real Saver.",
    position: "lower",
    scrim: "below-card",
  },
  {
    href: DEAL_ROUTE,
    target: '[data-onboarding="price-history-chart"]',
    title: "View the price history",
    body: "Use the 90-day price history to see how the price has moved and judge whether today’s price is fair.",
    position: "top",
    autoScroll: true,
    // Centre the chart in the viewport so it stays visible beneath the tour
    // card without landing too low on the screen.
    scrollBlock: "center",
  },
  {
    href: DEAL_ROUTE,
    target: '[data-onboarding="deal-save"]',
    title: "Add items to your Watchlist",
    body: "Use the plus button to save this product to your Watchlist. You can then keep an eye out for a better price.",
    position: "target-below",
  },
];

export default function OnboardingTour({ onClose, initialStepIndex = 0 }: OnboardingTourProps) {
  const router = useRouter();
  const pathname = usePathname();
  const prefersReducedMotion = useReducedMotion();
  const [stepIndex, setStepIndex] = useState(() => Math.max(0, Math.min(TOUR_STEPS.length - 1, initialStepIndex)));
  const [dealHref, setDealHref] = useState<string | null>(null);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [targetStepIndex, setTargetStepIndex] = useState<number | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const [isWelcomeMascotLoaded, setIsWelcomeMascotLoaded] = useState(false);
  const [isWelcomeEyeSourceLoaded, setIsWelcomeEyeSourceLoaded] = useState(false);
  const didAutoScrollRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const stepTransitionTimerRef = useRef<number | null>(null);
  const isStepTransitioningRef = useRef(false);
  const isDealPath = pathname.startsWith("/deal/");
  // Selecting a deal is part of step 3. Treat the route change as the
  // transition into the assessment step so the route guard doesn't send the
  // user back Home while the deal page is loading.
  const currentStepIndex = stepIndex === 2 && isDealPath ? 3 : stepIndex;
  const step = TOUR_STEPS[currentStepIndex];
  const isLastStep = currentStepIndex === TOUR_STEPS.length - 1;
  const activeHref = step.href === DEAL_ROUTE ? dealHref : step.href;

  useEffect(() => {
    if (isClosing) return;
    if (step.href === DEAL_ROUTE) {
      if (dealHref && !isDealPath) router.push(dealHref);
      return;
    }
    if (pathname !== step.href) router.push(step.href);
  }, [dealHref, isClosing, isDealPath, pathname, router, step.href]);

  // Resolve the first deal while the tour is still on Check Deals. This keeps
  // steps 4–6 deterministic: the route is already known before the user taps
  // Next, rather than depending on a second query during the transition.
  useEffect(() => {
    if (pathname !== "/" || dealHref) return;

    let attempts = 0;
    let retryTimer = 0;
    const findDeal = () => {
      const card = document.querySelector<HTMLElement>('[data-onboarding="top-savings-deal-card"], [data-onboarding="dodgy-deal-card"]');
      const href = card?.dataset.onboardingDealHref;
      if (href) {
        setDealHref(href);
        window.clearInterval(retryTimer);
        return;
      }
      attempts += 1;
      if (attempts >= 80) window.clearInterval(retryTimer);
    };
    retryTimer = window.setInterval(findDeal, 80);
    findDeal();
    return () => window.clearInterval(retryTimer);
  }, [dealHref, pathname]);

  useEffect(() => {
    if (dealHref) router.prefetch(dealHref);
  }, [dealHref, router]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      if (stepTransitionTimerRef.current) window.clearTimeout(stepTransitionTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;
    let retryTimer = 0;
    let settleTimer = 0;
    let isAutoScrolling = false;
    didAutoScrollRef.current = false;

    const routeReady = step.href === DEAL_ROUTE ? isDealPath : pathname === activeHref;
    if (!step.target || !activeHref || !routeReady) {
      return;
    }

    const measure = () => {
      if (cancelled || isAutoScrolling) return;
      const target = document.querySelector<HTMLElement>(step.target);
      const nextRect = target?.getBoundingClientRect() ?? null;
      attempts += 1;
      if ((nextRect && nextRect.width > 0 && nextRect.height > 0) || attempts >= 80) window.clearInterval(retryTimer);

      const hasLayout = Boolean(nextRect && nextRect.width > 0 && nextRect.height > 0);
      const shouldAutoScroll = hasLayout && step.autoScroll;

      if (target && shouldAutoScroll && !didAutoScrollRef.current) {
        didAutoScrollRef.current = true;
        isAutoScrolling = true;
        target.scrollIntoView({ block: step.scrollBlock ?? "center", behavior: prefersReducedMotion ? "auto" : "smooth" });
        settleTimer = window.setTimeout(() => {
          isAutoScrolling = false;
          measure();
        }, prefersReducedMotion ? 40 : 680);
        return;
      }
      if (nextRect && nextRect.width > 0 && nextRect.height > 0) {
        setTargetRect((currentRect) => {
          if (
            currentRect &&
            currentRect.top === nextRect.top &&
            currentRect.left === nextRect.left &&
            currentRect.width === nextRect.width &&
            currentRect.height === nextRect.height
          ) {
            return currentRect;
          }
          return nextRect;
        });
        setTargetStepIndex((currentIndex) => currentIndex === currentStepIndex ? currentIndex : currentStepIndex);
      }
    };

    retryTimer = window.setInterval(measure, 80);
    const initialTimer = window.setTimeout(measure, 40);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);

    return () => {
      cancelled = true;
      window.clearInterval(retryTimer);
      window.clearTimeout(settleTimer);
      window.clearTimeout(initialTimer);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [activeHref, currentStepIndex, isDealPath, pathname, prefersReducedMotion, step.autoScroll, step.href, step.scrollBlock, step.target]);

  const hasTarget = Boolean(
    step.target &&
    targetStepIndex === currentStepIndex &&
    targetRect &&
    targetRect.width > 0 &&
    targetRect.height > 0,
  );
  const spotlightStyle = useMemo(() => {
    if (!targetRect || targetRect.width === 0 || targetRect.height === 0) {
      return { top: -100, left: -100, width: 0, height: 0, borderRadius: 18 };
    }
    const isSearchSpotlight = step.target === '[data-onboarding="search-bar"]';
    const isWatchlistSpotlight = step.target === '[data-onboarding="deal-save"]';
    const horizontalPadding = isSearchSpotlight ? 4 : isWatchlistSpotlight ? 2 : 8;
    const verticalPadding = isSearchSpotlight ? 4 : isWatchlistSpotlight ? 2 : 8;
    return {
      top: Math.max(8, targetRect.top - verticalPadding),
      left: Math.max(8, targetRect.left - horizontalPadding),
      width: targetRect.width + horizontalPadding * 2,
      height: targetRect.height + verticalPadding * 2,
      borderRadius: isWatchlistSpotlight ? 999 : 18,
    };
  }, [step.target, targetRect]);

  const cardStyle = useMemo(() => {
    const viewportHeight = typeof window === "undefined" ? 800 : window.innerHeight;
    if (step.welcome) return { top: "50%", transform: "translateY(-50%)" };
    if (step.position === "top") return { top: 16 };
    if (step.position === "search") {
      const targetBottom = targetRect?.bottom ?? viewportHeight * 0.2;
      return { top: Math.min(viewportHeight - 284, targetBottom + 40) };
    }
    if (step.position === "target-below") {
      const targetBottom = targetRect?.bottom ?? viewportHeight * 0.12;
      return { top: Math.max(72, Math.min(viewportHeight - 276, targetBottom + 12)) };
    }
    if (step.position === "middle") {
      return { top: Math.max(96, Math.min(viewportHeight - 276, viewportHeight * 0.56)) };
    }
    if (step.position === "lower") {
      return { top: Math.max(112, Math.min(viewportHeight - 250, viewportHeight * 0.62)) };
    }

    const targetTop = targetRect?.top ?? viewportHeight * 0.4;
    const targetBottom = targetRect?.bottom ?? targetTop;
    const top = targetTop > viewportHeight * 0.58 ? 24 : Math.min(viewportHeight - 284, targetBottom + 24);
    return { top: Math.max(16, top) };
  }, [step.position, step.welcome, targetRect]);

  const closeTour = useCallback(() => {
    if (isClosing) return;
    publishCheckDealsScrollToTop();
    setIsClosing(true);
    if (pathname !== "/") router.replace("/");
    closeTimerRef.current = window.setTimeout(onClose, prefersReducedMotion ? 80 : 360);
  }, [isClosing, onClose, pathname, prefersReducedMotion, router]);

  const finishTour = useCallback(() => {
    if (isClosing) return;
    publishCheckDealsScrollToTop();
    setIsClosing(true);
    if (pathname !== "/") router.replace("/");
    closeTimerRef.current = window.setTimeout(onClose, prefersReducedMotion ? 80 : 360);
  }, [isClosing, onClose, pathname, prefersReducedMotion, router]);

  const changeStep = useCallback((nextStep: number) => {
    if (isClosing || isStepTransitioningRef.current) return;
    isStepTransitioningRef.current = true;
    setStepIndex(nextStep);
    stepTransitionTimerRef.current = window.setTimeout(() => {
      isStepTransitioningRef.current = false;
    }, prefersReducedMotion ? 100 : 680);
  }, [isClosing, prefersReducedMotion]);

  const goNext = useCallback(() => {
    if (isLastStep) {
      finishTour();
    } else {
      changeStep(currentStepIndex + 1);
    }
  }, [changeStep, currentStepIndex, finishTour, isLastStep]);

  const goPrevious = useCallback(() => {
    if (currentStepIndex === 3 && isDealPath) {
      if (isClosing || isStepTransitioningRef.current) return;
      // Step 3 is route-derived when the user taps a deal directly. Return to
      // Home first so that the derived step can move back to the deal picker.
      changeStep(2);
      router.push("/");
      return;
    }
    changeStep(currentStepIndex - 1);
  }, [changeStep, currentStepIndex, isClosing, isDealPath, router]);

  const usesBelowCardScrim = step.scrim === "below-card";
  const showBaseScrim = usesBelowCardScrim || !hasTarget;
  const scrimOpacity = showBaseScrim ? (usesBelowCardScrim ? 1 : 0.62) : 0;
  const shouldSnapCheckDealScrim = currentStepIndex === 2 && !hasTarget;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeTour();
      if (event.key === "ArrowLeft" && currentStepIndex > 0) goPrevious();
      if (event.key === "ArrowRight") {
        if (isLastStep) {
          finishTour();
        } else {
          changeStep(currentStepIndex + 1);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [changeStep, closeTour, currentStepIndex, finishTour, goPrevious, isLastStep]);

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Dodgy Deal app tour">
      <motion.div
        className="pointer-events-auto absolute inset-x-0 bottom-0 bg-stone-950"
        initial={false}
        animate={{ opacity: isClosing ? 0 : scrimOpacity }}
        transition={{ duration: shouldSnapCheckDealScrim ? 0 : prefersReducedMotion ? 0.08 : 0.28, ease: "easeOut" }}
        style={
          usesBelowCardScrim
            ? {
                top: cardStyle.top,
                background: "linear-gradient(to bottom, rgba(28, 25, 23, 0) 0%, rgba(28, 25, 23, 0.62) 46%, rgba(28, 25, 23, 0.62) 100%)",
              }
            : { top: 0 }
        }
        aria-hidden="true"
      />

      <AnimatePresence mode="wait" initial={false}>
        {hasTarget && !isClosing && (
          <motion.div
            key={`spotlight-${currentStepIndex}`}
            className="pointer-events-none absolute border-2 border-white"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.28, ease: "easeOut" }}
            style={{ ...spotlightStyle, boxShadow: "0 0 0 9999px rgba(28, 25, 23, 0.62)" }}
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      {hasTarget && !isClosing && !prefersReducedMotion && (
        <motion.div
          key={`pulse-${currentStepIndex}`}
          className="pointer-events-none absolute border-2 border-white"
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{
            opacity: [0, 1, 0],
            scale: [0.97, 1, 0.97],
            boxShadow: [
              "0 0 0 0 rgba(255,255,255,0)",
              "0 0 0 7px rgba(255,255,255,.42)",
              "0 0 0 0 rgba(255,255,255,0)",
            ],
          }}
          transition={{ duration: 1.15, repeat: 2, repeatType: "loop", ease: "easeInOut" }}
          style={spotlightStyle}
          aria-hidden="true"
        />
      )}

      <AnimatePresence mode="wait" initial={false}>
        {!isClosing && (
        <motion.section
          key={currentStepIndex}
          className={`absolute left-4 right-4 mx-auto max-w-[448px] rounded-3xl bg-white px-5 py-4 shadow-2xl ${step.welcome ? "max-h-[calc(100dvh-2rem)] overflow-y-auto" : ""}`}
          style={cardStyle}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.08 : 0.32, ease: "easeInOut" }}
          aria-live="polite"
        >
          {step.welcome && (
            <>
              <button
                type="button"
                onClick={closeTour}
                className="absolute right-5 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-stone-900 bg-white text-black shadow-md transition-colors hover:bg-stone-50"
                aria-label="Close app tour"
              >
                <X className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
              </button>
              <div className="mb-3 flex justify-center">
                <div className="relative w-full max-w-[23rem]">
                  <Image
                    src="/onboarding-mascot-supermarket.webp"
                    alt="Dodgy Deal mascot comparing Weet-Bix and Marmite specials in a supermarket"
                    width={840}
                    height={840}
                    sizes="(max-width: 448px) calc(100vw - 40px), 408px"
                    preload
                    unoptimized
                    onLoad={() => setIsWelcomeMascotLoaded(true)}
                    className="h-auto w-full object-contain"
                  />
                  {!prefersReducedMotion && (
                    <>
                      <svg
                        className={`pointer-events-none absolute inset-0 h-full w-full ${isWelcomeMascotLoaded && isWelcomeEyeSourceLoaded ? "" : "invisible mascot-image-animation-pending"}`}
                        viewBox="0 0 840 840"
                        aria-hidden="true"
                      >
                        <defs>
                          <image
                            id="onboarding-welcome-art-source"
                            href="/onboarding-mascot-supermarket.webp"
                            width="840"
                            height="840"
                            onLoad={() => setIsWelcomeEyeSourceLoaded(true)}
                          />
                          <filter
                            id="onboarding-welcome-question-glow"
                            filterUnits="userSpaceOnUse"
                            primitiveUnits="userSpaceOnUse"
                            x="0"
                            y="0"
                            width="840"
                            height="840"
                            colorInterpolationFilters="sRGB"
                          >
                            <feColorMatrix
                              type="matrix"
                              values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -4 -4 -4 0 3"
                            />
                            <feGaussianBlur stdDeviation="2.2" />
                          </filter>
                          <clipPath id="onboarding-welcome-left-eye-clip" clipPathUnits="userSpaceOnUse">
                            <ellipse cx="353" cy="539" rx="56" ry="49" />
                          </clipPath>
                          <clipPath id="onboarding-welcome-right-eye-clip" clipPathUnits="userSpaceOnUse">
                            <ellipse cx="488" cy="527" rx="60" ry="60" />
                          </clipPath>
                          <clipPath id="onboarding-welcome-question-clip" clipPathUnits="userSpaceOnUse">
                            <rect x="394" y="190" width="74" height="106" />
                          </clipPath>
                        </defs>
                        <ellipse
                          className="how-it-works-eye-mask onboarding-welcome-eye-mask"
                          cx="353"
                          cy="539"
                          rx="56"
                          ry="49"
                        />
                        <ellipse
                          className="how-it-works-eye-mask onboarding-welcome-eye-mask"
                          cx="488"
                          cy="527"
                          rx="60"
                          ry="60"
                        />
                        <rect
                          className="onboarding-welcome-question-cover"
                          x="393"
                          y="189"
                          width="75"
                          height="107"
                          fill="#fefefe"
                        />
                        <g
                          className="onboarding-welcome-eye-copy onboarding-welcome-eye-copy--left"
                          clipPath="url(#onboarding-welcome-left-eye-clip)"
                        >
                          <use href="#onboarding-welcome-art-source" />
                        </g>
                        <g
                          className="onboarding-welcome-eye-copy onboarding-welcome-eye-copy--right"
                          clipPath="url(#onboarding-welcome-right-eye-clip)"
                        >
                          <use href="#onboarding-welcome-art-source" />
                        </g>
                        <g
                          className="onboarding-welcome-question-pulse"
                          clipPath="url(#onboarding-welcome-question-clip)"
                        >
                          <use href="#onboarding-welcome-art-source" />
                        </g>
                        <g
                          className="onboarding-welcome-question-glow"
                          clipPath="url(#onboarding-welcome-question-clip)"
                          filter="url(#onboarding-welcome-question-glow)"
                        >
                          <use href="#onboarding-welcome-art-source" />
                        </g>
                      </svg>
                    </>
                  )}
                </div>
              </div>
              <h2 className="whitespace-nowrap text-center font-display text-xl font-extrabold leading-tight text-ink-900">{step.title}</h2>
            </>
          )}
          {!step.welcome && (
            <div className="flex min-h-6 items-center justify-between gap-3">
              <h2 className="whitespace-nowrap font-display text-xl font-extrabold leading-tight text-ink-900">{step.title}</h2>
              <button
                type="button"
                onClick={closeTour}
                className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900"
                aria-label="Skip app tour"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          )}
          <p className="mb-3 mt-3 dd-type-body text-left text-stone-600">{step.body}</p>
          <div className={`flex items-center gap-3 ${isLastStep ? "justify-end" : "justify-between"}`}>
            {!isLastStep && (
              <button
                type="button"
                onClick={closeTour}
                className="dd-type-control text-stone-500 underline decoration-stone-300 underline-offset-4 transition-colors hover:text-stone-900"
              >
                Skip tour
              </button>
            )}
            <div className="flex items-center gap-2">
              {currentStepIndex > 0 && (
                <button
                  type="button"
                  onClick={goPrevious}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-stone-300 text-stone-700 transition-colors hover:bg-stone-50"
                  aria-label="Previous tour step"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={goNext} className="dd-btn dd-btn-primary min-w-28">
                {isLastStep ? "Get started" : "Next"}
                {!isLastStep && <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
