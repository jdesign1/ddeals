import { groupCategory, normalizeStoreKey, type CurrentDeal, type ProductCard } from "@dodgey-deals/shared";
import type { NewSpecialsSummary } from "@/lib/new-specials";
import { newZealandGameDate } from "@/lib/daily-game-date";
import type { DealDetectiveQuizChallenge } from "./daily-game-challenge.ts";

export const DEAL_DETECTIVE_QUIZ_VERSION = 1;
export const DEAL_DETECTIVE_CASE_STORAGE_VERSION = 1;

const DEAL_DETECTIVE_CASE_STORAGE_PREFIX = "dd-deal-detective-case-v1:";
const DEAL_DETECTIVE_PLAYED_STORAGE_PREFIX = "dd-deal-detective-played-v1:";
const DEAL_DETECTIVE_CASE_NUMBER_STORAGE_PREFIX = "dd-deal-detective-case-number-v1:";
const DEAL_DETECTIVE_PAIR_HISTORY_STORAGE_PREFIX = "dd-deal-detective-pairs-v1:";
const DAILY_GAME_STATE_STORAGE_PREFIX = "dd-daily-games-v1:";

export type DealDetectiveQuizSide = "left" | "right";
export type DealDetectiveQuizKind = "real" | "dodgy";
export type DealDetectiveQuestionKind = "real" | "dodgy";
export type DailyDetectiveGameType = "deal-detective" | "supermarket-showdown";

export interface SupermarketShowdownCase {
  product: ProductCard;
  choices: CurrentDeal[];
  correctDealKey: string;
  leftDeal: CurrentDeal;
  rightDeal: CurrentDeal;
  leftDealKey: string;
  rightDealKey: string;
  correctSide: DealDetectiveQuizSide;
}

export interface DealDetectiveQuizCandidate {
  side: DealDetectiveQuizSide;
  dealKey: string;
  kind: DealDetectiveQuizKind;
  category: string;
  product: ProductCard;
  deal: CurrentDeal;
}

export interface DealDetectiveQuizCase {
  category: string | null;
  /** A shopper-facing sequence number for the current detective case. */
  caseNumber?: number;
  /** Which verdict the current case asks the shopper to identify. */
  questionKind?: DealDetectiveQuestionKind;
  left: DealDetectiveQuizCandidate;
  right: DealDetectiveQuizCandidate;
}

export interface DealDetectiveQuizCasePool {
  publicationKey: string;
  cases: DealDetectiveQuizCase[];
}

export interface StoredDealDetectiveCase {
  version: number;
  /** The catalogue publication that produced this case. Newer publications replace it. */
  publicationKey: string;
  /** Keep abandoned cases from becoming a permanent profile-menu item. */
  expiresAt: number;
  quizCase: DealDetectiveQuizCase;
}

export interface StoredDealDetectivePlayedState {
  version: number;
  publicationKey: string;
  questionKind: DealDetectiveQuestionKind;
}

export interface StoredDailyGameState {
  gameDate: string;
  completedGameTypes: DailyDetectiveGameType[];
}

export interface DealDetectiveQuizResult {
  already_recorded: boolean;
  correct: boolean;
  points_awarded: number;
  quiz_correct: number;
  quiz_attempts: number;
  detective_rank?: string;
}

export class DailyGameRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DailyGameRequestError";
    this.status = status;
  }
}

export type { DealDetectiveQuizChallenge } from "./daily-game-challenge.ts";

function scopedCaseStorageKey(scope: string): string {
  return `${DEAL_DETECTIVE_CASE_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function scopedPlayedStorageKey(scope: string): string {
  return `${DEAL_DETECTIVE_PLAYED_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function scopedCaseNumberStorageKey(scope: string): string {
  return `${DEAL_DETECTIVE_CASE_NUMBER_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function scopedDailyGameStateKey(scope: string): string {
  return `${DAILY_GAME_STATE_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

export function readDailyGameState(scope = "device"): StoredDailyGameState {
  const today = newZealandGameDate();
  if (typeof window === "undefined") return { gameDate: today, completedGameTypes: [] };
  try {
    const raw = window.localStorage.getItem(scopedDailyGameStateKey(scope));
    if (!raw) return { gameDate: today, completedGameTypes: [] };
    const parsed = JSON.parse(raw) as Partial<StoredDailyGameState>;
    if (parsed.gameDate !== today || !Array.isArray(parsed.completedGameTypes)) {
      return { gameDate: today, completedGameTypes: [] };
    }
    return {
      gameDate: today,
      completedGameTypes: [...new Set(parsed.completedGameTypes.filter((value): value is DailyDetectiveGameType => (
        value === "deal-detective" || value === "supermarket-showdown"
      )))],
    };
  } catch {
    return { gameDate: today, completedGameTypes: [] };
  }
}

export function writeDailyGamePlayed(
  gameType: DailyDetectiveGameType,
  scope = "device",
  gameDate = newZealandGameDate(),
): StoredDailyGameState {
  const current = readDailyGameState(scope);
  const completedGameTypes = current.gameDate === gameDate
    ? [...new Set([...current.completedGameTypes, gameType])]
    : [gameType];
  const next = { gameDate, completedGameTypes };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(scopedDailyGameStateKey(scope), JSON.stringify(next));
    } catch {
      // The current session still tracks completion when local storage is unavailable.
    }
  }
  return next;
}

function isQuizCandidate(value: unknown): value is DealDetectiveQuizCandidate {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DealDetectiveQuizCandidate>;
  return (
    (candidate.side === "left" || candidate.side === "right")
    && (candidate.kind === "real" || candidate.kind === "dodgy")
    && typeof candidate.dealKey === "string"
    && typeof candidate.category === "string"
    && Boolean(candidate.product && typeof candidate.product === "object")
    && Boolean(candidate.deal && typeof candidate.deal === "object")
  );
}

function isDealDetectiveQuizCase(value: unknown): value is DealDetectiveQuizCase {
  if (!value || typeof value !== "object") return false;
  const quizCase = value as Partial<DealDetectiveQuizCase>;
  return (
    (quizCase.category === null || typeof quizCase.category === "string")
    && (quizCase.caseNumber === undefined || (Number.isSafeInteger(quizCase.caseNumber) && quizCase.caseNumber > 0))
    && (quizCase.questionKind === undefined || quizCase.questionKind === "real" || quizCase.questionKind === "dodgy")
    && isQuizCandidate(quizCase.left)
    && isQuizCandidate(quizCase.right)
  );
}

export async function loadDealDetectiveQuizCasePool(
  publicationKey: string | null,
  signal?: AbortSignal,
): Promise<DealDetectiveQuizCasePool> {
  let currentPublicationKey = publicationKey;
  // Start the cheap version marker while the pool endpoint builds or fetches
  // today's cases. The pool endpoint also checks its publication and recovers
  // from a stale key; comparing both responses below preserves that guard.
  const versionPromise = (async () => {
    try {
      const response = await fetch("/api/catalogue/version.json", { cache: "no-store", signal });
      if (!response.ok) return null;
      const version = await response.json().catch(() => null) as { sourceUpdatedAt?: unknown } | null;
      return typeof version?.sourceUpdatedAt === "number" && Number.isFinite(version.sourceUpdatedAt)
        ? version.sourceUpdatedAt
        : null;
    } catch {
      // The versioned case endpoint can still recover when this lightweight
      // marker request is unavailable; the current catalogue key is fallback.
      return null;
    }
  })();

  const load = async (requestedKey: string | null): Promise<{
    publicationKey?: unknown;
    cases?: unknown;
    error?: unknown;
  } | null> => {
    const params = new URLSearchParams();
    if (requestedKey) params.set("publication", requestedKey);
    const query = params.toString();
    const response = await fetch(`/api/deal-detective/cases.json${query ? `?${query}` : ""}`, {
      // The API's publication-keyed response is CDN cached. Bypass the
      // browser cache so a stale local publication marker can recover cleanly.
      cache: "no-store",
      signal,
    });
    const payload = await response.json().catch(() => null) as {
      publicationKey?: unknown;
      cases?: unknown;
      error?: unknown;
    } | null;
    if (response.status === 409 && typeof payload?.publicationKey === "string" && requestedKey !== payload.publicationKey) {
      return load(payload.publicationKey);
    }
    if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Today’s game is unavailable.");
    return payload;
  };
  let payload = await load(currentPublicationKey) as {
    publicationKey?: unknown;
    cases?: unknown;
  } | null;
  const latestSourceUpdatedAt = await versionPromise;
  if (latestSourceUpdatedAt !== null) {
    const latestKey = String(latestSourceUpdatedAt);
    const currentMarker = Number(currentPublicationKey);
    currentPublicationKey = !currentPublicationKey || !Number.isFinite(currentMarker) || latestSourceUpdatedAt >= currentMarker
      ? latestKey
      : currentPublicationKey;
    const loadedMarker = Number(payload?.publicationKey);
    const requestedMarker = Number(currentPublicationKey);
    if (
      typeof payload?.publicationKey === "string"
      && payload.publicationKey !== currentPublicationKey
      && (!Number.isFinite(loadedMarker) || !Number.isFinite(requestedMarker) || loadedMarker < requestedMarker)
    ) {
      payload = await load(currentPublicationKey) as typeof payload;
    }
  }
  if (
    !payload
    || typeof payload.publicationKey !== "string"
    || !Array.isArray(payload.cases)
    || !payload.cases.every(isDealDetectiveQuizCase)
  ) throw new Error("We couldn’t load today’s game.");
  return { publicationKey: payload.publicationKey, cases: payload.cases };
}

export function createStoredDealDetectiveCase(
  publicationKey: string,
  quizCase: DealDetectiveQuizCase,
  expiresAt: number,
  questionKind: DealDetectiveQuestionKind = quizCase.questionKind ?? "real",
  caseNumber = quizCase.caseNumber ?? 1,
): StoredDealDetectiveCase {
  return {
    version: DEAL_DETECTIVE_CASE_STORAGE_VERSION,
    publicationKey,
    expiresAt,
    quizCase: { ...quizCase, caseNumber, questionKind },
  };
}

export function nextDealDetectiveCaseNumber(scope = "device"): number {
  if (typeof window === "undefined") return 1;
  try {
    const storedValue = Number(window.localStorage.getItem(scopedCaseNumberStorageKey(scope)));
    const nextValue = Number.isSafeInteger(storedValue) && storedValue > 0 ? storedValue + 1 : 1;
    window.localStorage.setItem(scopedCaseNumberStorageKey(scope), String(nextValue));
    return nextValue;
  } catch {
    return 1;
  }
}

export function readStoredDealDetectiveCase(scope = "device", now = Date.now()): StoredDealDetectiveCase | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(scopedCaseStorageKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDealDetectiveCase>;
    if (
      parsed.version !== DEAL_DETECTIVE_CASE_STORAGE_VERSION
      || typeof parsed.publicationKey !== "string"
      || typeof parsed.expiresAt !== "number"
      || parsed.expiresAt <= now
      || !isDealDetectiveQuizCase(parsed.quizCase)
    ) return null;
    return {
      version: DEAL_DETECTIVE_CASE_STORAGE_VERSION,
      publicationKey: parsed.publicationKey,
      expiresAt: parsed.expiresAt,
      quizCase: parsed.quizCase,
    };
  } catch {
    return null;
  }
}

export function writeStoredDealDetectiveCase(
  storedCase: StoredDealDetectiveCase,
  scope = "device",
): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(scopedCaseStorageKey(scope), JSON.stringify(storedCase));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredDealDetectiveCase(scope = "device"): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(scopedCaseStorageKey(scope));
    return true;
  } catch {
    return false;
  }
}

export function readStoredDealDetectivePlayedState(scope = "device"): StoredDealDetectivePlayedState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(scopedPlayedStorageKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDealDetectivePlayedState>;
    if (parsed.version !== DEAL_DETECTIVE_CASE_STORAGE_VERSION || typeof parsed.publicationKey !== "string") return null;
    return {
      version: DEAL_DETECTIVE_CASE_STORAGE_VERSION,
      publicationKey: parsed.publicationKey,
      questionKind: parsed.questionKind === "dodgy" ? "dodgy" : "real",
    };
  } catch {
    return null;
  }
}

export function writeStoredDealDetectivePlayedState(
  publicationKey: string,
  questionKind: DealDetectiveQuestionKind,
  scope = "device",
): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(
      scopedPlayedStorageKey(scope),
      JSON.stringify({ version: DEAL_DETECTIVE_CASE_STORAGE_VERSION, publicationKey, questionKind }),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearStoredDealDetectivePlayedState(scope = "device"): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(scopedPlayedStorageKey(scope));
    return true;
  } catch {
    return false;
  }
}

export function dealDetectivePairKey(leftDealKey: string, rightDealKey: string): string {
  return [leftDealKey, rightDealKey].sort((left, right) => left.localeCompare(right)).join("|");
}

export function dealDetectiveDealKey(productId: string, store: string): string {
  return `${productId}::${normalizeStoreKey(store)}`;
}

export function dealDetectiveQuizQuery(quizCase: DealDetectiveQuizCase): string {
  const params = new URLSearchParams({
    leftDealKey: quizCase.left.dealKey,
    rightDealKey: quizCase.right.dealKey,
    questionKind: quizCase.questionKind ?? "real",
  });
  const sourceIds = [quizCase.left.deal, quizCase.right.deal];
  for (const [index, deal] of sourceIds.entries()) {
    const side = index === 0 ? "left" : "right";
    if (deal.sourceProductId) params.set(`${side}SourceProductId`, deal.sourceProductId);
    if (deal.sourceStoreId) params.set(`${side}SourceStoreId`, deal.sourceStoreId);
  }
  return params.toString();
}

export function supermarketShowdownQuizQuery(showdownCase: SupermarketShowdownCase): string {
  const params = new URLSearchParams({
    leftDealKey: showdownCase.leftDealKey,
    rightDealKey: showdownCase.rightDealKey,
    gameType: "supermarket-showdown",
  });
  for (const [side, deal] of [["left", showdownCase.leftDeal], ["right", showdownCase.rightDeal]] as const) {
    if (deal.sourceProductId && deal.sourceStoreId) {
      params.set(`${side}SourceProductId`, deal.sourceProductId);
      params.set(`${side}SourceStoreId`, deal.sourceStoreId);
    }
  }
  return params.toString();
}

export function buildSupermarketShowdownCase(
  products: readonly ProductCard[],
  rotationIndex = 0,
  excludedPairKeys: readonly string[] = [],
): SupermarketShowdownCase | null {
  const excludedPairs = new Set(excludedPairKeys);
  const pairsByCheapestStore = new Map<string, SupermarketShowdownCase[]>();
  const eligibleStores = new Set(["newworld", "paknsave", "woolworths", "woolworthsnz"]);

  for (const product of products) {
    const currentDealsByStore = new Map<string, CurrentDeal>();
    for (const deal of product.currentDeals) {
      if (!deal.isOnSpecial || !Number.isFinite(deal.price) || deal.price <= 0) continue;
      const storeKey = normalizeStoreKey(deal.store);
      if (!eligibleStores.has(storeKey)) continue;
      if (!storeKey || currentDealsByStore.has(storeKey)) continue;
      currentDealsByStore.set(storeKey, deal);
    }

    const deals = [...currentDealsByStore.values()];
    if (deals.length < 2) continue;
    const dealsByPrice = [...deals].sort((left, right) => left.price - right.price || (
      normalizeStoreKey(left.store).localeCompare(normalizeStoreKey(right.store))
    ));
    const [cheapestDeal, runnerUpDeal] = dealsByPrice;
    if (Math.abs(cheapestDeal.price - runnerUpDeal.price) < 0.005) continue;

    const leftDealKey = dealDetectiveDealKey(product.id, cheapestDeal.store);
    const rightDealKey = dealDetectiveDealKey(product.id, runnerUpDeal.store);
    if (excludedPairs.has(dealDetectivePairKey(leftDealKey, rightDealKey))) continue;
    const showdownCase: SupermarketShowdownCase = {
      product,
      choices: dealsByPrice,
      correctDealKey: leftDealKey,
      leftDeal: cheapestDeal,
      rightDeal: runnerUpDeal,
      leftDealKey,
      rightDealKey,
      correctSide: "left",
    };
    const storePairs = pairsByCheapestStore.get(normalizeStoreKey(cheapestDeal.store)) ?? [];
    storePairs.push(showdownCase);
    pairsByCheapestStore.set(normalizeStoreKey(cheapestDeal.store), storePairs);
  }

  const safeRotationIndex = Number.isSafeInteger(rotationIndex) && rotationIndex >= 0 ? rotationIndex : 0;
  const winnerStoreKeys = [...pairsByCheapestStore.keys()].sort((left, right) => left.localeCompare(right));
  // If all remaining cases have the same winning retailer, the answer stops
  // being a real guess. Leave Showdown unavailable until there is variety.
  if (winnerStoreKeys.length < 2) return null;

  // Balance the winning retailer instead of sampling the raw pool, which is
  // heavily weighted toward Pak'nSave. With today's catalogue a uniform pool
  // would make Pak'nSave the answer about four times out of five.
  const selectedWinnerKey = winnerStoreKeys[safeRotationIndex % winnerStoreKeys.length];
  const winnerPairs = pairsByCheapestStore.get(selectedWinnerKey) ?? [];
  winnerPairs.sort((left, right) => dealDetectivePairKey(left.leftDealKey, left.rightDealKey).localeCompare(
    dealDetectivePairKey(right.leftDealKey, right.rightDealKey),
  ));
  const threeStoreCases = winnerPairs.filter((showdownCase) => showdownCase.choices.length >= 3);
  const matchupPool = threeStoreCases.length > 0 ? threeStoreCases : winnerPairs;
  const selectedCase = matchupPool[Math.floor(safeRotationIndex / winnerStoreKeys.length) % matchupPool.length];
  if (!selectedCase) return null;

  const choiceOffset = safeRotationIndex % selectedCase.choices.length;
  const rotatedChoices = [
    ...selectedCase.choices.slice(choiceOffset),
    ...selectedCase.choices.slice(0, choiceOffset),
  ];
  return {
    ...selectedCase,
    choices: Math.floor(safeRotationIndex / selectedCase.choices.length) % 2 === 0
      ? rotatedChoices
      : rotatedChoices.reverse(),
  };
}

export function dealDetectivePairKeyForCase(quizCase: DealDetectiveQuizCase): string {
  return dealDetectivePairKey(quizCase.left.dealKey, quizCase.right.dealKey);
}

function scopedPairHistoryStorageKey(scope: string): string {
  return `${DEAL_DETECTIVE_PAIR_HISTORY_STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

export function readStoredDealDetectivePairKeys(scope = "device"): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(scopedPairHistoryStorageKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((value): value is string => typeof value === "string" && value.length > 0))];
  } catch {
    return [];
  }
}

export function writeStoredDealDetectivePairKeys(pairKeys: readonly string[], scope = "device"): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(scopedPairHistoryStorageKey(scope), JSON.stringify([...new Set(pairKeys)]));
    return true;
  } catch {
    return false;
  }
}

export interface DealDetectiveHistory {
  pairKeys: string[];
  completedGameTypes: DailyDetectiveGameType[];
  gameDate: string | null;
  dailyGamesReady: boolean;
}

export async function loadDealDetectiveHistory(
  accessToken: string,
  signal?: AbortSignal,
): Promise<DealDetectiveHistory> {
  const response = await fetch("/api/deal-detective/history", {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal,
  });
  const payload = await response.json().catch(() => null) as { pair_keys?: unknown; completed_game_types?: unknown; game_date?: unknown; daily_games_ready?: unknown; error?: string } | null;
  if (!response.ok) throw new Error(payload?.error ?? "Deal Detective history is unavailable.");
  return {
    pairKeys: Array.isArray(payload?.pair_keys)
      ? [...new Set(payload.pair_keys.filter((value): value is string => typeof value === "string" && value.length > 0))]
      : [],
    completedGameTypes: Array.isArray(payload?.completed_game_types)
      ? [...new Set(payload.completed_game_types.filter((value): value is DailyDetectiveGameType => (
        value === "deal-detective" || value === "supermarket-showdown"
      )))]
      : [],
    gameDate: typeof payload?.game_date === "string" ? payload.game_date : null,
    dailyGamesReady: payload?.daily_games_ready === true,
  };
}

export async function issueDealDetectiveChallenge(
  quizCase: DealDetectiveQuizCase,
  accessToken: string | null = null,
  signal?: AbortSignal,
): Promise<DealDetectiveQuizChallenge> {
  const response = await fetch(`/api/deal-detective/quiz?${dealDetectiveQuizQuery(quizCase)}`, {
    cache: "no-store",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    signal,
  });
  const payload = await response.json().catch(() => null) as Partial<DealDetectiveQuizChallenge> & { error?: string; correct_side?: DealDetectiveQuizSide } | null;
  if (!response.ok) throw new DailyGameRequestError(payload?.error ?? "That case is no longer available.", response.status);
  if (typeof payload?.challenge_token !== "string" || payload.challenge_token.length < 20 || typeof payload.expires_at !== "number") {
    throw new Error("We couldn't confirm that case. Please try again.");
  }
  const expectedSide = quizCase.left.kind === (quizCase.questionKind ?? "real") ? "left" : "right";
  if (payload.correct_side !== expectedSide) throw new Error("This game has updated. Please reopen it.");
  return { challenge_token: payload.challenge_token, expires_at: payload.expires_at };
}

export async function issueSupermarketShowdownChallenge(
  showdownCase: SupermarketShowdownCase,
  accessToken: string | null = null,
  signal?: AbortSignal,
): Promise<DealDetectiveQuizChallenge> {
  const query = supermarketShowdownQuizQuery(showdownCase);
  const response = await fetch(`/api/deal-detective/quiz?${query}`, {
    cache: "no-store",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    signal,
  });
  const payload = await response.json().catch(() => null) as Partial<DealDetectiveQuizChallenge> & { error?: string; correct_side?: DealDetectiveQuizSide } | null;
  if (!response.ok) throw new DailyGameRequestError(payload?.error ?? "That supermarket comparison is no longer available.", response.status);
  if (typeof payload?.challenge_token !== "string" || payload.challenge_token.length < 20 || typeof payload.expires_at !== "number") {
    throw new Error("We couldn’t confirm that comparison. Please try again.");
  }
  if (payload.correct_side !== showdownCase.correctSide) throw new Error("This game has updated. Please reopen it.");
  return { challenge_token: payload.challenge_token, expires_at: payload.expires_at };
}

export async function submitDealDetectiveQuiz(
  quizCase: DealDetectiveQuizCase,
  selectedSide: DealDetectiveQuizSide,
  accessToken: string,
  challengeToken: string,
  signal?: AbortSignal,
): Promise<DealDetectiveQuizResult> {
  const response = await fetch("/api/deal-detective/quiz", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      leftDealKey: quizCase.left.dealKey,
      rightDealKey: quizCase.right.dealKey,
      selectedSide,
      challengeToken,
    }),
    signal,
  });
  const payload = await response.json().catch(() => null) as Partial<DealDetectiveQuizResult> & { error?: string } | null;
  if (!response.ok) throw new DailyGameRequestError(payload?.error ?? "We couldn't save your Deal Detective score right now.", response.status);
  if (
    typeof payload?.correct !== "boolean"
    || typeof payload.points_awarded !== "number"
    || typeof payload.quiz_correct !== "number"
    || typeof payload.quiz_attempts !== "number"
  ) throw new Error("We couldn't confirm your Deal Detective score.");
  return {
    already_recorded: payload.already_recorded === true,
    correct: payload.correct,
    points_awarded: payload.points_awarded,
    quiz_correct: payload.quiz_correct,
    quiz_attempts: payload.quiz_attempts,
    ...(typeof payload.detective_rank === "string" ? { detective_rank: payload.detective_rank } : {}),
  };
}

export async function submitSupermarketShowdown(
  showdownCase: SupermarketShowdownCase,
  selectedSide: DealDetectiveQuizSide,
  accessToken: string,
  challengeToken: string,
  signal?: AbortSignal,
): Promise<DealDetectiveQuizResult> {
  const response = await fetch("/api/deal-detective/quiz", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      gameType: "supermarket-showdown",
      leftDealKey: showdownCase.leftDealKey,
      rightDealKey: showdownCase.rightDealKey,
      selectedSide,
      challengeToken,
    }),
    signal,
  });
  const payload = await response.json().catch(() => null) as Partial<DealDetectiveQuizResult> & { error?: string } | null;
  if (!response.ok) throw new DailyGameRequestError(payload?.error ?? "We couldn’t save your Showdown score right now.", response.status);
  if (
    typeof payload?.correct !== "boolean"
    || typeof payload.points_awarded !== "number"
    || typeof payload.quiz_correct !== "number"
    || typeof payload.quiz_attempts !== "number"
  ) throw new Error("We couldn’t confirm your Showdown result.");
  return {
    already_recorded: payload.already_recorded === true,
    correct: payload.correct,
    points_awarded: payload.points_awarded,
    quiz_correct: payload.quiz_correct,
    quiz_attempts: payload.quiz_attempts,
    ...(typeof payload.detective_rank === "string" ? { detective_rank: payload.detective_rank } : {}),
  };
}

function dealKeyFor(product: ProductCard, deal: CurrentDeal): string {
  return `${product.id}::${normalizeStoreKey(deal.store)}`;
}

type DealDetectiveDealMatches = Partial<Record<DealDetectiveQuizKind, CurrentDeal>>;
type DealDetectiveDealIndex = ReadonlyMap<string, ReadonlyMap<string, DealDetectiveDealMatches>>;

function indexProductDeals(
  product: ProductCard,
  realDealKeys?: string[],
  dodgyDealKeys?: string[],
): Map<string, DealDetectiveDealMatches> {
  const dealsByStore = new Map<string, DealDetectiveDealMatches>();
  for (const deal of product.currentDeals) {
    if (!deal.isOnSpecial) continue;

    if (realDealKeys && deal.dealType === "Real Deal") realDealKeys.push(dealKeyFor(product, deal));
    if (dodgyDealKeys && deal.dealType === "Dodgy Deal") dodgyDealKeys.push(dealKeyFor(product, deal));

    const storeKey = normalizeStoreKey(deal.store);
    const matches = dealsByStore.get(storeKey) ?? {};
    if (deal.dealType === "Real Deal") {
      if (!matches.real) matches.real = deal;
    } else if (deal.dealType === "Dodgy Deal" && !matches.dodgy) {
      matches.dodgy = deal;
    }
    dealsByStore.set(storeKey, matches);
  }
  return dealsByStore;
}

function candidateForKey(
  productsById: ReadonlyMap<string, ProductCard>,
  dealsByProductAndStore: DealDetectiveDealIndex,
  dealKey: string,
  kind: DealDetectiveQuizKind,
): Omit<DealDetectiveQuizCandidate, "side"> | null {
  const separatorIndex = dealKey.lastIndexOf("::");
  if (separatorIndex <= 0) return null;
  const productId = dealKey.slice(0, separatorIndex);
  const storeKey = dealKey.slice(separatorIndex + 2);
  const product = productsById.get(productId);
  if (!product) return null;
  const deal = dealsByProductAndStore.get(productId)?.get(storeKey)?.[kind];
  if (!deal) return null;
  return {
    dealKey: dealKeyFor(product, deal),
    kind,
    category: groupCategory(product.category, product.name),
    product,
    deal,
  };
}

function sortedCandidates(
  productsById: ReadonlyMap<string, ProductCard>,
  dealsByProductAndStore: DealDetectiveDealIndex,
  dealKeys: readonly string[],
  kind: DealDetectiveQuizKind,
): Array<Omit<DealDetectiveQuizCandidate, "side">> {
  return dealKeys
    .map((dealKey) => candidateForKey(productsById, dealsByProductAndStore, dealKey, kind))
    .filter((candidate): candidate is Omit<DealDetectiveQuizCandidate, "side"> => candidate !== null)
    .sort((left, right) => left.dealKey.localeCompare(right.dealKey));
}

type DealDetectiveCandidate = Omit<DealDetectiveQuizCandidate, "side">;

function indexCandidatesByCategory(
  candidates: readonly DealDetectiveCandidate[],
): Map<string, DealDetectiveCandidate[]> {
  const indexed = new Map<string, DealDetectiveCandidate[]>();
  for (const candidate of candidates) {
    const categoryCandidates = indexed.get(candidate.category) ?? [];
    categoryCandidates.push(candidate);
    indexed.set(candidate.category, categoryCandidates);
  }
  return indexed;
}

function visitPairsInCategory(
  realCandidatesByCategory: ReadonlyMap<string, readonly DealDetectiveCandidate[]>,
  dodgyCandidatesByCategory: ReadonlyMap<string, readonly DealDetectiveCandidate[]>,
  category: string,
  visit: (real: DealDetectiveCandidate, dodgy: DealDetectiveCandidate) => boolean | void,
): boolean {
  const realCandidatesInCategory = realCandidatesByCategory.get(category) ?? [];
  const dodgyCandidatesInCategory = dodgyCandidatesByCategory.get(category) ?? [];
  for (const real of realCandidatesInCategory) {
    for (const dodgy of dodgyCandidatesInCategory) {
      if (dodgy.product.id === real.product.id) continue;
      if (visit(real, dodgy) === true) return true;
    }
  }
  return false;
}

function visitDealDetectivePairs(
  realCandidates: readonly DealDetectiveCandidate[],
  dodgyCandidates: readonly DealDetectiveCandidate[],
  preferredCategories: readonly string[],
  visit: (real: DealDetectiveCandidate, dodgy: DealDetectiveCandidate) => boolean | void,
): void {
  const categories = preferredCategories.filter((category, index, values) => values.indexOf(category) === index);
  const realCandidatesByCategory = indexCandidatesByCategory(realCandidates);
  const dodgyCandidatesByCategory = indexCandidatesByCategory(dodgyCandidates);
  let hasPreferredPair = false;

  // First establish whether the preferred categories have any pair at all.
  // This preserves the old rule that a valid preferred category suppresses
  // cross-category fallback, even when every preferred pair was already played.
  for (const category of categories) {
    if (visitPairsInCategory(realCandidatesByCategory, dodgyCandidatesByCategory, category, () => {
      hasPreferredPair = true;
      return true;
    })) break;
  }

  if (hasPreferredPair) {
    for (const category of categories) {
      if (visitPairsInCategory(realCandidatesByCategory, dodgyCandidatesByCategory, category, visit)) return;
    }
    return;
  }

  // Preserve the original safety fallback: when no preferred category has a
  // same-category pair, any valid cross-category pair is still usable. Visit
  // pairs in place so a 6,000 x 15 pool never allocates 90,000 objects.
  for (const real of realCandidates) {
    for (const dodgy of dodgyCandidates) {
      if (dodgy.product.id === real.product.id) continue;
      if (visit(real, dodgy) === true) return;
    }
  }
}

function findAvailablePairAtIndex(
  realCandidates: readonly DealDetectiveCandidate[],
  dodgyCandidates: readonly DealDetectiveCandidate[],
  preferredCategories: readonly string[],
  excludedPairs: ReadonlySet<string>,
  targetIndex: number,
): { real: DealDetectiveCandidate; dodgy: DealDetectiveCandidate } | null {
  let currentIndex = 0;
  let selectedPair: { real: DealDetectiveCandidate; dodgy: DealDetectiveCandidate } | null = null;
  visitDealDetectivePairs(realCandidates, dodgyCandidates, preferredCategories, (real, dodgy) => {
    if (excludedPairs.has(dealDetectivePairKey(real.dealKey, dodgy.dealKey))) return;
    if (currentIndex++ !== targetIndex) return;
    selectedPair = { real, dodgy };
    return true;
  });
  return selectedPair;
}

function buildDealDetectiveQuizCaseFromIndexes(
  productsById: ReadonlyMap<string, ProductCard>,
  dealsByProductAndStore: DealDetectiveDealIndex,
  summary: Pick<NewSpecialsSummary, "realDealKeys" | "dodgyDealKeys">,
  preferredCategories: readonly string[],
  rotationIndex: number,
  excludedPairKeys: readonly string[],
): DealDetectiveQuizCase | null {
  const realCandidates = sortedCandidates(productsById, dealsByProductAndStore, summary.realDealKeys, "real");
  const dodgyCandidates = sortedCandidates(productsById, dealsByProductAndStore, summary.dodgyDealKeys, "dodgy");
  if (realCandidates.length === 0 || dodgyCandidates.length === 0) return null;

  const excludedPairs = new Set(excludedPairKeys);
  const safeRotationIndex = Number.isSafeInteger(rotationIndex) && rotationIndex >= 0 ? rotationIndex : 0;
  let pair: { real: DealDetectiveCandidate; dodgy: DealDetectiveCandidate } | null;

  if (safeRotationIndex === 0) {
    pair = findAvailablePairAtIndex(realCandidates, dodgyCandidates, preferredCategories, excludedPairs, 0);
  } else {
    let availablePairCount = 0;
    visitDealDetectivePairs(realCandidates, dodgyCandidates, preferredCategories, (real, dodgy) => {
      if (!excludedPairs.has(dealDetectivePairKey(real.dealKey, dodgy.dealKey))) availablePairCount += 1;
    });
    pair = availablePairCount > 0
      ? findAvailablePairAtIndex(realCandidates, dodgyCandidates, preferredCategories, excludedPairs, safeRotationIndex % availablePairCount)
      : null;
  }
  if (!pair) return null;
  const realOnLeft = safeRotationIndex % 2 === 0;
  const preferredCategory = preferredCategories.includes(pair.real.category) ? pair.real.category : null;

  return {
    category: preferredCategory,
    left: { ...(realOnLeft ? pair.real : pair.dodgy), side: "left" },
    right: { ...(realOnLeft ? pair.dodgy : pair.real), side: "right" },
  };
}

/**
 * Selects a stable, verified Real Saver/Dodgy Deal pair from the unread batch.
 * Category preference is a preference order, not a promise: if no preferred
 * category has both verdicts, the first valid pair from the batch is used.
 */
export function buildDealDetectiveQuizCase(
  products: readonly ProductCard[],
  summary: Pick<NewSpecialsSummary, "realDealKeys" | "dodgyDealKeys">,
  preferredCategories: readonly string[] = [],
  rotationIndex = 0,
  excludedPairKeys: readonly string[] = [],
): DealDetectiveQuizCase | null {
  // Preserve products.find()'s first-match behavior for any duplicate IDs
  // while making each deal-key lookup constant-time.
  const productsById = new Map<string, ProductCard>();
  const dealsByProductAndStore = new Map<string, Map<string, DealDetectiveDealMatches>>();
  for (const product of products) {
    if (!productsById.has(product.id)) {
      productsById.set(product.id, product);
      dealsByProductAndStore.set(product.id, indexProductDeals(product));
    }
  }
  return buildDealDetectiveQuizCaseFromIndexes(
    productsById,
    dealsByProductAndStore,
    summary,
    preferredCategories,
    rotationIndex,
    excludedPairKeys,
  );
}

/**
 * Builds a current-catalogue fallback case while collecting its summary keys
 * during the same first-product/index pass. This avoids a second full-catalogue
 * traversal when no stored or unread case is available.
 */
export function buildCurrentDealDetectiveQuizCase(
  products: readonly ProductCard[],
  preferredCategories: readonly string[] = [],
  rotationIndex = 0,
  excludedPairKeys: readonly string[] = [],
): DealDetectiveQuizCase | null {
  const productsById = new Map<string, ProductCard>();
  const dealsByProductAndStore = new Map<string, Map<string, DealDetectiveDealMatches>>();
  const realDealKeys: string[] = [];
  const dodgyDealKeys: string[] = [];

  for (const product of products) {
    if (!productsById.has(product.id)) {
      productsById.set(product.id, product);
      dealsByProductAndStore.set(
        product.id,
        indexProductDeals(product, realDealKeys, dodgyDealKeys),
      );
      continue;
    }

    // Keep collecting duplicate-product keys exactly as the old catalogue
    // summary did, while retaining the first product for deal resolution.
    for (const deal of product.currentDeals) {
      if (!deal.isOnSpecial) continue;
      if (deal.dealType === "Real Deal") realDealKeys.push(dealKeyFor(product, deal));
      if (deal.dealType === "Dodgy Deal") dodgyDealKeys.push(dealKeyFor(product, deal));
    }
  }

  return buildDealDetectiveQuizCaseFromIndexes(
    productsById,
    dealsByProductAndStore,
    { realDealKeys, dodgyDealKeys },
    preferredCategories,
    rotationIndex,
    excludedPairKeys,
  );
}

/**
 * Builds a small deterministic pool for the daily-game endpoint. The client
 * can skip previously played pairs and apply profile category preferences
 * without downloading or constructing every possible pair.
 */
export function buildCurrentDealDetectiveQuizCasePool(
  products: readonly ProductCard[],
  limit = 32,
): DealDetectiveQuizCase[] {
  const boundedLimit = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 0), 64) : 32;
  if (boundedLimit === 0) return [];

  const productsById = new Map<string, ProductCard>();
  const dealsByProductAndStore = new Map<string, Map<string, DealDetectiveDealMatches>>();
  const realDealKeys: string[] = [];
  const dodgyDealKeys: string[] = [];

  for (const product of products) {
    if (!productsById.has(product.id)) {
      productsById.set(product.id, product);
      dealsByProductAndStore.set(product.id, indexProductDeals(product, realDealKeys, dodgyDealKeys));
      continue;
    }
    for (const deal of product.currentDeals) {
      if (!deal.isOnSpecial) continue;
      if (deal.dealType === "Real Deal") realDealKeys.push(dealKeyFor(product, deal));
      if (deal.dealType === "Dodgy Deal") dodgyDealKeys.push(dealKeyFor(product, deal));
    }
  }

  const realCandidates = sortedCandidates(productsById, dealsByProductAndStore, realDealKeys, "real");
  const dodgyCandidates = sortedCandidates(productsById, dealsByProductAndStore, dodgyDealKeys, "dodgy");
  if (realCandidates.length === 0 || dodgyCandidates.length === 0) return [];

  const cases: DealDetectiveQuizCase[] = [];
  const seenPairs = new Set<string>();
  const dodgyCategories = new Set(dodgyCandidates.map((candidate) => candidate.category));
  const sharedCategories = [...new Set(realCandidates.map((candidate) => candidate.category))]
    .filter((category) => dodgyCategories.has(category))
    .sort((left, right) => left.localeCompare(right));
  const categoryCounts = new Map<string, number>();
  const categoryLimit = sharedCategories.length > 0
    ? Math.max(1, Math.ceil(boundedLimit / sharedCategories.length))
    : boundedLimit;
  const addCase = (real: DealDetectiveCandidate, dodgy: DealDetectiveCandidate, respectCategoryLimit: boolean): boolean => {
    const category = real.category === dodgy.category ? real.category : null;
    if (respectCategoryLimit && category && (categoryCounts.get(category) ?? 0) >= categoryLimit) return false;
    const pairKey = dealDetectivePairKey(real.dealKey, dodgy.dealKey);
    if (seenPairs.has(pairKey)) return false;
    seenPairs.add(pairKey);
    if (category) categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    const realOnLeft = cases.length % 2 === 0;
    cases.push({
      category,
      left: { ...(realOnLeft ? real : dodgy), side: "left" },
      right: { ...(realOnLeft ? dodgy : real), side: "right" },
    });
    return cases.length >= boundedLimit;
  };

  // Spread the compact pool across available categories first so a profile's
  // preferred category can still be honored on the client.
  visitDealDetectivePairs(realCandidates, dodgyCandidates, sharedCategories, (real, dodgy) => (
    addCase(real, dodgy, true)
  ));
  if (cases.length < boundedLimit) {
    visitDealDetectivePairs(realCandidates, dodgyCandidates, sharedCategories, (real, dodgy) => (
      addCase(real, dodgy, false)
    ));
  }
  return cases;
}
