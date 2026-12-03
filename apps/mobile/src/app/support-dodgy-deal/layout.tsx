import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Support Dodgy Deal",
  description: "Give an optional one-off tip to help keep Dodgy Deal useful for NZ shoppers.",
};

export default function SupportDodgyDealLayout({ children }: { children: ReactNode }) {
  return children;
}
