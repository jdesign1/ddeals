"use client";

import { useEffect, useState } from "react";
import { forgetVerifiedDailyGameChallenge, isQuizChallengeFresh, rememberVerifiedDailyGameChallenge } from "./daily-game-challenge";

export const DAILY_GAME_UNAVAILABLE_EVENT = "dd-daily-game-unavailable";
const DAILY_GAME_RECHECK_EVENT = "dd-daily-game-recheck";
export function reportDailyGameUnavailable(query: string) {
  forgetVerifiedDailyGameChallenge(query);
  window.dispatchEvent(new CustomEvent(DAILY_GAME_UNAVAILABLE_EVENT, { detail: query }));
}

/** Keep an in-flight answer from being offered again if its sheet closes. */
export function holdDailyGameAvailability(query: string) {
  reportDailyGameUnavailable(query);
}

/** A failed save may leave the daily turn unused; ask the server before restoring it. */
export function recheckDailyGameAvailability(query: string) {
  forgetVerifiedDailyGameChallenge(query);
  window.dispatchEvent(new CustomEvent(DAILY_GAME_RECHECK_EVENT, { detail: query }));
}

/** Only advertise a case after the server validates this exact pair and answer. */
export function useDailyGameAvailability(query: string | null, expectedSide: string, scopeKey: string, accessToken: string | null): boolean {
  const key = JSON.stringify([query, expectedSide, scopeKey]);
  const [verifiedKey, setVerifiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!query) return;
    let controller: AbortController | null = null;
    const check = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      setVerifiedKey(null);
      void fetch(`/api/deal-detective/quiz?${query}`, {
        cache: "no-store",
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        signal: request.signal,
      })
        .then(async (response) => {
          const data = await response.json();
          if (!request.signal.aborted && response.ok && data.correct_side === expectedSide
            && typeof data.challenge_token === "string" && typeof data.expires_at === "number") {
            const challenge = {
              challenge_token: data.challenge_token,
              expires_at: data.expires_at,
            };
            if (isQuizChallengeFresh(challenge)) {
              rememberVerifiedDailyGameChallenge(query, expectedSide, accessToken, challenge);
              setVerifiedKey(key);
            }
          }
        })
        .catch(() => { /* Keep availability off until a later successful check. */ });
    };
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    const onUnavailable = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== query) return;
      controller?.abort();
      setVerifiedKey(null);
    };
    const onRecheck = (event: Event) => {
      if ((event as CustomEvent<string>).detail === query) check();
    };
    check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
    window.addEventListener(DAILY_GAME_RECHECK_EVENT, onRecheck);
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
      window.removeEventListener(DAILY_GAME_RECHECK_EVENT, onRecheck);
    };
  }, [query, expectedSide, key, accessToken]);

  return query !== null && verifiedKey === key;
}
