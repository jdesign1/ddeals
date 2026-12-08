"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { CommunityProfileStats } from "@/components/CommunityProfileSummary";
import CommunityProfileDetails from "@/components/CommunityProfileDetails";
import type { LeaderboardEntry } from "@/components/DealDetectiveStreakLeaderboard";
import { fetchCommunityPublicProfileByAuthorId, type CommunityProfileSummary } from "@/lib/community-notes-api";

function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase() ?? "").join("") || "D";
}

type ProfileLoadState =
  | { authorId: string; status: "loading" }
  | { authorId: string; status: "ready"; summary: CommunityProfileSummary }
  | { authorId: string; status: "error"; message: string };

export default function DealDetectiveStreakProfile({ entry }: { entry: LeaderboardEntry }) {
  const prefersReducedMotion = useReducedMotion();
  const [profileState, setProfileState] = useState<ProfileLoadState>({ authorId: entry.user_id, status: "loading" });
  const profileMatches = profileState.authorId === entry.user_id;
  const loading = !profileMatches || profileState.status === "loading";
  const visibleSummary = profileMatches && profileState.status === "ready" ? profileState.summary : null;
  const visibleError = profileMatches && profileState.status === "error" ? profileState.message : null;

  useEffect(() => {
    const controller = new AbortController();
    fetchCommunityPublicProfileByAuthorId(entry.user_id, controller.signal)
      .then((nextSummary) => {
        if (controller.signal.aborted) return;
        setProfileState({ authorId: entry.user_id, status: "ready", summary: nextSummary });
      })
      .catch((nextError: unknown) => {
        if (controller.signal.aborted || (nextError instanceof DOMException && nextError.name === "AbortError")) return;
        setProfileState({
          authorId: entry.user_id,
          status: "error",
          message: nextError instanceof Error ? nextError.message : "This shopper profile is unavailable right now.",
        });
      });

    return () => controller.abort();
  }, [entry.user_id]);

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" }}
      className="space-y-4"
      aria-busy={loading}
    >
      <div className="flex items-center gap-3">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-fair-100 font-display text-xl font-extrabold text-fair-800 ring-2 ring-fair-200/70" aria-hidden="true">
          {initials(entry.display_name)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold text-stone-900">{entry.display_name}</p>
          <p className="mt-1 dd-type-meta text-stone-500">Public Deal Detective profile</p>
        </div>
      </div>

      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4" aria-label="Deal Detective streaks">
        <p className="dd-type-control dd-type-control-strong text-amber-950">Winning streaks</p>
        <div className="mt-3 grid grid-cols-2 divide-x divide-amber-200 rounded-xl border border-amber-200 bg-white py-3">
          <div className="px-3 text-center">
            <p className="font-display text-xl font-extrabold tabular-nums text-amber-800">{entry.current_streak}</p>
            <p className="mt-0.5 dd-type-meta text-stone-500">Current</p>
          </div>
          <div className="px-3 text-center">
            <p className="font-display text-xl font-extrabold tabular-nums text-amber-800">{entry.best_streak}</p>
            <p className="mt-0.5 dd-type-meta text-stone-500">Personal best</p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-stone-200 bg-stone-50 p-4" aria-busy={loading}>
        <p className="dd-type-control dd-type-control-strong text-stone-900">Community activity</p>
        <CommunityProfileStats summary={visibleSummary} loading={loading} error={visibleError} isDark={false} showCommunityRank={false} />
      </section>

      {visibleSummary && (
        <CommunityProfileDetails
          city={visibleSummary.city}
          favoriteStoreBranch={visibleSummary.favorite_store_branch}
          quote={visibleSummary.profile_quote}
          isDark={false}
        />
      )}
    </motion.div>
  );
}
