export interface DealDetectiveQuizChallenge {
  challenge_token: string;
  expires_at: number;
}

const CHALLENGE_REUSE_MS = 2 * 60_000;
const verifiedChallenges = new Map<string, {
  challenge: DealDetectiveQuizChallenge;
  expectedSide: string;
  accessToken: string | null;
  verifiedAt: number;
}>();

/** Leave enough time for a slow mobile save before a signed challenge expires. */
export function isQuizChallengeFresh(challenge: DealDetectiveQuizChallenge | null | undefined, now = Date.now()): challenge is DealDetectiveQuizChallenge {
  return Boolean(challenge
    && typeof challenge.challenge_token === "string"
    && challenge.challenge_token.length >= 20
    && Number.isFinite(challenge.expires_at)
    && challenge.expires_at > now + 30_000);
}

export function readVerifiedDailyGameChallenge(query: string, expectedSide: string, accessToken: string | null, now = Date.now()): DealDetectiveQuizChallenge | null {
  const cached = verifiedChallenges.get(query);
  if (!cached) return null;
  if (cached.expectedSide !== expectedSide || cached.accessToken !== accessToken
    || now - cached.verifiedAt > CHALLENGE_REUSE_MS || !isQuizChallengeFresh(cached.challenge, now)) {
    verifiedChallenges.delete(query);
    return null;
  }
  return cached.challenge;
}

export function rememberVerifiedDailyGameChallenge(query: string, expectedSide: string, accessToken: string | null, challenge: DealDetectiveQuizChallenge, now = Date.now()): void {
  if (!isQuizChallengeFresh(challenge, now)) return;
  if (!verifiedChallenges.has(query) && verifiedChallenges.size >= 8) {
    const oldest = verifiedChallenges.keys().next().value;
    if (oldest !== undefined) verifiedChallenges.delete(oldest);
  }
  verifiedChallenges.set(query, { challenge, expectedSide, accessToken, verifiedAt: now });
}

export function forgetVerifiedDailyGameChallenge(query: string): void {
  verifiedChallenges.delete(query);
}
