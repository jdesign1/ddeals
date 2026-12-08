"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

export interface LeaderboardEntry {
  user_id: string;
  position: number;
  display_name: string;
  city: string | null;
  best_streak: number;
  current_streak: number;
}

type LoadState =
  | { token: string; status: "loading"; entries: [] }
  | { token: string; status: "ready"; entries: LeaderboardEntry[]; hasMore: boolean }
  | { token: string; status: "error"; entries: []; message: string };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toLocaleUpperCase() ?? "").join("") || "D";
}

export default function DealDetectiveStreakLeaderboard({
  accessToken,
  onSelectProfile,
}: {
  accessToken: string | null;
  onSelectProfile: (entry: LeaderboardEntry) => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [state, setState] = useState<LoadState>({ token: accessToken ?? "", status: "loading", entries: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;

    const controller = new AbortController();
    void fetch("/api/deal-detective/streaks", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as { entries?: LeaderboardEntry[]; has_more?: boolean; error?: string } | null;
        if (!response.ok) throw new Error(payload?.error ?? "The leaderboard couldn’t load right now.");
        setState({ token: accessToken, status: "ready", entries: Array.isArray(payload?.entries) ? payload.entries : [], hasMore: payload?.has_more === true });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setState({
          token: accessToken,
          status: "error",
          entries: [],
          message: error instanceof Error ? error.message : "The leaderboard couldn’t load right now.",
        });
      });

    return () => controller.abort();
  }, [accessToken]);

  const loadMore = async () => {
    if (!accessToken || state.status !== "ready" || !state.hasMore || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const response = await fetch(`/api/deal-detective/streaks?offset=${state.entries.length}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null) as { entries?: LeaderboardEntry[]; has_more?: boolean; error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "More streaks couldn’t load right now.");
      setState((current) => current.token === accessToken && current.status === "ready"
        ? {
            ...current,
            entries: [...current.entries, ...(Array.isArray(payload?.entries) ? payload.entries : [])],
            hasMore: payload?.has_more === true,
          }
        : current);
    } catch (error) {
      setLoadMoreError(error instanceof Error ? error.message : "More streaks couldn’t load right now.");
    } finally {
      setLoadingMore(false);
    }
  };

  if (!accessToken) {
    return <p className="rounded-2xl border border-stone-200 bg-white px-4 py-5 dd-type-secondary text-stone-600" role="status">Sign in to see the streak leaderboard.</p>;
  }
  if (state.token !== accessToken) {
    return <LoadingLeaderboard />;
  }
  if (state.status === "loading") {
    return <LoadingLeaderboard />;
  }
  if (state.status === "error") {
    return (
      <motion.p
        initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" }}
        className="rounded-2xl border border-stone-200 bg-white px-4 py-5 dd-type-secondary text-stone-600"
        role="alert"
      >
        {state.message}
      </motion.p>
    );
  }
  if (state.entries.length === 0) {
    return (
      <motion.p
        initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" }}
        className="rounded-2xl border border-stone-200 bg-white px-4 py-5 dd-type-secondary text-stone-600"
        role="status"
      >
        No public streaks yet. Share a tip and play Deal Detective to join in.
      </motion.p>
    );
  }

  return (
    <motion.ol
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.3, ease: "easeOut" }}
      className="flex flex-col gap-2"
      aria-label="Deal Detective streak rankings"
    >
      {state.entries.map((entry, index) => (
        <motion.li
          key={entry.user_id}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.22, ease: "easeOut", delay: Math.min(index * 0.02, 0.2) }}
          className="min-w-0"
        >
          <button
            type="button"
            onClick={() => onSelectProfile(entry)}
            aria-label={`${entry.display_name}, rank ${entry.position}, best streak ${entry.best_streak} wins. View public profile.`}
            className="group flex min-h-16 w-full min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3 py-3 text-left shadow-xs transition-[border-color,background-color,box-shadow] hover:border-fair-300 hover:bg-fair-50/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600 focus-visible:ring-offset-2"
          >
            <span className="w-7 shrink-0 text-center font-display text-sm font-extrabold tabular-nums text-stone-500">{entry.position}</span>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-fair-100 dd-type-control dd-type-control-strong text-fair-800" aria-hidden="true">{initials(entry.display_name)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate dd-type-control dd-type-control-strong text-stone-900">{entry.display_name}</span>
              <span className="block truncate dd-type-meta text-stone-500">{entry.city || "NZ shopper"}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block font-display text-lg font-extrabold tabular-nums text-amber-800">{entry.best_streak}</span>
              <span className="block dd-type-meta text-stone-500">best</span>
            </span>
          </button>
        </motion.li>
      ))}
      {loadMoreError && <li className="dd-type-meta text-alert-700" role="alert">{loadMoreError}</li>}
      {state.hasMore && (
        <li>
          <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="dd-btn dd-btn-outline-muted min-h-11 w-full cursor-pointer disabled:cursor-wait disabled:opacity-60">
            {loadingMore ? "Loading more…" : "Show more streaks"}
          </button>
        </li>
      )}
    </motion.ol>
  );
}

function LoadingLeaderboard() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading public streaks" aria-live="polite">
      <p className="dd-type-secondary text-stone-600">Loading public streaks…</p>
      <div className="space-y-2" aria-hidden="true">
        {[0, 1, 2].map((item) => (
          <div key={item} className="flex min-h-16 items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3 py-3 shadow-xs motion-safe:animate-pulse">
            <span className="h-4 w-7 rounded bg-stone-100" />
            <span className="h-10 w-10 rounded-full bg-stone-100" />
            <span className="flex-1 space-y-2">
              <span className="block h-3 w-2/3 rounded bg-stone-100" />
              <span className="block h-3 w-1/3 rounded bg-stone-100" />
            </span>
            <span className="h-6 w-7 rounded bg-stone-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
