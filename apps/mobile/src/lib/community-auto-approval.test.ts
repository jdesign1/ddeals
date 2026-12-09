import assert from "node:assert/strict";
import test from "node:test";
import {
  hasCompletePriceEvidence,
  parseCommunityAutoApprovalMode,
  shouldAutoApproveCommunityNote,
} from "./community-auto-approval.ts";

test("auto approval defaults to shadow mode", () => {
  assert.equal(parseCommunityAutoApprovalMode(undefined), "shadow");
  assert.equal(parseCommunityAutoApprovalMode("unexpected"), "shadow");
  assert.equal(parseCommunityAutoApprovalMode("ACTIVE"), "active");
  assert.equal(parseCommunityAutoApprovalMode("off"), "off");
});

test("eligible price tips publish unless a high-confidence rule blocks them", () => {
  const completePriceTip = {
    mode: "active" as const,
    decision: "allow" as const,
    eligibleAccount: true,
    hasCompletePriceEvidence: true,
  };
  assert.equal(shouldAutoApproveCommunityNote(completePriceTip), true);
  assert.equal(shouldAutoApproveCommunityNote({ ...completePriceTip, eligibleAccount: false }), false);
  assert.equal(shouldAutoApproveCommunityNote({ ...completePriceTip, mode: "shadow" }), false);
  assert.equal(shouldAutoApproveCommunityNote({ ...completePriceTip, decision: "flag" }), true);
  assert.equal(shouldAutoApproveCommunityNote({ ...completePriceTip, decision: "block" }), false);
  assert.equal(shouldAutoApproveCommunityNote({ ...completePriceTip, hasCompletePriceEvidence: false }), false);
});

test("complete price evidence requires a supermarket, positive price, and date", () => {
  assert.equal(hasCompletePriceEvidence("newworld", 4.99, "2026-10-24"), true);
  assert.equal(hasCompletePriceEvidence(null, 4.99, "2026-10-24"), false);
  assert.equal(hasCompletePriceEvidence("newworld", null, "2026-10-24"), false);
  assert.equal(hasCompletePriceEvidence("newworld", 0, "2026-10-24"), false);
  assert.equal(hasCompletePriceEvidence("newworld", 4.99, null), false);
});
