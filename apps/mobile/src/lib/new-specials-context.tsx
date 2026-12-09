"use client";

import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useAuthStatus } from "./auth-context";
import { useSearchCatalogue } from "./search-context";
import {
  buildCurrentDealDetectiveQuizCase,
  dealDetectiveQuizQuery,
  buildDealDetectiveQuizCase,
  buildSupermarketShowdownCase,
  dealDetectivePairKey,
  clearStoredDealDetectiveCase,
  clearStoredDealDetectivePlayedState,
  createStoredDealDetectiveCase,
  dealDetectivePairKeyForCase,
  loadDealDetectiveHistory,
  loadDealDetectiveQuizCasePool,
  nextDealDetectiveCaseNumber,
  readStoredDealDetectiveCase,
  readStoredDealDetectivePairKeys,
  readStoredDealDetectivePlayedState,
  readDailyGameState,
  writeStoredDealDetectiveCase,
  writeStoredDealDetectivePairKeys,
  writeStoredDealDetectivePlayedState,
  writeDailyGamePlayed,
  type DealDetectiveQuizCase,
  type DealDetectiveQuizCasePool,
  type DealDetectiveQuestionKind,
  type DailyDetectiveGameType,
  type SupermarketShowdownCase,
  type StoredDealDetectiveCase,
} from "./deal-detective-quiz";
import { DAILY_GAME_CASE_POOL_REFRESH_EVENT, useDailyGameAvailability } from "./daily-game-availability";
import { newZealandGameDate } from "./daily-game-date";
import {
  clearNewSpecialsPending,
  createNewSpecialsPending,
  createNewSpecialsSnapshot,
  createNewSpecialsPreviewSummary,
  canShowNewSpecialsPopup,
  getNewSpecialsStorageScope,
  getNewSpecialsSummaryFingerprint,
  isNewSpecialsPendingActive,
  NEW_SPECIALS_PENDING_TTL_MS,
  NEW_SPECIALS_POPUP_STATE_VERSION,
  NEW_SPECIALS_POPUP_SUPPRESS_EVENT,
  createNewSpecialsPopupState,
  readNewSpecialsPending,
  readNewSpecialsPopupState,
  readNewSpecialsSnapshot,
  reconcileExpiredNewSpecialsPending,
  removeReviewedNewSpecials,
  summarizeNewSpecials,
  writeNewSpecialsPending,
  writeNewSpecialsPopupState,
  writeNewSpecialsSnapshot,
  type NewSpecialsPending,
  type NewSpecialsPopupState,
  type NewSpecialsSnapshot,
  type NewSpecialsSummary,
} from "./new-specials";
import type { DealFilter } from "./deal-filters";

interface NewSpecialsContextValue {
  digest: NewSpecialsSummary | null;
  detectiveCase: DealDetectiveQuizCase | null;
  availableDetectiveCase: DealDetectiveQuizCase | null;
  hasUnplayedDetectiveCase: boolean;
  canOpenDetectiveCase: boolean;
  showdownCase: SupermarketShowdownCase | null;
  canOpenSupermarketShowdown: boolean;
  canOpenDailyGames: boolean;
  dailyGamesPreparing: boolean;
  hasPendingDigest: boolean;
  popupEligible: boolean;
  popupShownThisSession: boolean;
  didYouKnowLaunchSeed: number | null;
  /** Startup can leave the launch cover once catalogue and local popup state are reconciled. */
  launchDecisionReady: boolean;
  popupSuppressedUntilHomeExit: boolean;
  openRequested: boolean;
  previewSummary: NewSpecialsSummary;
  previewOpenRequested: boolean;
  detectiveCaseOpenRequested: boolean;
  dailyGamesOpenRequested: boolean;
  requestOpen: () => void;
  requestPreviewOpen: () => void;
  requestDetectiveCaseOpen: () => void;
  requestDailyGamesOpen: () => void;
  consumeOpenRequest: () => void;
  consumePreviewOpenRequest: () => void;
  consumeDetectiveCaseOpenRequest: () => void;
  consumeDailyGamesOpenRequest: () => void;
  markPopupShown: () => void;
  markDetectiveCasePlayed: (quizCase?: DealDetectiveQuizCase) => void;
  markSupermarketShowdownPlayed: (showdownCase: SupermarketShowdownCase) => void;
  markReviewed: (dealKeys?: string[], filter?: DealFilter) => void;
}

export type NewSpecialsDataContextValue = Pick<
  NewSpecialsContextValue,
  | "digest"
  | "detectiveCase"
  | "availableDetectiveCase"
  | "hasUnplayedDetectiveCase"
  | "canOpenDetectiveCase"
  | "showdownCase"
  | "canOpenSupermarketShowdown"
  | "canOpenDailyGames"
  | "dailyGamesPreparing"
  | "hasPendingDigest"
  | "popupEligible"
  | "popupShownThisSession"
  | "didYouKnowLaunchSeed"
  | "launchDecisionReady"
  | "popupSuppressedUntilHomeExit"
  | "openRequested"
  | "previewSummary"
  | "previewOpenRequested"
  | "detectiveCaseOpenRequested"
  | "dailyGamesOpenRequested"
>;

export type NewSpecialsActionsContextValue = Pick<
  NewSpecialsContextValue,
  | "requestOpen"
  | "requestPreviewOpen"
  | "requestDetectiveCaseOpen"
  | "requestDailyGamesOpen"
  | "consumeOpenRequest"
  | "consumePreviewOpenRequest"
  | "consumeDetectiveCaseOpenRequest"
  | "consumeDailyGamesOpenRequest"
  | "markPopupShown"
  | "markDetectiveCasePlayed"
  | "markSupermarketShowdownPlayed"
  | "markReviewed"
>;

interface StoredNewSpecialsState {
  scope: string | null;
  snapshot: NewSpecialsSnapshot | null;
  pending: NewSpecialsPending | null;
  popupState: NewSpecialsPopupState | null;
  detectiveCase: StoredDealDetectiveCase | null;
  detectiveCasePlayedPublicationKey: string | null;
  detectiveCasePlayedQuestionKind: DealDetectiveQuestionKind | null;
}

const NewSpecialsContext = createContext<NewSpecialsContextValue | null>(null);
const NewSpecialsDataContext = createContext<NewSpecialsDataContextValue | null>(null);
const NewSpecialsActionsContext = createContext<NewSpecialsActionsContextValue | null>(null);
const EMPTY_PREVIEW_SUMMARY: NewSpecialsSummary = {
  byStore: { woolworths: 0, newworld: 0, paknsave: 0, foursquare: 0 },
  realDeals: 0,
  dodgyDeals: 0,
  total: 0,
  newlyStarted: 0,
  priceDrops: 0,
  allDealKeys: [],
  realDealKeys: [],
  dodgyDealKeys: [],
  newlyStartedDealKeys: [],
  priceDropDealKeys: [],
};
function snapshotFingerprint(snapshot: NewSpecialsSnapshot): string {
  return JSON.stringify(snapshot.deals);
}

function filterReviewKeys(summary: NewSpecialsSummary, dealKeys?: string[], filter: DealFilter = "all"): string[] {
  const requested = dealKeys?.length ? new Set(dealKeys) : null;
  const eligible = filter === "real"
    ? summary.realDealKeys
    : filter === "dodgy"
      ? summary.dodgyDealKeys
      : summary.allDealKeys;
  return requested ? eligible.filter((key) => requested.has(key)) : eligible;
}

function baselineAfterReview(
  previousSnapshot: NewSpecialsSnapshot | null,
  currentSnapshot: NewSpecialsSnapshot,
  reviewedDealKeys: readonly string[],
): NewSpecialsSnapshot {
  const deals = { ...(previousSnapshot?.deals ?? {}) };
  for (const key of reviewedDealKeys) {
    const currentDeal = currentSnapshot.deals[key];
    if (currentDeal) deals[key] = currentDeal;
  }
  return { version: currentSnapshot.version, deals };
}

function alternateQuestionKind(kind: DealDetectiveQuestionKind): DealDetectiveQuestionKind {
  return kind === "real" ? "dodgy" : "real";
}

function dailyShowdownRotationIndex(gameDate: string, scope: string): number {
  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(gameDate);
  let scopeHash = 2_166_136_261;
  for (const character of scope) {
    scopeHash = Math.imul(scopeHash ^ character.charCodeAt(0), 16_777_619);
  }
  if (!dateParts) return scopeHash >>> 0;

  const [, year, month, day] = dateParts;
  const dayNumber = Math.floor(Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86_400_000);
  // Advance one winner slot each day for a stable account/device scope. This
  // keeps the correct retailer from feeling predictable across consecutive days.
  return dayNumber + (scopeHash >>> 0);
}

export function NewSpecialsProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { products, loadingProducts, catalogueLiveLoaded, cataloguePublicationKey, cataloguePublicationComplete } = useSearchCatalogue();
  const latestProductsRef = useRef(products);
  const { user, profile, loading: authLoading, isAnonymousSession, session } = useAuthStatus();
  const detectiveAccessToken = session?.access_token ?? null;
  const scope = authLoading ? null : getNewSpecialsStorageScope(user?.id, isAnonymousSession);
  const [stored, setStored] = useState<StoredNewSpecialsState>({ scope: null, snapshot: null, pending: null, popupState: null, detectiveCase: null, detectiveCasePlayedPublicationKey: null, detectiveCasePlayedQuestionKind: null });
  const [playedPairKeys, setPlayedPairKeys] = useState<string[]>([]);
  const [playedPairHistoryReady, setPlayedPairHistoryReady] = useState(false);
  const [dailyGameDate, setDailyGameDate] = useState(() => newZealandGameDate());
  const [dailyHistoryRetryCount, setDailyHistoryRetryCount] = useState(0);
  const [publishedQuizCasePool, setPublishedQuizCasePool] = useState<DealDetectiveQuizCasePool | null>(null);
  const [dailyCasePoolLoading, setDailyCasePoolLoading] = useState(true);
  const [casePoolRefreshCount, setCasePoolRefreshCount] = useState(0);
  const publishedQuizCasePoolRef = useRef<DealDetectiveQuizCasePool | null>(null);
  const [localDailyGameState, setLocalDailyGameState] = useState<{ scope: string | null; gameDate: string; gameTypes: DailyDetectiveGameType[] }>({ scope: null, gameDate: "", gameTypes: [] });
  const [serverDailyGameState, setServerDailyGameState] = useState<{ scope: string | null; gameDate: string; gameTypes: DailyDetectiveGameType[]; ready: boolean }>({ scope: null, gameDate: "", gameTypes: [], ready: false });
  const [now] = useState(() => Date.now());
  const [openRequested, setOpenRequested] = useState(false);
  const [previewOpenRequested, setPreviewOpenRequested] = useState(false);
  const [detectiveCaseOpenRequested, setDetectiveCaseOpenRequested] = useState(false);
  const [dailyGamesOpenRequested, setDailyGamesOpenRequested] = useState(false);
  const [lastProcessedPublicationKey, setLastProcessedPublicationKey] = useState<string | null>(null);
  const [sessionPopupState, setSessionPopupState] = useState<NewSpecialsPopupState | null>(null);
  const [popupSuppressedUntilHomeExit, setPopupSuppressedUntilHomeExit] = useState(false);
  const [popupShownSessionScope, setPopupShownSessionScope] = useState<string | null>(null);
  const [didYouKnowLaunchSeed, setDidYouKnowLaunchSeed] = useState<number | null>(null);
  const suppressionReachedHomeRef = useRef(false);
  const suppressionSawSignedOutScopeRef = useRef(false);
  const dailyGameTimingKeyRef = useRef(`dd:daily-game:available:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`);
  const dailyGameReadyMeasuredRef = useRef(false);

  useEffect(() => {
    if (typeof performance !== "undefined") performance.mark(`${dailyGameTimingKeyRef.current}:start`);
    const refreshGameDate = () => setDailyGameDate(newZealandGameDate());
    const intervalId = window.setInterval(refreshGameDate, 30_000);
    window.addEventListener("focus", refreshGameDate);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshGameDate);
    };
  }, []);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (casePoolRefreshCount === 0 && cataloguePublicationKey && publishedQuizCasePoolRef.current?.publicationKey === cataloguePublicationKey) {
      setDailyCasePoolLoading(false);
      return;
    }
    const controller = new AbortController();
    const timingKey = `dd:daily-game:case-pool:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
    if (typeof performance !== "undefined") performance.mark(`${timingKey}:start`);
    setDailyCasePoolLoading(true);
    void loadDealDetectiveQuizCasePool(cataloguePublicationKey, controller.signal)
      .then((pool) => {
        if (controller.signal.aborted) return;
        publishedQuizCasePoolRef.current = pool;
        setPublishedQuizCasePool(pool);
        if (typeof performance !== "undefined") {
          try {
            const endMark = `${timingKey}:ready`;
            performance.mark(endMark);
            performance.measure("dd:daily-game:case-pool-ready", `${timingKey}:start`, endMark);
            performance.clearMarks(`${timingKey}:start`);
            performance.clearMarks(endMark);
          } catch {
            // Timing is diagnostic only; game availability must not depend on it.
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPublishedQuizCasePool(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setDailyCasePoolLoading(false);
      });
    return () => controller.abort();
  }, [casePoolRefreshCount, cataloguePublicationKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    const refreshCasePool = () => setCasePoolRefreshCount((count) => count + 1);
    window.addEventListener(DAILY_GAME_CASE_POOL_REFRESH_EVENT, refreshCasePool);
    return () => window.removeEventListener(DAILY_GAME_CASE_POOL_REFRESH_EVENT, refreshCasePool);
  }, []);

  useEffect(() => {
    latestProductsRef.current = products;
  }, [products]);

  /* These effects hydrate and reconcile the localStorage-backed external
   * batch store. The state writes are the subscription bridge for that store,
   * rather than derived UI state that could be calculated during render. */
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const seedValue = new Uint32Array(1);
    try {
      if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
        window.crypto.getRandomValues(seedValue);
        setDidYouKnowLaunchSeed(seedValue[0]);
        return;
      }
    } catch {
      // Fall back to a lightweight runtime seed if crypto is unavailable.
    }
    setDidYouKnowLaunchSeed((Date.now() ^ Math.floor(Math.random() * 0x1_0000_0000)) >>> 0);
  }, []);

  useEffect(() => {
    if (!scope) return;
    setLastProcessedPublicationKey(null);
    setSessionPopupState(null);
    const hydratedPending = readNewSpecialsPending(scope);
    let hydratedPopupState = readNewSpecialsPopupState(scope);
    // Migrate the old per-batch flag conservatively. The old implementation
    // did not store the exact presentation time, so the batch detection time
    // is the safest timestamp to retain for the migrated presentation state.
    if (!hydratedPopupState && hydratedPending?.popupPresented) {
      hydratedPopupState = createNewSpecialsPopupState(hydratedPending.summary, null, hydratedPending.detectedAt);
      writeNewSpecialsPopupState(hydratedPopupState, scope);
    }
    const hydratedPlayedState = readStoredDealDetectivePlayedState(scope);
    const hydratedDailyState = readDailyGameState(scope);
    const hydratedPairKeys = readStoredDealDetectivePairKeys(scope);
    let hydratedDetectiveCase = readStoredDealDetectiveCase(scope);
    // Older stored cases predate the shopper-facing case number. Assign one
    // once during hydration so the next profile replay continues the sequence.
    if (hydratedDetectiveCase && !hydratedDetectiveCase.quizCase.caseNumber) {
      hydratedDetectiveCase = {
        ...hydratedDetectiveCase,
        quizCase: {
          ...hydratedDetectiveCase.quizCase,
          caseNumber: nextDealDetectiveCaseNumber(scope),
        },
      };
      writeStoredDealDetectiveCase(hydratedDetectiveCase, scope);
    }
    setStored({
      scope,
      snapshot: readNewSpecialsSnapshot(scope),
      pending: hydratedPending,
      popupState: hydratedPopupState,
      detectiveCase: hydratedDetectiveCase,
      detectiveCasePlayedPublicationKey: hydratedPlayedState?.publicationKey ?? null,
      detectiveCasePlayedQuestionKind: hydratedPlayedState?.questionKind ?? null,
    });
    setPlayedPairKeys(hydratedPairKeys);
    setLocalDailyGameState({ scope, gameDate: hydratedDailyState.gameDate, gameTypes: hydratedDailyState.completedGameTypes });
    setServerDailyGameState({ scope, gameDate: dailyGameDate, gameTypes: [], ready: isAnonymousSession || !detectiveAccessToken });
    setPlayedPairHistoryReady(isAnonymousSession);
    setOpenRequested(false);
    setPreviewOpenRequested(false);
    setDetectiveCaseOpenRequested(false);
    setDailyGamesOpenRequested(false);
  }, [dailyGameDate, detectiveAccessToken, isAnonymousSession, scope]);

  const storageReady = scope !== null && stored.scope === scope;
  const launchDecisionReady = catalogueLiveLoaded && storageReady && (
    !cataloguePublicationComplete
    || !cataloguePublicationKey
    || products.length === 0
    || lastProcessedPublicationKey === cataloguePublicationKey
  );

  useEffect(() => {
    // Account history is independent of localStorage hydration. Start the
    // request as soon as auth provides a scope/token so the history lookup can
    // overlap local case recovery and catalogue rendering.
    if (!scope) return;
    if (isAnonymousSession || !detectiveAccessToken) {
      setPlayedPairHistoryReady(true);
      setServerDailyGameState({ scope, gameDate: dailyGameDate, gameTypes: [], ready: true });
      return;
    }
    const controller = new AbortController();
    setPlayedPairHistoryReady(false);
    setServerDailyGameState((current) => ({ ...current, scope, gameDate: dailyGameDate, ready: false }));
    const retryTimer = { id: 0 };
    const scheduleRetry = () => {
      const delay = Math.min(15_000 * (2 ** Math.min(dailyHistoryRetryCount, 4)), 5 * 60_000);
      retryTimer.id = window.setTimeout(() => setDailyHistoryRetryCount((count) => count + 1), delay);
    };
    loadDealDetectiveHistory(detectiveAccessToken, controller.signal)
      .then((history) => {
        setPlayedPairKeys((currentPairKeys) => {
          const mergedPairKeys = [...new Set([...currentPairKeys, ...history.pairKeys])];
          writeStoredDealDetectivePairKeys(mergedPairKeys, scope);
          return mergedPairKeys;
        });
        setServerDailyGameState({
          scope,
          gameDate: history.gameDate ?? dailyGameDate,
          gameTypes: history.completedGameTypes,
          ready: history.dailyGamesReady,
        });
        setPlayedPairHistoryReady(true);
        if (!history.dailyGamesReady) {
          scheduleRetry();
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Keep account games hidden until the server can confirm today's turns.
        // Showing a local fallback here could offer a game already used on
        // another device, so retry quietly instead.
        setPlayedPairHistoryReady(true);
        setServerDailyGameState({ scope, gameDate: dailyGameDate, gameTypes: [], ready: false });
        scheduleRetry();
      });
    return () => {
      controller.abort();
      if (retryTimer.id) window.clearTimeout(retryTimer.id);
    };
  }, [dailyGameDate, dailyHistoryRetryCount, detectiveAccessToken, isAnonymousSession, scope]);

  useEffect(() => {
    const suppressPopup = () => {
      suppressionReachedHomeRef.current = false;
      suppressionSawSignedOutScopeRef.current = false;
      setPopupSuppressedUntilHomeExit(true);
    };
    window.addEventListener(NEW_SPECIALS_POPUP_SUPPRESS_EVENT, suppressPopup);
    return () => window.removeEventListener(NEW_SPECIALS_POPUP_SUPPRESS_EVENT, suppressPopup);
  }, []);

  useEffect(() => {
    let leftApp = false;
    const resetVisitOnReturn = () => {
      if (document.visibilityState === "hidden") leftApp = true;
      else if (leftApp) {
        leftApp = false;
        // An iOS WebView can survive many app opens. A popup from an earlier
        // visit must not suppress the Home summary for the rest of its life.
        setPopupShownSessionScope(null);
      }
    };
    document.addEventListener("visibilitychange", resetVisitOnReturn);
    return () => document.removeEventListener("visibilitychange", resetVisitOnReturn);
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    let leftApp = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void App.addListener("appStateChange", ({ isActive }) => {
      if (!isActive) leftApp = true;
      else if (leftApp) {
        leftApp = false;
        setPopupShownSessionScope(null);
        setPopupSuppressedUntilHomeExit(false);
      }
    }).then((listener) => {
      if (cancelled) void listener.remove();
      else handle = listener;
    });
    return () => {
      cancelled = true;
      void handle?.remove();
    };
  }, []);

  useEffect(() => {
    if (!popupSuppressedUntilHomeExit) return;
    if (pathname === "/") {
      suppressionReachedHomeRef.current = true;
      return;
    }
    if (suppressionReachedHomeRef.current) {
      suppressionReachedHomeRef.current = false;
      setPopupSuppressedUntilHomeExit(false);
    }
  }, [pathname, popupSuppressedUntilHomeExit]);

  useEffect(() => {
    if (!popupSuppressedUntilHomeExit || !scope) return;
    if (scope === "device") suppressionSawSignedOutScopeRef.current = true;
    else if (suppressionSawSignedOutScopeRef.current) {
      // A new sign-in on Home is a new account context, not the logout
      // transition that requested suppression.
      suppressionSawSignedOutScopeRef.current = false;
      setPopupSuppressedUntilHomeExit(false);
    }
  }, [popupSuppressedUntilHomeExit, scope]);

  useEffect(() => {
    if (!popupSuppressedUntilHomeExit) return;
    let wasBackgrounded = false;
    const releaseOnNextForeground = () => {
      if (document.visibilityState === "hidden") wasBackgrounded = true;
      else if (wasBackgrounded) setPopupSuppressedUntilHomeExit(false);
    };
    document.addEventListener("visibilitychange", releaseOnNextForeground);
    return () => document.removeEventListener("visibilitychange", releaseOnNextForeground);
  }, [popupSuppressedUntilHomeExit]);

  const previousSnapshot = storageReady ? stored.snapshot : null;
  const pending = storageReady ? stored.pending : null;
  const persistedPopupState = storageReady ? stored.popupState : null;
  const activePending = pending && isNewSpecialsPendingActive(pending) ? pending : null;
  const popupState = sessionPopupState && (
    !persistedPopupState
    || (sessionPopupState.lastShownAt ?? -1) >= (persistedPopupState.lastShownAt ?? -1)
  ) ? sessionPopupState : persistedPopupState;
  const detectedSummary = useMemo(
    () => {
      if (!previousSnapshot) return null;
      // Once a publication has been reconciled, later local expiry/detail
      // updates cannot create another batch for that same publication. Avoid
      // rescanning the full catalogue until the publication marker advances.
      if (
        cataloguePublicationComplete
        && cataloguePublicationKey
        && lastProcessedPublicationKey === cataloguePublicationKey
      ) return null;
      return summarizeNewSpecials(products, previousSnapshot);
    },
    [cataloguePublicationComplete, cataloguePublicationKey, lastProcessedPublicationKey, previousSnapshot, products],
  );
  // The preview is opened only after an explicit profile-menu tap. Keep a
  // stable empty value during background catalogue refreshes and build the
  // real summary at that tap instead of scanning the full catalogue globally
  // on every refresh.
  const [previewSummary, setPreviewSummary] = useState<NewSpecialsSummary>(EMPTY_PREVIEW_SUMMARY);
  // Only expose a summary once its persisted batch exists. This prevents the
  // launch popup from racing the storage write on a cold load.
  const digest = activePending?.summary ?? null;
  const pendingDigest = activePending?.summary ?? null;
  const storedDetectiveCase = storageReady && stored.detectiveCase && (now === 0 || stored.detectiveCase.expiresAt > now)
    ? stored.detectiveCase
    : null;
  const detectiveCasePlayedPublicationKey = storageReady ? stored.detectiveCasePlayedPublicationKey : null;
  const detectiveCasePlayedQuestionKind = storageReady ? stored.detectiveCasePlayedQuestionKind : null;
  const detectiveCase = storedDetectiveCase?.quizCase ?? null;
  const shouldBuildCurrentQuizCase = !storedDetectiveCase
    || !cataloguePublicationKey
    || storedDetectiveCase.publicationKey !== cataloguePublicationKey;
  // The profile-menu game can use the current catalogue when there is no
  // unread new-specials batch. This keeps the game discoverable for returning
  // users without making the automatic new-deals popup reappear.
  const buildCurrentQuizCase = useCallback((rotationIndex = 0) => {
    const summaries = [
      detectedSummary?.total ? detectedSummary : activePending?.summary,
    ].filter((summary): summary is NonNullable<typeof summary> => Boolean(summary));
    for (const summary of summaries) {
      const quizCase = buildDealDetectiveQuizCase(products, summary, profile?.preferred_categories ?? [], rotationIndex, playedPairKeys);
      if (quizCase) return quizCase;
    }
    if (!shouldBuildCurrentQuizCase) return null;
    return buildCurrentDealDetectiveQuizCase(
      products,
      profile?.preferred_categories ?? [],
      rotationIndex,
      playedPairKeys,
    );
  }, [activePending, detectedSummary, playedPairKeys, products, profile?.preferred_categories, shouldBuildCurrentQuizCase]);
  const currentQuizCase = useMemo(
    // Use the locally cached pair history immediately, then rebuild when the
    // account history arrives. This lets challenge validation run in parallel
    // with the history request; new, on-demand cases remain gated until the
    // full history is ready below.
    () => (shouldBuildCurrentQuizCase && storageReady && products.length > 0 ? buildCurrentQuizCase() : null),
    [buildCurrentQuizCase, products.length, shouldBuildCurrentQuizCase, storageReady],
  );
  const currentFastCasePool = !publishedQuizCasePool
    ? null
    : !cataloguePublicationKey || publishedQuizCasePool.publicationKey === cataloguePublicationKey
      ? publishedQuizCasePool
      : Number.isFinite(Number(publishedQuizCasePool.publicationKey))
        && Number.isFinite(Number(cataloguePublicationKey))
        && Number(publishedQuizCasePool.publicationKey) >= Number(cataloguePublicationKey)
        ? publishedQuizCasePool
        : null;
  const fastQuizCase = useMemo(() => {
    if (!currentFastCasePool?.cases.length) return null;
    const unplayedCases = currentFastCasePool.cases.filter((quizCase) => (
      !playedPairKeys.includes(dealDetectivePairKey(quizCase.left.dealKey, quizCase.right.dealKey))
    ));
    const preferredCategories = profile?.preferred_categories ?? [];
    const preferredCase = preferredCategories.length
      ? unplayedCases.find((quizCase) => quizCase.category && preferredCategories.includes(quizCase.category))
      : null;
    const selectedCase = preferredCase ?? unplayedCases[0] ?? null;
    if (!selectedCase) return null;
    const previousQuestionKind = storedDetectiveCase?.quizCase.questionKind ?? detectiveCasePlayedQuestionKind;
    return {
      ...selectedCase,
      caseNumber: storedDetectiveCase?.publicationKey === currentFastCasePool.publicationKey
        ? storedDetectiveCase.quizCase.caseNumber
        : 1,
      questionKind: previousQuestionKind ? alternateQuestionKind(previousQuestionKind) : "real",
    };
  }, [currentFastCasePool, detectiveCasePlayedQuestionKind, playedPairKeys, profile?.preferred_categories, storedDetectiveCase]);
  const localDailyGameStateReady = Boolean(
    storageReady
    && localDailyGameState.scope === scope
    && localDailyGameState.gameDate === dailyGameDate
  );
  const dailyGameValidationReady = Boolean(
    localDailyGameStateReady
    && (!user || isAnonymousSession || detectiveAccessToken)
  );
  const accountGameHistoryReady = Boolean(
    !user
    || isAnonymousSession
    || (
      detectiveAccessToken
      && serverDailyGameState.scope === scope
      && serverDailyGameState.gameDate === dailyGameDate
      && serverDailyGameState.ready
    )
  );
  const completedDailyGameTypes = useMemo(() => new Set([
    ...(localDailyGameState.scope === scope && localDailyGameState.gameDate === dailyGameDate ? localDailyGameState.gameTypes : []),
    ...(serverDailyGameState.scope === scope && serverDailyGameState.gameDate === dailyGameDate ? serverDailyGameState.gameTypes : []),
  ]), [dailyGameDate, localDailyGameState, scope, serverDailyGameState]);
  const showdownCase = useMemo(() => {
    if (
      !storageReady
      || !localDailyGameStateReady
      || completedDailyGameTypes.has("supermarket-showdown")
      || products.length === 0
    ) return null;
    return buildSupermarketShowdownCase(products, dailyShowdownRotationIndex(dailyGameDate, scope ?? "device"), playedPairKeys);
  }, [completedDailyGameTypes, dailyGameDate, localDailyGameStateReady, playedPairKeys, products, scope, storageReady]);

  useEffect(() => {
    if (!scope || !storageReady || loadingProducts || products.length === 0 || !cataloguePublicationKey || !cataloguePublicationComplete) return;
    if (lastProcessedPublicationKey === cataloguePublicationKey) return;

    // Snapshot creation is only needed when reconciling a new publication.
    // Local expiry/detail updates keep the same publication key and should not
    // rescan every product just to discover that no new batch exists.
    const currentSnapshot = createNewSpecialsSnapshot(products);

    // The old unread batch has expired, but its full snapshot is still the
    // last point from which genuinely new specials can be identified.
    if (pending && !isNewSpecialsPendingActive(pending)) {
      const next = reconcileExpiredNewSpecialsPending(products, pending);
      const wroteSnapshot = writeNewSpecialsSnapshot(next.baseline, scope);
      const wrotePending = wroteSnapshot && (next.pending
        ? writeNewSpecialsPending(next.pending, scope)
        : clearNewSpecialsPending(scope));
      if (wroteSnapshot && wrotePending) {
        setLastProcessedPublicationKey(cataloguePublicationKey);
        setStored((current) => ({ ...current, scope, snapshot: next.baseline, pending: next.pending, popupState: persistedPopupState }));
      }
      return;
    }

    if (!previousSnapshot) {
      const wroteSnapshot = writeNewSpecialsSnapshot(currentSnapshot, scope);
      const clearedPending = wroteSnapshot && clearNewSpecialsPending(scope);
      if (wroteSnapshot && clearedPending) {
        setLastProcessedPublicationKey(cataloguePublicationKey);
        setStored((current) => ({ ...current, scope, snapshot: currentSnapshot, pending: null, popupState: persistedPopupState }));
      }
      return;
    }

    if (!detectedSummary || detectedSummary.total === 0) {
      const snapshotChanged = snapshotFingerprint(previousSnapshot) !== snapshotFingerprint(currentSnapshot);
      if (!snapshotChanged && !pending) {
        setLastProcessedPublicationKey(cataloguePublicationKey);
        return;
      }
      const wroteSnapshot = writeNewSpecialsSnapshot(currentSnapshot, scope);
      const clearedPending = wroteSnapshot && clearNewSpecialsPending(scope);
      if (wroteSnapshot && clearedPending) {
        setLastProcessedPublicationKey(cataloguePublicationKey);
        setStored((current) => ({ ...current, scope, snapshot: currentSnapshot, pending: null, popupState: persistedPopupState }));
      }
      return;
    }

    // Keep the last shown (or first detected) snapshot as the expiry cutoff.
    // Advancing it on every publication would erase changes the user missed.
    const nextPending = pending
      ? { ...pending, summary: detectedSummary }
      : createNewSpecialsPending(detectedSummary, currentSnapshot);
    const pendingUnchanged = pending
      && getNewSpecialsSummaryFingerprint(pending.summary) === getNewSpecialsSummaryFingerprint(detectedSummary);
    if (pendingUnchanged) {
      setLastProcessedPublicationKey(cataloguePublicationKey);
      return;
    }

    if (writeNewSpecialsPending(nextPending, scope)) {
      setLastProcessedPublicationKey(cataloguePublicationKey);
      setStored((current) => ({ ...current, scope, snapshot: previousSnapshot, pending: nextPending, popupState: persistedPopupState }));
    }
  }, [cataloguePublicationComplete, cataloguePublicationKey, detectedSummary, lastProcessedPublicationKey, loadingProducts, pending, persistedPopupState, previousSnapshot, products, scope, storageReady]);

  // The detective case is intentionally separate from the unread-deals batch.
  // Reviewing or dismissing the batch must not make an unanswered case
  // disappear, while a genuinely newer publication must replace the old case.
  useEffect(() => {
    if (!scope || !storageReady || !cataloguePublicationKey || !cataloguePublicationComplete || !playedPairHistoryReady) return;
    const hasNewPublication = Boolean(detectedSummary?.total);
    const canReplayForTest = isAnonymousSession && !storedDetectiveCase;
    if (detectiveCasePlayedPublicationKey === cataloguePublicationKey && !canReplayForTest) {
      if (storedDetectiveCase) {
        clearStoredDealDetectiveCase(scope);
        setStored((current) => ({ ...current, detectiveCase: null }));
      }
      return;
    }
    if (hasNewPublication && storedDetectiveCase?.publicationKey !== cataloguePublicationKey && !currentQuizCase) {
      clearStoredDealDetectiveCase(scope);
      setStored((current) => ({ ...current, detectiveCase: null }));
      return;
    }
    if (!currentQuizCase) return;
    if (!hasNewPublication && storedDetectiveCase) return;
    if (storedDetectiveCase?.publicationKey === cataloguePublicationKey) return;

    const previousQuestionKind = storedDetectiveCase?.quizCase.questionKind ?? detectiveCasePlayedQuestionKind;
    const questionKind = previousQuestionKind ? alternateQuestionKind(previousQuestionKind) : "real";

    const nextCaseNumber = nextDealDetectiveCaseNumber(scope);
    const nextQuizCase = buildCurrentQuizCase(nextCaseNumber - 1);
    if (!nextQuizCase) return;
    const nextCase = createStoredDealDetectiveCase(
      cataloguePublicationKey,
      nextQuizCase,
      hasNewPublication
        ? Date.now() + NEW_SPECIALS_PENDING_TTL_MS
        : activePending?.expiresAt ?? Date.now() + NEW_SPECIALS_PENDING_TTL_MS,
      questionKind,
      nextCaseNumber,
    );
    if (writeStoredDealDetectiveCase(nextCase, scope)) {
      clearStoredDealDetectivePlayedState(scope);
      setStored((current) => ({ ...current, detectiveCase: nextCase, detectiveCasePlayedPublicationKey: null, detectiveCasePlayedQuestionKind: null }));
    }
  }, [activePending, buildCurrentQuizCase, cataloguePublicationComplete, cataloguePublicationKey, currentQuizCase, detectedSummary, detectiveCasePlayedPublicationKey, detectiveCasePlayedQuestionKind, isAnonymousSession, playedPairHistoryReady, scope, storageReady, storedDetectiveCase]);

  useEffect(() => {
    if (!scope || !storageReady || !stored.detectiveCase) return;
    const remainingMs = stored.detectiveCase.expiresAt - Date.now();
    if (remainingMs <= 0) {
      clearStoredDealDetectiveCase(scope);
      setStored((current) => ({ ...current, detectiveCase: null }));
      return;
    }
    const expiryTimer = window.setTimeout(() => {
      clearStoredDealDetectiveCase(scope);
      setStored((current) => ({ ...current, detectiveCase: null }));
    }, remainingMs);
    return () => window.clearTimeout(expiryTimer);
  }, [scope, storageReady, stored.detectiveCase]);

  // Retire an untouched batch while the app remains open too. Relaunches are
  // covered by the reconciliation effect above; this timer keeps the badge
  // honest without requiring another catalogue request.
  useEffect(() => {
    if (!scope || !storageReady || !pending || !isNewSpecialsPendingActive(pending)) return;
    const expiryTimer = window.setTimeout(() => {
      const latestPending = readNewSpecialsPending(scope);
      if (!latestPending || latestPending.batchId !== pending.batchId || isNewSpecialsPendingActive(latestPending)) return;
      const next = reconcileExpiredNewSpecialsPending(latestProductsRef.current, latestPending);
      const wroteSnapshot = writeNewSpecialsSnapshot(next.baseline, scope);
      const wrotePending = wroteSnapshot && (next.pending
        ? writeNewSpecialsPending(next.pending, scope)
        : clearNewSpecialsPending(scope));
      if (wroteSnapshot && wrotePending) setStored((current) => ({ ...current, scope, snapshot: next.baseline, pending: next.pending, popupState: persistedPopupState }));
    }, Math.max(0, pending.expiresAt - Date.now()));
    return () => window.clearTimeout(expiryTimer);
  }, [pending, persistedPopupState, scope, storageReady]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const popupEligible = Boolean(
    activePending
    && canShowNewSpecialsPopup(activePending.summary, popupState, cataloguePublicationKey),
  );
  const popupShownThisSession = Boolean(scope && popupShownSessionScope === scope);

  const requestOpen = useCallback(() => {
    if (!popupSuppressedUntilHomeExit && pendingDigest?.total && popupEligible) setOpenRequested(true);
  }, [pendingDigest, popupEligible, popupSuppressedUntilHomeExit]);

  const requestPreviewOpen = useCallback(() => {
    if (!storageReady || loadingProducts) return;

    setPreviewSummary(createNewSpecialsPreviewSummary(products));

    // The test preview should include the game card even when the normal
    // publication-driven reconciliation has not persisted a case yet.
    if (!detectiveCase && currentQuizCase && playedPairHistoryReady && scope) {
      const nextCaseNumber = nextDealDetectiveCaseNumber(scope);
      const nextQuizCase = buildCurrentQuizCase(nextCaseNumber - 1) ?? currentQuizCase;
      const nextCase = createStoredDealDetectiveCase(
        cataloguePublicationKey ?? "anonymous-test-case",
        nextQuizCase,
        Date.now() + NEW_SPECIALS_PENDING_TTL_MS,
        detectiveCasePlayedQuestionKind ? alternateQuestionKind(detectiveCasePlayedQuestionKind) : "real",
        nextCaseNumber,
      );
      if (writeStoredDealDetectiveCase(nextCase, scope)) {
        clearStoredDealDetectivePlayedState(scope);
        setStored((current) => ({ ...current, detectiveCase: nextCase, detectiveCasePlayedPublicationKey: null, detectiveCasePlayedQuestionKind: null }));
      }
    }

    setPreviewOpenRequested(true);
  }, [buildCurrentQuizCase, cataloguePublicationKey, currentQuizCase, detectiveCase, detectiveCasePlayedQuestionKind, loadingProducts, playedPairHistoryReady, products, scope, storageReady]);

  // A valid case can be recovered from the current catalogue even when an
  // earlier render missed the localStorage write. Do not recreate a case that
  // this account has already answered for the current publication.
  const canCreateDetectiveCaseOnDemand = Boolean((currentQuizCase || fastQuizCase) && storageReady && accountGameHistoryReady && playedPairHistoryReady);
  const detectiveCasePlayedForCurrentPublication = Boolean(
    (detectiveCase || fastQuizCase)
    && (currentFastCasePool?.publicationKey ?? cataloguePublicationKey)
    && detectiveCasePlayedPublicationKey === (currentFastCasePool?.publicationKey ?? cataloguePublicationKey)
  );
  const activePublicationKey = currentFastCasePool?.publicationKey ?? cataloguePublicationKey;
  const storedCaseMatchesPublication = Boolean(detectiveCase && (
    !activePublicationKey || storedDetectiveCase?.publicationKey === activePublicationKey
  ));
  const candidateCase = detectiveCasePlayedForCurrentPublication
    ? fastQuizCase ?? currentQuizCase
    : storedCaseMatchesPublication
      ? detectiveCase ?? fastQuizCase ?? currentQuizCase
      : fastQuizCase ?? currentQuizCase;
  // Start verifying as soon as local state and a candidate are ready. The
  // challenge endpoint checks today's server completion itself, so waiting
  // for the full pair-history response here would serialize two network trips.
  const detectiveQuery = dailyGameValidationReady && !completedDailyGameTypes.has("deal-detective") && candidateCase
    ? dealDetectiveQuizQuery(candidateCase)
    : null;
  const showdownQuery = dailyGameValidationReady && !completedDailyGameTypes.has("supermarket-showdown") && showdownCase
    ? new URLSearchParams({ leftDealKey: showdownCase.leftDealKey, rightDealKey: showdownCase.rightDealKey, gameType: "supermarket-showdown" }).toString()
    : null;
  const availabilityScope = JSON.stringify([scope, dailyGameDate, cataloguePublicationKey]);
  const gameAccessToken = isAnonymousSession ? null : detectiveAccessToken;
  const detectiveAvailability = useDailyGameAvailability(detectiveQuery,
    candidateCase?.left.kind === (candidateCase?.questionKind ?? "real") ? "left" : "right", availabilityScope, gameAccessToken);
  const showdownAvailability = useDailyGameAvailability(showdownQuery, showdownCase?.correctSide ?? "left", availabilityScope, gameAccessToken);
  const canOpenDetectiveCase = Boolean(
    detectiveAvailability.ready
    && dailyGameValidationReady
    && !completedDailyGameTypes.has("deal-detective")
    && (storedCaseMatchesPublication || canCreateDetectiveCaseOnDemand),
  );
  const canOpenSupermarketShowdown = Boolean(
    showdownAvailability.ready
    && dailyGameValidationReady
    && accountGameHistoryReady
    && playedPairHistoryReady
    && !completedDailyGameTypes.has("supermarket-showdown")
    && showdownCase,
  );
  const canOpenDailyGames = canOpenDetectiveCase || canOpenSupermarketShowdown;
  useEffect(() => {
    if (!canOpenDailyGames || dailyGameReadyMeasuredRef.current || typeof performance === "undefined") return;
    try {
      const endMark = `${dailyGameTimingKeyRef.current}:ready`;
      performance.mark(endMark);
      performance.measure("dd:daily-game:fully-available", `${dailyGameTimingKeyRef.current}:start`, endMark);
      performance.clearMarks(`${dailyGameTimingKeyRef.current}:start`);
      performance.clearMarks(endMark);
      dailyGameReadyMeasuredRef.current = true;
    } catch {
      // Timing is diagnostic only; game availability must not depend on it.
    }
  }, [canOpenDailyGames]);
  const hasLocallyUnplayedDailyGame = !completedDailyGameTypes.has("deal-detective")
    || !completedDailyGameTypes.has("supermarket-showdown");
  const dailyGamesPreparing = Boolean(
    !canOpenDailyGames
    && (
      (hasLocallyUnplayedDailyGame && (loadingProducts || !storageReady || !localDailyGameStateReady))
      || (dailyCasePoolLoading && !candidateCase && !completedDailyGameTypes.has("deal-detective"))
      || (candidateCase
        && !completedDailyGameTypes.has("deal-detective")
        && (detectiveAvailability.loading
          || !dailyGameValidationReady
          || (!detectiveCase && (!accountGameHistoryReady || !playedPairHistoryReady))))
      || (showdownCase
        && !completedDailyGameTypes.has("supermarket-showdown")
        && (showdownAvailability.loading
          || !dailyGameValidationReady
          || !accountGameHistoryReady
          || !playedPairHistoryReady))
    )
  );
  const availableDetectiveCase = canOpenDetectiveCase ? candidateCase : null;

  const markDailyGamePlayed = useCallback((gameType: DailyDetectiveGameType) => {
    if (!scope || !storageReady) return;
    const completedDate = newZealandGameDate();
    const nextLocalState = writeDailyGamePlayed(gameType, scope, completedDate);
    setLocalDailyGameState({ scope, gameDate: completedDate, gameTypes: nextLocalState.completedGameTypes });
    setServerDailyGameState((current) => ({
      scope,
      gameDate: completedDate,
      gameTypes: [...new Set([...(current.scope === scope && current.gameDate === completedDate ? current.gameTypes : []), gameType])],
      ready: current.scope === scope && current.gameDate === completedDate ? current.ready : isAnonymousSession,
    }));
  }, [isAnonymousSession, scope, storageReady]);

  const requestDailyGamesOpen = useCallback(() => {
    if (canOpenDailyGames) setDailyGamesOpenRequested(true);
  }, [canOpenDailyGames]);

  const requestDetectiveCaseOpen = useCallback(() => {
    if (!canOpenDetectiveCase) return;
    if (storedCaseMatchesPublication && detectiveCase) {
      setDetectiveCaseOpenRequested(true);
      return;
    }
    const quizCaseToPersist = candidateCase ?? currentQuizCase;
    if (!quizCaseToPersist || !playedPairHistoryReady || !scope || !storageReady || completedDailyGameTypes.has("deal-detective")) return;

    // The normal reconciliation effect persists a case as soon as the
    // catalogue marker is ready. This on-demand path covers a cold profile
    // menu tap before that marker has arrived, and recovers cases from older
    // builds that left no case in localStorage.
    const nextCaseNumber = nextDealDetectiveCaseNumber(scope);
    const nextQuizCase = { ...quizCaseToPersist, caseNumber: nextCaseNumber };
    if (!nextQuizCase) return;
    const nextCase = createStoredDealDetectiveCase(
      currentFastCasePool?.publicationKey ?? cataloguePublicationKey ?? "anonymous-test-case",
      nextQuizCase,
      Date.now() + NEW_SPECIALS_PENDING_TTL_MS,
      nextQuizCase.questionKind ?? "real",
      nextCaseNumber,
    );
    if (!writeStoredDealDetectiveCase(nextCase, scope)) return;
    clearStoredDealDetectivePlayedState(scope);
    setStored((current) => ({ ...current, detectiveCase: nextCase, detectiveCasePlayedPublicationKey: null, detectiveCasePlayedQuestionKind: null }));
    setDetectiveCaseOpenRequested(true);
  }, [canOpenDetectiveCase, cataloguePublicationKey, candidateCase, completedDailyGameTypes, currentFastCasePool, currentQuizCase, detectiveCase, playedPairHistoryReady, scope, storageReady, storedCaseMatchesPublication]);

  const consumeOpenRequest = useCallback(() => {
    setOpenRequested(false);
  }, []);

  const consumePreviewOpenRequest = useCallback(() => {
    setPreviewOpenRequested(false);
  }, []);

  const consumeDetectiveCaseOpenRequest = useCallback(() => {
    setDetectiveCaseOpenRequested(false);
  }, []);

  const consumeDailyGamesOpenRequest = useCallback(() => {
    setDailyGamesOpenRequested(false);
  }, []);

  const markDetectiveCasePlayed = useCallback((playedQuizCase?: DealDetectiveQuizCase) => {
    if (!scope || !storageReady) return;
    const quizCaseToRecord = storedDetectiveCase?.quizCase ?? playedQuizCase;
    if (!quizCaseToRecord) return;
    const playedPublicationKey = storedDetectiveCase?.publicationKey ?? publishedQuizCasePool?.publicationKey ?? cataloguePublicationKey ?? "anonymous-test-case";
    const playedQuestionKind = quizCaseToRecord.questionKind ?? "real";
    const playedPairKey = dealDetectivePairKeyForCase(quizCaseToRecord);
    const nextPlayedPairKeys = [...new Set([...playedPairKeys, playedPairKey])];
    writeStoredDealDetectivePairKeys(nextPlayedPairKeys, scope);
    setPlayedPairKeys(nextPlayedPairKeys);
    writeStoredDealDetectivePlayedState(playedPublicationKey, playedQuestionKind, scope);
    markDailyGamePlayed("deal-detective");
    clearStoredDealDetectiveCase(scope);
    setStored((current) => ({ ...current, detectiveCase: null, detectiveCasePlayedPublicationKey: playedPublicationKey, detectiveCasePlayedQuestionKind: playedQuestionKind }));
    setDetectiveCaseOpenRequested(false);
  }, [cataloguePublicationKey, markDailyGamePlayed, playedPairKeys, publishedQuizCasePool, scope, storageReady, storedDetectiveCase]);

  const markSupermarketShowdownPlayed = useCallback((caseResult: SupermarketShowdownCase) => {
    if (!scope || !storageReady) return;
    const pairKey = dealDetectivePairKey(caseResult.leftDealKey, caseResult.rightDealKey);
    const nextPlayedPairKeys = [...new Set([...playedPairKeys, pairKey])];
    writeStoredDealDetectivePairKeys(nextPlayedPairKeys, scope);
    setPlayedPairKeys(nextPlayedPairKeys);
    markDailyGamePlayed("supermarket-showdown");
  }, [markDailyGamePlayed, playedPairKeys, scope, storageReady]);

  const markPopupShown = useCallback(() => {
    if (!scope || !storageReady || !activePending) return;
    if (
      popupShownSessionScope === scope
      && popupState?.lastShownPublicationKey === cataloguePublicationKey
      && popupState.lastShownFingerprint === getNewSpecialsSummaryFingerprint(activePending.summary)
    ) return;
    setPopupShownSessionScope(scope);
    // Once these specials have been shown, only changes after this catalogue
    // snapshot should survive the unread batch's expiry.
    const nextPending = {
      ...activePending,
      popupPresented: true,
      snapshot: createNewSpecialsSnapshot(products),
    };
    const nextPopupState = createNewSpecialsPopupState(activePending.summary, cataloguePublicationKey);
    const wrotePending = writeNewSpecialsPending(nextPending, scope);
    const wrotePopupState = writeNewSpecialsPopupState(nextPopupState, scope);
    // Keep a session-only fallback when storage is unavailable. This does not
    // claim the presentation state was persisted, but it prevents repeated
    // interruption during the current session.
    setSessionPopupState(nextPopupState);
    setStored((current) => ({
      ...current,
      scope,
      snapshot: previousSnapshot,
      pending: wrotePending ? nextPending : activePending,
      popupState: wrotePopupState ? nextPopupState : persistedPopupState,
    }));
    setOpenRequested(false);
  }, [activePending, cataloguePublicationKey, persistedPopupState, popupShownSessionScope, popupState, previousSnapshot, products, scope, storageReady]);

  const markReviewed = useCallback((dealKeys?: string[], filter: DealFilter = "all") => {
    if (!scope || !storageReady || !activePending) return;
    const reviewedKeys = filterReviewKeys(activePending.summary, dealKeys, filter);
    if (reviewedKeys.length === 0) return;
    const remainingSummary = removeReviewedNewSpecials(activePending.summary, reviewedKeys);
    if (!remainingSummary) {
      const snapshotToKeep = createNewSpecialsSnapshot(products);
      const wroteSnapshot = writeNewSpecialsSnapshot(snapshotToKeep, scope);
      const clearedPending = wroteSnapshot && clearNewSpecialsPending(scope);
      if (wroteSnapshot && clearedPending) {
        setStored((current) => ({ ...current, scope, snapshot: snapshotToKeep, pending: null, popupState: persistedPopupState }));
      }
      setOpenRequested(false);
      return;
    }

    const currentSnapshot = createNewSpecialsSnapshot(products);
    const nextBaseline = baselineAfterReview(previousSnapshot, currentSnapshot, reviewedKeys);
    const nextPending = {
      ...activePending,
      summary: remainingSummary,
      popupPresented: true,
      snapshot: baselineAfterReview(activePending.snapshot, currentSnapshot, reviewedKeys),
    };
    const nextPopupState: NewSpecialsPopupState = popupState
      ? { ...popupState, lastShownFingerprint: getNewSpecialsSummaryFingerprint(remainingSummary) }
      : {
          version: NEW_SPECIALS_POPUP_STATE_VERSION,
          lastShownAt: null,
          lastShownFingerprint: getNewSpecialsSummaryFingerprint(remainingSummary),
          lastShownPublicationKey: cataloguePublicationKey,
        };
    const wroteBaseline = writeNewSpecialsSnapshot(nextBaseline, scope);
    const wrotePending = wroteBaseline && writeNewSpecialsPending(nextPending, scope);
    if (wrotePending) {
      const wrotePopupState = writeNewSpecialsPopupState(nextPopupState, scope);
      setSessionPopupState(nextPopupState);
      setStored((current) => ({
        ...current,
        scope,
        snapshot: nextBaseline,
        pending: nextPending,
        popupState: wrotePopupState ? nextPopupState : persistedPopupState,
      }));
    }
    setOpenRequested(false);
  }, [activePending, cataloguePublicationKey, persistedPopupState, popupState, previousSnapshot, products, scope, storageReady]);

  const value = useMemo<NewSpecialsContextValue>(
    () => ({
      digest,
      detectiveCase,
      availableDetectiveCase,
      hasUnplayedDetectiveCase: canOpenDetectiveCase,
      canOpenDetectiveCase,
      showdownCase,
      canOpenSupermarketShowdown,
      canOpenDailyGames,
      dailyGamesPreparing,
      hasPendingDigest: Boolean(pendingDigest?.total),
      popupEligible,
      popupShownThisSession,
      didYouKnowLaunchSeed,
      launchDecisionReady,
      popupSuppressedUntilHomeExit,
      openRequested,
      previewSummary,
      previewOpenRequested,
      detectiveCaseOpenRequested,
      dailyGamesOpenRequested,
      requestOpen,
      requestPreviewOpen,
      requestDetectiveCaseOpen,
      requestDailyGamesOpen,
      consumeOpenRequest,
      consumePreviewOpenRequest,
      consumeDetectiveCaseOpenRequest,
      consumeDailyGamesOpenRequest,
      markPopupShown,
      markReviewed,
      markDetectiveCasePlayed,
      markSupermarketShowdownPlayed,
    }),
    [availableDetectiveCase, canOpenDailyGames, canOpenDetectiveCase, canOpenSupermarketShowdown, consumeDailyGamesOpenRequest, consumeDetectiveCaseOpenRequest, consumeOpenRequest, consumePreviewOpenRequest, detectiveCase, detectiveCaseOpenRequested, dailyGamesOpenRequested, dailyGamesPreparing, digest, didYouKnowLaunchSeed, launchDecisionReady, markDetectiveCasePlayed, markPopupShown, markReviewed, markSupermarketShowdownPlayed, openRequested, pendingDigest, popupEligible, popupShownThisSession, popupSuppressedUntilHomeExit, previewOpenRequested, previewSummary, requestDailyGamesOpen, requestDetectiveCaseOpen, requestOpen, requestPreviewOpen, showdownCase],
  );

  const dataValue = useMemo<NewSpecialsDataContextValue>(
    () => ({
      digest,
      detectiveCase,
      availableDetectiveCase,
      hasUnplayedDetectiveCase: canOpenDetectiveCase,
      canOpenDetectiveCase,
      showdownCase,
      canOpenSupermarketShowdown,
      canOpenDailyGames,
      dailyGamesPreparing,
      hasPendingDigest: Boolean(pendingDigest?.total),
      popupEligible,
      popupShownThisSession,
      didYouKnowLaunchSeed,
      launchDecisionReady,
      popupSuppressedUntilHomeExit,
      openRequested,
      previewSummary,
      previewOpenRequested,
      detectiveCaseOpenRequested,
      dailyGamesOpenRequested,
    }),
    [availableDetectiveCase, canOpenDailyGames, canOpenDetectiveCase, canOpenSupermarketShowdown, dailyGamesOpenRequested, dailyGamesPreparing, detectiveCase, detectiveCaseOpenRequested, digest, didYouKnowLaunchSeed, launchDecisionReady, openRequested, pendingDigest, popupEligible, popupShownThisSession, popupSuppressedUntilHomeExit, previewOpenRequested, previewSummary, showdownCase],
  );

  const actionsValue = useMemo<NewSpecialsActionsContextValue>(
    () => ({
      requestOpen,
      requestPreviewOpen,
      requestDetectiveCaseOpen,
      requestDailyGamesOpen,
      consumeOpenRequest,
      consumePreviewOpenRequest,
      consumeDetectiveCaseOpenRequest,
      consumeDailyGamesOpenRequest,
      markPopupShown,
      markDetectiveCasePlayed,
      markSupermarketShowdownPlayed,
      markReviewed,
    }),
    [consumeDailyGamesOpenRequest, consumeDetectiveCaseOpenRequest, consumeOpenRequest, consumePreviewOpenRequest, markDetectiveCasePlayed, markPopupShown, markReviewed, markSupermarketShowdownPlayed, requestDailyGamesOpen, requestDetectiveCaseOpen, requestOpen, requestPreviewOpen],
  );

  return (
    <NewSpecialsContext.Provider value={value}>
      <NewSpecialsDataContext.Provider value={dataValue}>
        <NewSpecialsActionsContext.Provider value={actionsValue}>
          {children}
        </NewSpecialsActionsContext.Provider>
      </NewSpecialsDataContext.Provider>
    </NewSpecialsContext.Provider>
  );
}

export function useNewSpecials(): NewSpecialsContextValue {
  const context = useContext(NewSpecialsContext);
  if (!context) throw new Error("useNewSpecials must be used inside NewSpecialsProvider");
  return context;
}

export function useNewSpecialsData(): NewSpecialsDataContextValue {
  const context = useContext(NewSpecialsDataContext);
  if (!context) throw new Error("useNewSpecialsData must be used inside NewSpecialsProvider");
  return context;
}

export function useNewSpecialsActions(): NewSpecialsActionsContextValue {
  const context = useContext(NewSpecialsActionsContext);
  if (!context) throw new Error("useNewSpecialsActions must be used inside NewSpecialsProvider");
  return context;
}
