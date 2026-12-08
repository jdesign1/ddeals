"use client";

import { hasEntitlement, SUBSCRIPTION_ENTITLEMENT_KEYS } from "@dodgey-deals/shared";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import ButtonSpinner from "@/components/ButtonSpinner";
import { usePageHeader } from "@/lib/header-context";
import { useSubscriptions } from "@/lib/subscription-context";
import { IOS_SUBSCRIPTIONS_ENABLED } from "@/lib/subscription-config";

export default function SubscriptionSuccessPage() {
  const router = useRouter();
  const { isPremium, loading, error, busyProductId, restoring, refresh } = useSubscriptions();
  const refreshAttemptedRef = useRef(false);
  const mountedRef = useRef(true);
  const [retrying, setRetrying] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const verificationPending = busyProductId !== null || restoring;
  usePageHeader("Subscription active", () => router.back());

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  useEffect(() => {
    if (!IOS_SUBSCRIPTIONS_ENABLED) router.replace("/");
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    if (!IOS_SUBSCRIPTIONS_ENABLED) return () => {
      cancelled = true;
    };
    // Purchase/restore moves here before the entitlement read has caught up.
    // Keep the success route visible during that handoff instead of sending
    // the user back to the subscription page (or the Settings page behind it).
    if (loading || isPremium || verificationPending || error || refreshAttemptedRef.current) return () => {
      cancelled = true;
    };
    refreshAttemptedRef.current = true;
    void refresh().then((nextEntitlements) => {
      if (!cancelled && nextEntitlements && !hasEntitlement(nextEntitlements, SUBSCRIPTION_ENTITLEMENT_KEYS.premiumAccess)) {
        router.replace("/subscribe");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [error, isPremium, loading, refresh, router, verificationPending]);

  if (!IOS_SUBSCRIPTIONS_ENABLED) return null;

  if (loading || !isPremium) {
    return (
      <main className="flex min-h-full items-center justify-center px-5 py-10" aria-busy="true" aria-live="polite">
        {error ? (
          <div className="flex max-w-sm flex-col items-center gap-4 text-center">
            <p role="alert" className="dd-type-secondary text-stone-600">
              We couldn&rsquo;t confirm your subscription yet. Check your connection and try again.
            </p>
            <button
              type="button"
              disabled={loading || retrying}
              aria-busy={retrying}
              onClick={() => {
                if (retrying) return;
                setRetrying(true);
                void refresh().then((nextEntitlements) => {
                  if (mountedRef.current && nextEntitlements && !hasEntitlement(nextEntitlements, SUBSCRIPTION_ENTITLEMENT_KEYS.premiumAccess)) {
                    router.replace("/subscribe");
                  }
                }).finally(() => {
                  if (mountedRef.current) setRetrying(false);
                });
              }}
              className="dd-btn dd-btn-outline cursor-pointer"
            >
              {retrying && <ButtonSpinner />}
              Try again
            </button>
          </div>
        ) : (
          <p className="dd-type-secondary text-stone-600">Confirming your subscription…</p>
        )}
      </main>
    );
  }

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-5 py-10 pb-safe-nav">
      <section className="flex w-full max-w-sm flex-col items-center gap-5 rounded-3xl border border-fair-200 bg-fair-50 px-5 py-8 text-center shadow-sm" aria-labelledby="subscription-success-title">
        <div className="flex flex-col items-center gap-2">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.55 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={prefersReducedMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 18, mass: 0.7 }}
            aria-hidden="true"
          >
            <CheckCircle2 className="h-12 w-12 text-fair-700" />
          </motion.div>
          <h1 id="subscription-success-title" className="dd-type-section text-stone-900">You&rsquo;re subscribed</h1>
          <p className="dd-type-body text-stone-600">Your subscription is active and your paid features are now unlocked.</p>
        </div>
        <p className="dd-type-secondary text-stone-600">Your watchlist, all checks and deal stats are no longer limited.</p>
        <button type="button" onClick={() => router.replace("/")} className="dd-btn dd-btn-primary w-full cursor-pointer">Continue</button>
      </section>
    </main>
  );
}
