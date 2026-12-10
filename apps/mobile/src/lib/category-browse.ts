import {
  canonicalStoreKey,
  matchesAnySelectedStore,
  type ProductCard,
} from "@dodgey-deals/shared";

export interface CategoryBrowseIntent {
  id: string;
  label: string;
  aliases: string[];
  matchesProduct: (product: ProductCard) => boolean;
}

export interface CategoryBrowseSummary {
  intentId: string;
  label: string;
  currentSpecialCount: number;
  realSaverCount: number;
  supermarketCount: number;
  representativeImage: string | null;
}

const normalize = (value: string | null | undefined): string =>
  (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

function categorySegments(product: ProductCard): string[] {
  return product.category.split(/[>›/|]/).map(normalize).filter(Boolean);
}

function segmentHasToken(segments: string[], token: string): boolean {
  return segments.some((segment) => segment.split(" ").includes(token));
}

function nameHasToken(product: ProductCard, token: string): boolean {
  return normalize(product.name).split(" ").includes(token);
}

function isMeatCategory(segments: string[]): boolean {
  return segments.some((segment) => /\b(meat|poultry|beef|butchery)\b/.test(segment));
}

function isDairyCategory(segments: string[]): boolean {
  return segments.some((segment) => /\b(fridge|dairy|milk|cheese|yoghurt|yogurt|eggs?)\b/.test(segment));
}

function isBakeryCategory(segments: string[]): boolean {
  return segments.some((segment) => /\b(bakery|bread)\b/.test(segment));
}

const BREAD_PRODUCT_NAME_TERMS = [
  "bread", "loaf", "loaves", "toast", "roll", "rolls", "bun", "buns",
  "bagel", "bagels", "pita", "pitta", "naan", "flatbread", "flatbreads",
  "roti", "tortilla", "wrap", "wraps", "crumpet", "crumpets", "brioche",
  "baguette", "sourdough", "ciabatta", "focaccia", "english muffin",
];

const NON_BREAD_PRODUCT_PHRASES = [
  "garlic bread", "breaded", "bread crumbs", "breadcrumb", "bread mix",
  "bread flour", "bread improver", "bread maker", "bread knife", "breadboard",
  "bread pudding", "bread and butter pudding", "sausage roll",
];

function hasBreadProductName(product: ProductCard): boolean {
  const name = normalize(product.name);
  const nameTokens = new Set(name.split(" "));
  return BREAD_PRODUCT_NAME_TERMS.some((term) => term.includes(" ")
    ? name.includes(term)
    : nameTokens.has(term));
}

function isNonBreadProduct(product: ProductCard): boolean {
  return hasAnyPhrase(normalize(`${product.name} ${product.category}`), NON_BREAD_PRODUCT_PHRASES);
}

function breadCategoryMatchStrength(product: ProductCard): number {
  const segments = categorySegments(product);
  const name = normalize(product.name);
  if (nameHasToken(product, "bread") || nameHasToken(product, "loaf") || nameHasToken(product, "loaves")) return 4;
  if (hasBreadProductName(product)) return segmentHasToken(segments, "bread") ? 3.5 : 3;
  // Retailer categories can contain adjacent bakery goods. Keep those in the
  // browse result, but below products whose names identify them as bread.
  if (segmentHasToken(segments, "bread")) return 1.5;
  return 1;
}

function isPantryCategory(segments: string[]): boolean {
  return segments.some((segment) => /\b(pantry|grocery|rice|pasta|cereal|breakfast)\b/.test(segment));
}

function hasAnyPhrase(value: string, phrases: string[]): boolean {
  return phrases.some((phrase) => value.includes(phrase));
}

const PRIMARY_MILK_CATEGORY_SEGMENTS = new Set([
  "milk",
  "fresh milk",
  "standard milk",
  "whole milk",
  "full cream milk",
  "trim milk",
  "trim light milk",
  "long life milk",
  "enriched milk",
  "dairy lactose free milk",
  "uht milk milk powder",
  "uht milk cream",
]);

const FLAVOURED_MILK_CATEGORY_SEGMENTS = new Set([
  "flavoured milk",
  "flavored milk",
  "flavoured milk iced coffee",
  "flavored milk iced coffee",
]);

const ALTERNATIVE_MILK_CATEGORY_SEGMENTS = new Set([
  "dairy free milk",
  "oat rice milk",
  "nut milk",
  "soy milk",
  "nut seed milk",
  "rice oat milk",
  "long life dairy free milk",
]);
const ALTERNATIVE_MILK_NAME_TOKENS = new Set(["coconut", "almond", "oat", "soy", "rice"]);

function milkCategoryMatchStrength(product: ProductCard): number {
  const segments = categorySegments(product);
  const name = normalize(product.name);
  const topLevelCategory = segments[0] ?? "";
  const leafCategory = segments.at(-1) ?? "";
  const hasMilkName = nameHasToken(product, "milk");
  const hasAlternativeMilkName = name.split(" ").some((token) => ALTERNATIVE_MILK_NAME_TOKENS.has(token));

  // Keep milk-named items from baby formula, pet food, powder and canned
  // cooking-ingredient categories out of the drink-milk shortcut.
  if (segments.some((segment) => /\b(pet|cats|dogs|baby|toddler|infant|formula)\b/.test(segment))) return 0;
  if (hasMilkName && nameHasToken(product, "powder")) return 0;
  if (hasAnyPhrase(name, [
    "milk powder",
    "powdered milk",
    "toddler milk",
    "infant formula",
    "baby formula",
    "condensed milk",
    "evaporated milk",
    "hot chocolate",
    "milkshake syrup",
    "milk drink mix",
  ])) return 0;
  if (segments.some((segment) => [
    "coconut cream milk",
    "coconut milk cream",
    "condensed milk reduced cream",
    "powdered milk",
  ].includes(segment))) return 0;

  if (PRIMARY_MILK_CATEGORY_SEGMENTS.has(leafCategory)) {
    if (!hasMilkName) return 0;
    // Combined retailer nodes contain adjacent products such as UHT milk and
    // milk powder; the product title tells us which kind this listing is.
    if (hasAnyPhrase(name, ["milk chocolate", "dairy milk"])) return 0;
    if (hasAlternativeMilkName) return 2.5;
    return 4;
  }

  if (FLAVOURED_MILK_CATEGORY_SEGMENTS.has(leafCategory)) {
    if (!hasMilkName && !["flavoured milk", "flavored milk"].includes(leafCategory)) return 0;
    return hasAlternativeMilkName ? 2.5 : 3;
  }

  if (ALTERNATIVE_MILK_CATEGORY_SEGMENTS.has(leafCategory) || segments.includes("long life dairy free milk")) {
    return hasMilkName ? 2.5 : 0;
  }

  // Some retailer feeds only provide the Fridge & Deli root category. Keep
  // those plausible milk listings, but put them below explicitly categorised
  // milk products. Do not use this fallback for tea, chocolate, pantry or pet
  // products whose taxonomy merely mentions milk.
  if (topLevelCategory.startsWith("fridge") && hasMilkName) {
    if (hasAnyPhrase(name, ["milk chocolate", "dairy milk", "coconut milk", "milkshake syrup"])) return 0;
    return 2;
  }

  return 0;
}

const CATEGORY_INTENTS: CategoryBrowseIntent[] = [
  {
    id: "milk",
    label: "Milk",
    aliases: ["milk", "fresh milk"],
    matchesProduct(product) {
      return milkCategoryMatchStrength(product) > 0;
    },
  },
  {
    id: "eggs",
    label: "Eggs",
    aliases: ["egg", "eggs"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["chocolate egg", "easter egg", "egg noodles", "egg noodle"])) return false;
      const hasEggsSubcategory = segments.some((segment, index) =>
        segment === "egg" || segment === "eggs" || (index > 0 && (segmentHasToken([segment], "egg") || segmentHasToken([segment], "eggs")))
      );
      return hasEggsSubcategory
        || (isDairyCategory(segments) && (nameHasToken(product, "egg") || nameHasToken(product, "eggs")));
    },
  },
  {
    id: "bread",
    label: "Bread",
    aliases: ["bread", "bread loaf", "loaf", "loaves"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      if (isNonBreadProduct(product)) return false;
      return segmentHasToken(segments, "bread")
        || (isBakeryCategory(segments) && hasBreadProductName(product));
    },
  },
  {
    id: "butter",
    label: "Butter & margarine",
    aliases: ["butter", "margarine", "butter and margarine"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["peanut butter", "nut butter", "almond butter", "cashew butter", "hazelnut butter", "seed butter", "shea butter", "cocoa butter", "butter chicken"])) return false;
      return (segmentHasToken(segments, "butter") || segmentHasToken(segments, "margarine"))
        && (isDairyCategory(segments) || segments.some((segment) => segment.includes("spread")));
    },
  },
  {
    id: "cheese",
    label: "Cheese",
    aliases: ["cheese"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      return isDairyCategory(segments)
        && (segmentHasToken(segments, "cheese") || nameHasToken(product, "cheese"));
    },
  },
  {
    id: "yoghurt",
    label: "Yoghurt",
    aliases: ["yoghurt", "yogurt", "yoghurts", "yogurts"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      return isDairyCategory(segments)
        && (segmentHasToken(segments, "yoghurt") || segmentHasToken(segments, "yogurt")
          || nameHasToken(product, "yoghurt") || nameHasToken(product, "yogurt"));
    },
  },
  {
    id: "coffee",
    label: "Coffee",
    aliases: ["coffee"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["coffee machine", "coffee maker", "coffee cup", "coffee mug"])) return false;
      const specificCoffeeSubcategory = segments.some((segment) => /^(coffee|instant coffee|ground coffee|coffee beans|coffee grounds|coffee pods|coffee capsules)$/.test(segment));
      const isDrinkAisle = segments.some((segment) => /\b(drink|drinks|beverage|beverages)\b/.test(segment));
      return specificCoffeeSubcategory || ((isPantryCategory(segments) || isDrinkAisle) && nameHasToken(product, "coffee"));
    },
  },
  {
    id: "chicken",
    label: "Chicken",
    aliases: ["chicken", "chicken breast", "chicken thighs", "chicken thigh"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["pet food", "dog food", "cat food", "chicken stock", "chicken soup", "chicken flavour", "chicken flavor", "chicken seasoning", "chicken chips", "chicken pie", "chicken treat"])) return false;
      return isMeatCategory(segments)
        && (segmentHasToken(segments, "chicken") || nameHasToken(product, "chicken"));
    },
  },
  {
    id: "steak",
    label: "Steak",
    aliases: ["steak", "beef steak", "steak specials"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["fish steak", "ham steak", "chicken steak", "steak pie", "steak pies", "steak chips", "steak cut chips", "dog food", "cat food"])) return false;
      const isNonFishMeatPath = isMeatCategory(segments) && !segments.slice(1).some((segment) => /\b(fish|seafood)\b/.test(segment));
      return isNonFishMeatPath
        && (segmentHasToken(segments, "steak")
          || (nameHasToken(product, "steak") && (nameHasToken(product, "beef") || segmentHasToken(segments, "beef"))));
    },
  },
  {
    id: "beef-mince",
    label: "Beef mince",
    aliases: ["beef mince", "minced beef"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["pet food", "meatball", "meat balls", "mince pie", "mince pies"])) return false;
      const beef = nameHasToken(product, "beef") || segmentHasToken(segments, "beef");
      const mince = nameHasToken(product, "mince") || nameHasToken(product, "minced") || segmentHasToken(segments, "mince") || segmentHasToken(segments, "minced");
      return isMeatCategory(segments) && beef && mince;
    },
  },
  {
    id: "sausages",
    label: "Sausages",
    aliases: ["sausage", "sausages"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["sausage roll", "sausage rolls"])) return false;
      const hasSausageName = nameHasToken(product, "sausage") || nameHasToken(product, "sausages");
      return hasSausageName && (isMeatCategory(segments) || segmentHasToken(segments, "sausage") || segmentHasToken(segments, "sausages"));
    },
  },
  {
    id: "bacon",
    label: "Bacon",
    aliases: ["bacon"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      return nameHasToken(product, "bacon") && (isMeatCategory(segments) || segmentHasToken(segments, "bacon"));
    },
  },
  {
    id: "rice",
    label: "Rice",
    aliases: ["rice"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["rice cracker", "rice crackers", "rice cake", "rice cakes", "rice milk", "rice cereal", "rice flour", "rice noodle", "dog food", "cat food"])) return false;
      return segmentHasToken(segments, "rice") || (isPantryCategory(segments) && nameHasToken(product, "rice"));
    },
  },
  {
    id: "pasta",
    label: "Pasta",
    aliases: ["pasta"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["pasta sauce", "pasta sauces", "pasta bake", "pasta meal"])) return false;
      return segmentHasToken(segments, "pasta") || (isPantryCategory(segments) && nameHasToken(product, "pasta"));
    },
  },
  {
    id: "cereal",
    label: "Cereal",
    aliases: ["cereal", "breakfast cereal"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["cereal bar", "dog food", "cat food"])) return false;
      return segmentHasToken(segments, "cereal") || (isPantryCategory(segments) && nameHasToken(product, "cereal"));
    },
  },
  {
    id: "laundry-detergent",
    label: "Laundry detergent",
    aliases: ["laundry detergent", "washing powder", "laundry powder"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["dishwashing", "dish washing", "dishwasher", "dish soap"])) return false;
      const hasDetergentSignal = hasAnyPhrase(allText, ["detergent", "washing powder", "washing liquid", "laundry powder", "laundry liquid", "laundry pods", "laundry capsules"]);
      return hasDetergentSignal
        && (segments.some((segment) => segment.includes("laundry")) || isHouseholdCategory(segments));
    },
  },
  {
    id: "toilet-paper",
    label: "Toilet paper",
    aliases: ["toilet paper", "toilet rolls", "loo rolls"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      if (hasAnyPhrase(allText, ["paper towel", "paper towels", "facial tissue", "tissue box"])) return false;
      return segments.some((segment) => segment.includes("toilet paper") || segment.includes("toilet tissue"))
        || (isHouseholdCategory(segments) && hasAnyPhrase(normalize(product.name), ["toilet paper", "toilet roll", "toilet rolls", "loo roll", "loo rolls"]));
    },
  },
  {
    id: "nappies",
    label: "Nappies",
    aliases: ["nappy", "nappies", "diaper", "diapers"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const hasSpecificNappiesCategory = segments.some((segment) =>
        /\b(nappy|nappies|diaper|diapers)\b/.test(segment) && !segment.includes("changing")
      );
      return hasSpecificNappiesCategory
        || ((nameHasToken(product, "nappy") || nameHasToken(product, "nappies") || nameHasToken(product, "diaper") || nameHasToken(product, "diapers"))
          && segments.some((segment) => /\b(baby|toddler|napp|diaper)\b/.test(segment)));
    },
  },
  {
    id: "dog-food",
    label: "Dog food",
    aliases: ["dog food", "dog treats"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      return segments.some((segment) => segment.includes("pet"))
        && /\bdog\b/.test(allText)
        && hasAnyPhrase(allText, ["food", "treat"]);
    },
  },
  {
    id: "cat-food",
    label: "Cat food",
    aliases: ["cat food", "cat treats"],
    matchesProduct(product) {
      const segments = categorySegments(product);
      const allText = normalize(`${product.name} ${product.category}`);
      return segments.some((segment) => segment.includes("pet"))
        && /\bcat\b/.test(allText)
        && hasAnyPhrase(allText, ["food", "treat"]);
    },
  },
];

/** Small, common-grocery shortcut set shared by Home and the empty search
 * state. The full intent list remains available through text suggestions. */
const QUICK_CATEGORY_BROWSE_INTENT_IDS = ["milk", "butter", "coffee", "bread", "eggs"] as const;

export const QUICK_CATEGORY_BROWSE_INTENTS: CategoryBrowseIntent[] = QUICK_CATEGORY_BROWSE_INTENT_IDS
  .map((id) => CATEGORY_INTENTS.find((intent) => intent.id === id))
  .filter((intent): intent is CategoryBrowseIntent => intent !== undefined);

const MIN_CATEGORY_PRODUCTS = 4;
const MIN_CATEGORY_SUPERMARKETS = 2;

export function normalizeCategorySearchQuery(query: string): string {
  return normalize(query);
}

export function findCategoryBrowseIntent(intentId: string | null): CategoryBrowseIntent | null {
  return intentId ? CATEGORY_INTENTS.find((intent) => intent.id === intentId) ?? null : null;
}

export function findCategoryBrowseSuggestion(query: string): CategoryBrowseIntent | null {
  const normalizedQuery = normalizeCategorySearchQuery(query);
  if (!normalizedQuery) return null;
  return CATEGORY_INTENTS.find((intent) => intent.aliases.includes(normalizedQuery)) ?? null;
}

export function buildCategoryBrowseSummary(
  products: readonly ProductCard[],
  intent: CategoryBrowseIntent,
  selectedStores: readonly string[],
): CategoryBrowseSummary | null {
  const selectedStoreList = [...selectedStores];
  const productIds = new Set<string>();
  const realSaverProductIds = new Set<string>();
  const supermarketKeys = new Set<string>();
  let representativeImage: string | null = null;

  for (const product of products) {
    if (!intent.matchesProduct(product)) continue;

    let hasCurrentSpecial = false;
    let hasRealSaver = false;
    for (const deal of product.currentDeals) {
      if (deal.isOnSpecial === false || !matchesAnySelectedStore(deal.store, selectedStoreList)) continue;
      hasCurrentSpecial = true;
      const storeKey = canonicalStoreKey(deal.store);
      if (storeKey) supermarketKeys.add(storeKey);
      if (deal.dealType === "Real Deal") hasRealSaver = true;
    }
    if (!hasCurrentSpecial) continue;

    productIds.add(product.id);
    if (hasRealSaver) realSaverProductIds.add(product.id);
    if (!representativeImage && product.image && !product.image.includes("placehold.co")) {
      representativeImage = product.image;
    }
  }

  const minimumSupermarkets = selectedStoreList.includes("all") || selectedStoreList.length === 0
    ? MIN_CATEGORY_SUPERMARKETS
    : Math.min(MIN_CATEGORY_SUPERMARKETS, selectedStoreList.length);
  if (productIds.size < MIN_CATEGORY_PRODUCTS || supermarketKeys.size < minimumSupermarkets) return null;

  return {
    intentId: intent.id,
    label: intent.label,
    currentSpecialCount: productIds.size,
    realSaverCount: realSaverProductIds.size,
    supermarketCount: supermarketKeys.size,
    representativeImage,
  };
}

function isHouseholdCategory(segments: string[]): boolean {
  return segments.some((segment) => /\b(household|cleaning|laundry|home care)\b/.test(segment));
}

export function productMatchesCategoryBrowseIntent(product: ProductCard, intent: CategoryBrowseIntent | null): boolean {
  return intent?.matchesProduct(product) ?? false;
}

export function productNameOrBrandHasToken(product: ProductCard, token: string): boolean {
  const normalizedToken = normalize(token);
  return `${product.name} ${product.brand}`.split(/[^a-z0-9]+/i).some((part) => normalize(part) === normalizedToken);
}

/**
 * Ranks an already-matched product by how directly its category supports a
 * category browse. A product filed under the requested category comes before
 * one included only because its title mentions the category word.
 */
export function getCategoryBrowseMatchStrength(product: ProductCard, intent: CategoryBrowseIntent | null): number {
  if (!intent) return 0;
  if (intent.id === "milk") return milkCategoryMatchStrength(product);
  if (!intent.matchesProduct(product)) return 0;
  if (intent.id === "bread") return breadCategoryMatchStrength(product);

  const phrases = [...new Set([intent.label, ...intent.aliases].map(normalize).filter(Boolean))];
  const segments = categorySegments(product);
  const categoryTokens = new Set(segments.flatMap((segment) => segment.split(" ")));

  if (segments.some((segment) => phrases.includes(segment))) return 3;
  if (phrases.some((phrase) => phrase.split(" ").every((token) => categoryTokens.has(token)))) return 2.5;

  const productName = normalize(product.name);
  if (phrases.some((phrase) => productName === phrase)) return 2;
  if (phrases.some((phrase) => productName.startsWith(`${phrase} `))) return 1.5;
  return 1;
}
