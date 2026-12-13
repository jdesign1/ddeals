import { useCallback, useEffect, useState } from "react";
import { fetchCommunityProfileSummary } from "@/lib/community-notes-api";
import { getCommunityDetectiveRank } from "@/lib/community-reputation";

export function useDetectiveRank(accessToken: string | null): { rankLabel: string | null; refreshRank: () => void } {
  const [rankState, setRankState] = useState<{ accessToken: string; label: string } | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    if (!accessToken) return;

    const controller = new AbortController();
    void fetchCommunityProfileSummary(accessToken, controller.signal)
      .then((summary) => {
        setRankState({
          accessToken,
          label: getCommunityDetectiveRank(
            summary.tips_shared,
            summary.helpful_received,
            summary.deal_detective_quiz_correct,
          ).label,
        });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
      });

    return () => controller.abort();
  }, [accessToken, refreshVersion]);

  const refreshRank = useCallback(() => setRefreshVersion((version) => version + 1), []);
  return { rankLabel: accessToken && rankState?.accessToken === accessToken ? rankState.label : null, refreshRank };
}
