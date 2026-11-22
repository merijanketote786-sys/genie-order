import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { runInNewContext } from "node:vm";
import { MODULE_RECOVERY_SCRIPT } from "./module-recovery";

function setup(options: { offline?: boolean; blockedStorage?: boolean; previous?: number; url?: string } = {}) {
  const handlers = new Map<string, (event: Record<string, unknown>) => void>();
  const replacements: string[] = [];
  const storage = new Map<string, string>();
  const now = 1795306694290;
  if (options.previous) storage.set("pos-chunk-reload", String(options.previous));
  runInNewContext(MODULE_RECOVERY_SCRIPT, {
    URL, Date: { now: () => now },
    navigator: { onLine: !options.offline },
    sessionStorage: {
      getItem: (key: string) => { if (options.blockedStorage) throw new Error("Blocked"); return storage.get(key) ?? null; },
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    window: {
      location: { href: options.url ?? "https://example.test/auth?next=%2Fpos#signin", replace: (url: string) => replacements.push(url) },
      addEventListener: (name: string, handler: (event: Record<string, unknown>) => void) => handlers.set(name, handler),
    },
  });
  return { emit: (name: string, event: Record<string, unknown>) => handlers.get(name)?.(event), replacements, now };
}

describe("early module-load recovery", () => {
  test("recovers Safari entry failure before React and preserves the destination", () => {
    const app = setup();
    app.emit("unhandledrejection", { reason: new Error("Importing a module script failed."), preventDefault: () => {} });
    assert.equal(app.replacements.length, 1);
    const url = new URL(app.replacements[0] ?? "");
    assert.equal(url.pathname, "/auth");
    assert.equal(url.searchParams.get("next"), "/pos");
    assert.equal(url.hash, "#signin");
    assert.equal(url.searchParams.get("_pos_reload"), String(app.now));
  });
  test("recovers errors consumed by the router boundary", () => {
    const app = setup();
    app.emit("pos:module-error", { detail: new Error("Failed to fetch dynamically imported module") });
    assert.equal(app.replacements.length, 1);
  });
  test("does not reload for unrelated errors or while offline", () => {
    const app = setup();
    app.emit("error", { message: "Invalid password" });
    assert.equal(app.replacements.length, 0);
    const offline = setup({ offline: true });
    offline.emit("error", { message: "Importing a module script failed." });
    assert.equal(offline.replacements.length, 0);
  });
  test("multiple failure events only navigate once", () => {
    const app = setup();
    for (let i = 0; i < 3; i++) app.emit("error", { message: "Importing a module script failed." });
    assert.equal(app.replacements.length, 1);
  });
  test("prevents reload loops across documents even with blocked storage", () => {
    for (const options of [{ previous: 1795306694290 }, { blockedStorage: true, url: "https://example.test/auth?_pos_reload=1795306694290" }]) {
      const app = setup(options);
      app.emit("error", { message: "Importing a module script failed." });
      assert.equal(app.replacements.length, 0);
    }
  });
  test("only suppresses preload errors when recovery actually starts", () => {
    const app = setup();
    let suppressed = 0;
    app.emit("vite:preloadError", { payload: new Error("Importing a module script failed."), preventDefault: () => suppressed++ });
    app.emit("vite:preloadError", { payload: new Error("Importing a module script failed."), preventDefault: () => suppressed++ });
    assert.equal(suppressed, 1);
  });
});