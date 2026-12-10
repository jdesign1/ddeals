"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

interface HowItWorksOverlayContextValue {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

const HowItWorksOverlayContext = createContext<HowItWorksOverlayContextValue | null>(null);

export function HowItWorksOverlayProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const value = useMemo(() => ({ isOpen, open, close }), [close, isOpen, open]);

  return <HowItWorksOverlayContext.Provider value={value}>{children}</HowItWorksOverlayContext.Provider>;
}

export function useHowItWorksOverlay() {
  const value = useContext(HowItWorksOverlayContext);
  if (!value) throw new Error("useHowItWorksOverlay must be used within HowItWorksOverlayProvider");
  return value;
}
