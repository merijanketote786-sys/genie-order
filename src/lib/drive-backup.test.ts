import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { DRIVE_SCOPE, backupFileName, connectUrl, disconnect, finishConnect, runBackup, runDueBackup } from "./drive-backup.server";
import { decryptCredentials } from "./courier-crypto";

const WS = "00000000-0000-0000-0000-0000000000aa", WS2 = "00000000-0000-0000-0000-0000000000bb";
const ALI = "00000000-0000-0000-0000-000000000001", SARA = "00000000-0000-0000-0000-000000000002";
const NEEDED = ["pos_stores", "suppliers", "products", "pos_store_stock", "pos_recipes", "pos_sales", "pos_sale_items", "purchases", "purchase_items", "pos_payments", "expenses",
  "stock_movements", "acc_accounts", "acc_journals", "acc_journal_lines", "acc_settings", "att_labour", "att_days", "att_payments"];
const ring = { current: { id: "k1", secret: "test-secret-that-is-long-enough-1234567890" } };
Object.assign(process.env, { GOOGLE_DRIVE_CLIENT_ID: "cid", GOOGLE_DRIVE_CLIENT_SECRET: "csecret", SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x" });

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.user_roles (user_id uuid, workspace_id uuid, role text);
    CREATE TABLE public.pos_firms (id uuid PRIMARY KEY, owner_id uuid);
    CREATE TABLE public.audit_log (workspace_id uuid, action text, entity text, details jsonb, created_by uuid);
    CREATE TABLE public.pos_backup_runs (workspace_id uuid, target text, status text, file_name text, error text);
    CREATE TABLE public.pos_settings (workspace_id uuid, config jsonb, pin_hash text);
    CREATE TABLE public.workspace_settings (workspace_id uuid, business_name text);
    CREATE TABLE public.customers (workspace_id uuid, name text, pos_scoped boolean);
    CREATE TABLE public.pos_shipments (workspace_id uuid, city text, confirm_token text);
    ${NEEDED.map((t) => `CREATE TABLE public.${t} (workspace_id uuid, n int);`).join("\n")}
    INSERT INTO public.profiles VALUES ('${ALI}', true), ('${SARA}', true);
    INSERT INTO public.user_roles VALUES ('${ALI}', '${WS}', 'admin'), ('${SARA}', '${WS}', 'staff');
    INSERT INTO public.pos_firms VALUES ('${WS2}', '${ALI}');
    INSERT INTO public.workspace_settings VALUES ('${WS}', 'Ali''s Shop / Karachi');
  `);
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0135_google_drive_auto_backup.sql", import.meta.url), "utf8"));
  /** The few Data API calls the code makes, on the real SQL. */
  const admin = {
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      const names = Object.keys(args);
      try {
        const rows = (await db.query<any>(`SELECT * FROM public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})`, Object.values(args))).rows;
        return { data: fn === "pos_drive_claim" ? rows : rows[0]?.[fn], error: null };
      } catch (error) { return { data: null, error }; }
    },
    from: (table: string) => {
      let sql = "", vals: unknown[] = [];
      const run = async () => { const rows = (await db.query<any>(sql, vals)).rows; return { data: rows as any, error: null as any }; };
      const cond = (c: string, v: unknown) => { vals.push(v); sql += ` WHERE ${c} = $${vals.length}`; };
      const api: any = {
        select: (cols: string) => { sql = sql ? sql + ` RETURNING ${cols}` : `SELECT ${cols} FROM public.${table}`; return api; },
        update: (o: Record<string, unknown>) => { vals = Object.values(o); sql = `UPDATE public.${table} SET ${Object.keys(o).map((k, i) => `${k} = $${i + 1}`).join(", ")}`; return api; },
        delete: () => { sql = `DELETE FROM public.${table}`; return api; },
        upsert: (o: Record<string, unknown>) => { const k = Object.keys(o); vals = Object.values(o); sql = `INSERT INTO public.${table} (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)}) ON CONFLICT (workspace_id) DO UPDATE SET ${k.map((c) => `${c} = excluded.${c}`)}`; return api; },
        eq: (c: string, v: unknown) => { cond(c, v); return api; }, limit: () => api,
        maybeSingle: async () => ({ data: (await run()).data[0] ?? null, error: null }),
        then: (a: any, b: any) => run().then(a, b),
      };
      return api;
    },
  };
  const row = async (ws = WS) => (await db.query<any>("SELECT * FROM public.pos_drive_backup WHERE workspace_id = $1", [ws])).rows[0];
  return { db, admin, row };
}

/** A small Google Drive, plus the database's file endpoint. */
function google(db: PGlite, over: (url: string, init: RequestInit) => Response | undefined = () => undefined) {
  const files: { id: string; name: string; body: string; firm: string; trashed: boolean }[] = [];
  const calls: string[] = [];
  let folders = 0, pending: any = null;
  const f = (async (u: string, init: RequestInit = {}) => {
    const url = String(u), method = init.method ?? "GET", form = init.body instanceof URLSearchParams ? init.body : null;
    calls.push(`${method} ${url.split("?")[0]}`);
    const o = over(url, init); if (o) return o;
    if (url.startsWith("https://db.test/")) {
      assert.equal(new Headers(init.headers).get("authorization"), null, "new-style keys are not bearer tokens");
      const { _ws } = JSON.parse(String(init.body));
      return new Response((await db.query<any>("SELECT public.pos_backup_json($1)::text AS j", [_ws])).rows[0].j);
    }
    if (url === "https://oauth2.googleapis.com/token") return Response.json(form!.get("grant_type") === "authorization_code" ? { access_token: "at", refresh_token: "rt", scope: DRIVE_SCOPE } : { access_token: form!.get("refresh_token") === "rt" ? "at" : "" });
    if (url === "https://oauth2.googleapis.com/revoke") return Response.json({});
    assert.equal(url.startsWith("https://upload.test") || new Headers(init.headers).get("authorization") === "Bearer at", true, url);
    if (url.includes("/about")) return Response.json({ user: { emailAddress: "shop@gmail.com" } });
    if (url.includes("/upload/")) { pending = JSON.parse(String(init.body)); return new Response("", { headers: { location: "https://upload.test/1" } }); }
    if (url === "https://upload.test/1") { const body = new TextDecoder().decode(init.body as ArrayBuffer); files.push({ id: `f${files.length + 1}`, name: pending.name, body, firm: pending.appProperties.hbposFirm, trashed: false }); return Response.json({ id: "f", size: String((init.body as ArrayBuffer).byteLength) }); }
    if (method === "POST") return Response.json({ id: `folder${++folders}` });
    if (method === "PATCH") { files.find((x) => url.includes(`/${x.id}?`))!.trashed = true; return Response.json({}); }
    if (url.includes("/files?")) { const s = new URL(url).searchParams.get("q")!; return Response.json({ files: files.filter((x) => !x.trashed && s.includes(x.firm)).reverse().map((x) => ({ id: x.id })) }); }
    return Response.json({ id: "folder1", trashed: false });
  }) as unknown as typeof fetch;
  return { f, files, calls, folders: () => folders };
}
const connect = async (admin: any, f: typeof fetch, ws = WS, uid = ALI) => {
  const url = new URL(await connectUrl(ws, uid, "https://www.hbpos.click", ring));
  return finishConnect(new URLSearchParams({ code: "c", state: url.searchParams.get("state")! }), { admin, fetch: f, ring });
};

test("connecting asks for the app's own files only, keeps the token encrypted and books the first run", async () => {
  const { db, admin, row } = await setup();
  try {
    const g = google(db);
    const url = new URL(await connectUrl(WS, ALI, "https://evil.example", ring));
    assert.equal(url.searchParams.get("scope"), DRIVE_SCOPE);
    assert.equal(url.searchParams.get("redirect_uri"), "https://www.hbpos.click/api/public/google-drive/callback");
    assert.equal(await finishConnect(new URLSearchParams({ code: "c", state: url.searchParams.get("state")! }), { admin, fetch: g.f, ring }), "https://www.hbpos.click/pos-settings?drive=connected"); // never back to a foreign site
    const r = await row();
    assert.equal(r.google_email, "shop@gmail.com");
    assert.ok(!JSON.stringify(r).includes('"rt"'));
    assert.deepEqual(await decryptCredentials(ring, r.token_ciphertext, `google-drive:${WS}`), { refresh_token: "rt" });
    await assert.rejects(decryptCredentials(ring, r.token_ciphertext, `google-drive:${WS2}`));   // a row copied to another firm is useless
    assert.equal(r.frequency, "daily"); assert.ok(r.next_run_at > new Date());
  } finally { await db.close(); }
});

test("a forged, missing or cancelled answer, a non-admin and a refused permission connect nothing", async () => {
  const { db, admin, row } = await setup();
  try {
    const g = google(db);
    assert.match(await finishConnect(new URLSearchParams({ code: "c", state: "v1.k1.AAAA.BBBB" }), { admin, fetch: g.f, ring }), /drive=expired/);
    assert.match(await finishConnect(new URLSearchParams({ code: "c" }), { admin, fetch: g.f, ring }), /drive=expired/);
    const state = new URL(await connectUrl(WS, ALI, "https://hbpos.click", ring)).searchParams.get("state")!;
    assert.equal(await finishConnect(new URLSearchParams({ error: "access_denied", state }), { admin, fetch: g.f, ring }), "https://hbpos.click/pos-settings?drive=cancelled");
    assert.match(await connect(admin, g.f, WS, SARA), /drive=denied/);
    assert.match(await connect(admin, google(db, (u) => (u.endsWith("/token") ? Response.json({ access_token: "at", refresh_token: "rt", scope: "openid" }) : undefined)).f), /drive=noaccess/);
    assert.equal(await row(), undefined);
  } finally { await db.close(); }
});

test("a backup holds every row of this firm only (past 1000), without secrets, and is recorded", async () => {
  const { db, admin, row } = await setup();
  try {
    await db.exec(`INSERT INTO public.pos_sales SELECT '${WS}', g FROM generate_series(1, 2500) g; INSERT INTO public.pos_sales VALUES ('${WS2}', 9);
      INSERT INTO public.customers VALUES ('${WS}', 'علی "A"', true), ('${WS}', 'workspace only', false);
      INSERT INTO public.pos_shipments VALUES ('${WS}', 'Lahore', 'public-link-token'); INSERT INTO public.pos_settings VALUES ('${WS}', '{"a":1}', 'PINHASH');`);
    const g = google(db); await connect(admin, g.f);
    const r = await runBackup(await row(), { admin, fetch: g.f, ring });
    assert.equal(r.ok, true);
    const text = g.files[0]!.body, b = JSON.parse(text);
    assert.equal(b.app, "hb-pos"); assert.equal(b.version, 2); assert.deepEqual(b.pos_settings_config, { a: 1 });
    assert.equal(new Set(b.tables.pos_sales.map((x: any) => x.n)).size, 2500); assert.equal(b.tables.pos_sales.length, 2500);
    assert.deepEqual(b.tables.customers.map((c: any) => c.name), ['علی "A"']);
    for (const t of NEEDED) assert.ok(Array.isArray(b.tables[t]), t);
    assert.ok(!/public-link-token|PINHASH|ciphertext/.test(text)); assert.equal(b.tables.pos_shipments[0].city, "Lahore");
    assert.match(g.files[0]!.name, /^HBPOS-Ali s Shop Karachi-\d{4}-\d\d-\d\d-\d{4}\.json$/);
    const after = await row(); assert.ok(after.last_ok_at); assert.equal(after.last_error, null); assert.equal(after.folder_id, "folder1");
    assert.equal((await db.query("SELECT * FROM public.pos_backup_runs WHERE status = 'ok'")).rows.length, 1);
    assert.equal((await db.query("SELECT * FROM public.audit_log WHERE action = 'backup'")).rows.length, 1);
    await runBackup(await row(), { admin, fetch: g.f, ring });
    assert.equal(g.folders(), 1, "the folder is made once");
  } finally { await db.close(); }
});

test("only this firm's oldest files go to the bin, and only after a good backup", async () => {
  const { db, admin, row } = await setup();
  try {
    let broken = false;
    const g = google(db, (u) => (broken && u.startsWith("https://upload.test") ? new Response("storageQuotaExceeded", { status: 403 }) : undefined));
    await connect(admin, g.f); await connect(admin, g.f, WS2);
    await db.exec(`UPDATE public.pos_drive_backup SET keep_count = 2 WHERE workspace_id = '${WS}'`);
    await runBackup(await row(WS2), { admin, fetch: g.f, ring });
    for (let i = 0; i < 3; i++) await runBackup(await row(), { admin, fetch: g.f, ring });
    assert.deepEqual(g.files.map((x) => x.trashed), [false, true, false, false]);
    broken = true;
    assert.deepEqual(await runBackup(await row(), { admin, fetch: g.f, ring }), { ok: false, error: "Your Google Drive is full. Free some space in it." });
    assert.equal(g.files.filter((x) => x.trashed).length, 1);
  } finally { await db.close(); }
});

test("the timer runs one due firm, retries a failure hourly, and stops after three until the next normal time", async () => {
  const { db, admin, row } = await setup();
  try {
    let down = true;
    const g = google(db, (u) => (down && u.includes("/upload/") ? new Response("{}", { status: 503 }) : undefined));
    process.env["COURIER_CREDENTIALS_KEY"] = ring.current.secret;
    assert.equal(await runDueBackup({ admin, fetch: g.f, ring }), null);
    await connect(admin, g.f); await connect(admin, g.f, WS2);
    assert.equal(await runDueBackup({ admin, fetch: g.f, ring }), null, "nothing is due yet");
    const due = () => db.exec(`UPDATE public.pos_drive_backup SET next_run_at = now() - interval '1 minute' WHERE workspace_id = '${WS}'`);
    const hours = async () => ((await row()).next_run_at.getTime() - Date.now()) / 3_600_000;
    await db.exec("UPDATE public.pos_drive_backup SET frequency = 'monthly', month_day = CASE WHEN extract(day FROM now()) BETWEEN 10 AND 20 THEN 1 ELSE 15 END");
    for (let i = 0; i < 2; i++) { await due(); assert.equal((await runDueBackup({ admin, fetch: g.f, ring }))!.ok, false); const h = await hours(); assert.ok(h > 0.9 && h <= 1.01, String(h)); }
    await due(); await runDueBackup({ admin, fetch: g.f, ring }); assert.ok((await hours()) > 24);
    assert.equal((await row()).needs_reconnect, false);
    down = false; await due();
    assert.equal((await runDueBackup({ admin, fetch: g.f, ring }))!.ok, true); assert.ok((await hours()) > 24); assert.equal((await row()).last_error, null);
    assert.equal(await runDueBackup({ admin, fetch: g.f, ring }), null);
  } finally { await db.close(); }
});

test("access that ended, or an admin who was removed, stops the schedule and asks to connect again", async () => {
  const { db, admin, row } = await setup();
  try {
    let gone = false;
    const g = google(db, (u) => (gone && u.endsWith("/token") ? Response.json({ error: "invalid_grant" }, { status: 400 }) : undefined));
    await connect(admin, g.f); gone = true;
    assert.equal((await runBackup(await row(), { admin, fetch: g.f, ring })).ok, false);
    let r = await row(); assert.equal(r.needs_reconnect, true); assert.equal(r.next_run_at, null);
    gone = false; await connect(admin, g.f); r = await row(); assert.equal(r.needs_reconnect, false); assert.ok(r.next_run_at);
    await db.exec(`UPDATE public.profiles SET is_active = false WHERE id = '${ALI}'; UPDATE public.pos_drive_backup SET next_run_at = now()`);
    g.calls.length = 0;
    assert.equal(await runDueBackup({ admin, fetch: g.f, ring }), null); assert.equal(g.calls.length, 0, "nothing is sent to a removed admin's Drive");
    r = await row(); assert.equal(r.needs_reconnect, true); assert.match(r.last_error, /no longer an admin/);
  } finally { await db.close(); }
});

test("disconnecting ends Google's access only when no other firm uses that account", async () => {
  const { db, admin, row } = await setup();
  try {
    const g = google(db); await connect(admin, g.f); await connect(admin, g.f, WS2); g.calls.length = 0;
    await disconnect(WS, { admin, fetch: g.f, ring }); assert.equal(await row(), undefined); assert.equal(g.calls.length, 0);
    await disconnect(WS2, { admin, fetch: g.f, ring }); assert.deepEqual(g.calls, ["POST https://oauth2.googleapis.com/revoke"]);
  } finally { await db.close(); }
});

test("next run: daily, weekly and monthly in Pakistan time; browsers cannot reach the table or the functions", async () => {
  const { db } = await setup();
  try {
    const next = async (f: string, h: number, w: number, m: number, at: string) => (await db.query<any>("SELECT public.pos_drive_next_run($1,$2,$3,$4,$5::timestamptz) AS n", [f, h, w, m, at])).rows[0].n?.toISOString() ?? null;
    assert.equal(await next("daily", 2, 5, 1, "2026-12-31T20:59:00Z"), "2026-12-31T21:00:00.000Z");
    assert.equal(await next("daily", 2, 5, 1, "2026-12-31T21:00:00Z"), "2027-01-01T21:00:00.000Z");
    assert.equal(await next("weekly", 2, 5, 1, "2027-01-01T00:00:00Z"), "2027-01-07T21:00:00.000Z");   // Friday 2 AM has passed: next Friday
    assert.equal(await next("monthly", 0, 5, 28, "2027-01-31T10:00:00Z"), "2027-02-27T19:00:00.000Z");
    assert.equal(await next("off", 2, 5, 1, "2027-01-01T00:00:00Z"), null);
    for (const role of ["anon", "authenticated"]) {
      assert.equal((await db.query<any>(`SELECT has_table_privilege('${role}', 'public.pos_drive_backup', 'select') AS t`)).rows[0].t, false);
      for (const fn of ["pos_backup_json(uuid)", "pos_drive_claim()", "pos_drive_may_backup(uuid,uuid)", "pos_drive_finish(uuid,boolean,text,text,boolean,uuid)"]) assert.equal((await db.query<any>(`SELECT has_function_privilege('${role}', 'public.${fn}', 'execute') AS t`)).rows[0].t, false, fn);
    }
    assert.equal(backupFileName("", new Date("2026-12-31T21:00:00Z")), "HBPOS-2027-01-01-0200.json");
  } finally { await db.close(); }
});
