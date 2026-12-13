"use client";

import { useEffect, useRef, useState } from "react";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { forgetVerifiedDailyGameChallenge, isQuizChallengeFresh, readVerifiedDailyGameChallenge, rememberVerifiedDailyGameChallenge } from "./daily-game-challenge";
import { requestCatalogueRevalidation } from "./catalogue-refresh";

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

export function requestDailyGameCasePoolRefresh() {
  window.dispatchEvent(new Event(DAILY_GAME_CASE_POOL_REFRESH_EVENT));
}

export function requestDailyGameCatalogueRefresh() {
  requestCatalogueRevalidation();
}

/** Only advertise a case after the server validates this exact pair and answer. */
export function useDailyGameAvailability(query: string | null, expectedSide: string, scopeKey: string, accessToken: string | null): { ready: boolean; loading: boolean } {
  const key = JSON.stringify([query, expectedSide, scopeKey]);
  const [availability, setAvailability] = useState<DailyGameAvailabilityState>({ key: null, status: "unavailable" });
  const confirmedAvailabilityKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!query) return;
    if (confirmedAvailabilityKeyRef.current !== key) confirmedAvailabilityKeyRef.current = null;
    let controller: AbortController | null = null;
    let retryTimer: number | null = null;
    let retryAttempt = 0;
    let lastCasePoolRefreshAt = 0;
    let wasBackgrounded = false;
    let lastForegroundRecoveryAt = 0;
    let nativeAppHandle: { remove: () => Promise<void> } | undefined;
    let cancelled = false;
    const clearRetry = () => {
      if (retryTimer === null) return;
      window.clearTimeout(retryTimer);
      retryTimer = null;
    };
    const retry = () => {
      if (confirmedAvailabilityKeyRef.current !== key) setAvailability({ key, status: "loading" });
      const delay = Math.min(1_000 * (2 ** Math.min(retryAttempt, 5)), 30_000);
      retryAttempt = Math.min(retryAttempt + 1, 5);
      retryTimer = window.setTimeout(check, delay);
    };
    const check = () => {
      clearRetry();
      const cachedChallenge = readVerifiedDailyGameChallenge(query, expectedSide, accessToken);
      if (cachedChallenge) {
        controller?.abort();
        controller = null;
        confirmedAvailabilityKeyRef.current = key;
        retryAttempt = 0;
        setAvailability({ key, status: "ready" });
        return;
      }
      controller?.abort();
      const request = new AbortController();
      controller = request;
      if (confirmedAvailabilityKeyRef.current !== key) setAvailability({ key, status: "loading" });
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
              confirmedAvailabilityKeyRef.current = key;
              finishTiming("ready");
              setAvailability({ key, status: "ready" });
              return;
            }
          }
          const message = typeof data?.error === "string" ? data.error.toLowerCase() : "";
          if (response.status === 409 && message.includes("game has updated")) {
            // Keep the same query retrying, but refresh the data source only
            // once per CDN window while the updated publication propagates.
            if (Date.now() - lastCasePoolRefreshAt >= 30_000) {
              lastCasePoolRefreshAt = Date.now();
              if (gameType === "deal-detective") requestDailyGameCasePoolRefresh();
              else requestDailyGameCatalogueRefresh();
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
            confirmedAvailabilityKeyRef.current = null;
            finishTiming("unavailable");
            setAvailability({ key, status: "unavailable" });
          }
        })
        .catch(() => {
          if (!request.signal.aborted) retry();
        });
    };
    const recoverIfStillChecking = () => {
      if (!wasBackgrounded) return;
      wasBackgrounded = false;
      // WKWebView can deliver both appStateChange and visibility/pageshow for
      // the same foreground. Recover an unresolved check once, but leave a
      // confirmed game alone; the game screen validates its challenge on entry.
      if (confirmedAvailabilityKeyRef.current === key || Date.now() - lastForegroundRecoveryAt < 1_000) return;
      lastForegroundRecoveryAt = Date.now();
      check();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") wasBackgrounded = true;
      else recoverIfStillChecking();
    };
    const onPageHide = () => { wasBackgrounded = true; };
    const onPageShow = () => recoverIfStillChecking();
    const onUnavailable = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== query) return;
      controller?.abort();
      clearRetry();
      confirmedAvailabilityKeyRef.current = null;
      setAvailability({ key, status: "unavailable" });
    };
    const onRecheck = (event: Event) => {
      if ((event as CustomEvent<string>).detail === query) check();
    };
    check();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
    window.addEventListener(DAILY_GAME_RECHECK_EVENT, onRecheck);
    if (Capacitor.isNativePlatform()) {
      void App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) wasBackgrounded = true;
        else recoverIfStillChecking();
      }).then((handle) => {
        if (cancelled) void handle.remove();
        else nativeAppHandle = handle;
      });
    }
    return () => {
      cancelled = true;
      controller?.abort();
      clearRetry();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
      window.removeEventListener(DAILY_GAME_RECHECK_EVENT, onRecheck);
      void nativeAppHandle?.remove();
    };
  }, [query, expectedSide, key, accessToken]);

  return {
    ready: query !== null && availability.key === key && availability.status === "ready",
    loading: query !== null && (availability.key !== key || availability.status === "loading"),
  };
}
