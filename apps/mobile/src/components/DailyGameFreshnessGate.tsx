"use client";

import { reportDailyGameUnavailable } from "@/lib/daily-game-availability";
import { useEffect, useState, type ReactNode } from "react";

export default function DailyGameFreshnessGate({ query, expectedSide, onClose, children }: {
  query: string;
  expectedSide: "left" | "right";
  onClose: () => void;
  children: ReactNode;
}) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/deal-detective/quiz?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || data.correct_side !== expectedSide) throw new Error("Unavailable case");
        if (!controller.signal.aborted) setState("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          reportDailyGameUnavailable(query);
          setState("error");
        }
      });
    return () => controller.abort();
  }, [query, expectedSide, attempt]);

  if (state === "ready") return children;
  return <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
    <p role="status" className="dd-type-secondary text-stone-700">
      {state === "loading" ? "Getting your game ready…" : "This game isn’t available right now."}
    </p>
    {state === "error" && <button type="button" className="dd-btn dd-btn-primary" onClick={() => {
      setState("loading");
      setAttempt((value) => value + 1);
    }}>Try again</button>}
    <button type="button" className="min-h-11 px-4 dd-type-control underline" onClick={onClose}>Close</button>
  </div>;
}
