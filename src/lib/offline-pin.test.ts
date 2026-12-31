import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createPinVault, scrubPins, splitPin } from "./offline-pin";

test("the manager PIN is split off before a bill is stored on the device", () => {
  const bill = { docType: "sale", total: 100, managerPin: "1234", items: [{ name: "Oil" }] };
  const { safe, pin } = splitPin(bill);
  assert.equal(pin, "1234");
  assert.equal("managerPin" in safe, false);
  assert.doesNotMatch(JSON.stringify(safe), /1234/);
  assert.deepEqual(splitPin({ docType: "sale" }), { safe: { docType: "sale" }, pin: null });
  assert.equal(splitPin({ managerPin: "  " }).pin, null);
  assert.equal(splitPin({ managerPin: 1234 }).pin, null, "only a string PIN is carried");
});

test("PINs already stored by an older build are wiped from outbox entries", () => {
  const a = { id: "1", data: { managerPin: "1234", total: 5 } };
  const b = { id: "2", data: { total: 7 } };
  const r = scrubPins([a, b]);
  assert.equal(r.changed, true);
  assert.deepEqual(r.items[0]!.data, { total: 5 });
  assert.equal(r.items[1], b, "untouched entries are returned as they were");
  assert.equal(scrubPins([b]).changed, false);
  assert.doesNotMatch(JSON.stringify(r.items), /1234/);
});

test("the PIN vault is memory only and forgets on request", () => {
  const v = createPinVault();
  v.hold("x", "1234"); v.hold("y", null);
  assert.equal(v.take("x"), "1234");
  assert.equal(v.take("y"), null);
  assert.equal(v.size(), 1);
  v.drop("x");
  assert.equal(v.take("x"), null);
  assert.doesNotMatch(JSON.stringify(v), /1234/, "nothing serialisable holds the PIN");
});

test("the outbox never writes a PIN to IndexedDB and uses it once", () => {
  const src = readFileSync(new URL("./offline-sync.ts", import.meta.url), "utf8");
  const eng = readFileSync(new URL("./offline-queue.ts", import.meta.url), "utf8");
  assert.match(eng, /const \{ safe, pin \} = splitPin\(data\)/, "queued data is the PIN-free copy");
  assert.match(eng, /scrubSecrets\(safe\)/, "nested PIN / password / token fields are removed too");
  assert.match(eng, /hasSecrets\(r\.body\) \|\| hasSecrets\(headers\)/, "a raw request that carries a secret is refused, never stored");
  assert.match(eng, /vault\.hold\(id, pin\)/);
  assert.equal((eng.match(/vault\.drop\(rec\.id\)/g) ?? []).length, 2, "dropped after success and after a refusal");
  assert.doesNotMatch(src + eng, /localStorage\.setItem\([^)]*[Pp]in/, "no PIN in localStorage");
  // the screens keep the PIN only in component state, never in storage
  for (const f of ["../routes/_authenticated/pos.tsx", "../routes/_authenticated/quick-pos.tsx"]) {
    const t = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(t, /(localStorage|sessionStorage|idb|set\()\S*\(?[^\n]*unlockPin/, `${f} must not persist unlockPin`);
  }
});
