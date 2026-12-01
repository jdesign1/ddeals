import assert from "node:assert/strict";
import test from "node:test";
import {
  DAILY_DEMO_CASE_LIMIT,
  completeDailyDemoCase,
  newZealandDay,
  readDailyDemoProgress,
  writeDailyDemoProgress,
} from "./real-deal-daily-progress.ts";

test("the marketing demo counts three distinct cases, not retries", () => {
  const date = "2026-12-01";
  const start = readDailyDemoProgress(null, date);
  const first = completeDailyDemoCase(start, "case-a", ["product-a", "product-b"]);
  assert.equal(completeDailyDemoCase(first, "case-a", ["product-a", "product-b"]), first);
  const second = completeDailyDemoCase(first, "case-b", ["product-c", "product-d"]);
  const third = completeDailyDemoCase(second, "case-c", ["product-e", "product-f"]);
  assert.equal(third.completedCaseIds.length, DAILY_DEMO_CASE_LIMIT);
  assert.equal(completeDailyDemoCase(third, "case-d", ["product-g"]), third);
  assert.deepEqual(third.completedProductIds, ["product-a", "product-b", "product-c", "product-d", "product-e", "product-f"]);
});

test("progress survives a reload but resets on the next New Zealand day", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const date = "2026-12-01";
  const played = completeDailyDemoCase(readDailyDemoProgress(storage, date), "case-a", ["product-a", "product-b"]);
  writeDailyDemoProgress(storage, played);
  assert.deepEqual(readDailyDemoProgress(storage, date), played);
  assert.deepEqual(readDailyDemoProgress(storage, "2026-12-02"), { date: "2026-12-02", completedCaseIds: [], completedProductIds: [] });
  assert.equal(newZealandDay(new Date("2026-11-30T11:30:00Z")), date);
});
