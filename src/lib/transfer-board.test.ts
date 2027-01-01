import { test } from "node:test";
import { strict as assert } from "node:assert";
import { boardOrders, filterOrders, ordersCsv, parseQty, readDraft, refillList, shortLines, toSend, waitingFor } from "./transfer-board";
import type { TransferIncoming, TransferRequest } from "./transfer-orders.functions";

const line = { line: 1, product_id: "p1", name: "Soda Ash", unit: "kg", qty: 10, sent_qty: 4 };
const req = (o: Partial<TransferRequest>): TransferRequest => ({
  id: "a", refNo: "STO-00001", status: "open", createdAt: "2027-01-01T10:00:00Z", closedAt: null, fromFirm: "Main", fromStore: "Godown", toStore: "Shop",
  otherFirm: false, note: null, closeNote: null, items: [line], ...o,
});
const inc = (o: Partial<TransferIncoming>): TransferIncoming => ({
  id: "a", refNo: null, status: "open", createdAt: "2027-01-01T10:00:00Z", closedAt: null, toFirm: "Main", toStore: "Shop", fromStore: "Godown", otherFirm: false, itemCount: 1, ...o,
});
const lists = {
  requests: [req({}), req({ id: "b", refNo: "STO-00002", status: "completed", createdAt: "2026-12-01T10:00:00Z", fromFirm: "Firm B", otherFirm: true })],
  incoming: [inc({}), inc({ id: "c", createdAt: "2026-12-30T10:00:00Z", otherFirm: true, toFirm: "Firm B", toStore: "B shop" })],
};

test("an order between own stores shows once, with its items", () => {
  const rows = boardOrders(lists);
  assert.deepEqual(rows.map((r) => [r.id, r.side]), [["a", "inside"], ["c", "send"], ["b", "receive"]]);
  assert.equal(rows[0].items?.length, 1);
});

test("the reference of a sister firm's order is never filled in; the oldest waits first", () => {
  assert.deepEqual(toSend(lists).map((o) => [o.id, o.knownRef]), [["c", null], ["a", "STO-00001"]]);
});

test("orders filter by status, age and any word", () => {
  const rows = boardOrders(lists), now = Date.parse("2027-01-01T12:00:00Z");
  const ids = (f: Partial<Parameters<typeof filterOrders>[1]>) => filterOrders(rows, { q: "", status: "all", days: 0, ...f }, now).map((o) => o.id);
  assert.deepEqual(ids({ status: "completed" }), ["b"]);
  assert.deepEqual(ids({ days: 7 }), ["a", "c"]);
  assert.deepEqual(ids({ q: "soda 00002" }), ["b"]);
  assert.deepEqual(ids({ status: "closed" }), []);
});

test("quantities: commas and decimals are read, wrong text is refused", () => {
  assert.equal(parseQty("1,250.5"), 1250.5);
  assert.equal(parseQty(""), 0);
  assert.ok(Number.isNaN(parseQty("-3")));
  assert.ok(Number.isNaN(parseQty("2kg")));
});

test("remaining quantity of a short transfer", () => {
  assert.deepEqual(shortLines([line, { ...line, line: 2, sent_qty: 10 }]), [{ id: "p1", name: "Soda Ash", unit: "kg", qty: 6 }]);
});

test("refill picks low and empty items the sender has, up to double the minimum", () => {
  const p = (id: string, minStock: number | null = null) => ({ id, name: id, unit: "kg", minStock });
  const list = refillList([p("low", 10), p("empty"), p("fine"), p("none-left"), p("tight", 50)],
    { low: 100, empty: 100, fine: 100, "none-left": 0, tight: 3 }, { low: 4, empty: 0, fine: 80, "none-left": 0, tight: 1 }, 5);
  assert.deepEqual(list.map((r) => [r.id, r.qty, r.out]), [["empty", 10, true], ["low", 16, false], ["tight", 3, false]]);
});

test("CSV has one line per item and cannot start a formula", () => {
  const csv = ordersCsv(boardOrders({ requests: [req({ note: "=1+1" })], incoming: [] }));
  assert.equal(csv.split("\r\n").length, 2);
  assert.ok(!csv.includes('"=1+1"'));
});

test("a draft opens only in its own firm", () => {
  const raw = JSON.stringify({ firm: "f1", from: "x", to: "y", note: "", items: [{ id: "p1", name: "Soda", unit: "kg", qty: "2" }] });
  assert.equal(readDraft(raw, "f1")?.items.length, 1);
  assert.equal(readDraft(raw, "f2"), null);
  assert.equal(readDraft("{bad", "f1"), null);
});

test("waiting time in words", () => {
  const now = Date.parse("2027-01-03T10:00:00Z");
  assert.equal(waitingFor("2027-01-01T10:00:00Z", now), "2 days");
  assert.equal(waitingFor("2027-01-03T09:30:00Z", now), "30 min");
});
