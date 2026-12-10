"use client";

import { type ReactNode, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { Plus, Search } from "lucide-react";
import { usePageHeader } from "@/lib/header-context";

/**
 * "How Dodgy Deal works" -- ported from Prototype/index.html's
 * `HowItWorksTab` (2026-08-12, per Jay's ask to add the prototype's profile
 * menu items to the app; see `AppHeader.tsx`'s own doc comment for the full
 * menu-items decision). Reached from the profile menu, available whether
 * signed in or out (no auth gate) -- matches the prototype's own menu,
 * where this was always the first item regardless of login state.
 *
 * A real route with its own header override (`usePageHeader`, back
 * button), same pattern the deal-assessment page already established, not
 * a modal the way the prototype renders it (this app has a real router;
 * every other screen here is already a real route too).
 *
 * Deliberate content change from the prototype, flagged rather than
 * silently ported: the prototype's third "how to use" step ("Get deal
 * warnings... receive proactive warnings when tracked list products have
 * their prices changed") describes a push-alert feature that doesn't exist
 * in apps/mobile -- there's no notifications/alerts system here, only the
 * real deal-assessment page (tap a product -> see its verdict). Rather
 * than promise a feature this app doesn't have, that step was swapped for
 * "Check any deal," describing what tapping a product card actually does.
 * Everything else (the rating-system definitions, the verdict copy) is
 * ported near-verbatim -- it's genuinely accurate to how this app's own
 * `getAssessmentVerdict` (packages/shared/src/deal-detail.ts) works.
 *
 * App-wide sentence-case sweep (2026-08-13, per Jay's "scan the app to
 * ensure there are no capitals only texts, app should use sentence case"):
 * dropped `uppercase` from the hero eyebrow, `<h1>`, both section
 * headings, the rating-card tag chip, and each numbered step's title, and
 * sentence-cased the source strings that needed it ("Empowering Shoppers"
 * -> "Empowering shoppers", the `<h1>`/page-header title "How Dodgy Deal
 * Works" -> "How Dodgy Deal works", "Our Deal Rating System" -> "Our deal
 * rating system", "How To Use Dodgy Deal" -> "How to use Dodgy Deal",
 * "Best Buy" tag -> "Best buy"). Left the 3 rating badge labels
 * ("Dodgy Deal", "Fair Price", "Real Saver") in the rating badges in Title Case on purpose --
 * these are the app's actual verdict category names (same 3 terms
 * `getAssessmentVerdict` produces and every other verdict badge/heading in
 * the app already renders), not ordinary phrase text, so they get the same
 * proper-noun treatment as "Dodgy Deal" elsewhere rather than becoming
 * "Dodgy deal"/"Fair deal"/"Real saver" here only.
 *
 * The hero `<h1>` referenced just above (once "How Dodgy Deal works") is
 * gone entirely as of the very next request the same day -- Jay: "remove
 * the h1 titles from each page, as we have the title in the top nav bar."
 * It duplicated this page's own `usePageHeader("How Dodgy Deal works", ...)`
 * title one line down the screen, so it came out; the explanatory content
 * remains below the hero image and now follows the Settings page's cleaner
 * bordered sections and inset-row pattern.
 */
export default function HowItWorksPage() {
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const [isMascotImageLoaded, setIsMascotImageLoaded] = useState(false);
  const [loadedEyeSprites, setLoadedEyeSprites] = useState(0);
  const [eyeSpriteFailed, setEyeSpriteFailed] = useState(false);
  const isEyeAnimationReady = isMascotImageLoaded && loadedEyeSprites === 3 && !eyeSpriteFailed && !prefersReducedMotion;
  usePageHeader("How Dodgy Deal works", () => router.back());

  return (
    <>
      <main className="page-paper-surface min-h-full">
        <motion.div
          className="flex flex-col gap-4 px-5 py-6 pb-10"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.24, ease: "easeOut" }}
        >
          <h1 className="sr-only">How Dodgy Deal works</h1>
          <div className="-mx-5 -mt-6 relative aspect-square w-[calc(100%+2.5rem)] overflow-hidden">
            <Image
              src="/how-it-works-dodgy-deal.webp"
              alt="Dodgy Deal mascot spotting a dodgy supermarket deal on his phone beside a shopping basket"
              width={840}
              height={840}
              sizes="100vw"
              preload
              unoptimized
              onLoad={() => setIsMascotImageLoaded(true)}
              className="how-it-works-mascot absolute inset-0 h-full w-full max-w-none object-cover"
            />
            {!prefersReducedMotion && (
              <div
                className={`pointer-events-none absolute inset-0 ${isEyeAnimationReady ? "" : "invisible mascot-eye-animation-pending"}`}
                aria-hidden="true"
              >
                <svg className="absolute inset-0 h-full w-full" viewBox="0 0 840 840">
                  <path
                    className="how-it-works-eye-mask"
                    d="M 388.5 426 Q 393 430 397 437.5 Q 401 445 401.5 454.5 Q 402 464 399 472 Q 396 480 389 488.5 Q 382 497 371.5 502.5 Q 361 508 350.5 508.5 Q 340 509 333 506.5 Q 326 504 320.5 499.5 Q 315 495 310.5 485.5 Q 306 476 306 467 Q 306 458 309.5 449 Q 313 440 318.5 433.5 Q 324 427 333 422 Q 342 417 353.5 416 Q 365 415 374.5 418.5 Q 384 422 388.5 426 Z"
                  />
                  <path
                    className="how-it-works-eye-mask"
                    d="M 486.5 394.5 Q 492 396 498 399.5 Q 504 403 511.5 413 Q 519 423 521 432.5 Q 523 442 521 452.5 Q 519 463 514.5 471 Q 510 479 500.5 486.5 Q 491 494 484.5 496 Q 478 498 470.5 498 Q 463 498 457.5 496.5 Q 452 495 444.5 490 Q 437 485 431 475 Q 425 465 423.5 458 Q 422 451 423.5 439 Q 425 427 431 417.5 Q 437 408 445 402.5 Q 453 397 460 395 Q 467 393 474 393 Q 481 393 486.5 394.5 Z"
                  />
                </svg>
                <Image
                  src="/how-it-works-eye-left.webp"
                  alt=""
                  width={104}
                  height={101}
                  preload
                  unoptimized
                  onLoad={() => setLoadedEyeSprites((loaded) => loaded | 1)}
                  onError={() => setEyeSpriteFailed(true)}
                  className="how-it-works-eye-sprite how-it-works-eye-sprite--left"
                />
                <Image
                  src="/how-it-works-eye-right.webp"
                  alt=""
                  width={108}
                  height={112}
                  preload
                  unoptimized
                  onLoad={() => setLoadedEyeSprites((loaded) => loaded | 2)}
                  onError={() => setEyeSpriteFailed(true)}
                  className="how-it-works-eye-sprite how-it-works-eye-sprite--right"
                />
                <span className="how-it-works-alert-pulse" />
              </div>
            )}
          </div>

          <InfoSection id="how-it-works-intro-title" title="Empowering shoppers">
            <p className="dd-type-body text-stone-600">
              Supermarket specials aren&rsquo;t always what they seem. We track real price history across NZ supermarkets
              to help you spot genuine bargains and avoid fake sales.
            </p>
          </InfoSection>

          <InfoSection id="how-it-works-ratings-title" title="Our deal rating system">
            <ul className="divide-y divide-stone-100">
              <RatingCard
                tag="Dodgy Deal"
                tagClassName="dd-badge-alert"
                description={'An item marked as a "special" that has no real discount, is priced higher than its recent history, or was quietly marked up right before the sale started.'}
              />
              <RatingCard
                tag="Fair Price"
                tagClassName="dd-badge-dodgy"
                description="A genuine but minor price drop, matching typical promotional frequency. Safe to buy, but not a historic low."
              />
              <RatingCard
                tag="Real Saver"
                tagClassName="dd-badge-fair"
                description="A deep, authentic discount well below the recent average price. A genuinely outstanding deal."
              />
            </ul>
          </InfoSection>

          <InfoSection id="how-it-works-steps-title" title="How to use Dodgy Deal">
            <ol className="divide-y divide-stone-100">
              <Step
                title="Search grocery products"
                icon={<Search className="h-5 w-5" strokeWidth={2.25} />}
              >
                Type in a brand or item (like &ldquo;coffee&rdquo; or &ldquo;butter&rdquo;) to see current specials
                across different NZ supermarkets.
              </Step>
              <Step
                title="Add items to your list"
                icon={<Plus className="h-5 w-5" strokeWidth={2.5} />}
              >
                Save products you buy regularly to your own list, so you can check back on them any time.
              </Step>
              <Step
                title="Check any deal"
                icon={<Image src="/logo.svg" alt="" width={20} height={20} className="h-5 w-5 object-contain" />}
              >
                Tap a product to see its real verdict &mdash; Dodgy Deal, Fair Price, or Real Saver &mdash; based on its
                actual recent price history.
              </Step>
            </ol>
          </InfoSection>

          <Link href="/" className="dd-btn dd-btn-primary w-full cursor-pointer text-center font-display">
            Search for deals
          </Link>
        </motion.div>
      </main>
    </>
  );
}

function RatingCard({
  tag,
  tagClassName,
  description,
}: {
  tag: string;
  tagClassName: string;
  description: string;
}) {
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-2">
        <span className={`dd-badge ${tagClassName}`}>{tag}</span>
        <p className="dd-type-secondary text-stone-600">{description}</p>
      </div>
    </li>
  );
}

function InfoSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-stone-200/80 bg-white p-4" aria-labelledby={id}>
      <div className="border-b border-stone-200/80 px-1 pb-3">
        <h2 id={id} className="dd-type-section text-stone-900">{title}</h2>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Step({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-700" aria-hidden="true">
          {icon}
        </span>
        <h3 className="dd-type-control text-stone-900">{title}</h3>
      </div>
      <p className="mt-1 dd-type-secondary text-stone-600">{children}</p>
    </li>
  );
}
