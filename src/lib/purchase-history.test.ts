import { test } from "node:test";
import { strict as assert } from "node:assert";
import { filterPurchaseHistory } from "./purchase-history";

const rows = [
  { doc_type: "order", status: "converted", supplier_name: "Supplier", doc_number: "PO-00110" },
  { doc_type: "purchase", status: "completed", supplier_name: "Supplier", doc_number: "PUR-00110" },
  { doc_type: "order", status: "open", supplier_name: "Supplier", doc_number: "PO-00111" },
];

test("converted purchase orders disappear from Orders and All, including party searches", () => {
  for (const type of ["all", "order"] as const) {
    for (const query of ["", "Supplier", "PO-00110"]) {
      assert.equal(filterPurchaseHistory(rows, type, query).some((row) => row.doc_number === "PO-00110"), false);
    }
  }
});

test("the resulting purchase remains visible under Purchases and All", () => {
  assert.deepEqual(filterPurchaseHistory(rows, "purchase", "supplier").map((row) => row.doc_number), ["PUR-00110"]);
  assert.deepEqual(filterPurchaseHistory(rows, "all", "00110").map((row) => row.doc_number), ["PUR-00110"]);
});

test("unconverted orders remain visible in Orders", () => {
  assert.deepEqual(filterPurchaseHistory(rows, "order", "").map((row) => row.doc_number), ["PO-00111"]);
});