import { createHmac, timingSafeEqual } from "node:crypto";
import { buildCatalogueArtifact, buildMatchIndex, fetchCataloguePublicationInfo, isVerifiedLiveSpecial, normalizeStoreKey, parseCatalogueArtifact, resolvePublishedDealAssessment, STORE_DISPLAY_FALLBACK, titleCase, validateCurrentDeal, type CatalogueArtifact, type CurrentDeal, type ProductCard } from "@dodgey-deals/shared";
import { getAuthenticatedAccount, requireAccountsAdmin } from "@/lib/accounts-server";
import { supabaseConfig } from "@/lib/config";
import { newZealandGameDate } from "@/lib/daily-game-date";
import { DEAL_DETECTIVE_QUIZ_VERSION, type DealDetectiveQuestionKind } from "@/lib/deal-detective-quiz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 12_000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

type QuizSide = "left" | "right";
type QuizKind = "real" | "dodgy";

interface QuizChallenge {
  version: number;
  gameType: "deal-detective" | "supermarket-showdown";
  gameDate: string;
  publicationKey: string;
  leftDealKey: string;
  rightDealKey: string;
  questionKind?: DealDetectiveQuestionKind;
  correctSide: QuizSide;
  expiresAt: number;
}

let catalogueCache: { artifact: CatalogueArtifact; expiresAt: number } | null = null;
let catalogueLoad: Promise<CatalogueArtifact> | null = null;

function getPublishedCatalogueUrl(): URL | null {
  const configuredUrl = supabaseConfig.catalogueUrl ?? "/api/catalogue/latest.json";
  try {
    const baseUrl = /^https?:\/\//i.test(configuredUrl)
      ? undefined
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : undefined;
    if (!baseUrl && !/^https?:\/\//i.test(configuredUrl)) return null;
    const url = new URL(configuredUrl, baseUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: NO_STORE_HEADERS });
}

function challengeSecret(): string {
  const secret = process.env.DEAL_DETECTIVE_CHALLENGE_SECRET || process.env.ACCOUNTS_SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Deal Detective challenge signing is not configured");
  return secret;
}

function signChallenge(encodedPayload: string): string {
  return createHmac("sha256", challengeSecret()).update(encodedPayload).digest("base64url");
}

function createChallengeToken(challenge: QuizChallenge): string {
  const encodedPayload = Buffer.from(JSON.stringify(challenge), "utf8").toString("base64url");
  return `${encodedPayload}.${signChallenge(encodedPayload)}`;
}

function readChallengeToken(value: unknown): QuizChallenge | null {
  if (typeof value !== "string" || value.length > 2_000) return null;
  const separatorIndex = value.lastIndexOf(".");
  if (separatorIndex <= 0 || separatorIndex === value.length - 1) return null;
  const encodedPayload = value.slice(0, separatorIndex);
  const suppliedSignature = Buffer.from(value.slice(separatorIndex + 1), "base64url");
  const expectedSignature = Buffer.from(signChallenge(encodedPayload), "base64url");
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as Partial<QuizChallenge>;
    if (
      parsed.version !== DEAL_DETECTIVE_QUIZ_VERSION
      || (parsed.gameType !== "deal-detective" && parsed.gameType !== "supermarket-showdown")
      || typeof parsed.gameDate !== "string"
      || typeof parsed.publicationKey !== "string"
      || typeof parsed.leftDealKey !== "string"
      || typeof parsed.rightDealKey !== "string"
      || (parsed.gameType === "deal-detective" && !isQuestionKind(parsed.questionKind))
      || (parsed.gameType === "supermarket-showdown" && parsed.questionKind !== undefined)
      || !isQuizSide(parsed.correctSide)
      || typeof parsed.expiresAt !== "number"
      || parsed.expiresAt <= Date.now()
    ) return null;
    return {
      version: parsed.version,
      gameType: parsed.gameType,
      gameDate: parsed.gameDate,
      publicationKey: parsed.publicationKey,
      leftDealKey: parsed.leftDealKey,
      rightDealKey: parsed.rightDealKey,
      questionKind: parsed.questionKind,
      correctSide: parsed.correctSide,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function isQuizSide(value: unknown): value is QuizSide {
  return value === "left" || value === "right";
}

function isQuestionKind(value: unknown): value is DealDetectiveQuestionKind {
  return value === "real" || value === "dodgy";
}

function parseDealKey(value: unknown): { productId: string; storeKey: string } | null {
  if (typeof value !== "string" || value.length < 3 || value.length > 300) return null;
  const separatorIndex = value.lastIndexOf("::");
  if (separatorIndex <= 0 || separatorIndex >= value.length - 2) return null;
  return {
    productId: value.slice(0, separatorIndex),
    storeKey: value.slice(separatorIndex + 2),
  };
}

interface DealSourceKey {
  productId: string;
  storeId: string;
}

function parseDealSourceKey(url: URL, side: QuizSide): DealSourceKey | null {
  const productId = url.searchParams.get(`${side}SourceProductId`);
  const storeId = url.searchParams.get(`${side}SourceStoreId`);
  if (!productId || !storeId || productId.length > 200 || storeId.length > 100) return null;
  return { productId, storeId };
}

function dealKind(deal: CurrentDeal): QuizKind | null {
  if (deal.dealType === "Real Deal") return "real";
  if (deal.dealType === "Dodgy Deal") return "dodgy";
  return null;
}

function findCurrentDeal(artifact: CatalogueArtifact, dealKey: unknown): { product: ProductCard; deal: CurrentDeal; kind: QuizKind } | null {
  const parsed = parseDealKey(dealKey);
  if (!parsed) return null;
  const product = artifact.products.find((candidate) => candidate.id === parsed.productId);
  if (!product) return null;
  const deal = product.currentDeals.find((candidate) => (
    candidate.isOnSpecial && normalizeStoreKey(candidate.store) === parsed.storeKey
  ));
  const kind = deal ? dealKind(deal) : null;
  return deal && kind ? { product, deal, kind } : null;
}

async function loadPublishedCatalogue(): Promise<CatalogueArtifact> {
  const catalogueUrl = getPublishedCatalogueUrl();
  if (catalogueUrl) {
    try {
      const publication = await fetchCataloguePublicationInfo(supabaseConfig);
      if (publication.sourceUpdatedAt !== null) {
        // The app already serves this exact publication from an immutable CDN
        // URL. Reuse that artifact in the quiz function instead of rebuilding
        // and regrouping the full catalogue from Supabase on a cold instance.
        catalogueUrl.searchParams.set("publication", String(publication.sourceUpdatedAt));
        const response = await fetch(catalogueUrl, { cache: "force-cache" });
        if (response.ok) {
          const artifact = parseCatalogueArtifact(await response.json());
          if (artifact.sourceUpdatedAt === publication.sourceUpdatedAt) return artifact;
        }
      }
    } catch {
      // Fall through to the direct build if the cached publication is not
      // available. The game's validation must remain available during a CDN
      // miss or an origin configuration issue.
    }
  }
  return buildCatalogueArtifact(supabaseConfig);
}

async function getCurrentCatalogue(): Promise<CatalogueArtifact> {
  if (catalogueCache && catalogueCache.expiresAt > Date.now()) return catalogueCache.artifact;
  if (!catalogueLoad) {
    catalogueLoad = loadPublishedCatalogue()
      .then((artifact) => {
        catalogueCache = { artifact, expiresAt: Date.now() + 60_000 };
        return artifact;
      })
      .finally(() => { catalogueLoad = null; });
  }
  return catalogueLoad;
}

function validateCurrentPair(artifact: CatalogueArtifact, leftDealKey: unknown, rightDealKey: unknown) {
  const left = findCurrentDeal(artifact, leftDealKey);
  const right = findCurrentDeal(artifact, rightDealKey);
  if (!left || !right || left.product.id === right.product.id || left.kind === right.kind) return null;
  return {
    left,
    right,
    correctSide: (left.kind === "real" ? "left" : "right") as QuizSide,
  };
}

async function validateTargetedShowdownPair(
  leftDealKey: unknown,
  rightDealKey: unknown,
  leftSource: DealSourceKey,
  rightSource: DealSourceKey,
) {
  const leftKey = parseDealKey(leftDealKey);
  const rightKey = parseDealKey(rightDealKey);
  if (!leftKey || !rightKey || leftKey.productId !== rightKey.productId || leftKey.storeKey === rightKey.storeKey) return null;

  const [leftValidation, rightValidation, matchIndex] = await Promise.all([
    validateCurrentDeal(supabaseConfig, leftSource.productId, leftSource.storeId, { forceRefresh: true }),
    validateCurrentDeal(supabaseConfig, rightSource.productId, rightSource.storeId, { forceRefresh: true }),
    buildMatchIndex(supabaseConfig, [leftSource.productId, rightSource.productId, leftKey.productId]),
  ]);
  const leftRow = leftValidation.row;
  const rightRow = rightValidation.row;
  if (!leftRow || !rightRow) return null;
  if (
    !leftRow.specials_verified_at
    || !rightRow.specials_verified_at
    || !isVerifiedLiveSpecial({ price: leftRow.sale_price, is_special: true }, leftRow)
    || !isVerifiedLiveSpecial({ price: rightRow.sale_price, is_special: true }, rightRow)
    || !Number.isFinite(leftRow.sale_price)
    || !Number.isFinite(rightRow.sale_price)
    || leftRow.sale_price <= 0
    || rightRow.sale_price <= 0
  ) return null;

  const leftStoreName = leftRow.store_name || STORE_DISPLAY_FALLBACK[leftRow.store_id] || titleCase(leftRow.store_id);
  const rightStoreName = rightRow.store_name || STORE_DISPLAY_FALLBACK[rightRow.store_id] || titleCase(rightRow.store_id);
  const canonicalProductId = matchIndex.find(leftSource.productId);
  if (
    canonicalProductId !== matchIndex.find(rightSource.productId)
    || canonicalProductId !== matchIndex.find(leftKey.productId)
    || normalizeStoreKey(leftRow.store_id) !== normalizeStoreKey(leftSource.storeId)
    || normalizeStoreKey(rightRow.store_id) !== normalizeStoreKey(rightSource.storeId)
    || normalizeStoreKey(leftStoreName) !== leftKey.storeKey
    || normalizeStoreKey(rightStoreName) !== rightKey.storeKey
    || Math.abs(leftRow.sale_price - rightRow.sale_price) < 0.005
  ) return null;

  return { correctSide: (leftRow.sale_price < rightRow.sale_price ? "left" : "right") as QuizSide };
}

async function validateTargetedCurrentPair(
  leftDealKey: unknown,
  rightDealKey: unknown,
  leftSource: DealSourceKey,
  rightSource: DealSourceKey,
) {
  const leftKey = parseDealKey(leftDealKey);
  const rightKey = parseDealKey(rightDealKey);
  if (!leftKey || !rightKey) return null;

  const [leftValidation, rightValidation, matchIndex] = await Promise.all([
    validateCurrentDeal(supabaseConfig, leftSource.productId, leftSource.storeId, { forceRefresh: true }),
    validateCurrentDeal(supabaseConfig, rightSource.productId, rightSource.storeId, { forceRefresh: true }),
    buildMatchIndex(supabaseConfig, [leftSource.productId, rightSource.productId, leftKey.productId, rightKey.productId]),
  ]);
  const leftRow = leftValidation.row;
  const rightRow = rightValidation.row;
  if (!leftRow || !rightRow) return null;
  if (
    !leftRow.specials_verified_at
    || !rightRow.specials_verified_at
    || !isVerifiedLiveSpecial({ price: leftRow.sale_price, is_special: true }, leftRow)
    || !isVerifiedLiveSpecial({ price: rightRow.sale_price, is_special: true }, rightRow)
  ) return null;

  const leftProductId = matchIndex.find(leftSource.productId);
  const rightProductId = matchIndex.find(rightSource.productId);
  const leftStoreName = leftRow.store_name || STORE_DISPLAY_FALLBACK[leftRow.store_id] || titleCase(leftRow.store_id);
  const rightStoreName = rightRow.store_name || STORE_DISPLAY_FALLBACK[rightRow.store_id] || titleCase(rightRow.store_id);
  if (
    leftProductId !== matchIndex.find(leftKey.productId)
    || rightProductId !== matchIndex.find(rightKey.productId)
    || normalizeStoreKey(leftStoreName) !== leftKey.storeKey
    || normalizeStoreKey(rightStoreName) !== rightKey.storeKey
    || leftKey.productId === rightKey.productId
  ) return null;

  const leftVerdict = resolvePublishedDealAssessment(leftRow).verdict;
  const rightVerdict = resolvePublishedDealAssessment(rightRow).verdict;
  const leftKind = leftVerdict === "GENUINE" ? "real" : leftVerdict === "DODGY" ? "dodgy" : null;
  const rightKind = rightVerdict === "GENUINE" ? "real" : rightVerdict === "DODGY" ? "dodgy" : null;
  if (!leftKind || !rightKind || leftKind === rightKind) return null;
  return {
    left: { kind: leftKind },
    right: { kind: rightKind },
    correctSide: (leftKind === "real" ? "left" : "right") as QuizSide,
  };
}

function validateShowdownPair(artifact: CatalogueArtifact, leftDealKey: unknown, rightDealKey: unknown) {
  const leftKey = parseDealKey(leftDealKey);
  const rightKey = parseDealKey(rightDealKey);
  if (!leftKey || !rightKey || leftKey.productId !== rightKey.productId || leftKey.storeKey === rightKey.storeKey) return null;
  const product = artifact.products.find((candidate) => candidate.id === leftKey.productId);
  if (!product) return null;
  const leftDeal = product.currentDeals.find((deal) => deal.isOnSpecial && normalizeStoreKey(deal.store) === leftKey.storeKey);
  const rightDeal = product.currentDeals.find((deal) => deal.isOnSpecial && normalizeStoreKey(deal.store) === rightKey.storeKey);
  if (!leftDeal || !rightDeal || !Number.isFinite(leftDeal.price) || !Number.isFinite(rightDeal.price) || leftDeal.price <= 0 || rightDeal.price <= 0) return null;
  if (Math.abs(leftDeal.price - rightDeal.price) < 0.005) return null;
  return {
    correctSide: (leftDeal.price < rightDeal.price ? "left" : "right") as QuizSide,
  };
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const timings: Record<string, number> = {};
  const url = new URL(request.url);
  const leftDealKey = url.searchParams.get("leftDealKey");
  const rightDealKey = url.searchParams.get("rightDealKey");
  const questionKind = url.searchParams.get("questionKind");
  const gameType = url.searchParams.get("gameType") ?? "deal-detective";
  const leftSource = parseDealSourceKey(url, "left");
  const rightSource = parseDealSourceKey(url, "right");
  if (
    !parseDealKey(leftDealKey)
    || !parseDealKey(rightDealKey)
    || (gameType !== "deal-detective" && gameType !== "supermarket-showdown")
    || (gameType === "deal-detective" && !isQuestionKind(questionKind))
    || (gameType === "supermarket-showdown" && questionKind !== null)
  ) {
    return jsonError("That case could not be opened.", 400);
  }

  try {
    const gameDate = newZealandGameDate();
    const token = getBearerToken(request);
    if (token) {
      const authStartedAt = performance.now();
      const account = await getAuthenticatedAccount(token);
      timings.auth = performance.now() - authStartedAt;
      if (!account) return jsonError("Sign in again to play today’s game.", 401);
      if (!account.is_anonymous) {
        const completionStartedAt = performance.now();
        const { data: completions, error } = await requireAccountsAdmin()
          .from("deal_detective_daily_completions")
          .select("game_type")
          .eq("user_id", account.id)
          .eq("game_date", gameDate)
          .eq("game_type", gameType)
          .limit(1);
        timings.completion = performance.now() - completionStartedAt;
        if (error) throw error;
        if (completions?.length) return jsonError("You’ve played this game today. Come back tomorrow.", 409);
      }
    }

    let publicationKey: string;
    let pair: ReturnType<typeof validateShowdownPair> | Awaited<ReturnType<typeof validateTargetedCurrentPair>> | ReturnType<typeof validateCurrentPair>;
    if ((gameType === "deal-detective" || gameType === "supermarket-showdown") && leftSource && rightSource) {
      const publicationStartedAt = performance.now();
      const publication = await fetchCataloguePublicationInfo(supabaseConfig);
      timings.publication = performance.now() - publicationStartedAt;
      if (publication.sourceUpdatedAt !== null) {
        publicationKey = String(publication.sourceUpdatedAt);
        const validationStartedAt = performance.now();
        pair = gameType === "supermarket-showdown"
          ? await validateTargetedShowdownPair(leftDealKey, rightDealKey, leftSource, rightSource)
          : await validateTargetedCurrentPair(leftDealKey, rightDealKey, leftSource, rightSource);
        timings.targetedValidation = performance.now() - validationStartedAt;
      } else {
        const catalogueStartedAt = performance.now();
        const artifact = await getCurrentCatalogue();
        timings.catalogueFallback = performance.now() - catalogueStartedAt;
        if (artifact.sourceUpdatedAt === null) return jsonError("The current case is not ready yet. Please try again.", 503);
        publicationKey = String(artifact.sourceUpdatedAt);
        pair = gameType === "supermarket-showdown"
          ? validateShowdownPair(artifact, leftDealKey, rightDealKey)
          : validateCurrentPair(artifact, leftDealKey, rightDealKey);
      }
    } else {
      const catalogueStartedAt = performance.now();
      const artifact = await getCurrentCatalogue();
      timings.catalogue = performance.now() - catalogueStartedAt;
      if (artifact.sourceUpdatedAt === null) return jsonError("The current case is not ready yet. Please try again.", 503);
      publicationKey = String(artifact.sourceUpdatedAt);
      pair = gameType === "supermarket-showdown"
        ? validateShowdownPair(artifact, leftDealKey, rightDealKey)
        : validateCurrentPair(artifact, leftDealKey, rightDealKey);
    }
    if (!pair) return jsonError("This game has updated. Please reopen it.", 409);

    const challenge: QuizChallenge = {
      version: DEAL_DETECTIVE_QUIZ_VERSION,
      gameType,
      gameDate,
      publicationKey,
      leftDealKey: String(leftDealKey),
      rightDealKey: String(rightDealKey),
      ...(gameType === "deal-detective" ? { questionKind: questionKind as DealDetectiveQuestionKind } : {}),
      correctSide: gameType === "deal-detective"
        ? ((pair as NonNullable<ReturnType<typeof validateCurrentPair>>).left.kind === questionKind ? "left" : "right")
        : pair.correctSide,
      expiresAt: Date.now() + CHALLENGE_TTL_MS,
    };
    const totalMs = performance.now() - startedAt;
    const serverTiming = [
      ...Object.entries(timings).map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`),
      `total;dur=${totalMs.toFixed(1)}`,
    ].join(", ");
    console.info(JSON.stringify({
      level: "info",
      message: "daily game challenge issued",
      route: "/api/deal-detective/quiz",
      gameType,
      totalMs: Number(totalMs.toFixed(1)),
      stages: Object.fromEntries(Object.entries(timings).map(([name, duration]) => [name, Number(duration.toFixed(1))])),
    }));
    return Response.json(
      { challenge_token: createChallengeToken(challenge), correct_side: challenge.correctSide, expires_at: challenge.expiresAt },
      { headers: { ...NO_STORE_HEADERS, "Server-Timing": serverTiming } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/challenge signing|not configured|catalogue/i.test(message)) return jsonError("The Deal Detective case is unavailable right now. Please try again later.", 503);
    console.error(JSON.stringify({
      level: "error",
      message: "daily game challenge request failed",
      route: "/api/deal-detective/quiz",
      gameType,
      durationMs: Number((performance.now() - startedAt).toFixed(1)),
      error: message || "Unknown error",
    }));
    return jsonError("That case could not be opened. Please try again.", 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const timings: Record<string, number> = {};
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
    return jsonError("That case could not be scored.", 413);
  }

  const token = getBearerToken(request);
  if (!token) return jsonError("Sign in to save your Deal Detective score.", 401);

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid payload");
    payload = parsed as Record<string, unknown>;
  } catch {
    return jsonError("That case could not be scored.", 400);
  }

  const selectedSide = payload.selectedSide;
  const leftDealKey = payload.leftDealKey;
  const rightDealKey = payload.rightDealKey;
  const challengeToken = payload.challengeToken;
  const gameType = payload.gameType ?? "deal-detective";
  if (
    !isQuizSide(selectedSide)
    || !parseDealKey(leftDealKey)
    || !parseDealKey(rightDealKey)
    || typeof challengeToken !== "string"
    || (gameType !== "deal-detective" && gameType !== "supermarket-showdown")
  ) {
    return jsonError("That case could not be scored.", 400);
  }

  try {
    const authStartedAt = performance.now();
    const account = await getAuthenticatedAccount(token);
    timings.auth = performance.now() - authStartedAt;
    if (!account || account.is_anonymous) return jsonError("Sign in to save your Deal Detective score.", 401);

    const challenge = readChallengeToken(challengeToken);
    if (!challenge || challenge.leftDealKey !== leftDealKey || challenge.rightDealKey !== rightDealKey || challenge.gameType !== gameType) {
      return jsonError("This game has updated. Please reopen it.", 409);
    }
    if (challenge.gameDate !== newZealandGameDate()) return jsonError("Today’s game has ended. Come back tomorrow for a fresh round.", 409);

    // The signed, short-lived challenge already fixed the validated pair and
    // answer. A small publication check is enough to reject changed cases;
    // rebuilding the whole catalogue here made every choice wait for it again.
    const publicationStartedAt = performance.now();
    const publication = await fetchCataloguePublicationInfo(supabaseConfig);
    timings.publicationCheck = performance.now() - publicationStartedAt;
    // A published marker is the normal fast path. Older or temporarily
    // unavailable markers can still leave a valid catalogue row timestamp,
    // so retain the previous full-catalogue validation as a fallback.
    if (publication.sourceUpdatedAt === null) {
      const artifact = await getCurrentCatalogue();
      const pair = challenge.gameType === "supermarket-showdown"
        ? validateShowdownPair(artifact, challenge.leftDealKey, challenge.rightDealKey)
        : validateCurrentPair(artifact, challenge.leftDealKey, challenge.rightDealKey);
      const expectedCorrectSide = pair && (challenge.gameType === "supermarket-showdown"
        ? pair.correctSide
        : (pair as NonNullable<ReturnType<typeof validateCurrentPair>>).left.kind === challenge.questionKind ? "left" : "right");
      if (!pair || String(artifact.sourceUpdatedAt) !== challenge.publicationKey || expectedCorrectSide !== challenge.correctSide) {
        return jsonError("This game has updated. Please reopen it.", 409);
      }
    } else if (String(publication.sourceUpdatedAt) !== challenge.publicationKey) {
      return jsonError("This game has updated. Please reopen it.", 409);
    }
    const accounts = requireAccountsAdmin();
    const scoreStartedAt = performance.now();
    let { data, error } = await accounts.rpc("record_deal_detective_daily_attempt", {
      p_user_id: account.id,
      p_game_date: challenge.gameDate,
      p_game_type: challenge.gameType,
      p_publication_key: challenge.publicationKey,
      p_quiz_version: DEAL_DETECTIVE_QUIZ_VERSION,
      p_left_deal_key: challenge.leftDealKey,
      p_right_deal_key: challenge.rightDealKey,
      p_selected_side: selectedSide,
      p_correct_side: challenge.correctSide,
    });
    // Keep existing score submissions working while the account-project
    // migration is being rolled out. Daily availability remains hidden until
    // the new server ledger is present, so this fallback cannot claim a daily
    // turn was consumed across devices.
    if (error && /PGRST202|42883|record_deal_detective_daily_attempt/i.test(`${error.code ?? ""} ${error.message}`)) {
      ({ data, error } = await accounts.rpc("record_deal_detective_quiz_attempt", {
        p_user_id: account.id,
        p_publication_key: challenge.publicationKey,
        p_quiz_version: DEAL_DETECTIVE_QUIZ_VERSION,
        p_left_deal_key: challenge.leftDealKey,
        p_right_deal_key: challenge.rightDealKey,
        p_selected_side: selectedSide,
        p_correct_side: challenge.correctSide,
      }));
    }
    if (error) throw error;
    timings.scoreWrite = performance.now() - scoreStartedAt;

    const result = Array.isArray(data) ? data[0] : data;
    if (!result || typeof result.is_correct !== "boolean") throw new Error("Quiz result was not returned");

    const quizCorrect = Math.max(0, Number(result.quiz_correct ?? 0));
    const quizAttempts = Math.max(0, Number(result.quiz_attempts ?? 0));
    const totalMs = performance.now() - startedAt;
    const serverTiming = [
      ...Object.entries(timings).map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`),
      `total;dur=${totalMs.toFixed(1)}`,
    ].join(", ");
    console.info(JSON.stringify({
      level: "info",
      message: "daily game answer saved",
      route: "/api/deal-detective/quiz",
      gameType: challenge.gameType,
      totalMs: Number(totalMs.toFixed(1)),
      stages: Object.fromEntries(Object.entries(timings).map(([name, duration]) => [name, Number(duration.toFixed(1))])),
    }));
    return Response.json({
      ok: true,
      already_recorded: result.already_recorded === true,
      correct: result.is_correct,
      points_awarded: Math.max(0, Number(result.points_awarded ?? 0)),
      quiz_correct: quizCorrect,
      quiz_attempts: quizAttempts,
    }, { headers: { ...NO_STORE_HEADERS, "Server-Timing": serverTiming } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error(JSON.stringify({
      level: "error",
      message: "daily game answer save failed",
      route: "/api/deal-detective/quiz",
      durationMs: Number((performance.now() - startedAt).toFixed(1)),
      stages: Object.fromEntries(Object.entries(timings).map(([name, duration]) => [name, Number(duration.toFixed(1))])),
      error: message || "Unknown error",
    }));
    if (/deal_detective_daily_completions|record_deal_detective_daily_attempt|deal_detective_quiz_attempts|record_deal_detective_quiz_attempt|not configured|PGRST202|42P01/i.test(message)) {
      return jsonError("The Deal Detective case is unavailable right now. Please try again later.", 503);
    }
    return jsonError("We couldn't save your Deal Detective score right now.", 503);
  }
}
