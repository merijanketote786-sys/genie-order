import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { addTags, cleanTags, matchParts, productHas, searchProducts } from "./product-search";

describe("product search tags", () => {
  const glycerine = { name: "Glycerine", sku: "GL-01", barcode: "GL-01", category: "Chemicals", tags: "glycerol, glycerin" };
  test("a product is found by a tag that is not in its name", () => {
    assert.equal(productHas(glycerine, "glycerol"), true);
    assert.equal(productHas({ ...glycerine, tags: "" }, "glycerol"), false);
  });
  test("name, item code and category still find it", () => {
    assert.equal(productHas(glycerine, "glycerine"), true);
    assert.equal(productHas(glycerine, "gl-01"), true);
    assert.equal(productHas(glycerine, "chem"), true);
    assert.equal(productHas(glycerine, "soap"), false);
  });
  test("tags are tidied and repeats dropped", () => {
    assert.equal(cleanTags(" Glycerol ,, glycerin ; GLYCEROL\n veg  oil "), "Glycerol, glycerin, veg oil");
  });
  test("several tags typed with commas are all kept and each one finds the product", () => {
    const tags = cleanTags("glycerol,glycerine,vegetable glycerine");
    assert.equal(tags, "glycerol, glycerine, vegetable glycerine");
    assert.equal(productHas({ name: "Glycerin USP", tags }, "vegetable gly"), true);
  });
  test("bulk add keeps the tags a product already has", () => {
    assert.equal(addTags("glycerol", "glycerine,Glycerol,vegetable glycerine"), "glycerol, glycerine, vegetable glycerine");
    assert.equal(addTags("", "glycerol"), "glycerol");
  });
});

describe("finding and ordering items in the billing search bar", () => {
  const items = [{ name: "Acid Blue Dye", sku: "DYE-1" }, { name: "Base for glycerine soap", sku: "B-1" }, { name: "Glycerine 99.5% USP", sku: "GLY-995" }, { name: "Citric Acid", sku: "GLY" }, { name: "Cream", sku: "C-1", tags: "glycerine" }];
  test("words may come in any order and punctuation does not matter", () => {
    assert.equal(productHas(items[2], "usp gly"), true);
    assert.equal(productHas(items[2], "gly 995"), true);
    assert.equal(productHas(items[2], "gly995"), true);
    assert.equal(productHas(items[2], "usp soap"), false);
    assert.equal(productHas(items[2], "&&"), false);
  });
  test("exact code first, then names that start with it, then the rest", () => {
    assert.deepEqual(searchProducts(items, "gly").map((p) => p.name), ["Citric Acid", "Glycerine 99.5% USP", "Base for glycerine soap", "Cream"]);
    assert.deepEqual(searchProducts(items, "acid").map((p) => p.name), ["Acid Blue Dye", "Citric Acid"]);
    assert.equal(searchProducts(items, " ").length, items.length);
  });
  test("the typed part is marked, and special characters are safe", () => {
    assert.deepEqual(matchParts("Citric Acid (A)", "acid (a"), [{ text: "Citric ", hit: false }, { text: "Acid", hit: true }, { text: " ", hit: false }, { text: "(A", hit: true }, { text: ")", hit: false }]);
  });
});
