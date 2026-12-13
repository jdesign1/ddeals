"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import HowItWorksContent from "@/components/HowItWorksContent";

export default function HowItWorksOverlay({ onClose }: { onClose: () => void }) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const overlay = overlayRef.current;
      if (!overlay) return;
      const focusable = Array.from(
        overlay.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.getElementById("global-header-menu-btn")?.focus();
    };
  }, [onClose]);

  // Keep the full-screen surface opaque on its first paint so Home never
  // flashes through between the loading fallback and this overlay.
  return (
    <motion.div
      ref={overlayRef}
      className="fixed inset-0 z-[100] flex flex-col bg-[#faf8f4] text-stone-900"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-it-works-overlay-title"
      initial={false}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.18, ease: "easeOut" }}
    >
      <div className="shrink-0 border-b border-stone-200/80 bg-[#faf8f4]" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <header className="flex h-14 items-center justify-between px-4">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close How Dodgy Deal works"
            className="flex h-10 w-10 items-center justify-center rounded-full text-stone-900 transition-colors hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-600"
          >
            <X className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
          </button>
          <h1 id="how-it-works-overlay-title" className="dd-type-control dd-type-control-strong text-stone-900">
            How Dodgy Deal works
          </h1>
          <span className="h-10 w-10" aria-hidden="true" />
        </header>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-safe-sm">
        <HowItWorksContent onBrowse={onClose} includePageHeading={false} />
      </div>
    </motion.div>
  );
}
