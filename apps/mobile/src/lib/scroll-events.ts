export const CHECK_DEALS_HEADER_SCROLL_EVENT = "dodgey-deals:check-deals-header-scroll";
export const CHECK_DEALS_SCROLL_POSITION_EVENT = "dodgey-deals:check-deals-scroll-position";
export const CHECK_DEALS_SCROLL_TO_TOP_EVENT = "dodgey-deals:check-deals-scroll-to-top";
export const HOME_SEARCH_DOCK_EVENT = "dodgey-deals:home-search-dock";
export const HOME_BELT_ORDER_OPEN_EVENT = "dodgey-deals:home-belt-order-open";
export const STICKY_BOTTOM_BOUNCE_GUARD_PX = 24;

let settingsScrollTop = 0;
let pendingCheckDealsScrollToTop = false;
let homeSearchDocked = false;

/** Share the Home search bar's dock state between its landing and nav views. */
export function publishHomeSearchDocked(docked: boolean): void {
  if (typeof window === "undefined" || homeSearchDocked === docked) return;
  homeSearchDocked = docked;
  window.dispatchEvent(new CustomEvent<boolean>(HOME_SEARCH_DOCK_EVENT, { detail: docked }));
}

export function subscribeToHomeSearchDocked(onChange: (docked: boolean) => void): () => void {
  if (typeof window === "undefined") return () => undefined;

  const handleChange = (event: Event) => {
    const docked = (event as CustomEvent<boolean>).detail;
    if (typeof docked === "boolean") onChange(docked);
  };

  window.addEventListener(HOME_SEARCH_DOCK_EVENT, handleChange);
  onChange(homeSearchDocked);
  return () => window.removeEventListener(HOME_SEARCH_DOCK_EVENT, handleChange);
}

/** Capture Settings' custom scroll surface before App Router can reset it. */
export function captureSettingsScrollPosition(): void {
  if (typeof document === "undefined") return;
  const scrollSurface = document.querySelector<HTMLElement>(".mobile-scroll-surface");
  settingsScrollTop = scrollSurface?.scrollTop ?? 0;
}

export function getCapturedSettingsScrollPosition(): number {
  return settingsScrollTop;
}

/**
 * iOS can emit a short run of scroll events while rubber-banding at the
 * bottom of an overflow scroller. Those events can look like alternating
 * up/down movement to sticky toolbar reveal logic, even though the user has
 * not changed direction. Keep the guard shared by Check Deals and the
 * full-screen search so both sticky stacks treat the bottom edge alike.
 */
export function isNearScrollBottom(element: HTMLElement, scrollTop = element.scrollTop): boolean {
  const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
  return maxScrollTop > 0 && maxScrollTop - scrollTop <= STICKY_BOTTOM_BOUNCE_GUARD_PX;
}

export function publishCheckDealsHeaderVisibility(hidden: boolean): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<boolean>(CHECK_DEALS_HEADER_SCROLL_EVENT, { detail: hidden }));
}

export function subscribeToCheckDealsHeaderVisibility(onChange: (hidden: boolean) => void): () => void {
  if (typeof window === "undefined") return () => undefined;

  const handleChange = (event: Event) => {
    const hidden = (event as CustomEvent<boolean>).detail;
    if (typeof hidden === "boolean") onChange(hidden);
  };

  window.addEventListener(CHECK_DEALS_HEADER_SCROLL_EVENT, handleChange);
  return () => window.removeEventListener(CHECK_DEALS_HEADER_SCROLL_EVENT, handleChange);
}

export function publishCheckDealsScrollPosition(scrollTop: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<number>(CHECK_DEALS_SCROLL_POSITION_EVENT, { detail: scrollTop }));
}

export function publishCheckDealsScrollToTop(): void {
  if (typeof window === "undefined") return;
  pendingCheckDealsScrollToTop = true;
  window.dispatchEvent(new Event(CHECK_DEALS_SCROLL_TO_TOP_EVENT));
}

/** Consume a top-reset request if it arrived before Check Deals mounted. */
export function consumePendingCheckDealsScrollToTop(): boolean {
  if (!pendingCheckDealsScrollToTop) return false;
  pendingCheckDealsScrollToTop = false;
  return true;
}

export function subscribeToCheckDealsScrollPosition(onChange: (scrollTop: number) => void): () => void {
  if (typeof window === "undefined") return () => undefined;

  const handleChange = (event: Event) => {
    const scrollTop = (event as CustomEvent<number>).detail;
    if (typeof scrollTop === "number") onChange(scrollTop);
  };

  window.addEventListener(CHECK_DEALS_SCROLL_POSITION_EVENT, handleChange);
  return () => window.removeEventListener(CHECK_DEALS_SCROLL_POSITION_EVENT, handleChange);
}
