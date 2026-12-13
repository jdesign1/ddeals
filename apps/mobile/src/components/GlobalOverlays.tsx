"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { LoaderCircle, X } from "lucide-react";
import { useSearchCatalogue, useSearchNavigation } from "@/lib/search-context";
import { useAuthOverlay, useAuthStatus } from "@/lib/auth-context";
import { useNewSpecialsData } from "@/lib/new-specials-context";
import { useHowItWorksOverlay } from "@/lib/how-it-works-overlay-context";
import FirstInstallOnboarding from "@/components/FirstInstallOnboarding";

function OverlayChunkFallback() {
  return (
    <div
      className="theme-loader-surface fixed inset-0 z-[50]"
      role="status"
      aria-label="Loading"
    />
  );
}

// Search already fades in once its chunk is ready. Keep the first-open
// loading state transparent so a slow initial module fetch never replaces the
// current screen with an opaque white flash before that transition begins.
function SearchChunkFallback() {
  return <div className="pointer-events-none fixed inset-0 z-[50]" aria-hidden="true" />;
}

function HowItWorksChunkFallback() {
  const { close } = useHowItWorksOverlay();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const closeAndRestoreFocus = useCallback(() => {
    close();
    window.requestAnimationFrame(() => document.getElementById("global-header-menu-btn")?.focus());
  }, [close]);

  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAndRestoreFocus();
      } else if (event.key === "Tab") {
        event.preventDefault();
        closeButtonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeAndRestoreFocus]);

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-[#faf8f4] text-stone-900"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-it-works-loading-title"
    >
      <div className="shrink-0 border-b border-stone-200/80 bg-[#faf8f4]" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <header className="flex h-14 items-center justify-between px-4">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeAndRestoreFocus}
            aria-label="Close How Dodgy Deal works"
            className="flex h-10 w-10 items-center justify-center rounded-full text-stone-900 transition-colors hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600"
          >
            <X className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
          </button>
          <h1 id="how-it-works-loading-title" className="dd-type-control dd-type-control-strong text-stone-900">
            How Dodgy Deal works
          </h1>
          <span className="h-10 w-10" aria-hidden="true" />
        </header>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center gap-3" role="status" aria-label="Loading guide">
        <LoaderCircle className="h-5 w-5 text-stone-500 motion-safe:animate-spin" aria-hidden="true" />
        <span className="dd-type-body text-stone-600">Opening the guide…</span>
      </div>
    </div>
  );
}

// Keep the heavier surfaces in separate chunks. FullScreenSearch is mounted
// as a transparent shell from the first paint so the first tap never has to
// wait for a chunk mount; the other surfaces remain lazy until requested.
const FullScreenSearch = dynamic(() => import("@/components/FullScreenSearch"), {
  ssr: false,
  loading: SearchChunkFallback,
});
const ScannerModal = dynamic(() => import("@/components/ScannerModal"), {
  ssr: false,
  loading: OverlayChunkFallback,
});
const AuthSheet = dynamic(() => import("@/components/AuthSheet"), {
  ssr: false,
  loading: OverlayChunkFallback,
});
const OnboardingTour = dynamic(() => import("@/components/OnboardingTour"), {
  ssr: false,
  loading: OverlayChunkFallback,
});
const HowItWorksOverlay = dynamic(() => import("@/components/HowItWorksOverlay"), {
  ssr: false,
  loading: HowItWorksChunkFallback,
});

const ONBOARDING_TOUR_SEEN_PREFIX = "dd-onboarding-tour-seen:";
const ANONYMOUS_ONBOARDING_TOUR_ID = "anonymous";
const FIRST_INSTALL_ONBOARDING_KEY = "dd-first-install-onboarding:v1";
const LOGGED_OUT_MASCOT_IMAGE_URLS = [
  "/auth-wave.webp",
  "/auth-wave-dark.webp",
  "/lists-login.webp",
  "/lists-login-dark.webp",
  "/all-checks-login.webp",
  "/all-checks-login-dark.webp",
  "/deal-stats-login.webp",
  "/deal-stats-login-dark.webp",
] as const;
const warmedLoggedOutMascotImageUrls = new Set<string>();

function warmLoggedOutMascotImages(): void {
  for (const src of LOGGED_OUT_MASCOT_IMAGE_URLS) {
    if (warmedLoggedOutMascotImageUrls.has(src)) continue;
    warmedLoggedOutMascotImageUrls.add(src);
    const image = new window.Image();
    image.decoding = "async";
    image.src = src;
  }
}

function hasSeenOnboardingTour(userId: string): boolean {
  try {
    return window.localStorage.getItem(`${ONBOARDING_TOUR_SEEN_PREFIX}${userId}`) === "1";
  } catch {
    return false;
  }
}

/**
 * Mounted once in layout.tsx (2026-08-09, alongside the new
 * `SearchProvider`) so the full-screen search overlay and the barcode
 * scanner sheet exist exactly once, globally, instead of being remounted
 * (or simply unavailable) per-route. `FullScreenSearch` reads all of its
 * own state straight from the focused search contexts now (no props), matching
 * how `AppHeader` reaches into its focused auth/header contexts itself
 * rather than taking them as props from `layout.tsx`. `ScannerModal` stays
 * a plain, generic, prop-driven component (isOpen/onClose/onSearchForItem)
 * -- this is its one real usage site now that Home no longer mounts its own
 * copy, so it's wired here instead of also being made context-aware.
 *
 * `AuthSheet` (2026-08-19, per Jay: "The login/sign up screen needs it's
 * own dedicated bottom sheet, and not live on the Lists page") added here
 * the same way -- mounted once, globally, driven by `isAuthSheetOpen`/
 * `authSheetPrompt`/`closeAuthSheet` from `useAuthOverlay()` plus the current
 * user from `useAuthStatus()` (auth-context.tsx's own doc comment explains why
 * that state lives there rather than in search-context.tsx alongside the scanner).
 * Every gated page (/lists,
 * /me, /history, /account) now just calls `openAuthSheet(prompt)` instead
 * of rendering `AuthPanel` inline as its entire page content.
 *
 */
export default function GlobalOverlays() {
  const { isScannerOpen, hasOpenedScanner, closeScanner, openSearch } = useSearchNavigation();
  const { isOpen: isHowItWorksOpen, close: closeHowItWorksOverlay } = useHowItWorksOverlay();
  const { loadingProducts, error } = useSearchCatalogue();
  const pathname = usePathname();
  const { user, profile, loading, profileLoading, isAnonymousSession } = useAuthStatus();
  const { detectiveCase } = useNewSpecialsData();
  const {
    isAuthSheetOpen,
    hasOpenedAuthSheet,
    authSheetPrompt,
    closeAuthSheet,
    onboardingTourRequest,
    dismissOnboardingTour,
  } = useAuthOverlay();
  const [isPreviewTourOpen, setIsPreviewTourOpen] = useState(
    () =>
      process.env.NODE_ENV !== "production" &&
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("preview") === "onboarding"
  );
  const [isFirstInstallOnboardingOpen, setIsFirstInstallOnboardingOpen] = useState(false);
  const [isFirstInstallStatusReady, setIsFirstInstallStatusReady] = useState(false);
  const [isFirstInstallTourOpen, setIsFirstInstallTourOpen] = useState(false);
  const [requestedTourUserId, setRequestedTourUserId] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (loading || (user && !isAnonymousSession)) return;
    // These small local illustrations appear in signed-out empty states and
    // the login sheet. Warm both theme variants before the user opens them.
    warmLoggedOutMascotImages();
  }, [isAnonymousSession, loading, user]);

  useLayoutEffect(() => {
    if (isPreviewTourOpen) {
      setIsFirstInstallStatusReady(true);
      return;
    }

    // Wait for auth restoration before showing a first-install gate. An
    // existing signed-in account should not see this after an app update.
    if (loading || (user && profileLoading)) return;

    let completed = false;
    try {
      completed = window.localStorage.getItem(FIRST_INSTALL_ONBOARDING_KEY) === "1";
      if (!completed && user && profile?.onboarding_complete && profile.category_interests_prompted_at) {
        completed = true;
      }
      if (!completed && hasSeenOnboardingTour(user?.id ?? ANONYMOUS_ONBOARDING_TOUR_ID)) {
        completed = true;
      }

      // Treat durable app preferences and prior activity snapshots as proof
      // this is an existing install when upgrading from a version without the
      // first-install marker.
      if (!completed) {
        const knownInstallKeys = [
          "dodgey-deals-card-layout",
          "dodgey-deals:check-deals-belt-order:v1:device",
        ];
        completed = knownInstallKeys.some((key) => window.localStorage.getItem(key) !== null) ||
          Object.keys(window.localStorage).some((key) =>
            key.startsWith("dd-top20-snapshot-v1:") ||
            key.startsWith("dodgey-deals:did-you-know-seen:v2:") ||
            key.startsWith("dd-semantic-specials-snapshot-v2:") ||
            key.startsWith("dd-semantic-specials-popup-state-v1:") ||
            key.startsWith("dd-deal-detective-played-v1:")
          );
      }
      if (completed) window.localStorage.setItem(FIRST_INSTALL_ONBOARDING_KEY, "1");
    } catch {
      // Keep the first-run path available when storage is disabled.
    }
    setIsFirstInstallOnboardingOpen(!completed);
    setIsFirstInstallStatusReady(true);
  }, [isPreviewTourOpen, loading, profile, profileLoading, user]);

  useEffect(() => {
    if (user && onboardingTourRequest === "new" && hasSeenOnboardingTour(user.id)) {
      dismissOnboardingTour();
    }
  }, [dismissOnboardingTour, onboardingTourRequest, user]);

  // A newly completed account can briefly publish the "new" request before
  // the auth listener has populated `user`. Wait for that user before opening
  // first-run onboarding, otherwise the dismissal could be recorded against
  // the anonymous device key instead of the new account. Explicit replay is
  // still available to logged-out visitors.
  const canOpenRequestedTour =
    onboardingTourRequest === "replay" || (onboardingTourRequest === "new" && !!user);
  const shouldOpenRequestedTour = canOpenRequestedTour &&
    (onboardingTourRequest === "replay" || !hasSeenOnboardingTour(user?.id ?? ANONYMOUS_ONBOARDING_TOUR_ID));

  // Latch the active session before auth restoration can clear its request
  // during an assessment-route transition. This conditional render update is
  // local to this component; the session is cleared only by explicit close.
  if (shouldOpenRequestedTour && requestedTourUserId === null) {
    setRequestedTourUserId(user?.id ?? ANONYMOUS_ONBOARDING_TOUR_ID);
  }

  const isOnboardingTourOpen =
    isPreviewTourOpen ||
    requestedTourUserId !== null ||
    shouldOpenRequestedTour;
  const onboardingUserId = user?.id ?? ANONYMOUS_ONBOARDING_TOUR_ID;

  const handleScannerSearch = useCallback(() => {
    closeScanner();
    openSearch();
  }, [closeScanner, openSearch]);

  const closeOnboardingTour = useCallback(() => {
    try {
      const userId = requestedTourUserId ?? onboardingUserId;
      window.localStorage.setItem(`${ONBOARDING_TOUR_SEEN_PREFIX}${userId}`, "1");
    } catch {
      // Keep the dismissal effective in memory when local storage is unavailable.
    }
    setIsPreviewTourOpen(false);
    setRequestedTourUserId(null);
    dismissOnboardingTour();
  }, [dismissOnboardingTour, onboardingUserId, requestedTourUserId]);

  const completeFirstInstallOnboarding = useCallback(() => {
    try {
      window.localStorage.setItem(FIRST_INSTALL_ONBOARDING_KEY, "1");
    } catch {
      // The current app session can still proceed if storage is unavailable.
    }
    setIsFirstInstallOnboardingOpen(false);
  }, []);

  const startFirstInstallTour = useCallback(() => {
    completeFirstInstallOnboarding();
    setIsFirstInstallTourOpen(true);
  }, [completeFirstInstallOnboarding]);

  const closeFirstInstallTour = useCallback(() => {
    setIsFirstInstallTourOpen(false);
    closeOnboardingTour();
  }, [closeOnboardingTour]);

  return (
    <>
      {/* Keep the search component mounted from the first shell render. Its
          own fixed surface stays transparent and pointer-inert while closed,
          so opening it only changes one opacity transition instead of also
          waiting for a lazy chunk and remounting the results fade. */}
      <FullScreenSearch />
      {(hasOpenedScanner || isScannerOpen) && (
        <ScannerModal
          isOpen={isScannerOpen}
          onClose={closeScanner}
          onSearchForItem={handleScannerSearch}
        />
      )}
      {(hasOpenedAuthSheet || isAuthSheetOpen) && (
        <AuthSheet isOpen={isAuthSheetOpen} prompt={authSheetPrompt} onClose={closeAuthSheet} />
      )}
      {isFirstInstallStatusReady && isFirstInstallOnboardingOpen && (
        <FirstInstallOnboarding
          quizCase={detectiveCase}
          isQuizCaseLoading={pathname === "/" && loadingProducts && !error}
          onComplete={completeFirstInstallOnboarding}
          onStartTour={startFirstInstallTour}
        />
      )}
      {(isOnboardingTourOpen || isFirstInstallTourOpen) && (
        <OnboardingTour
          onClose={isFirstInstallTourOpen ? closeFirstInstallTour : closeOnboardingTour}
          initialStepIndex={isFirstInstallTourOpen ? 1 : 0}
        />
      )}
      <AnimatePresence initial={false}>
        {isHowItWorksOpen && <HowItWorksOverlay onClose={closeHowItWorksOverlay} />}
      </AnimatePresence>
    </>
  );
}
