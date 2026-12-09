import assert from "node:assert/strict";
import test from "node:test";
import type { ProductCard } from "@dodgey-deals/shared";
import {
  findCategoryBrowseIntent,
  getCategoryBrowseMatchStrength,
  productNameOrBrandHasToken,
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

test("Milk ranks a direct category above a generic fridge fallback", () => {
  const milkIntent = findCategoryBrowseIntent("milk");
  assert.ok(milkIntent);

  const actualMilk = product("actual-milk", "Anchor Fresh Milk", "Fridge > Milk > Fresh Milk");
  const fallbackMilk = product("fallback-milk", "Anchor Fresh Milk", "Fridge & Deli");

  assert.equal(milkIntent.matchesProduct(actualMilk), true);
  assert.equal(milkIntent.matchesProduct(fallbackMilk), true);
  assert.ok(getCategoryBrowseMatchStrength(actualMilk, milkIntent) > getCategoryBrowseMatchStrength(fallbackMilk, milkIntent));
});

test("Milk handles mixed UHT and flavoured categories without admitting powders or drink mixes", () => {
  const milkIntent = findCategoryBrowseIntent("milk");
  assert.ok(milkIntent);

  const uhtMilk = product("uht-milk", "Blue UHT Milk", "Fridge, Deli & Eggs > Milk > UHT Milk & Milk Powder");
  const milkPowder = product("milk-powder", "Instant Whole Milk Powder", "Fridge, Deli & Eggs > Milk > UHT Milk & Milk Powder");
  const flavouredMilk = product("flavoured-milk", "Banana Blast Flavoured Milk", "Hot & Cold Drinks > Hot Chocolate & Milk Drinks > Flavoured Milk");
  const retailerNamedFlavouredMilk = product("named-flavoured-milk", "Calci-Yum Banana Drink", "Hot & Cold Drinks > Hot Chocolate & Milk Drinks > Flavoured Milk");
  const drinkMix = product("drink-mix", "Drinking Chocolate Mix", "Hot & Cold Drinks > Hot Chocolate & Milk Drinks > Drinking Chocolate & Milk Drink Mixes");

  assert.equal(milkIntent.matchesProduct(uhtMilk), true);
  assert.equal(milkIntent.matchesProduct(milkPowder), false);
  assert.equal(milkIntent.matchesProduct(flavouredMilk), true);
  assert.equal(milkIntent.matchesProduct(retailerNamedFlavouredMilk), true);
  assert.equal(milkIntent.matchesProduct(drinkMix), false);
});

test("Milk keeps alternatives below dairy milk and filters unrelated milk mentions", () => {
  const milkIntent = findCategoryBrowseIntent("milk");
  assert.ok(milkIntent);

  const dairyMilk = product("dairy-milk", "Blue Milk", "Fridge, Deli & Eggs > Milk > Fresh Milk");
  const oatMilk = product("oat-milk", "Barista Oat Milk", "Pantry > Long Life & Dairy Free Milk > Oat & Rice Milk");
  const tea = product("tea", "Black Breakfast Tea", "Drinks > Tea & Milk Drinks > Black & Breakfast Tea");
  const catMilk = product("cat-milk", "Cat Milk Treat", "Pet > Cats > Cat Milk & Treats");
  const chocolateBar = product("chocolate", "Dairy Milk Chocolate Bar", "Pantry > Chocolate, Sweets & Chewing Gum > Chocolate Bars & Blocks");
  const cannedCoconutMilk = product("coconut-can", "Coconut Milk", "Pantry > Canned Foods & Packets > Coconut Cream & Milk");

  assert.equal(milkIntent.matchesProduct(dairyMilk), true);
  assert.equal(milkIntent.matchesProduct(oatMilk), true);
  assert.ok(getCategoryBrowseMatchStrength(dairyMilk, milkIntent) > getCategoryBrowseMatchStrength(oatMilk, milkIntent));
  assert.equal(milkIntent.matchesProduct(tea), false);
  assert.equal(milkIntent.matchesProduct(catMilk), false);
  assert.equal(milkIntent.matchesProduct(chocolateBar), false);
  assert.equal(milkIntent.matchesProduct(cannedCoconutMilk), false);
  assert.equal(productNameOrBrandHasToken(tea, "milk"), false);
  assert.equal(productNameOrBrandHasToken(chocolateBar, "milk"), true);
});
