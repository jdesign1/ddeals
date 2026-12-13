import { useEffect, useState } from "react";
import { fetchCommunityProfileSummary } from "@/lib/community-notes-api";
import { getCommunityDetectiveRank } from "@/lib/community-reputation";

export function useDetectiveRank(accessToken: string | null, updatedRank?: string | null): string | null {
  const [currentRank, setCurrentRank] = useState<string | null>(null);

  useEffect(() => {
    setCurrentRank(null);
    if (!accessToken) return;

    const controller = new AbortController();
    void fetchCommunityProfileSummary(accessToken, controller.signal)
      .then((summary) => {
        setCurrentRank(getCommunityDetectiveRank(
          summary.tips_shared,
          summary.helpful_received,
          summary.deal_detective_quiz_correct,
        ).label);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
      });

    return () => controller.abort();
  }, [accessToken]);

  return accessToken ? updatedRank ?? currentRank : null;
}
