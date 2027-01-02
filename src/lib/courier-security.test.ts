import { test } from "node:test";
import { strict as assert } from "node:assert";
import { credentialAad, CredentialCryptoError, decryptCredentials, encryptCredentials, needsReencrypt, redactSecrets, type Keyring } from "./courier-crypto";
import { checkHeaders, checkOutboundUrl, isBlockedIp } from "./outbound-guard";
import { safeFetch, OutboundError } from "./safe-fetch.server";
import { capabilitiesFor, emptyCustomConfig, getPath, importOpenApi, renderTemplate, splitCredentials, validateCustomConfig, type CustomCourierConfig } from "./courier-config";
import { credentialSummary, migratePlaintext, readSecrets, verifyAccount, writeSecrets, type SecretRow, type VaultAccount, type VaultStore } from "./courier-vault";
import { adapterFor, customAuthHeaders, UnsupportedOperation, verifyHmacSignature } from "./courier-adapters.server";
import { hmacHex } from "./courier-booking.server";

const KEY_A = "a".repeat(40) + "-test-key-material-1";
const KEY_B = "b".repeat(40) + "-test-key-material-2";
const ring: Keyring = { current: { id: "k1", secret: KEY_A } };
const WS1 = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";
const ACC = "33333333-3333-4333-8333-333333333333";
const SECRET = "pk_live_SUPERSECRET_9876";

/* ---------- Encryption ---------- */

test("credentials round-trip through AES-256-GCM and the envelope hides the value", async () => {
  const env = await encryptCredentials(ring, { token: SECRET }, credentialAad(WS1, ACC));
  assert.match(env, /^v1\.k1\./);
  assert.ok(!env.includes(SECRET));
  assert.deepEqual(await decryptCredentials(ring, env, credentialAad(WS1, ACC)), { token: SECRET });
});

test("an envelope copied to another firm or account cannot be decrypted", async () => {
  const env = await encryptCredentials(ring, { token: SECRET }, credentialAad(WS1, ACC));
  await assert.rejects(decryptCredentials(ring, env, credentialAad(WS2, ACC)), CredentialCryptoError);
});

test("a tampered envelope is rejected and the error never contains the secret", async () => {
  const env = await encryptCredentials(ring, { token: SECRET }, credentialAad(WS1, ACC));
  const bad = env.slice(0, -4) + (env.endsWith("AAAA") ? "BBBB" : "AAAA");
  await assert.rejects(decryptCredentials(ring, bad, credentialAad(WS1, ACC)), (e: Error) => !e.message.includes(SECRET) && /could not be decrypted/.test(e.message));
});

test("key rotation: old envelopes decrypt with the previous key and are flagged for re-encryption", async () => {
  const old = await encryptCredentials(ring, { token: SECRET }, "aad");
  const rotated: Keyring = { current: { id: "k2", secret: KEY_B }, previous: { id: "k1", secret: KEY_A } };
  assert.deepEqual(await decryptCredentials(rotated, old, "aad"), { token: SECRET });
  assert.equal(needsReencrypt(rotated, old), true);
  await assert.rejects(decryptCredentials({ current: { id: "k2", secret: KEY_B } }, old, "aad"), /no longer available/);
});

test("a missing or short encryption key fails safely", async () => {
  await assert.rejects(encryptCredentials({ current: { id: "k1", secret: "" } }, { a: "b" }, "x"), /not configured/);
});

test("redaction removes secret values from error text", () => {
  assert.equal(redactSecrets(`Courier said: bad token ${SECRET}`, [SECRET]), "Courier said: bad token [redacted]");
});

/* ---------- SSRF protection ---------- */

test("private, loopback, link-local and metadata addresses are blocked", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) assert.equal(isBlockedIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "104.16.0.1", "2606:4700::1111"]) assert.equal(isBlockedIp(ip), false, ip);
});

test("only plain public HTTPS URLs pass the URL check", () => {
  const bad = ["http://api.example.com", "https://localhost/x", "https://127.0.0.1/", "https://169.254.169.254/latest/meta-data", "https://metadata.google.internal/",
    "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://user:pw@api.example.com/", "https://api.example.com:8443/", "https://intranet/", "file:///etc/passwd", "javascript:alert(1)"];
  for (const u of bad) assert.equal(checkOutboundUrl(u).ok, false, u);
  assert.equal(checkOutboundUrl("https://api.courier.example/v1").ok, true);
});

test("header injection and forbidden headers are refused", () => {
  assert.match(checkHeaders({ "X-Key": "a\r\nHost: evil" }) ?? "", /invalid value/);
  assert.match(checkHeaders({ Host: "evil.example" }) ?? "", /cannot be set/);
  assert.equal(checkHeaders({ "X-Api-Key": "abc" }), null);
});

const publicDns = async () => ["93.184.216.34"];
const jsonRes = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

test("a public hostname that resolves to a private IP is refused before connecting", async () => {
  let called = false;
  await assert.rejects(safeFetch("https://rebind.example.com/", { resolver: async () => ["10.0.0.5"], fetcher: (async () => { called = true; return jsonRes({}); }) as typeof fetch }), /private network/);
  assert.equal(called, false);
});

test("redirects to another host or to an internal address are refused", async () => {
  const toOther = (async () => new Response(null, { status: 302, headers: { location: "https://evil.example.net/steal" } })) as typeof fetch;
  await assert.rejects(safeFetch("https://api.courier.example/", { resolver: publicDns, fetcher: toOther }), /redirected to a different address/);
  const toMeta = (async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })) as typeof fetch;
  await assert.rejects(safeFetch("https://api.courier.example/", { resolver: publicDns, fetcher: toMeta }), OutboundError);
});

test("oversized responses are cut off and pinned built-in hosts cannot be changed", async () => {
  const big = (async () => new Response("x".repeat(5000))) as typeof fetch;
  await assert.rejects(safeFetch("https://api.courier.example/", { resolver: publicDns, fetcher: big, maxBytes: 1000 }), /too large/);
  await assert.rejects(safeFetch("https://evil.example.net/", { resolver: publicDns, allowHosts: ["api.postex.pk"] }), /allowed list/);
});

test("network failures surface without leaking the secret", async () => {
  const boom = (async () => { throw new Error(`socket error near ${SECRET}`); }) as typeof fetch;
  await assert.rejects(safeFetch("https://api.courier.example/", { resolver: publicDns, fetcher: boom, secrets: [SECRET] }), (e: Error) => !e.message.includes(SECRET));
});

/* ---------- Custom courier configuration ---------- */

function validConfig(): CustomCourierConfig {
  return {
    ...emptyCustomConfig(),
    baseUrls: { sandbox: "https://sandbox.courier.example/api", production: "" },
    auth: { type: "api_key_header", headerName: "X-Api-Key", customHeaderNames: [] },
    endpoints: {
      test: { enabled: true, method: "GET", path: "/ping", headers: {}, bodyTemplate: "", response: {}, successPath: "ok", successValue: "true" },
      book: { enabled: true, method: "POST", path: "/orders", headers: {}, bodyTemplate: '{"ref":"{{shipment.reference}}","cod":"{{shipment.cod}}","key":"{{secret.apiKey}}"}', response: { trackingNumber: "data.cn" } },
    },
  };
}

test("a well-formed custom courier configuration is accepted", () => {
  assert.deepEqual(validateCustomConfig(validConfig()).errors, []);
});

test("malformed mappings, templates and URLs are rejected with readable errors", () => {
  const c1 = validConfig(); c1.endpoints.book!.response = { trackingNumber: "data.cn; drop table" } as never;
  assert.ok(validateCustomConfig(c1).errors.some((e) => /dot path/.test(e)));
  const c2 = validConfig(); c2.endpoints.book!.bodyTemplate = '{"x": {{shipment.cod}}}';
  assert.ok(validateCustomConfig(c2).errors.some((e) => /valid JSON/.test(e)));
  const c3 = validConfig(); c3.endpoints.book!.bodyTemplate = '{"x":"{{process.env.KEY}}"}';
  assert.ok(validateCustomConfig(c3).errors.some((e) => /unknown placeholder/.test(e)));
  const c4 = validConfig(); c4.baseUrls.sandbox = "https://192.168.0.10/api";
  assert.ok(validateCustomConfig(c4).errors.length > 0);
  const c5 = validConfig(); c5.endpoints.book!.response = {};
  assert.ok(validateCustomConfig(c5).errors.some((e) => /tracking number/.test(e)));
  const c6 = validConfig(); c6.endpoints.book!.path = "https://other.example/x";
  assert.ok(validateCustomConfig(c6).errors.length > 0);
});

test("templates render typed values without evaluating anything", () => {
  const out = renderTemplate('{"ref":"{{shipment.reference}}","cod":"{{shipment.cod}}","note":"Order {{shipment.reference}}"}', { "shipment.reference": "INV-1", "shipment.cod": 1500 });
  assert.deepEqual(out, { ref: "INV-1", cod: 1500, note: "Order INV-1" });
  assert.equal(getPath({ data: { items: [{ cn: "CN9" }] } }, "data.items[0].cn"), "CN9");
  assert.equal(getPath({}, "__proto__.polluted"), undefined);
});

test("OpenAPI import reads data only and rejects invalid documents", () => {
  assert.match(importOpenApi("not an api document").error ?? "", /not an OpenAPI/);
  assert.match(importOpenApi("key: [unclosed").error ?? "", /could not be read/);
  assert.match(importOpenApi('{"hello":1}').error ?? "", /not an OpenAPI/);
  const doc = { openapi: "3.0.0", info: { title: "Fast Courier" }, servers: [{ url: "https://api.fast.example/v2" }, { url: "http://10.0.0.1" }],
    components: { securitySchemes: { k: { type: "apiKey", in: "header", name: "X-Fast-Key" } } }, paths: { "/shipments": { post: { summary: "Create" } }, "/track/{id}": { get: {} } } };
  const r = importOpenApi(JSON.stringify(doc));
  assert.deepEqual(r.spec?.servers, ["https://api.fast.example/v2"]);
  assert.deepEqual(r.spec?.auth, { type: "api_key_header", headerName: "X-Fast-Key" });
  assert.equal(r.spec?.operations.length, 2);
});

test("capabilities never claim unsupported features", () => {
  const p = capabilitiesFor("postex");
  assert.equal(p.cancel, "available"); assert.equal(p.label, "available"); assert.equal(p.testConnection, "available"); assert.equal(p.rates, "unavailable"); assert.equal(p.book, "available");
  const c = capabilitiesFor("custom", validConfig());
  assert.equal(c.book, "available"); assert.equal(c.testConnection, "available"); assert.equal(c.cancel, "unavailable");
  assert.equal(capabilitiesFor("manual").book, "unavailable");
});

test("custom couriers book only through an enabled operation with its keys; unsupported operations throw", async () => {
  const ad = adapterFor("custom"), cfg = validConfig();
  const off = { ...cfg, endpoints: { ...cfg.endpoints, book: { ...cfg.endpoints.book!, enabled: false } } };
  await assert.rejects(ad.createShipment({ creds: { apiKey: SECRET }, config: off }, {} as never), UnsupportedOperation);
  await assert.rejects(ad.cancelShipment({ creds: { apiKey: SECRET }, config: cfg }, "CN1"), UnsupportedOperation);
  await assert.rejects(ad.createShipment({ creds: {}, config: cfg }, {} as never), /Missing/);
  await assert.rejects(adapterFor("postex").cancelShipment({ creds: {}, config: null }, "CN1"), /missing "token"/);
});

test("test connection sends declared auth headers and reports failures without the key", async () => {
  const seen: Record<string, string>[] = [];
  const ok = (async (_u: string, init?: RequestInit) => { seen.push(init?.headers as Record<string, string>); return jsonRes({ ok: "true" }); }) as typeof fetch;
  const r = await adapterFor("custom").testConnection({ creds: { apiKey: SECRET }, config: validConfig(), fetchOpts: { resolver: publicDns, fetcher: ok } });
  assert.equal(r.ok, true);
  assert.equal(seen[0]!["X-Api-Key"], SECRET);
  const fail = (async () => new Response(`invalid key ${SECRET}`, { status: 401 })) as typeof fetch;
  const r2 = await adapterFor("custom").testConnection({ creds: { apiKey: SECRET }, config: validConfig(), fetchOpts: { resolver: publicDns, fetcher: fail } });
  assert.equal(r2.ok, false);
  assert.ok(!r2.message.includes(SECRET) && /401/.test(r2.message));
  assert.deepEqual(customAuthHeaders({ ...validConfig(), auth: { type: "basic", customHeaderNames: [] } }, { username: "u", password: "p" }), { Authorization: `Basic ${btoa("u:p")}` });
});

test("webhook signatures are verified with the configured header and encoding", async () => {
  const cfg = { ...validConfig(), webhook: { enabled: true, signatureHeader: "X-Sig", encoding: "hex" as const, prefix: "sha256=" } };
  const body = '{"cn":"CN1"}';
  const good = new Headers({ "X-Sig": `sha256=${await hmacHex("whsec", body)}` });
  assert.equal(await verifyHmacSignature(cfg, "whsec", body, good), true);
  assert.equal(await verifyHmacSignature(cfg, "whsec", body + " ", good), false);
  assert.equal(await verifyHmacSignature(cfg, undefined, body, good), false);
});

/* ---------- Vault: migration, rotation, no leakage ---------- */

function memStore(opts: { corrupt?: boolean } = {}) {
  const secrets = new Map<string, SecretRow>();
  const accounts = new Map<string, Record<string, unknown>>();
  const store: VaultStore = {
    async getSecret(id, ws) { return secrets.get(`${ws}/${id}`) ?? null; },
    async putSecret(id, ws, row) { secrets.set(`${ws}/${id}`, opts.corrupt ? { ...row, ciphertext: row.ciphertext.slice(0, -6) + "AAAAAA" } : row); },
    async deleteSecret(id, ws) { secrets.delete(`${ws}/${id}`); },
    async updateAccount(id, _ws, patch) { accounts.set(id, { ...(accounts.get(id) ?? {}), ...patch }); },
  };
  return { store, secrets, accounts };
}
const account = (creds: Record<string, string>): VaultAccount => ({ id: ACC, workspace_id: WS1, courier: "postex", credentials: creds, credentials_status: "needs_migration" });

test("migration encrypts plaintext keys, verifies them, then strips the plaintext", async () => {
  const m = memStore();
  const r = await migratePlaintext(m.store, ring, account({ token: SECRET, pickupAddressCode: "LHE-1" }));
  assert.deepEqual(r, { status: "migrated", fields: ["token"] });
  assert.deepEqual(m.accounts.get(ACC), { credentials: { pickupAddressCode: "LHE-1" }, credentials_status: "encrypted" });
  assert.ok(![...m.secrets.values()].some((s) => s.ciphertext.includes(SECRET)));
  assert.deepEqual(await readSecrets(m.store, ring, account({})), { token: SECRET });
});

test("a migration that cannot be verified disables the courier and keeps the original", async () => {
  const m = memStore({ corrupt: true });
  const r = await migratePlaintext(m.store, ring, account({ token: SECRET }));
  assert.equal(r.status, "failed");
  assert.deepEqual(m.accounts.get(ACC), { credentials_status: "error", is_active: false });
});

test("editing keeps, replaces or removes saved keys; rotation moves to the new key", async () => {
  const m = memStore();
  const acc = account({});
  await writeSecrets(m.store, ring, acc, { token: SECRET });
  await writeSecrets(m.store, ring, acc, {});
  assert.deepEqual(await readSecrets(m.store, ring, acc), { token: SECRET });
  await writeSecrets(m.store, ring, acc, { token: "new-token-1234", notAllowed: "x" });
  assert.deepEqual(await readSecrets(m.store, ring, acc), { token: "new-token-1234" });
  const rotated: Keyring = { current: { id: "k2", secret: KEY_B }, previous: { id: "k1", secret: KEY_A } };
  await readSecrets(m.store, rotated, acc);
  assert.match([...m.secrets.values()][0]!.ciphertext, /^v1\.k2\./);
  await writeSecrets(m.store, rotated, acc, { token: "" });
  assert.equal(m.secrets.size, 0);
});

test("the browser summary lists field names only, never values", () => {
  const acc: VaultAccount = { id: ACC, workspace_id: WS1, courier: "leopards", credentials: { originCity: "LHE", apiKey: SECRET } };
  const out = JSON.stringify(credentialSummary(acc, { field_names: ["apiKey"] }));
  assert.ok(!out.includes(SECRET));
  assert.match(out, /"key":"apiKey","saved":true/);
  assert.deepEqual(splitCredentials("leopards", { apiKey: "k", apiPassword: "p", originCity: "LHE" }), { secret: { apiKey: "k", apiPassword: "p" }, plain: { originCity: "LHE" } });
});

/* ---------- Phase C hardening ---------- */

test("OpenAPI YAML is imported as plain data; code tags and alias floods are refused", () => {
  const yaml = [
    "openapi: 3.0.1",
    "info: { title: Swift Courier }",
    "servers:",
    "  - url: https://api.swift.example/v1",
    "  - url: http://169.254.169.254/latest",
    "components:",
    "  securitySchemes:",
    "    bearerAuth: { type: http, scheme: bearer }",
    "paths:",
    "  /orders: { post: { summary: Book } }",
    "  /orders/{tracking}: { get: { summary: Track } }",
  ].join("\n");
  const r = importOpenApi(yaml);
  assert.equal(r.error, null);
  assert.equal(r.spec?.title, "Swift Courier");
  assert.deepEqual(r.spec?.servers, ["https://api.swift.example/v1"]);
  assert.deepEqual(r.spec?.auth, { type: "bearer" });
  assert.equal(r.spec?.operations.length, 2);
  assert.match(importOpenApi("openapi: 3.0.0\nx: !!js/function 'function(){ return 1 }'\npaths: {}").error ?? "", /could not be read/);
  const flood = ["a: &a [x, x, x, x, x, x, x, x, x, x]", ...Array.from({ length: 80 }, (_, i) => `k${i}: *a`)].join("\n");
  assert.match(importOpenApi(`openapi: 3.0.0\n${flood}\npaths: {}`).error ?? "", /could not be read/);
});

test("a flagged account holding only empty key fields is cleaned up instead of staying flagged", async () => {
  const m = memStore();
  const r = await migratePlaintext(m.store, ring, account({ token: "", pickupAddressCode: "LHE-1" }));
  assert.deepEqual(r, { status: "nothing", fields: [] });
  assert.deepEqual(m.accounts.get(ACC), { credentials: { pickupAddressCode: "LHE-1" }, credentials_status: "none" });
});

test("verification reports leftover plaintext, wrong-firm envelopes and old keys without revealing values", async () => {
  const m = memStore();
  const acc = account({});
  await writeSecrets(m.store, ring, acc, { token: SECRET });
  const good = await verifyAccount(m.store, ring, acc);
  assert.deepEqual(good, { plaintextFields: [], encrypted: true, decrypts: true, fieldsMatch: true, currentKey: true, missing: [], ok: true });
  const leftover = await verifyAccount(m.store, ring, account({ token: SECRET, pickupAddressCode: "x" }));
  assert.deepEqual(leftover.plaintextFields, ["token"]);
  assert.equal(leftover.ok, false);
  assert.ok(!JSON.stringify(leftover).includes(SECRET));
  // The same envelope presented as another firm's account must not open.
  const moved = { ...acc, workspace_id: WS2 };
  m.secrets.set(`${WS2}/${ACC}`, m.secrets.get(`${WS1}/${ACC}`)!);
  const wrong = await verifyAccount(m.store, ring, moved);
  assert.equal(wrong.decrypts, false);
  assert.equal(wrong.ok, false);
  const rotated: Keyring = { current: { id: "k2", secret: KEY_B }, previous: { id: "k1", secret: KEY_A } };
  const old = await verifyAccount(m.store, rotated, acc);
  assert.equal(old.currentKey, false);
  assert.equal(old.ok, true);
  const unkeyed = await verifyAccount(m.store, { current: { id: "k9", secret: KEY_B } }, acc);
  assert.equal(unkeyed.decrypts, false);
  const none = await verifyAccount(memStore().store, ring, account({}));
  assert.deepEqual(none.missing, ["token"]);
  assert.equal(none.ok, true);
});
