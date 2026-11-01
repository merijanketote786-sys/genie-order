import { test } from "node:test";
import { strict as assert } from "node:assert";
import { transferDoc } from "./transfer-doc";

const base = { refNo: "STO-00004", createdAt: "2026-10-31T11:11:00Z", from: "shop warehouse", to: "shop", items: [{ name: "Glycerine", unit: "kg", qty: 5, sent_qty: 4 }] };

test("transfer order preview carries the reference number and no rates or amounts", () => {
  const d = transferDoc({ ...base, status: "open" });
  assert.equal(d.number, "STO-00004");
  assert.equal(d.lines, undefined);
  assert.equal((d.totals ?? []).length, 0);
  assert.deepEqual(d.table?.head, ["Item", "Unit", "Qty ordered"]);
  assert.deepEqual(d.table?.rows[0], ["Glycerine", "kg", "5"]);
});

test("transfer order preview shows sent quantity once transferred", () => {
  const d = transferDoc({ ...base, status: "completed" });
  assert.ok(d.table?.head.includes("Qty sent"));
  assert.equal(d.table?.rows[0][3], "4");
});
