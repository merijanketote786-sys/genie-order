import { describe, expect, it } from "vitest";
import { itemCodeField, renderTemplate, type LabelValues } from "./label-settings";

const base: LabelValues = { business: "HB", name: "Acid", price: "100", currency: "Rs", pack: "", code: "1001", itemcode: "1001", qty: "1", date: "" };

describe("item code on labels", () => {
  it("prints the product's item code", () => {
    expect(renderTemplate(itemCodeField({ widthMm: 50, heightMm: 25 }).template, base)).toBe("Item code: 1001");
  });
  it("prints nothing when the label has no item code", () => {
    expect(renderTemplate("Item code: {{itemcode}}", { ...base, itemcode: "" })).toBe("");
  });
});
