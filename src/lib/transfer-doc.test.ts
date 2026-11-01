import { describe, expect, it } from "vitest";
import { transferDoc } from "./transfer-doc";

const base = { refNo: "STO-00004", createdAt: "2026-10-31T11:11:00Z", from: "shop warehouse", to: "shop", items: [{ name: "Glycerine", unit: "kg", qty: 5, sent_qty: 4 }] };

describe("stock transfer order preview document", () => {
  it("carries the reference number and no rates or amounts", () => {
    const d = transferDoc({ ...base, status: "open" });
    expect(d.number).toBe("STO-00004");
    expect(d.lines).toBeUndefined();
    expect(d.totals ?? []).toHaveLength(0);
    expect(d.table?.head).toEqual(["Item", "Unit", "Qty ordered"]);
    expect(d.table?.rows[0]).toEqual(["Glycerine", "kg", "5"]);
  });
  it("shows sent quantity once the order is transferred", () => {
    const d = transferDoc({ ...base, status: "completed" });
    expect(d.table?.head).toContain("Qty sent");
    expect(d.table?.rows[0][3]).toBe("4");
  });
});
