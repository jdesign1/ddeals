export const DAILY_DEMO_CASE_LIMIT = 3;

const STORAGE_KEY = "dd-marketing-real-deal-daily-v1";

export interface DailyDemoProgress {
  date: string;
  completedCaseIds: string[];
  completedProductIds: string[];
}

interface ProgressStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function newZealandDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-NZ", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: "year" | "month" | "day") => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function readDailyDemoProgress(storage: ProgressStorage | null, date = newZealandDay()): DailyDemoProgress {
  if (storage) {
    try {
      const parsed = JSON.parse(storage.getItem(STORAGE_KEY) ?? "null") as Partial<DailyDemoProgress> | null;
      if (parsed?.date === date && Array.isArray(parsed.completedCaseIds)) {
        return {
          date,
          completedCaseIds: [...new Set(parsed.completedCaseIds.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, DAILY_DEMO_CASE_LIMIT),
          completedProductIds: Array.isArray(parsed.completedProductIds)
            ? [...new Set(parsed.completedProductIds.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, DAILY_DEMO_CASE_LIMIT * 2)
            : [],
        };
      }
    } catch {
      // An unavailable or malformed browser store only loses cross-visit progress.
    }
  }
  return { date, completedCaseIds: [], completedProductIds: [] };
}

export function completeDailyDemoCase(progress: DailyDemoProgress, caseId: string, productIds: readonly string[]): DailyDemoProgress {
  if (!caseId || progress.completedCaseIds.includes(caseId) || progress.completedCaseIds.length >= DAILY_DEMO_CASE_LIMIT) return progress;
  return {
    ...progress,
    completedCaseIds: [...progress.completedCaseIds, caseId],
    completedProductIds: [...new Set([...progress.completedProductIds, ...productIds.filter(Boolean)])],
  };
}

export function writeDailyDemoProgress(storage: ProgressStorage | null, progress: DailyDemoProgress): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Keep the in-memory limit for this visit when browser storage is blocked.
  }
}
