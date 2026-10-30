import { describe, expect, it } from "vitest";
import { productCode, setWithCodes } from "./product-codes";

describe("item code and barcode stay the same", () => {
  it("typing an item code fills the barcode", () => {
    expect(setWithCodes({ sku: "", barcode: "", name: "A" }, "sku", "1001")).toEqual({ sku: "1001", barcode: "1001", name: "A" });
  });
  it("typing a barcode fills the item code", () => {
    expect(setWithCodes({ sku: "OLD", barcode: "OLD" }, "barcode", "8964000")).toEqual({ sku: "8964000", barcode: "8964000" });
  });
  it("other fields do not touch the codes", () => {
    expect(setWithCodes({ sku: "1", barcode: "1", brand: "" }, "brand", "HB")).toEqual({ sku: "1", barcode: "1", brand: "HB" });
  });
  it("display code falls back to barcode", () => {
    expect(productCode({ sku: null, barcode: "55" })).toBe("55");
  });
});
