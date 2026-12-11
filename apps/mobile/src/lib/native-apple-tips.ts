import { DodgySubscriptions, isNativeAppleSubscriptionsAvailable, type AppleSubscriptionProduct } from "./native-apple-subscriptions";
import { APPLE_TIP_PRODUCT_IDS } from "./apple-tip-products";

// Keep these IDs aligned with DodgySubscriptionsPlugin.swift and App Store Connect.
export const TIP_PRODUCT_IDS = APPLE_TIP_PRODUCT_IDS;

const TIP_PRODUCT_LABELS: Record<string, string> = {
  [TIP_PRODUCT_IDS[0]]: "Small tip",
  [TIP_PRODUCT_IDS[1]]: "Medium tip",
  [TIP_PRODUCT_IDS[2]]: "Big tip",
};

export type AppleTipProduct = AppleSubscriptionProduct;
export interface AppleTipPurchase {
  productId: string;
  transactionId: string;
  jwsRepresentation: string;
}

export async function loadUnfinishedAppleTips(): Promise<AppleTipPurchase[]> {
  if (!isNativeAppleSubscriptionsAvailable()) return [];
  const { transactions } = await DodgySubscriptions.getUnfinishedTips();
  return transactions;
}

export async function finishAppleTipPurchase(transactionId: string, productId: string): Promise<boolean> {
  if (!isNativeAppleSubscriptionsAvailable()) return false;
  const result = await DodgySubscriptions.finish({ transactionId, productId });
  return result.finished;
}

export function tipProductLabel(productId: string): string {
  return TIP_PRODUCT_LABELS[productId] ?? "One-off tip";
}

export async function loadAppleTipProducts(): Promise<AppleTipProduct[]> {
  if (!isNativeAppleSubscriptionsAvailable()) return [];
  const { products } = await DodgySubscriptions.getTipProducts();
  return products.sort((left, right) => TIP_PRODUCT_IDS.indexOf(left.id as typeof TIP_PRODUCT_IDS[number])
    - TIP_PRODUCT_IDS.indexOf(right.id as typeof TIP_PRODUCT_IDS[number]));
}

export async function purchaseAppleTip(productId: string, accountId?: string | null): Promise<AppleTipPurchase> {
  if (!isNativeAppleSubscriptionsAvailable()) throw new Error("Tips are available in the iOS app.");
  if (!TIP_PRODUCT_IDS.some((id) => id === productId)) throw new Error("That support option is not available.");
  return DodgySubscriptions.purchaseTip({ productId, ...(accountId ? { appAccountToken: accountId } : {}) });
}
