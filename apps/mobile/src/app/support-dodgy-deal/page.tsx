"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, HandHeart, Heart, LoaderCircle } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import ButtonSpinner from "@/components/ButtonSpinner";
import WinkMascot from "@/components/WinkMascot";
import { useAuthStatus } from "@/lib/auth-context";
import { usePageHeader } from "@/lib/header-context";
import {
  isNativeAppleSubscriptionsAvailable,
} from "@/lib/native-apple-subscriptions";
import {
  finishAppleTipPurchase,
  loadUnfinishedAppleTips,
  loadAppleTipProducts,
  purchaseAppleTip,
  tipProductLabel,
  type AppleTipProduct,
} from "@/lib/native-apple-tips";
import {
  formatDonationAge,
  formatDonationAmount,
  loadDonationHistory,
  readPendingAppleDonations,
  recordAppleDonation,
  removePendingAppleDonation,
  savePendingAppleDonation,
  type DonationHistoryItem,
  type PendingAppleDonation,
} from "@/lib/donation-history";

function purchaseErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

export default function SupportDodgyDealPage() {
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const { user, profile, session, loading: authLoading, isAnonymousSession } = useAuthStatus();
  const purchaseInFlight = useRef(false);
  const [products, setProducts] = useState<AppleTipProduct[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [purchaseMessage, setPurchaseMessage] = useState<string | null>(null);
  const [tipped, setTipped] = useState(false);
  const [showDonorName, setShowDonorName] = useState(false);
  const [donations, setDonations] = useState<DonationHistoryItem[]>([]);
  const [donationCount, setDonationCount] = useState(0);
  const [donationHistoryWarning, setDonationHistoryWarning] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const nativeAvailable = isNativeAppleSubscriptionsAvailable();
  const canShareName = Boolean(user && !isAnonymousSession && profile?.full_name?.trim());

  usePageHeader("Support Dodgy Deal", () => router.back());

  useEffect(() => {
    let cancelled = false;
    void loadAppleTipProducts()
      .then((availableProducts) => {
        if (cancelled) return;
        setProducts(availableProducts);
        setLoadError(false);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [retryCount]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    void (async () => {
      const pendingByTransactionId = new Map(
        readPendingAppleDonations().map((donation) => [donation.transactionId, donation]),
      );
      try {
        const unfinishedTips = await loadUnfinishedAppleTips();
        for (const tip of unfinishedTips) {
          if (pendingByTransactionId.has(tip.transactionId)) continue;
          const donation: PendingAppleDonation = {
            productId: tip.productId,
            transactionId: tip.transactionId,
            signedTransaction: tip.jwsRepresentation,
            accountId: null,
            showName: false,
          };
          pendingByTransactionId.set(tip.transactionId, donation);
          savePendingAppleDonation(donation);
        }
      } catch {
        // Keep the local queue available if StoreKit recovery cannot be read.
      }

      for (const donation of pendingByTransactionId.values()) {
        const sameAccount = Boolean(
          donation.accountId
          && user?.id === donation.accountId
          && !isAnonymousSession
          && session?.access_token,
        );
        try {
          await recordAppleDonation(donation, {
            accessToken: sameAccount ? session?.access_token : null,
            showName: sameAccount && donation.showName,
          });
          removePendingAppleDonation(donation.transactionId);
          if (nativeAvailable) {
            await finishAppleTipPurchase(donation.transactionId, donation.productId);
          }
        } catch {
          // Retry on the next visit; the tip itself has already completed with Apple.
        }
      }

      try {
        const history = await loadDonationHistory();
        if (!cancelled) {
          setDonations(history.donations);
          setDonationCount(history.total);
          setDonationHistoryWarning(null);
        }
      } catch {
        // Keep the optional history section hidden when its public feed is unavailable.
      }
    })();
    return () => { cancelled = true; };
  }, [authLoading, isAnonymousSession, nativeAvailable, session?.access_token, user?.id]);

  useEffect(() => {
    const updateNow = () => setNow(Date.now());
    updateNow();
    const timer = window.setInterval(updateNow, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedProduct = products.find((product) => product.id === selectedProductId)
    ?? products.find((product) => product.id.endsWith(".medium"))
    ?? products[0]
    ?? null;

  const handlePurchase = async () => {
    if (!selectedProduct || purchaseInFlight.current) return;
    purchaseInFlight.current = true;
    setBusy(true);
    setPurchaseMessage(null);
    try {
      const linkedAccountId = user && !isAnonymousSession ? user.id : null;
      const transaction = await purchaseAppleTip(selectedProduct.id, linkedAccountId);
      const donation: PendingAppleDonation = {
        productId: transaction.productId,
        transactionId: transaction.transactionId,
        signedTransaction: transaction.jwsRepresentation,
        accountId: linkedAccountId,
        showName: canShareName && showDonorName,
      };
      savePendingAppleDonation(donation);
      let recorded = false;
      try {
        await recordAppleDonation(donation, {
          accessToken: linkedAccountId ? session?.access_token : null,
          showName: donation.showName,
        });
        recorded = true;
        removePendingAppleDonation(donation.transactionId);
        setDonationHistoryWarning(null);
        try {
          await finishAppleTipPurchase(donation.transactionId, donation.productId);
        } catch {
          // StoreKit can retry finishing later; the verified donation is saved.
        }
      } catch {
        setDonationHistoryWarning("Your tip went through with Apple. We’ll retry adding it to the donations history the next time you open this page.");
      }
      if (recorded) {
        try {
          const history = await loadDonationHistory();
          setDonations(history.donations);
          setDonationCount(history.total);
        } catch {
          // The donation was recorded; the optional feed can refresh next time.
        }
      }
      setTipped(true);
    } catch (error) {
      const code = purchaseErrorCode(error);
      if (code === "PENDING") {
        setPurchaseMessage("Apple is waiting for approval. If approved, your tip will complete through Apple.");
      } else if (code !== "USER_CANCELLED") {
        setPurchaseMessage("Apple couldn’t complete the tip. Please try again.");
      }
    } finally {
      purchaseInFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="flex flex-col gap-4 bg-fair-50/70 px-5 py-5 pb-safe-sm">
      <section className="rounded-[2rem] border border-fair-100 bg-white px-5 pb-6 pt-5 text-center" aria-labelledby="support-dodgy-deal-title">
        <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-fair-50" aria-hidden="true">
          <WinkMascot className="wink-mascot--evidence" />
        </div>
        <p className="mt-4 font-display text-lg font-extrabold text-ink-950">Dodgy Deal</p>
        <h1 id="support-dodgy-deal-title" className="mx-auto mt-2 max-w-xs font-display text-2xl font-extrabold leading-8 tracking-tight text-stone-900">
          Help keep prices honest
        </h1>
        <p className="mx-auto mt-3 max-w-sm dd-type-body text-stone-600">
          Your tip helps us keep checking supermarket prices and improving Dodgy Deal for NZ shoppers.
        </p>
      </section>

      {tipped ? (
        <section className="flex flex-col items-center gap-4 rounded-[2rem] border border-fair-200 bg-fair-50 px-5 py-8 text-center" aria-live="polite">
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, scale: 0.55 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 18, mass: 0.7 }}
            aria-hidden="true"
          >
            <CheckCircle2 className="h-12 w-12 text-fair-700" />
          </motion.div>
          <h2 className="dd-type-section text-stone-900">Thanks for backing us!</h2>
          <p className="dd-type-body text-stone-600">Your one-off tip went through with Apple. We appreciate the support.</p>
          <button type="button" onClick={() => router.replace("/")} className="dd-btn dd-btn-primary mt-2 w-full cursor-pointer">
            Back to Check deals
          </button>
        </section>
      ) : (
        <section className="rounded-[2rem] border border-stone-200 bg-white p-5" aria-labelledby="support-options-title">
          <div className="flex items-center gap-2">
            <Heart className="h-5 w-5 text-fair-700" aria-hidden="true" />
            <h2 id="support-options-title" className="dd-type-section text-stone-900">Give a one-off tip</h2>
          </div>
          <p className="mt-2 dd-type-secondary text-stone-600">
            Completely optional. No subscription starts, and a tip doesn’t change your access or the deal verdicts.
          </p>

          {loading ? (
            <div className="mt-5 flex min-h-32 items-center justify-center" role="status" aria-label="Loading Apple support options">
              <LoaderCircle className="h-6 w-6 animate-spin text-stone-500 motion-reduce:animate-none" aria-hidden="true" />
            </div>
          ) : !nativeAvailable ? (
            <p className="mt-5 rounded-xl bg-stone-50 px-4 py-4 dd-type-secondary text-stone-600">
              One-off tips are available in the iOS app. Open Dodgy Deal on your iPhone to choose a tip.
            </p>
          ) : products.length === 0 ? (
            <div className="mt-5 rounded-xl bg-stone-50 px-4 py-4">
              <p role="status" className="dd-type-secondary text-stone-600">
                {loadError
                  ? "Apple support options couldn’t be loaded. Please update the app and try again."
                  : "Apple support options aren’t available yet. Please check back soon."}
              </p>
              {loadError && (
                <button
                  type="button"
                  onClick={() => { setLoading(true); setRetryCount((count) => count + 1); }}
                  className="mt-3 dd-type-control font-semibold text-fair-800 underline underline-offset-2"
                >
                  Try again
                </button>
              )}
            </div>
          ) : (
            <>
              <fieldset className="mt-5 grid gap-2.5" disabled={busy}>
                <legend className="sr-only">Choose a one-off tip amount</legend>
                {products.map((product) => {
                  const selected = selectedProduct?.id === product.id;
                  return (
                    <label key={product.id} className="cursor-pointer">
                      <input
                        type="radio"
                        name="tip-amount"
                        value={product.id}
                        checked={selected}
                        onChange={() => setSelectedProductId(product.id)}
                        className="peer sr-only"
                      />
                      <span className={`flex min-h-16 items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink-700 ${selected ? "border-fair-500 bg-fair-50" : "border-stone-200 bg-white hover:bg-stone-50"}`}>
                        <span className="flex items-center gap-3">
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-fair-700" : "border-stone-400"}`} aria-hidden="true">
                            {selected && <span className="h-2.5 w-2.5 rounded-full bg-fair-700" />}
                          </span>
                          <span className="dd-type-control text-stone-900">{tipProductLabel(product.id)}</span>
                        </span>
                        <span className="shrink-0 font-display text-lg font-extrabold text-ink-950">{product.displayPrice}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              {canShareName && (
                <div className="mt-4 rounded-xl bg-stone-50 px-4 py-3">
                  <label className="flex cursor-pointer items-start gap-3 dd-type-secondary text-stone-700">
                    <input
                      type="checkbox"
                      checked={showDonorName}
                      onChange={(event) => setShowDonorName(event.target.checked)}
                      disabled={busy}
                      className="mt-0.5 h-4 w-4 accent-emerald-700"
                    />
                    <span>Show my profile name in the public donations history.</span>
                  </label>
                  <p className="ml-7 mt-1 dd-type-meta text-stone-500">Your tip amount is shown either way. Otherwise, your name appears as Anonymous.</p>
                </div>
              )}
              <button
                type="button"
                disabled={busy || !selectedProduct}
                aria-busy={busy}
                onClick={() => void handlePurchase()}
                className="dd-btn dd-btn-primary mt-6 flex w-full cursor-pointer items-center justify-center gap-2"
              >
                {busy && <ButtonSpinner className="h-5 w-5" />}
                {busy ? "Waiting for Apple…" : `Tip ${selectedProduct?.displayPrice} once`}
              </button>
              {purchaseMessage && <p role="status" className="mt-3 rounded-xl bg-stone-50 px-4 py-3 dd-type-secondary text-stone-700">{purchaseMessage}</p>}
              <p className="mt-3 text-center dd-type-meta text-stone-500">Apple handles the payment. This is a one-off tip, not Dodgy Deal Plus.</p>
            </>
          )}
        </section>
      )}

      {donations.length > 0 && (
        <section className="overflow-hidden rounded-[2rem] border border-stone-200 bg-white" aria-labelledby="donation-history-title">
          <div className="border-b border-stone-100 px-5 py-4">
            <h2 id="donation-history-title" className="dd-type-section text-stone-900">
              Donations ({new Intl.NumberFormat("en-NZ", { notation: "compact", maximumFractionDigits: 1 }).format(donationCount)})
            </h2>
          </div>
          <ol className="divide-y divide-stone-100 px-4">
            {donations.map((donation) => (
              <li key={donation.id} className="flex items-center gap-4 py-4">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-emerald-50" aria-hidden="true">
                  <HandHeart className="h-7 w-7 text-emerald-700" strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg leading-6 text-stone-800">{donation.donor_name ?? "Anonymous"}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-base leading-6 text-stone-500">
                    <strong className="font-extrabold text-stone-900">{formatDonationAmount(donation.amount_milliunits, donation.currency_code)}</strong>
                    <span aria-hidden="true">•</span>
                    <time dateTime={donation.donated_at}>{now === null ? "" : formatDonationAge(donation.donated_at, now)}</time>
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {donationHistoryWarning && tipped && (
        <p role="status" className="rounded-xl bg-stone-50 px-4 py-3 dd-type-secondary text-stone-600">
          {donationHistoryWarning}
        </p>
      )}
    </main>
  );
}
