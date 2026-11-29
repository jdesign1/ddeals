"use client";

import { useEffect, useState } from "react";
import { fetchRecentSpecialPriceDrops, type RecentSpecialPriceDrop } from "@dodgey-deals/shared";
import { supabaseConfig } from "./config";

const EMPTY: RecentSpecialPriceDrop[] = [];
// Home and Market Watch share the small supporting request. Never mix publications.
const requests = new Map<string, { expires: number; promise: Promise<RecentSpecialPriceDrop[]> }>();
function load(publicationKey: string): Promise<RecentSpecialPriceDrop[]> {
  const existing = requests.get(publicationKey);
  if (existing && existing.expires > Date.now()) return existing.promise;
  const controller = new AbortController();
  // Optional discovery content must not hold the initial screen for 15s.
  const timeout = setTimeout(() => controller.abort(), 5000);
  const promise = fetchRecentSpecialPriceDrops(supabaseConfig, controller.signal)
    .catch(() => {
      if (requests.get(publicationKey)?.promise === promise) requests.delete(publicationKey);
      return EMPTY;
    }).finally(() => clearTimeout(timeout));
  if (requests.size >= 2) requests.delete(requests.keys().next().value!);
  requests.set(publicationKey, { expires: Date.now() + 5 * 60000, promise });
  return promise;
}

export function useRecentSpecialPriceDropState(publicationKey: string | null, complete: boolean, enabled = true) {
  const [state, setState] = useState<{ key: string; drops: RecentSpecialPriceDrop[] } | null>(null);
  useEffect(() => {
    if (!enabled || !complete || !publicationKey) return;
    let active = true;
    void load(publicationKey).then((drops) => { if (active) setState({ key: publicationKey, drops }); });
    return () => { active = false; };
  }, [publicationKey, complete, enabled]);
  return {
    drops: complete && state?.key === publicationKey ? state.drops : EMPTY,
    initialLoading: enabled && complete && !!publicationKey && state === null,
  };
}

export function useRecentSpecialPriceDrops(publicationKey: string | null, complete: boolean, enabled = true) {
  return useRecentSpecialPriceDropState(publicationKey, complete, enabled).drops;
}
