import assert from "node:assert/strict";
import test from "node:test";
import type { ProductCard } from "@dodgey-deals/shared";
import {
  findCategoryBrowseIntent,
  getCategoryBrowseMatchStrength,
} from "./category-browse.ts";

function product(id: string, name: string, category: string): ProductCard {
  return {
    id,
    brand: "Test",
    name,
    category,
    image: "",
    standardPrice: 5,
    unit: "each",
    currentDeals: [],
    priceHistory: [],
    description: "",
  };
}

test("Milk category placement outranks a title-only dairy match", () => {
  const milkIntent = findCategoryBrowseIntent("milk");
  assert.ok(milkIntent);

  const actualMilk = product("actual-milk", "Anchor Fresh Milk", "Fridge > Milk > Fresh Milk");
  const milkProtein = product("milk-protein", "Milk Protein Powder", "Dairy & Eggs");

  assert.equal(milkIntent.matchesProduct(actualMilk), true);
  assert.equal(milkIntent.matchesProduct(milkProtein), true);
  assert.ok(getCategoryBrowseMatchStrength(actualMilk, milkIntent) > getCategoryBrowseMatchStrength(milkProtein, milkIntent));
});
