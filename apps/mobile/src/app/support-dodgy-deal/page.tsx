"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Heart, LoaderCircle } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import ButtonSpinner from "@/components/ButtonSpinner";
import WinkMascot from "@/components/WinkMascot";
import { usePageHeader } from "@/lib/header-context";
import {
  isNativeAppleSubscriptionsAvailable,
} from "@/lib/native-apple-subscriptions";
import {
  loadAppleTipProducts,
  purchaseAppleTip,
  tipProductLabel,
  type AppleTipProduct,
} from "@/lib/native-apple-tips";

function purchaseErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

export default function SupportDodgyDealPage() {
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const purchaseInFlight = useRef(false);
  const [products, setProducts] = useState<AppleTipProduct[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [purchaseMessage, setPurchaseMessage] = useState<string | null>(null);
  const [tipped, setTipped] = useState(false);
  const nativeAvailable = isNativeAppleSubscriptionsAvailable();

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
      await purchaseAppleTip(selectedProduct.id);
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
    </main>
  );
}
