import assert from "node:assert/strict";
import test from "node:test";
import { forgetVerifiedDailyGameChallenge, isQuizChallengeFresh, readVerifiedDailyGameChallenge, rememberVerifiedDailyGameChallenge } from "./daily-game-challenge.ts";

test("reuses a signed game challenge only while a mobile save has time to finish", () => {
  const now = Date.parse("2026-12-01T12:00:00.000Z");
  const challenge = { challenge_token: "a".repeat(24), expires_at: now + 60_000 };
  assert.equal(isQuizChallengeFresh(challenge, now), true);
  assert.equal(isQuizChallengeFresh(challenge, now + 30_000), false);
  assert.equal(isQuizChallengeFresh(null, now), false);
});

test("a recently verified game opens without another check only for the same account and case", () => {
  const now = Date.parse("2026-12-01T12:00:00.000Z");
  const challenge = { challenge_token: "b".repeat(24), expires_at: now + 5 * 60_000 };
  rememberVerifiedDailyGameChallenge("case-one", "left", "account-one", challenge, now);
  assert.deepEqual(readVerifiedDailyGameChallenge("case-one", "left", "account-one", now + 10_000), challenge);
  assert.equal(readVerifiedDailyGameChallenge("case-one", "right", "account-one", now + 10_000), null);
  rememberVerifiedDailyGameChallenge("case-one", "left", "account-one", challenge, now);
  assert.equal(readVerifiedDailyGameChallenge("case-one", "left", "account-two", now + 10_000), null);
  rememberVerifiedDailyGameChallenge("case-one", "left", "account-one", challenge, now);
  assert.equal(readVerifiedDailyGameChallenge("case-one", "left", "account-one", now + 2 * 60_000 + 1), null);
  rememberVerifiedDailyGameChallenge("case-one", "left", "account-one", challenge, now);
  forgetVerifiedDailyGameChallenge("case-one");
  assert.equal(readVerifiedDailyGameChallenge("case-one", "left", "account-one", now), null);
});
