"use client";

import { useEffect, useState } from "react";

export const DAILY_GAME_UNAVAILABLE_EVENT = "dd-daily-game-unavailable";

export function reportDailyGameUnavailable(query: string) {
  window.dispatchEvent(new CustomEvent(DAILY_GAME_UNAVAILABLE_EVENT, { detail: query }));
}

/** Only advertise a case after the server validates this exact pair and answer. */
export function useDailyGameAvailability(query: string | null, expectedSide: string, scopeKey: string): boolean {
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
      void fetch(`/api/deal-detective/quiz?${query}`, { cache: "no-store", signal: request.signal })
        .then(async (response) => {
          const data = await response.json();
          if (!request.signal.aborted && response.ok && data.correct_side === expectedSide) setVerifiedKey(key);
        })
        .catch(() => { /* Keep availability off until a later successful check. */ });
    };
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    const onUnavailable = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== query) return;
      controller?.abort();
      setVerifiedKey(null);
    };
    check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener(DAILY_GAME_UNAVAILABLE_EVENT, onUnavailable);
    };
  }, [query, expectedSide, key]);

  return query !== null && verifiedKey === key;
}
