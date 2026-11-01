import { test } from "node:test";
import { strict as assert } from "node:assert";
import { SHARE_ID_RE, shareId, waAppUrl, waDigits, waWebUrl, withPdfLink } from "./whatsapp-link";

test("a written number opens that customer's chat in the installed app", () => {
  assert.equal(waAppUrl("0300-1234567", "Hi"), "whatsapp://send?phone=923001234567&text=Hi");
});

test("no number still opens WhatsApp so the chat can be chosen there", () => {
  assert.equal(waAppUrl("", "Hi"), "whatsapp://send?text=Hi");
  assert.equal(waAppUrl(null, "Hi"), "whatsapp://send?text=Hi");
});

test("an incomplete number is treated as no number instead of a broken chat", () => {
  assert.equal(waDigits("0300"), "");
  assert.equal(waAppUrl("0300", "Hi"), "whatsapp://send?text=Hi");
});

test("international and 00-prefixed numbers are kept", () => {
  assert.equal(waDigits("+44 7911 123456"), "447911123456");
  assert.equal(waDigits("00971501234567"), "971501234567");
});

test("web fallback goes to the same chat", () => {
  assert.equal(waWebUrl("03001234567", "a b"), "https://wa.me/923001234567?text=a%20b");
});

test("PDF link is placed after the heading lines of the message", () => {
  const msg = "*Shop*\nInvoice INV-1\nDate: 1/11/2026\n\n1. Item\n\nThank you!";
  assert.equal(withPdfLink(msg, "https://x/d/abc"), "*Shop*\nInvoice INV-1\nDate: 1/11/2026\nPDF: https://x/d/abc\n\n1. Item\n\nThank you!");
  assert.equal(withPdfLink(msg, null), msg);
});

test("shared PDF ids are long random tokens accepted by the link page", () => {
  const id = shareId(new Uint8Array(18).map((_, i) => i * 13 + 7));
  assert.equal(id.length, 24);
  assert.ok(SHARE_ID_RE.test(id));
  assert.ok(!SHARE_ID_RE.test("../secret"));
});

test("support WhatsApp buttons open the super admin chat +923034323640", async () => {
  const { SUPPORT_WHATSAPP } = await import("./support");
  assert.equal(waDigits(SUPPORT_WHATSAPP), "923034323640");
  assert.ok(waAppUrl(SUPPORT_WHATSAPP, "hi").startsWith("whatsapp://send?phone=923034323640&"));
});
