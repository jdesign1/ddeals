"use client";

import Image from "next/image";
import WinkMascot from "../../../mobile/src/components/WinkMascot";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { PriceHistoryPoint } from "@dodgey-deals/shared";
import {
  DAILY_DEMO_CASE_LIMIT,
  completeDailyDemoCase,
  newZealandDay,
  readDailyDemoProgress,
  writeDailyDemoProgress,
  type DailyDemoProgress,
} from "./real-deal-daily-progress";

type DealVerdict = "real" | "dodgy";
type DemoItemOrder = [number, number];
type DemoItemOrders = Record<string, DemoItemOrder>;

interface DemoItem {
  id: string;
  productId: string;
  storeId: string;
  name: string;
  brand: string;
  category: string;
  unit: string;
  store: string;
  price: number;
  imageUrl: string;
  verdict: DealVerdict;
  stats: {
    averagePrice: number | null;
    lowestPrice: number | null;
    daysTracked: number;
    priceChanges: number;
  };
}

interface DemoCase {
  id: string;
  items: [DemoItem, DemoItem];
}

interface GameDataResponse {
  cases?: DemoCase[];
}

interface HistoryResponse {
  points?: PriceHistoryPoint[];
}

const RESULT_STEP_DURATION_MS = 1_700;
const HISTORY_CHART_VIEWBOX_WIDTH = 360;
const HISTORY_CHART_AXIS_FONT_SIZE = 12;
const CONFETTI_PIECES = [
  { left: 3, x: -48, y: "7rem", rotation: -42, color: "#22c55e", delay: 0 },
  { left: 9, x: -22, y: "9rem", rotation: 28, color: "#f59e0b", delay: 90 },
  { left: 15, x: 34, y: "8rem", rotation: -24, color: "#6366f1", delay: 170 },
  { left: 21, x: -56, y: "10rem", rotation: 46, color: "#ef4444", delay: 45 },
  { left: 28, x: 26, y: "8rem", rotation: -55, color: "#14b8a6", delay: 220 },
  { left: 35, x: -36, y: "11rem", rotation: 36, color: "#eab308", delay: 120 },
  { left: 42, x: 52, y: "7rem", rotation: -32, color: "#ec4899", delay: 190 },
  { left: 49, x: -18, y: "9rem", rotation: 54, color: "#22c55e", delay: 25 },
  { left: 56, x: 44, y: "10rem", rotation: -48, color: "#f97316", delay: 145 },
  { left: 63, x: -58, y: "11rem", rotation: 25, color: "#6366f1", delay: 260 },
  { left: 70, x: 30, y: "8rem", rotation: -36, color: "#ef4444", delay: 70 },
  { left: 77, x: -26, y: "10rem", rotation: 42, color: "#14b8a6", delay: 235 },
  { left: 84, x: 56, y: "7rem", rotation: -28, color: "#f59e0b", delay: 160 },
  { left: 91, x: -44, y: "9rem", rotation: 50, color: "#22c55e", delay: 105 },
  { left: 97, x: 24, y: "11rem", rotation: -44, color: "#ec4899", delay: 285 },
] as const;

const STORE_LOGOS: Record<string, { src: string; background: string }> = {
  woolworths: { src: "/store-logos/woolworths.svg", background: "#ffffff" },
  paknsave: {
    src: "https://au-images.contentstack.com/v3/assets/blt764dfa8e6eb818cb/blt8ee71f0335474ac5/69277547ac1a413bbe0f38d8/fs118378-pak-n-save-square.jpg?crop=408,306,x48,y100&width=128&height=96&format=webp&quality=80",
    background: "#ffed00",
  },
  newworld: {
    src: "https://au-images.contentstack.com/v3/assets/blt3febb09f1eb825b2/blt6c3a4fc231d04da8/693b4f616403dec744ab1b6f/nz-logo.jpg?crop=1100,1060,x200,y90&width=132&height=128&fit=bounds&format=webp&quality=80",
    background: "#ffffff",
  },
  foursquare: { src: "/store-logos/foursquare.svg", background: "#009639" },
  supervalue: { src: "/store-logos/supervalue.svg", background: "#d71920" },
};

const STORE_ALIASES: [string, string][] = [
  ["paknsave", "paknsave"],
  ["newworld", "newworld"],
  ["woolworth", "woolworths"],
  ["foursquare", "foursquare"],
  ["supervalue", "supervalue"],
];

function currency(value: number): string {
  return new Intl.NumberFormat("en-NZ", { style: "currency", currency: "NZD" }).format(value);
}

function shuffle<T>(values: T[]): T[] {
  const shuffled = [...values];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const otherIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[otherIndex]] = [shuffled[otherIndex], shuffled[index]];
  }
  return shuffled;
}

function createItemOrders(cases: DemoCase[]): DemoItemOrders {
  return Object.fromEntries(cases.map(({ id }) => [id, Math.random() < 0.5 ? [0, 1] : [1, 0]])) as DemoItemOrders;
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function DailyDemoFinish({ completedCount, headingRef }: { completedCount: number; headingRef: RefObject<HTMLHeadingElement | null> }) {
  const reachedLimit = completedCount >= DAILY_DEMO_CASE_LIMIT;
  return (
    <div className="real-deal-finish" role="status">
      <span className="real-deal-finish-label">Case closed</span>
      <h2 id="real-deal-title" ref={headingRef} tabIndex={-1}>{reachedLimit ? "Great work, detective." : "All caught up, detective."}</h2>
      <p>{reachedLimit
        ? "You’ve checked your three cases for today. Come back tomorrow for another go."
        : "You’ve checked the live cases available right now. Check back when specials change."}</p>
      <a className="real-deal-button real-deal-button--primary" href="#how-it-works">See how Dodgy Deal works</a>
    </div>
  );
}

function RetailerBadge({ store }: { store: string }) {
  const [failed, setFailed] = useState(false);
  const normalized = store.toLowerCase().replace(/[^a-z]/g, "");
  const logoKey = STORE_ALIASES.find(([alias]) => normalized.includes(alias))?.[1];
  const logo = logoKey ? STORE_LOGOS[logoKey] : null;
  const initials = store.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

  if (!logo || failed) return <span className="demo-retailer-mark demo-retailer-mark--fallback" aria-hidden="true">{initials}</span>;
  return (
    <span className={`demo-retailer-mark demo-retailer-mark--${logoKey}`} style={{ backgroundColor: logo.background }} aria-hidden="true">
      <Image src={logo.src} alt="" width={30} height={30} unoptimized onError={() => setFailed(true)} />
    </span>
  );
}

function ProductPhoto({ item, compact = false }: { item: DemoItem; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`real-deal-photo${compact ? " real-deal-photo--compact" : ""}`}>
      {!failed ? (
        <Image
          src={item.imageUrl}
          alt={item.name}
          width={compact ? 72 : 148}
          height={compact ? 72 : 148}
          sizes={compact ? "72px" : "(max-width: 720px) 112px, 148px"}
          unoptimized
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="real-deal-photo-fallback" aria-label={`${item.name} image unavailable`}>Image unavailable</span>
      )}
    </div>
  );
}

function DealConfetti() {
  return (
    <div className="real-deal-confetti-layer" aria-hidden="true">
      {CONFETTI_PIECES.map((piece, index) => (
        <span
          key={index}
          className="real-deal-confetti"
          style={{
            left: `${piece.left}%`,
            backgroundColor: piece.color,
            animationDelay: `${piece.delay}ms`,
            "--confetti-x": `${piece.x}px`,
            "--confetti-y": piece.y,
            "--confetti-rotation": `${piece.rotation}deg`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

function PriceHistoryGraph({ item, points }: { item: DemoItem; points: PriceHistoryPoint[] }) {
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartScale, setChartScale] = useState(1);
  const [chartNow] = useState(() => Date.now());
  const visiblePoints = useMemo(() => {
    const start = chartNow - 90 * 24 * 60 * 60 * 1000;
    const observed = points
      .filter((point) => point.price > 0 && Number.isFinite(point.price) && Number.isFinite(Date.parse(point.scrapedAt)))
      .slice()
      .sort((left, right) => Date.parse(left.scrapedAt) - Date.parse(right.scrapedAt));
    if (!observed.length) return [];

    const last = observed[observed.length - 1];
    const isCurrent = Math.abs(chartNow - Date.parse(last.scrapedAt)) <= 60_000
      && last.price === item.price
      && last.isSpecial;
    if (isCurrent) {
      observed[observed.length - 1] = { ...last, scrapedAt: new Date(chartNow).toISOString() };
    } else {
      observed.push({ price: item.price, isSpecial: true, scrapedAt: new Date(chartNow).toISOString() });
    }
    return observed.filter((point) => Date.parse(point.scrapedAt) <= chartNow && Date.parse(point.scrapedAt) >= start - 90 * 24 * 60 * 60 * 1000);
  }, [chartNow, item.price, points]);

  useLayoutEffect(() => {
    const chartWrap = chartWrapRef.current;
    if (!chartWrap) return;

    const updateScale = () => {
      const nextScale = chartWrap.getBoundingClientRect().width / HISTORY_CHART_VIEWBOX_WIDTH;
      if (!Number.isFinite(nextScale) || nextScale <= 0) return;
      setChartScale((current) => Math.abs(current - nextScale) < 0.001 ? current : nextScale);
    };

    updateScale();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateScale);
      return () => window.removeEventListener("resize", updateScale);
    }

    const observer = new ResizeObserver(updateScale);
    observer.observe(chartWrap);
    return () => observer.disconnect();
  }, [visiblePoints.length]);

  if (visiblePoints.length < 2) {
    return <p className="demo-history-unavailable">There isn’t enough recorded history to draw this graph yet.</p>;
  }

  const width = HISTORY_CHART_VIEWBOX_WIDTH;
  const height = 184;
  const axisFontSize = HISTORY_CHART_AXIS_FONT_SIZE / chartScale;
  const top = 8;
  const bottom = 136;
  const start = chartNow - 90 * 24 * 60 * 60 * 1000;
  const prices = visiblePoints.map((point) => point.price);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const spread = maxPrice - minPrice;
  const padding = spread > 0 ? spread * 0.14 : Math.max(maxPrice * 0.12, 0.5);
  const yMin = Math.max(0, minPrice - padding);
  const yMax = maxPrice + padding;
  const yRange = yMax - yMin || 1;
  const gridValues = [yMax, yMin + yRange / 2, yMin];
  const widestAxisLabel = Math.max(...gridValues.map((value) => currency(value).length * HISTORY_CHART_AXIS_FONT_SIZE * 0.56));
  const left = (widestAxisLabel + 8) / chartScale;
  const right = width - 6;
  const xFor = (point: PriceHistoryPoint) => {
    const time = Math.min(chartNow, Math.max(start, Date.parse(point.scrapedAt)));
    return left + ((time - start) / (90 * 24 * 60 * 60 * 1000)) * (right - left);
  };
  const yFor = (price: number) => bottom - ((price - yMin) / yRange) * (bottom - top);
  const coordinates = visiblePoints.map((point) => ({ point, x: xFor(point), y: yFor(point.price) }));
  const linePath = coordinates.map(({ x, y }, index) => `${index === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  const areaPath = `${linePath} L ${last.x} ${bottom} L ${first.x} ${bottom} Z`;
  const verdictColor = item.verdict === "real" ? "var(--verdict-real)" : "var(--verdict-dodgy)";

  return (
    <div ref={chartWrapRef} className="demo-history-chart-wrap">
      <svg
        className="demo-history-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`90-day price history for ${item.name} at ${item.store}`}
      >
        <defs>
          <linearGradient id="demo-history-fade" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={verdictColor} stopOpacity="0.18" />
            <stop offset="100%" stopColor={verdictColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        {gridValues.map((value, index) => {
          const y = top + ((bottom - top) / 2) * index;
          return (
            <g key={index}>
              <line x1={left} x2={right} y1={y} y2={y} className="demo-history-gridline" />
              <text x="0" y={y + 4} textAnchor="start" className="demo-history-axis-price" style={{ fontSize: `${axisFontSize}px` }}>{currency(value)}</text>
            </g>
          );
        })}
        <path d={areaPath} className="demo-history-area" fill="url(#demo-history-fade)" />
        <path d={linePath} pathLength={1} className="demo-history-line" style={{ stroke: verdictColor }} />
        {coordinates.map(({ point, x, y }, index) => (
          <g key={`${point.scrapedAt}-${point.price}`}>
            <circle
              cx={x}
              cy={y}
              r="3"
              className={point.isSpecial ? "demo-history-point demo-history-point--special" : "demo-history-point"}
              style={{ "--history-point-delay": `${Math.min(index * 35, 525)}ms` } as CSSProperties}
            />
            <title>{`${new Intl.DateTimeFormat("en-NZ", { day: "numeric", month: "short" }).format(new Date(point.scrapedAt))}: ${currency(point.price)} · ${point.isSpecial ? "On special" : "Regular price"}`}</title>
          </g>
        ))}
        <text x={left} y={bottom + 27} textAnchor="start" className="demo-history-axis-label" style={{ fontSize: `${axisFontSize}px` }}>90 days ago</text>
        <text x={right} y={bottom + 27} textAnchor="end" className="demo-history-axis-label" style={{ fontSize: `${axisFontSize}px` }}>Today</text>
      </svg>
      <div className="demo-history-legend" aria-hidden="true">
        <span><i className="demo-history-legend-dot demo-history-legend-dot--special" />On special</span>
        <span><i className="demo-history-legend-dot" />Regular price</span>
      </div>
    </div>
  );
}

function CaseSkeleton() {
  return (
    <div className="real-deal-loading" role="status" aria-live="polite">
      <span className="sr-only">Loading current supermarket specials</span>
      <div className="real-deal-loading-title" />
      <div className="real-deal-loading-grid">
        <div className="real-deal-loading-card"><div /><span /><i /><i /></div>
        <div className="real-deal-loading-card"><div /><span /><i /><i /></div>
      </div>
    </div>
  );
}

export default function RealDealGame() {
  const [dailyProgress, setDailyProgress] = useState<DailyDemoProgress | null>(null);
  const progressRef = useRef<DailyDemoProgress | null>(null);
  const [cases, setCases] = useState<DemoCase[]>([]);
  const [caseOrder, setCaseOrder] = useState<number[]>([]);
  const [itemOrders, setItemOrders] = useState<DemoItemOrders>({});
  const [casePosition, setCasePosition] = useState(0);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [showPriceHistory, setShowPriceHistory] = useState(false);
  const [showClosedCase, setShowClosedCase] = useState(false);
  const [caseKey, setCaseKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [shouldLoad, setShouldLoad] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [historyPoints, setHistoryPoints] = useState<PriceHistoryPoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const questionRef = useRef<HTMLHeadingElement>(null);
  const closedHeadingRef = useRef<HTMLHeadingElement>(null);
  const currentCase = cases[caseOrder[casePosition] ?? -1] ?? null;
  const currentItems = currentCase
    ? currentCase.items.map((_, index) => currentCase.items[itemOrders[currentCase.id]?.[index] ?? index])
    : [];
  const selectedItem = currentCase?.items.find((item) => item.id === selectedItemId) ?? null;
  const selectedProductId = selectedItem?.productId ?? null;
  const selectedStoreId = selectedItem?.storeId ?? null;
  const answered = selectedItem !== null;
  const completedCount = dailyProgress?.completedCaseIds.length ?? 0;
  const progressDate = dailyProgress?.date ?? null;
  const finishedToday = completedCount >= DAILY_DEMO_CASE_LIMIT;
  const noMoreCases = casePosition >= caseOrder.length - 1;
  const noAvailableCases = loadedDate === progressDate && !currentCase && !loading && !loadError;
  const showClosedCard = (finishedToday || noAvailableCases) && (!answered || showClosedCase);

  useEffect(() => {
    const syncProgress = () => {
      const storage = browserStorage();
      const date = newZealandDay();
      const next = !storage && progressRef.current?.date === date
        ? progressRef.current
        : readDailyDemoProgress(storage, date);
      progressRef.current = next;
      setDailyProgress((current) => current?.date === next.date
        && current.completedCaseIds.join("|") === next.completedCaseIds.join("|") ? current : next);
    };
    syncProgress();
    const interval = window.setInterval(syncProgress, 60_000);
    window.addEventListener("focus", syncProgress);
    window.addEventListener("storage", syncProgress);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", syncProgress);
      window.removeEventListener("storage", syncProgress);
    };
  }, []);

  const loadCases = useCallback(async (signal?: AbortSignal) => {
    const requestDate = progressRef.current?.date ?? null;
    setLoading(true);
    setLoadError(false);
    try {
      const response = await fetch("/api/real-deal-cases", { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Current cases could not be loaded");
      const payload = await response.json() as GameDataResponse;
      if (signal?.aborted || progressRef.current?.date !== requestDate) return;
      const nextCases = Array.isArray(payload.cases) ? payload.cases.filter((item) => item.items?.length === 2) : [];
      if (!nextCases.length) throw new Error("No current cases are available");
      const completedCases = new Set(progressRef.current?.completedCaseIds ?? []);
      const completedProducts = new Set(progressRef.current?.completedProductIds ?? []);
      const unplayedIndexes = nextCases.flatMap((gameCase, index) => (
        completedCases.has(gameCase.id) || gameCase.items.some((item) => completedProducts.has(item.productId)) ? [] : [index]
      ));
      setCases(nextCases);
      setCaseOrder(shuffle(unplayedIndexes));
      setItemOrders(createItemOrders(nextCases));
      setCasePosition(0);
      setSelectedItemId(null);
      setShowPriceHistory(false);
      setShowClosedCase(false);
      setHistoryPoints([]);
      setHistoryLoading(false);
      setHistoryError(false);
      setLoadedDate(requestDate);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setLoadError(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    if (typeof IntersectionObserver === "undefined") {
      const timer = window.setTimeout(() => setShouldLoad(true), 0);
      return () => window.clearTimeout(timer);
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setShouldLoad(true);
        observer.disconnect();
      }
    }, { rootMargin: "600px 0px" });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!shouldLoad || !progressDate || finishedToday) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void loadCases(controller.signal); }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [progressDate, finishedToday, loadCases, shouldLoad]);

  useEffect(() => {
    if (!selectedItemId) return;
    const revealTimer = window.setTimeout(() => setShowPriceHistory(true), RESULT_STEP_DURATION_MS);
    return () => window.clearTimeout(revealTimer);
  }, [selectedItemId]);

  useEffect(() => {
    if (!selectedProductId || !selectedStoreId) return;

    const controller = new AbortController();
    const params = new URLSearchParams({ productId: selectedProductId, storeId: selectedStoreId });
    void fetch(`/api/real-deal-history?${params}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("History could not be loaded");
        return response.json() as Promise<HistoryResponse>;
      })
      .then((payload) => setHistoryPoints(Array.isArray(payload.points) ? payload.points : []))
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.name !== "AbortError") setHistoryError(true);
      })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [selectedItemId, selectedProductId, selectedStoreId]);

  useEffect(() => {
    if (caseKey > 0) questionRef.current?.focus();
  }, [caseKey]);

  useLayoutEffect(() => {
    if (!showClosedCase) return;
    closedHeadingRef.current?.focus({ preventScroll: true });
    sectionRef.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "center",
    });
  }, [showClosedCase]);

  const tryAnotherCase = () => {
    if (finishedToday || noMoreCases) return;
    setSelectedItemId(null);
    setShowPriceHistory(false);
    setHistoryPoints([]);
    setHistoryLoading(false);
    setHistoryError(false);
    setCasePosition((position) => position + 1);
    setCaseKey((key) => key + 1);
  };

  const selectItem = (itemId: string) => {
    if (!currentCase || !progressRef.current || selectedItemId || progressRef.current.completedCaseIds.length >= DAILY_DEMO_CASE_LIMIT) return;
    const storage = browserStorage();
    const date = newZealandDay();
    if (progressRef.current.date !== date) {
      const nextDay = readDailyDemoProgress(storage, date);
      progressRef.current = nextDay;
      setDailyProgress(nextDay);
      return;
    }
    const storedProgress = readDailyDemoProgress(storage, date);
    const latestProgress = storedProgress.completedCaseIds.length > progressRef.current.completedCaseIds.length
      ? storedProgress : progressRef.current;
    if (latestProgress.completedCaseIds.length >= DAILY_DEMO_CASE_LIMIT) {
      progressRef.current = latestProgress;
      setDailyProgress(latestProgress);
      return;
    }
    const nextProgress = completeDailyDemoCase(latestProgress, currentCase.id, currentCase.items.map((item) => item.productId));
    progressRef.current = nextProgress;
    writeDailyDemoProgress(storage, nextProgress);
    setDailyProgress(nextProgress);
    setHistoryPoints([]);
    setHistoryLoading(true);
    setHistoryError(false);
    setSelectedItemId(itemId);
  };

  const historyLow = selectedItem?.stats.lowestPrice ?? null;
  const currentHistoryStatement = selectedItem && historyLow !== null
    ? selectedItem.verdict === "real"
      ? selectedItem.price <= historyLow + 0.01
        ? "Today matches its lowest recorded price in the past 90 days."
        : selectedItem.stats.averagePrice != null && selectedItem.price < selectedItem.stats.averagePrice
          ? `Today’s special is ${currency(selectedItem.stats.averagePrice - selectedItem.price)} below its 90-day average.`
          : "Its 90-day price assessment confirms this is a Real Saver."
      : selectedItem.stats.averagePrice != null && selectedItem.price > selectedItem.stats.averagePrice
        ? `Today’s special is ${currency(selectedItem.price - selectedItem.stats.averagePrice)} above its 90-day average.`
        : `It has been as low as ${currency(historyLow)} in the past 90 days.`
    : selectedItem?.verdict === "real"
      ? "The price history assessment marks this as a Real Saver."
      : "The price history assessment marks this as a Dodgy Deal.";

  return (
    <section ref={sectionRef} className={`real-deal-section${showClosedCard ? " real-deal-section--closed" : ""}`} id="try-a-case" aria-labelledby="real-deal-title">
      <div className="real-deal-inner">
        {!showClosedCard && <header className="real-deal-intro">
          <h2 id="real-deal-title">Which is the real deal?</h2>
          <p>Pick the special you think is a genuine saving. Then check the item’s 90-day price history.</p>
        </header>}

        <div className={`real-deal-game-card${showClosedCard ? " real-deal-game-card--closed" : ""}`}>
          {showClosedCard ? (
            <DailyDemoFinish completedCount={completedCount} headingRef={closedHeadingRef} />
          ) : !loadError && (loading || loadedDate !== progressDate) ? <CaseSkeleton /> : loadError ? (
            <div className="real-deal-empty" role="status">
              <h3>Live specials aren’t available right now.</h3>
              <p>Try again in a moment to play with current supermarket products.</p>
              <button type="button" className="real-deal-button real-deal-button--primary" onClick={() => void loadCases()}>Try again</button>
            </div>
          ) : currentCase ? (
            <div key={`${caseKey}-${answered ? showPriceHistory ? "history" : "result" : "choice"}`} className="real-deal-case-content">
              {!answered ? (
                <>
                  <p className="real-deal-progress">Case {completedCount + 1} of {DAILY_DEMO_CASE_LIMIT}</p>
                  <h3 ref={questionRef} tabIndex={-1} className="real-deal-question">Select an item</h3>
                  <div className="real-deal-choice-grid" role="group" aria-label="Choose the item you think is a real saving">
                    {currentItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="real-deal-choice"
                        onClick={() => selectItem(item.id)}
                        aria-label={`${item.brand ? `${item.brand} ` : ""}${item.name}, ${item.unit || "size not listed"}, ${currency(item.price)} at ${item.store}. Select this item.`}
                      >
                        <ProductPhoto item={item} />
                        <span className="real-deal-choice-body">
                          <span className="real-deal-product-brand">{item.brand || item.category}</span>
                          <span className="real-deal-product-name">{item.name}</span>
                          {item.unit && <span className="real-deal-product-size">{item.unit}</span>}
                          <span className="real-deal-price">{currency(item.price)}</span>
                          <span className="real-deal-store-line"><RetailerBadge store={item.store} /> <span>{item.store}</span></span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : !showPriceHistory && selectedItem ? (
                <div className={`real-deal-result real-deal-result--${selectedItem.verdict}`} role="status" aria-live="polite">
                  {selectedItem.verdict === "real" && <DealConfetti key={selectedItem.id} />}
                  <span className={`real-deal-result-icon real-deal-result-icon--${selectedItem.verdict}`} aria-hidden="true">
                    {selectedItem.verdict === "real" ? "✓" : "!"}
                  </span>
                  <div>
                    <h3>{selectedItem.verdict === "real" ? "Good eye — that’s a real saving." : "Close — the other item is the real saving."}</h3>
                    <p>{selectedItem.verdict === "real" ? "You picked the Real Saver." : "This one is a Dodgy Deal. Let’s see what its price history says."}</p>
                  </div>
                </div>
              ) : selectedItem ? (
                <div className="real-deal-reveal">
                  <p className={`demo-history-evidence demo-history-evidence--${selectedItem.verdict}`}>
                    <span className={`demo-history-verdict-badge demo-history-verdict-badge--${selectedItem.verdict}`}>
                      {selectedItem.verdict === "real" ? "Real Saver" : "Dodgy Deal"}
                    </span>{" "}
                    {currentHistoryStatement}
                  </p>

                  <div className="demo-selected-product-stage">
                    <div className="demo-selected-product-mascot-arrival" aria-hidden="true">
                      <WinkMascot className="wink-mascot--search marketing-mascot marketing-game-mascot" />
                    </div>
                    <article className="demo-selected-product" aria-label={`${selectedItem.name} at ${selectedItem.store}`}>
                      <ProductPhoto item={selectedItem} compact />
                      <div className="demo-selected-product-copy">
                        <span className="real-deal-product-brand">{selectedItem.brand || selectedItem.category}</span>
                        <h4>{selectedItem.name}</h4>
                        {selectedItem.unit && <span className="real-deal-product-size">{selectedItem.unit}</span>}
                        <div className="demo-selected-product-footer">
                          <strong>{currency(selectedItem.price)}</strong>
                          <span className="real-deal-store-line"><RetailerBadge store={selectedItem.store} /> {selectedItem.store}</span>
                        </div>
                      </div>
                    </article>
                  </div>

                  <section className="demo-history-card" aria-labelledby="demo-history-title">
                    <h4 id="demo-history-title">90-day deal history</h4>
                    <div className="demo-history-stats" role="group" aria-label="90-day price history summary">
                      <div><strong>{selectedItem.stats.daysTracked}</strong><span>Days tracked</span></div>
                      <div><strong>{selectedItem.stats.priceChanges}</strong><span>Price changes</span></div>
                      <div><strong>{selectedItem.stats.averagePrice == null ? "—" : currency(selectedItem.stats.averagePrice)}</strong><span>Avg price</span></div>
                    </div>
                    {historyLoading ? (
                      <div className="demo-history-loading" role="status">Loading price history…</div>
                    ) : historyError ? (
                      <p className="demo-history-unavailable">Price history could not be loaded. Please try this case again.</p>
                    ) : (
                      <PriceHistoryGraph item={selectedItem} points={historyPoints} />
                    )}
                  </section>

                  <div className="real-deal-actions">
                    {finishedToday || noMoreCases
                      ? <button type="button" className="real-deal-button real-deal-button--primary" onClick={() => setShowClosedCase(true)}>Continue</button>
                      : <button type="button" className="real-deal-button real-deal-button--primary" onClick={tryAnotherCase}>Play next case</button>}
                  </div>
                </div>
              ) : null}
            </div>
          ) : <CaseSkeleton />}
        </div>

        {showPriceHistory && answered && !finishedToday && !noMoreCases && <p className="real-deal-download-prompt">Want to check your own specials? <a href="#how-it-works">Explore</a></p>}
      </div>
    </section>
  );
}
