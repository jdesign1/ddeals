export type CommunityAutoApprovalMode = "off" | "shadow" | "active";

export const COMMUNITY_AUTO_APPROVAL_RULES_VERSION = "rules_v3";

export interface CommunityAutoApprovalInput {
  mode: CommunityAutoApprovalMode;
  decision: "allow" | "flag" | "block";
  eligibleAccount: boolean;
  hasCompletePriceEvidence: boolean;
}

export function hasCompletePriceEvidence(
  sourceStoreId: string | null | undefined,
  price: number | null | undefined,
  observedOn: string | null | undefined,
): boolean {
  return Boolean(
    sourceStoreId?.trim()
    && Number.isFinite(price)
    && (price ?? 0) > 0
    && observedOn?.trim(),
  );
}

export function parseCommunityAutoApprovalMode(value: string | undefined): CommunityAutoApprovalMode {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "off" || normalized === "active") return normalized;
  return "shadow";
}

export function shouldAutoApproveCommunityNote(
  input: CommunityAutoApprovalInput,
): boolean {
  return input.mode === "active"
    && input.decision !== "block"
    && input.eligibleAccount
    && input.hasCompletePriceEvidence;
}
