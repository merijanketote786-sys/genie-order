import assert from "node:assert/strict";
import { test } from "node:test";
import { googleSignInEnabled } from "./google-sign-in";

const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("the Google button shows only when Supabase says the provider is on", async () => {
  assert.equal(await googleSignInEnabled("https://x.supabase.co/", "k", reply({ external: { google: true } })), true);
  assert.equal(await googleSignInEnabled("https://x.supabase.co", "k", reply({ external: { google: false } })), false);
});

test("missing settings, errors and being offline all count as off", async () => {
  assert.equal(await googleSignInEnabled(undefined, "k", reply({ external: { google: true } })), false);
  assert.equal(await googleSignInEnabled("https://x.supabase.co", "k", reply({}, 500)), false);
  assert.equal(await googleSignInEnabled("https://x.supabase.co", "k", (async () => { throw new Error("offline"); }) as unknown as typeof fetch), false);
});
