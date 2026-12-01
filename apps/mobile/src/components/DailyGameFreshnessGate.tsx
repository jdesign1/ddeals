"use client";

import { reportDailyGameUnavailable } from "@/lib/daily-game-availability";
import { readVerifiedDailyGameChallenge, rememberVerifiedDailyGameChallenge } from "@/lib/daily-game-challenge";
import type { DealDetectiveQuizChallenge } from "@/lib/deal-detective-quiz";
import { useEffect, useRef, useState, type ReactNode } from "react";

export default function DailyGameFreshnessGate({ query, expectedSide, accessToken, onClose, children }: {
  query: string;
  expectedSide: "left" | "right";
  accessToken: string | null;
  onClose: () => void;
  children: (challenge: DealDetectiveQuizChallenge) => ReactNode;
}) {
  const [challenge, setChallenge] = useState<DealDetectiveQuizChallenge | null>(() => readVerifiedDailyGameChallenge(query, expectedSide, accessToken));
  const hadChallengeAtMountRef = useRef(Boolean(challenge));
  const [state, setState] = useState<"loading" | "ready" | "error" | "played">(challenge ? "ready" : "loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (attempt === 0 && hadChallengeAtMountRef.current && readVerifiedDailyGameChallenge(query, expectedSide, accessToken)) return;
    const controller = new AbortController();
    void fetch(`/api/deal-detective/quiz?${query}`, {
      cache: "no-store",
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (response.status === 409 && data?.error === "You’ve played this game today. Come back tomorrow.") {
          if (!controller.signal.aborted) {
            reportDailyGameUnavailable(query);
            setState("played");
          }
          return;
        }
        if (!response.ok || data?.correct_side !== expectedSide
          || typeof data?.challenge_token !== "string" || typeof data?.expires_at !== "number") throw new Error("Unavailable case");
        if (!controller.signal.aborted) {
          const verifiedChallenge = { challenge_token: data.challenge_token, expires_at: data.expires_at };
          rememberVerifiedDailyGameChallenge(query, expectedSide, accessToken, verifiedChallenge);
          setChallenge(verifiedChallenge);
          setState("ready");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          reportDailyGameUnavailable(query);
          setState("error");
        }
      });
    return () => controller.abort();
  }, [query, expectedSide, accessToken, attempt]);

  if (state === "ready" && challenge) return children(challenge);
  return <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
    <p role="status" className="dd-type-secondary text-stone-700">
      {state === "loading" ? "Getting your game ready…" : state === "played" ? "You’ve played this game today. Come back tomorrow." : "This game isn’t available right now."}
    </p>
    {state === "error" && <button type="button" className="dd-btn dd-btn-primary" onClick={() => {
      setState("loading");
      setAttempt((value) => value + 1);
    }}>Try again</button>}
    <button type="button" className="min-h-11 px-4 dd-type-control underline" onClick={onClose}>Close</button>
  </div>;
}
