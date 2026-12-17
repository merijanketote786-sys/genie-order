import { describe, expect, test } from "bun:test";

import { isInlineUrl, isPosUrl, MAX_PRINT_HTML, parseShellMessage, withPosBase } from "./pos-shell";

describe("which pages stay inside the app", () => {
  test("the POS addresses stay", () => {
    expect(isPosUrl("https://www.hbpos.click/pos")).toBe(true);
    expect(isPosUrl("https://hbpos.click")).toBe(true);
    expect(isPosUrl("https://hbpos.lovable.app/d/abc?x=1")).toBe(true);
  });
  test("other sites, plain http and look-alikes leave", () => {
    expect(isPosUrl("http://www.hbpos.click/")).toBe(false);
    expect(isPosUrl("https://www.hbpos.click.evil.com/")).toBe(false);
    expect(isPosUrl("https://www.hbpos.click@evil.com/")).toBe(false);
    expect(isPosUrl("https://evil.com/?u=https://www.hbpos.click/")).toBe(false);
    expect(isPosUrl("whatsapp://send?text=hi")).toBe(false);
    expect(isPosUrl("https://accounts.google.com/")).toBe(false);
  });
  test("frames the POS draws itself are inline", () => {
    expect(isInlineUrl("about:blank")).toBe(true);
    expect(isInlineUrl("blob:https://www.hbpos.click/1")).toBe(true);
    expect(isInlineUrl("https://evil.com")).toBe(false);
  });
});

describe("print requests", () => {
  const ok = JSON.stringify({ type: "hb-print", html: "<html><head></head><body>Bill</body></html>" });
  test("a POS page can print", () => {
    expect(parseShellMessage(ok, "https://www.hbpos.click/pos")).toEqual({
      type: "print",
      html: "<html><head></head><body>Bill</body></html>",
    });
  });
  test("another page cannot", () => {
    expect(parseShellMessage(ok, "https://evil.com/")).toBeNull();
  });
  test("unknown, empty, broken or oversized requests are ignored", () => {
    expect(parseShellMessage(JSON.stringify({ type: "other", html: "x" }), POS)).toBeNull();
    expect(parseShellMessage(JSON.stringify({ type: "hb-print", html: "" }), POS)).toBeNull();
    expect(parseShellMessage("not json", POS)).toBeNull();
    expect(parseShellMessage(JSON.stringify({ type: "hb-print", html: "x".repeat(MAX_PRINT_HTML + 1) }), POS)).toBeNull();
  });
  test("printed pages resolve pictures from the POS", () => {
    expect(withPosBase("<html><head><title>a</title></head></html>")).toBe(
      '<html><head><base href="https://www.hbpos.click/"><title>a</title></head></html>',
    );
    expect(withPosBase('<head><base href="https://x/"></head>')).toBe('<head><base href="https://x/"></head>');
  });
});

const POS = "https://www.hbpos.click/";
