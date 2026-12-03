import { DodgySubscriptions, isNativeAppleSubscriptionsAvailable, type AppleSubscriptionProduct } from "./native-apple-subscriptions";

// Keep these IDs aligned with DodgySubscriptionsPlugin.swift and App Store Connect.
export const TIP_PRODUCT_IDS = [
  "nz.dodgydeals.support.small",
  "nz.dodgydeals.support.medium",
  "nz.dodgydeals.support.large",
] as const;

const TIP_PRODUCT_LABELS: Record<string, string> = {
  [TIP_PRODUCT_IDS[0]]: "Small tip",
  [TIP_PRODUCT_IDS[1]]: "Medium tip",
  [TIP_PRODUCT_IDS[2]]: "Big tip",
};

export type AppleTipProduct = AppleSubscriptionProduct;

export function tipProductLabel(productId: string): string {
  return TIP_PRODUCT_LABELS[productId] ?? "One-off tip";
}

export async function loadAppleTipProducts(): Promise<AppleTipProduct[]> {
  if (!isNativeAppleSubscriptionsAvailable()) return [];
  const { products } = await DodgySubscriptions.getTipProducts();
  return products.sort((left, right) => TIP_PRODUCT_IDS.indexOf(left.id as typeof TIP_PRODUCT_IDS[number])
    - TIP_PRODUCT_IDS.indexOf(right.id as typeof TIP_PRODUCT_IDS[number]));
}

export async function purchaseAppleTip(productId: string): Promise<void> {
  if (!isNativeAppleSubscriptionsAvailable()) throw new Error("Tips are available in the iOS app.");
  if (!TIP_PRODUCT_IDS.some((id) => id === productId)) throw new Error("That support option is not available.");
  await DodgySubscriptions.purchaseTip({ productId });
}
