"use client";

import { useRouter } from "next/navigation";
import { usePageHeader } from "@/lib/header-context";

export default function CommunityModerationPage() {
  const router = useRouter();
  usePageHeader("Automated tip checks", () => router.back());

  return (
    <main className="flex flex-col gap-4 px-5 py-6 pb-10">
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <h1 className="font-display text-2xl font-extrabold leading-7 text-stone-900">Automated tip checks</h1>
        <p className="mt-2 text-sm leading-5 text-stone-600">
          Tips with complete price details from email-confirmed accounts are checked and published automatically. Tips that fail a high-confidence safety check are declined, not sent to a human review queue.
        </p>
      </section>
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <h2 className="font-display text-lg font-extrabold text-stone-900">Reports</h2>
        <p className="mt-2 text-sm leading-5 text-stone-600">
          A published tip is hidden automatically after three distinct, email-confirmed accounts at least seven days old report it within 24 hours.
        </p>
      </section>
    </main>
  );
}
