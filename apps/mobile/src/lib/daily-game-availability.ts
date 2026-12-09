"use client";

import { useEffect, useState } from "react";
import { forgetVerifiedDailyGameChallenge, isQuizChallengeFresh, rememberVerifiedDailyGameChallenge } from "./daily-game-challenge";

export const DAILY_GAME_UNAVAILABLE_EVENT = "dd-daily-game-unavailable";
export const DAILY_GAME_CASE_POOL_REFRESH_EVENT = "dd-daily-game-case-pool-refresh";
const DAILY_GAME_RECHECK_EVENT = "dd-daily-game-recheck";
interface DailyGameAvailabilityState {
  key: string | null;
  status: "loading" | "ready" | "unavailable";
}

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

function requestCasePoolRefresh() {
  window.dispatchEvent(new Event(DAILY_GAME_CASE_POOL_REFRESH_EVENT));
}

/** Only advertise a case after the server validates this exact pair and answer. */
export function useDailyGameAvailability(query: string | null, expectedSide: string, scopeKey: string, accessToken: string | null): { ready: boolean; loading: boolean } {
  const key = JSON.stringify([query, expectedSide, scopeKey]);
  const [availability, setAvailability] = useState<DailyGameAvailabilityState>({ key: null, status: "unavailable" });

  useEffect(() => {
    if (!query) return;
    let controller: AbortController | null = null;
    let retryTimer: number | null = null;
    let retryAttempt = 0;
    let lastCasePoolRefreshAt = 0;
    const clearRetry = () => {
      if (retryTimer === null) return;
      window.clearTimeout(retryTimer);
      retryTimer = null;
    };
    const retry = () => {
      setAvailability({ key, status: "loading" });
      const delay = Math.min(1_000 * (2 ** Math.min(retryAttempt, 5)), 30_000);
      retryAttempt = Math.min(retryAttempt + 1, 5);
      retryTimer = window.setTimeout(check, delay);
    };
    const check = () => {
      clearRetry();
      controller?.abort();
      const request = new AbortController();
      controller = request;
      setAvailability({ key, status: "loading" });
      const gameType = query.includes("gameType=supermarket-showdown") ? "showdown" : "deal-detective";
      const timingKey = `dd:daily-game:${gameType}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
      const finishTiming = (outcome: "ready" | "unavailable") => {
        if (typeof performance === "undefined") return;
        try {
          const endMark = `${timingKey}:${outcome}`;
          performance.mark(endMark);
          performance.measure(`dd:daily-game:${gameType}:${outcome}`, `${timingKey}:start`, endMark);
          performance.clearMarks(`${timingKey}:start`);
          performance.clearMarks(endMark);
        } catch {
          // Timing is diagnostic only; availability must not depend on it.
        }
      };
      if (typeof performance !== "undefined") performance.mark(`${timingKey}:start`);
      void fetch(`/api/deal-detective/quiz?${query}`, {
        cache: "no-store",
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        signal: request.signal,
      })
        .then(async (response) => {
          const data = await response.json().catch(() => null) as { correct_side?: unknown; challenge_token?: unknown; expires_at?: unknown; error?: unknown } | null;
          if (request.signal.aborted) return;
          if (!request.signal.aborted && response.ok && data && data.correct_side === expectedSide
            && typeof data.challenge_token === "string" && typeof data.expires_at === "number") {
            const challenge = {
              challenge_token: data.challenge_token,
              expires_at: data.expires_at,
            };
            if (isQuizChallengeFresh(challenge)) {
              retryAttempt = 0;
              rememberVerifiedDailyGameChallenge(query, expectedSide, accessToken, challenge);
              finishTiming("ready");
              setAvailability({ key, status: "ready" });
              return;
            }
          }
          const message = typeof data?.error === "string" ? data.error.toLowerCase() : "";
          if (gameType === "deal-detective" && response.status === 409 && message.includes("game has updated")) {
            // Keep the same query retrying, but re-fetch the case pool only
            // once per CDN window so a stale version marker can expire without
            // creating a refresh request on every backoff attempt.
            if (Date.now() - lastCasePoolRefreshAt >= 30_000) {
              lastCasePoolRefreshAt = Date.now();
              requestCasePoolRefresh();
            }
            retry();
            return;
          }
          if (response.ok || response.status >= 500 || response.status === 429
            || (response.status === 409 && !message.includes("played this game today"))) {
            retry();
            return;
          }
          if (!request.signal.aborted) {
            finishTiming("unavailable");
            setAvailability({ key, status: "unavailable" });
          }
        })
        .catch(() => {
          if (!request.signal.aborted) retry();
        });
    };
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    const onUnavailable = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== query) return;
      controller?.abort();
      clearRetry();
      setAvailability({ key, status: "unavailable" });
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
      clearRetry();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
      window.removeEventListener(DAILY_GAME_RECHECK_EVENT, onRecheck);
    };
  }, [query, expectedSide, key, accessToken]);

  return {
    ready: query !== null && availability.key === key && availability.status === "ready",
    loading: query !== null && (availability.key !== key || availability.status === "loading"),
  };
}
