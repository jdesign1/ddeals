export const APPLE_TIP_PRODUCT_IDS = [
  "nz.dodgydeals.support.small",
  "nz.dodgydeals.support.medium",
  "nz.dodgydeals.support.large",
] as const;

export function isAppleTipProductId(value: string): value is typeof APPLE_TIP_PRODUCT_IDS[number] {
  return APPLE_TIP_PRODUCT_IDS.some((productId) => productId === value);
}
