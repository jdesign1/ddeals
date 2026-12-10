"use client";

import { useRouter } from "next/navigation";
import HowItWorksContent from "@/components/HowItWorksContent";
import { usePageHeader } from "@/lib/header-context";

/** Direct-link fallback. In-app navigation opens the content as an overlay. */
export default function HowItWorksPage() {
  const router = useRouter();
  usePageHeader("How Dodgy Deal works", () => router.back());

  return <HowItWorksContent />;
}
