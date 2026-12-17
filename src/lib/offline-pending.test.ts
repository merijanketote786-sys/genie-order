import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { pendingDocs } from "./offline-pending";
import type { OutboxItem } from "./offline-sync";

const item = (over: Partial<OutboxItem> & { data: Record<string, unknown> }): OutboxItem => ({
  id: "1", kind: "posDoc", label: "Estimate", number: "DEC-0001", storeId: "", createdAt: "2026-12-17T20:50:00.000Z", ...over,
});

describe("pendingDocs", () => {
  const items = [
    item({ id: "a", number: "DEC-0001", data: { docType: "quotation", customerName: "Hammad", phone: "0303", total: 3500 } }),
    item({ id: "b", number: "DEC-0002", label: "Sale", createdAt: "2026-12-17T20:55:00.000Z", data: { docType: "sale", total: 100 } }),
    item({ id: "c", kind: "purchase", number: "DEC-0003", data: { total: 50 } }),
  ];

  test("shows an estimate saved offline in the Estimates list only", () => {
    assert.deepEqual(pendingDocs(items, ["quotation"]), [
      { id: "a", number: "DEC-0001", docType: "quotation", customerName: "Hammad", phone: "0303", total: 3500, createdAt: "2026-12-17T20:50:00.000Z" },
    ]);
    assert.deepEqual(pendingDocs(items, ["sale", "return"]).map((d) => d.number), ["DEC-0002"]);
  });

  test("follows the list search and keeps the sync error", () => {
    assert.equal(pendingDocs(items, ["quotation"], "hamm").length, 1);
    assert.equal(pendingDocs(items, ["quotation"], "zzz").length, 0);
    const failed = [item({ data: { docType: "quotation", total: 1 }, error: "Rejected" })];
    assert.equal(pendingDocs(failed, ["quotation"])[0]?.error, "Rejected");
  });
});
