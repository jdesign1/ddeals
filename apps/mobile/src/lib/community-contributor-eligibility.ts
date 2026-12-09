import type { User } from "@dodgey-deals/shared";

export function isEligibleCommunityAccount(account: User): boolean {
  return !account.is_anonymous
    && Boolean(account.email_confirmed_at);
}

