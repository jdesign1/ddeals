"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Check, LayoutGrid, Menu, RefreshCw, Share2 } from "lucide-react";
import NewSpecialsModal from "@/components/NewSpecialsModal";
import { LAUNCH_SPLASH_COMPLETE_EVENT } from "@/components/LaunchSplash";
import WinkMascot from "@/components/WinkMascot";
import { useAuthStatus } from "@/lib/auth-context";
import { getAccountDisplayName } from "@/lib/account-display";
import { useHeaderOverride } from "@/lib/header-context";
import { useNavigationDrawer } from "@/lib/navigation-drawer-context";
import { useNewSpecialsActions, useNewSpecialsData } from "@/lib/new-specials-context";
import {
  HOME_BELT_ORDER_OPEN_EVENT,
  publishHomeSearchDocked,
  subscribeToCheckDealsHeaderVisibility,
} from "@/lib/scroll-events";
import { useSearchCatalogue, useSearchInput } from "@/lib/search-context";
import { WATCHLIST_SHARE_EVENT } from "@/lib/watchlist-events";
import type { DealFilter } from "@/lib/deal-filters";
import type { NewSpecialsSummary } from "@/lib/new-specials";

const CONTEXT_HEADER_ROUTES = ["/account", "/how-it-works", "/settings", "/privacy", "/terms", "/support", "/support-dodgy-deal", "/report-deal"];
const ROUTE_TITLES: Record<string, string> = {
  "/account": "Manage account",
  "/how-it-works": "How Dodgy Deal works",
  "/lists": "Watchlist",
  "/specials": "Specials",
  "/me": "Deal stats",
  "/history": "All Checks",
  "/settings": "Settings",
  "/privacy": "Privacy policy",
  "/terms": "Terms of use",
  "/support": "Contact support",
  "/support-dodgy-deal": "Support Dodgy Deal",
  "/report-deal": "Report an incorrect deal",
};

export default function AppHeader({
  sticky = true,
  collapseOnCheckDeals = false,
  refreshStatus = null,
}: {
  sticky?: boolean;
  collapseOnCheckDeals?: boolean;
  refreshStatus?: "refreshing" | "updated" | "up-to-date" | null;
}) {
  const pathname = usePathname();
  const { isAnonymousSession, user, profile, profileLoading, session, loading: authLoading } = useAuthStatus();
  const isLoggedOut = !authLoading && (!user || isAnonymousSession);
  const { override } = useHeaderOverride();
  const { isOpen: isDrawerOpen, toggleDrawer } = useNavigationDrawer();
  const { query, setQuery, openSearch, openSearchForFilter, isActive: isSearchActive } = useSearchInput();
  const { loadingProducts, cataloguePublicationComplete } = useSearchCatalogue();
  const {
    digest,
    launchDecisionReady,
    popupEligible,
    popupSuppressedUntilHomeExit,
    openRequested,
    availableDetectiveCase,
    detectiveCaseOpenRequested,
    dailyGamesOpenRequested,
    canOpenDetectiveCase,
    canOpenSupermarketShowdown,
    canOpenDailyGames,
    dailyGamesPreparing,
    showdownCase,
    previewSummary,
    previewOpenRequested,
  } = useNewSpecialsData();
  const {
    consumeOpenRequest,
    consumePreviewOpenRequest,
    consumeDetectiveCaseOpenRequest,
    consumeDailyGamesOpenRequest,
    markPopupShown,
    markDetectiveCasePlayed,
    markSupermarketShowdownPlayed,
  } = useNewSpecialsActions();
  const [isHiddenOnCheckDeals, setIsHiddenOnCheckDeals] = useState(false);
  const [isHomeSearchDocked, setIsHomeSearchDocked] = useState(false);
  const [isLaunchSplashFinished, setIsLaunchSplashFinished] = useState(false);
  const [isNewSpecialsModalOpen, setIsNewSpecialsModalOpen] = useState(false);
  const [newSpecialsModalSummary, setNewSpecialsModalSummary] = useState<NewSpecialsSummary | null>(null);
  const [newSpecialsModalGameOnly, setNewSpecialsModalGameOnly] = useState(false);
  const [newSpecialsModalDailyGames, setNewSpecialsModalDailyGames] = useState(false);
  const [newSpecialsModalPreview, setNewSpecialsModalPreview] = useState(false);

  useEffect(() => {
    const syncSplashState = (isComplete = false) => setIsLaunchSplashFinished(isComplete || !document.querySelector(".launch-splash"));
    const handleSplashComplete = () => syncSplashState(true);
    syncSplashState();
    window.addEventListener(LAUNCH_SPLASH_COMPLETE_EVENT, handleSplashComplete);
    return () => window.removeEventListener(LAUNCH_SPLASH_COMPLETE_EVENT, handleSplashComplete);
  }, []);

  useEffect(() => subscribeToCheckDealsHeaderVisibility(setIsHiddenOnCheckDeals), []);

  useEffect(() => {
    const setDocked = (docked: boolean) => {
      setIsHomeSearchDocked(docked);
      publishHomeSearchDocked(docked);
    };

    if (pathname !== "/" || isSearchActive) {
      setDocked(false);
      return;
    }

    const searchTarget = document.querySelector<HTMLElement>("[data-home-search-dock-target]");
    const scrollRoot = searchTarget?.closest<HTMLElement>(".mobile-scroll-surface");
    if (!searchTarget || !scrollRoot) {
      setDocked(false);
      return;
    }

    if (typeof IntersectionObserver === "undefined") {
      const syncFromScroll = () => {
        const rootRect = scrollRoot.getBoundingClientRect();
        const headerHeight = scrollRoot.querySelector<HTMLElement>(".app-header-shell")?.offsetHeight ?? 64;
        const targetRect = searchTarget.getBoundingClientRect();
        const visibleHeight = Math.max(0, Math.min(targetRect.bottom, rootRect.bottom) - Math.max(targetRect.top, rootRect.top + headerHeight));
        const visibleRatio = targetRect.height > 0 ? visibleHeight / targetRect.height : 1;
        if (visibleRatio <= 0.05) setDocked(true);
        else if (visibleRatio >= 0.95) setDocked(false);
      };
      scrollRoot.addEventListener("scroll", syncFromScroll, { passive: true });
      syncFromScroll();
      return () => scrollRoot.removeEventListener("scroll", syncFromScroll);
    }

    const headerHeight = scrollRoot.querySelector<HTMLElement>(".app-header-shell")?.offsetHeight ?? 64;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      if (entry.intersectionRatio <= 0.05) setDocked(true);
      else if (entry.intersectionRatio >= 0.95) setDocked(false);
    }, {
      root: scrollRoot,
      rootMargin: `-${headerHeight}px 0px 0px 0px`,
      threshold: [0, 0.05, 0.95, 1],
    });
    observer.observe(searchTarget);
    return () => observer.disconnect();
  }, [isSearchActive, pathname]);

  useEffect(() => {
    if (!canOpenDailyGames && !dailyGamesPreparing) return;
    // Warm the two game screens while eligibility checks are running, so
    // selecting a game does not have to wait for its JavaScript chunk.
    void import("@/components/DealDetectiveQuiz").catch(() => {});
    void import("@/components/SupermarketShowdown").catch(() => {});
  }, [canOpenDailyGames, dailyGamesPreparing]);

  const shouldPresentNewSpecialsModal = isLaunchSplashFinished
    && !loadingProducts
    && cataloguePublicationComplete
    && launchDecisionReady
    && (digest?.total ?? 0) > 0
    && pathname === "/"
    && !popupSuppressedUntilHomeExit;
  const shouldPresentDetectiveCaseModal = isLaunchSplashFinished
    && detectiveCaseOpenRequested
    && Boolean(availableDetectiveCase);
  const shouldPresentDailyGamesModal = isLaunchSplashFinished && dailyGamesOpenRequested;
  const shouldPresentNewSpecialsPreview = isLaunchSplashFinished
    && previewOpenRequested
    && !popupSuppressedUntilHomeExit;
  const newSpecialsModalVisible = isNewSpecialsModalOpen
    && (newSpecialsModalGameOnly || newSpecialsModalDailyGames || newSpecialsModalPreview || pathname === "/")
    && (newSpecialsModalGameOnly || newSpecialsModalDailyGames || !popupSuppressedUntilHomeExit);
  useEffect(() => {
    const shouldPresentAutomatically = shouldPresentNewSpecialsModal && (openRequested || popupEligible);
    if (!shouldPresentAutomatically && !shouldPresentDetectiveCaseModal && !shouldPresentDailyGamesModal && !shouldPresentNewSpecialsPreview) return;
    const presentationTimer = window.setTimeout(() => {
      const openDailyGames = shouldPresentDailyGamesModal;
      const openGameOnly = !openDailyGames && shouldPresentDetectiveCaseModal;
      const openPreview = !openDailyGames && !openGameOnly && shouldPresentNewSpecialsPreview;
      if (!openDailyGames && !openGameOnly && !openPreview && (!shouldPresentNewSpecialsModal || (!openRequested && !popupEligible))) return;
      consumeOpenRequest();
      consumePreviewOpenRequest();
      consumeDetectiveCaseOpenRequest();
      consumeDailyGamesOpenRequest();
      const nextSummary = openPreview ? previewSummary : digest;
      if (!openDailyGames && !openGameOnly && !nextSummary) return;
      setNewSpecialsModalSummary(openGameOnly || openDailyGames ? null : nextSummary);
      setNewSpecialsModalGameOnly(openGameOnly);
      setNewSpecialsModalDailyGames(openDailyGames);
      setNewSpecialsModalPreview(openPreview);
      setIsNewSpecialsModalOpen(true);
    }, 0);
    return () => window.clearTimeout(presentationTimer);
  }, [consumeDailyGamesOpenRequest, consumeDetectiveCaseOpenRequest, consumeOpenRequest, consumePreviewOpenRequest, dailyGamesOpenRequested, availableDetectiveCase, digest, openRequested, popupEligible, previewOpenRequested, previewSummary, shouldPresentDailyGamesModal, shouldPresentDetectiveCaseModal, shouldPresentNewSpecialsModal, shouldPresentNewSpecialsPreview]);

  useEffect(() => {
    if (newSpecialsModalVisible && newSpecialsModalSummary && !newSpecialsModalPreview) markPopupShown();
  }, [markPopupShown, newSpecialsModalPreview, newSpecialsModalSummary, newSpecialsModalVisible]);

  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setIsHiddenOnCheckDeals(false);
    setIsNewSpecialsModalOpen(false);
    setNewSpecialsModalGameOnly(false);
    setNewSpecialsModalDailyGames(false);
    setNewSpecialsModalPreview(false);
  }

  const isContextHeader = Boolean(override) || CONTEXT_HEADER_ROUTES.includes(pathname) || pathname.startsWith("/deal/");
  const isWatchlist = pathname === "/lists";
  const detectiveStreakScope = user?.id && !isAnonymousSession ? `user:${user.id}` : "device";
  // Settings animates above the previous route at z-[47]. Keep its global
  // header above that page surface so the sticky navigation remains visible
  // while the settings content scrolls underneath it.
  const headerStackClass = pathname === "/settings" ? "z-[48]" : "z-[45]";
  const contextTitle = override?.title ?? ROUTE_TITLES[pathname] ?? "Dodgy Deal";
  const isHeaderHidden = pathname === "/" && isHiddenOnCheckDeals;
  const profileDisplayName = user ? getAccountDisplayName(user, { full_name: profile?.full_name }) : "";
  const avatarInitial = profileDisplayName.charAt(0).toUpperCase();
  const profileAvatarLoading = Boolean(user && profileLoading && !profile);
  const handleNewSpecialsClose = useCallback(() => {
    setIsNewSpecialsModalOpen(false);
    setNewSpecialsModalGameOnly(false);
    setNewSpecialsModalDailyGames(false);
    setNewSpecialsModalPreview(false);
  }, []);
  const handleShowAllNewDeals = useCallback((dealKeys: string[]) => {
    setIsNewSpecialsModalOpen(false);
    openSearchForFilter("all", {
      focus: false,
      dealKeys,
      sortBy: "biggest-saver",
    });
  }, [openSearchForFilter]);
  const handleSelectNewSpecialsFilter = useCallback((filter: DealFilter, dealKeys: string[]) => {
    setIsNewSpecialsModalOpen(false);
    openSearchForFilter(filter, { focus: false, dealKeys });
  }, [openSearchForFilter]);

  const isHomeRoute = pathname === "/";
  const isDockedHomeHeader = isHomeRoute && isHomeSearchDocked;
  const searchControl = (
    <motion.label
      layoutId={isDockedHomeHeader ? "home-search-field" : undefined}
      transition={{ layout: { type: "spring", stiffness: 420, damping: 42 } }}
      data-onboarding="search-bar"
      className="dd-search-control flex h-11 min-w-0 flex-1 items-center rounded-full border border-stone-300 bg-white px-4 text-left transition-colors focus-within:border-stone-900"
    >
      <WinkMascot className="wink-mascot--search mascot-wave mr-3" />
      <input
        id="global-search-input"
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
        className="mobile-zoom-safe-input h-11 min-w-0 flex-1 border-none bg-transparent p-0 font-sans text-base text-stone-800 placeholder:text-stone-500 focus:outline-none"
        enterKeyHint="search"
      />
    </motion.label>
  );
  const profileButton = (
    <button type="button" id="global-header-menu-btn" aria-label={user && !isAnonymousSession ? "Open profile menu" : "Open menu"} aria-controls="global-navigation-drawer" aria-expanded={isDrawerOpen} onClick={toggleDrawer} className={`relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-200 ${user && !isLoggedOut ? "border-fair-600 bg-fair-600 text-white hover:bg-fair-700" : isLoggedOut ? "border-ink-900 bg-ink-900 text-white hover:bg-ink-900" : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"}`}>
      {user && !isLoggedOut ? (
        profileAvatarLoading
          ? <span className="h-4 w-4 animate-pulse rounded-full bg-white/60" aria-hidden="true" />
          : <span className="text-base font-bold text-white" aria-hidden="true">{avatarInitial}</span>
      ) : (
        <Menu className="h-5 w-5" aria-hidden="true" />
      )}
      {isLoggedOut && (
        <span className="dd-new-indicator-dot absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-alert-600" aria-hidden="true" />
      )}
    </button>
  );

  return (
    <>
      <div
        className={`app-header-shell ${sticky ? "sticky top-0" : ""} ${headerStackClass} w-full flex-shrink-0 ${collapseOnCheckDeals && pathname === "/" ? "check-deals-collapsible" : ""} ${collapseOnCheckDeals && isHeaderHidden ? "check-deals-header-collapsed" : ""} ${isHeaderHidden ? "is-hidden" : ""}`}
        aria-hidden={isHeaderHidden}
      >
        {isAnonymousSession && <div className="flex items-center justify-center bg-amber-400 px-4 py-1 text-center dd-type-meta dd-type-meta-strong text-amber-950">Test mode — anonymous test account, not linked to an email</div>}
        <header className={`relative flex h-16 w-full items-center px-4 transition-colors duration-200 ${isHomeRoute && !isDockedHomeHeader ? "page-paper-surface" : "bg-white"}`}>
          <AnimatePresence initial={false}>
            {refreshStatus && (
              <motion.div key="refresh-status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.28, ease: "easeOut" }} role="status" aria-live="polite" className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-white text-stone-900">
                {refreshStatus === "refreshing" ? <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Check className="h-5 w-5" aria-hidden="true" />}
                <span className="dd-type-control">{refreshStatus === "refreshing" ? "Refreshing" : refreshStatus === "updated" ? "Updated" : "Already up to date"}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {isContextHeader ? (
            <>
              <div aria-hidden={refreshStatus !== null} className="flex min-w-0 flex-1 items-center gap-2">
                <button type="button" onClick={() => (override?.onBack ? override.onBack() : window.history.back())} aria-label="Back" className="-ml-1.5 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900">
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="min-w-0 flex-1 truncate pr-1 font-display text-base font-extrabold tracking-normal text-ink-900">{contextTitle}</span>
              </div>
              {override?.actions && (
                <div aria-hidden={refreshStatus !== null} className="flex flex-shrink-0 items-center gap-1">
                  {override.actions}
                </div>
              )}
            </>
          ) : (
            <div aria-hidden={refreshStatus !== null} className={`flex min-w-0 items-center gap-2.5 ${isHomeRoute ? "w-full" : "flex-1"}`}>
              {profileButton}
              {isDockedHomeHeader && <div className="min-w-0 flex-1">{searchControl}</div>}
              {!isHomeRoute && searchControl}
              {isHomeRoute && !isDockedHomeHeader && !isSearchActive && !isHeaderHidden && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event(HOME_BELT_ORDER_OPEN_EVENT))}
                  aria-label="Arrange deal belts"
                  aria-haspopup="dialog"
                  title="Arrange deal belts"
                  className="ml-auto flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white text-stone-700 transition-colors hover:bg-stone-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-200"
                >
                  <LayoutGrid className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                </button>
              )}
              {isWatchlist && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event(WATCHLIST_SHARE_EVENT))}
                  aria-label="Share Watchlist"
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white text-stone-700 transition-colors hover:bg-stone-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink-200"
                >
                  <Share2 className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </header>
      </div>

      {(newSpecialsModalSummary || (isNewSpecialsModalOpen && (newSpecialsModalGameOnly || newSpecialsModalDailyGames || newSpecialsModalPreview))) && (
        <NewSpecialsModal
          open={newSpecialsModalVisible}
          summary={newSpecialsModalSummary}
          onClose={handleNewSpecialsClose}
          onSelectFilter={handleSelectNewSpecialsFilter}
          onSelectAllNewDeals={handleShowAllNewDeals}
          quizCase={availableDetectiveCase}
          detectiveStreakScope={detectiveStreakScope}
          accessToken={isAnonymousSession ? null : session?.access_token ?? null}
          onPlayed={markDetectiveCasePlayed}
          onSupermarketShowdownPlayed={markSupermarketShowdownPlayed}
          canOpenDetectiveCase={canOpenDetectiveCase}
          canOpenSupermarketShowdown={canOpenSupermarketShowdown}
          showdownCase={showdownCase}
          gameOnly={newSpecialsModalGameOnly}
          dailyGamesOnly={newSpecialsModalDailyGames}
        />
      )}
    </>
  );
}
