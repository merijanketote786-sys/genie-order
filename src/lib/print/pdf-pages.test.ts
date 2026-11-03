import { test } from "node:test";
import { strict as assert } from "node:assert";
import { planPages } from "./pdf-pages";

// 31 rows of 30px starting at y=200 (header 170-200), table ends at 1130.
const rowBreaks = Array.from({ length: 31 }, (_, i) => 200 + (i + 1) * 30);
const span = { headTop: 170, bodyTop: 200, bottom: 1130 };

test("a page never ends in the middle of a table row", () => {
  const pages = planPages({ total: 1300, firstAvail: 1000, nextAvail: 950, breaks: [170, 200, ...rowBreaks, 1300], spans: [span] });
  assert.equal(pages[0].end, 980); // last full row bottom before 1000, not 1000
  assert.ok(rowBreaks.includes(pages[0].end));
  assert.equal(pages[pages.length - 1].end, 1300);
});

test("a continued items table repeats its column header on the next page", () => {
  const pages = planPages({ total: 1300, firstAvail: 1000, nextAvail: 950, breaks: [170, 200, ...rowBreaks, 1300], spans: [span] });
  assert.equal(pages.length, 2);
  assert.equal(pages[0].header, null);
  assert.deepEqual(pages[1].header, span);
});

test("a short document stays on one page", () => {
  const pages = planPages({ total: 600, firstAvail: 1000, nextAvail: 950, breaks: [600], spans: [span] });
  assert.equal(pages.length, 1);
  assert.equal(pages[0].end, 600);
});

test("each extra copy starts on a new page", () => {
  const pages = planPages({ total: 800, firstAvail: 1000, nextAvail: 950, breaks: [400, 800], forced: [400] });
  assert.deepEqual(pages.map((p) => [p.start, p.end]), [[0, 400], [400, 800]]);
});
