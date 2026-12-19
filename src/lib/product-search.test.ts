import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { cleanTags, productHas } from "./product-search";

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
});
