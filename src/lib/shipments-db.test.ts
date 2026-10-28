import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const wsA = "a0000000-0000-4000-8000-000000000001";
const wsB = "b0000000-0000-4000-8000-000000000001";
const saleA = "a0000000-0000-4000-8000-0000000000a1";
const saleB = "b0000000-0000-4000-8000-0000000000b1";
const accA = "a0000000-0000-4000-8000-0000000000c1";
const accB = "b0000000-0000-4000-8000-0000000000c2";

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA public TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.ws', true), '')::uuid $$;
    CREATE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_is_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
    CREATE TABLE public.pos_sales(id uuid PRIMARY KEY, workspace_id uuid NOT NULL);
    INSERT INTO public.pos_sales VALUES ('${saleA}','${wsA}'), ('${saleB}','${wsB}');
  `);
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0083_pos_courier_booking.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0084_pos_shipments_phase_b.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0085_pos_courier_secrets.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0086_pos_courier_least_privilege_and_plaintext_guard.sql", import.meta.url), "utf8"));
  await db.exec(`INSERT INTO public.pos_courier_accounts(id, workspace_id, courier, label) VALUES ('${accA}','${wsA}','manual','A'), ('${accB}','${wsB}','manual','B');`);
  return db;
}

const ship = (ws: string, sale: string | null, acc: string, extra = "") =>
  `INSERT INTO public.pos_shipments(workspace_id, sale_id, doc_number, account_id, courier${extra ? ", " + extra.split("=")[0] : ""}) VALUES ('${ws}', ${sale ? `'${sale}'` : "NULL"}, 'INV-1', '${acc}', 'manual'${extra ? ", " + extra.split("=")[1] : ""}) RETURNING id, source`;

test("one open shipment per invoice; additional parcel and cancelled ones are allowed", async () => {
  const db = await setup();
  const first = await db.query<{ id: string }>(ship(wsA, saleA, accA));
  await assert.rejects(db.query(ship(wsA, saleA, accA)), /pos_shipments_one_active_per_sale/);
  await db.query(ship(wsA, saleA, accA, "additional_parcel=true"));
  await db.query(`UPDATE public.pos_shipments SET status='cancelled' WHERE id=$1`, [first.rows[0]!.id]);
  await db.query(ship(wsA, saleA, accA));
});

test("the same idempotency key cannot create two shipments", async () => {
  const db = await setup();
  const k = "d0000000-0000-4000-8000-000000000001";
  await db.query(ship(wsA, null, accA, `idempotency_key='${k}'`));
  await assert.rejects(db.query(ship(wsA, null, accA, `idempotency_key='${k}'`)), /pos_shipments_idem_uq/);
});

test("a shipment cannot use another firm's invoice or courier account", async () => {
  const db = await setup();
  await assert.rejects(db.query(ship(wsA, saleB, accA)), /Invoice does not belong to this firm/);
  await assert.rejects(db.query(ship(wsA, saleA, accB)), /Courier account does not belong to this firm/);
  const manual = await db.query<{ source: string }>(ship(wsA, null, accA));
  assert.equal(manual.rows[0]!.source, "manual");
});

test("events cannot be attached to another firm's shipment", async () => {
  const db = await setup();
  const s = await db.query<{ id: string }>(ship(wsA, saleA, accA));
  await assert.rejects(db.query(`INSERT INTO public.pos_shipment_events(workspace_id, shipment_id, status) VALUES ('${wsB}', $1, 'booked')`, [s.rows[0]!.id]), /does not belong/);
});

test("a signed-in user only sees their own firm's shipments and events, and cannot write directly", async () => {
  const db = await setup();
  const a = await db.query<{ id: string }>(ship(wsA, saleA, accA));
  const b = await db.query<{ id: string }>(ship(wsB, saleB, accB));
  await db.query(`INSERT INTO public.pos_shipment_events(workspace_id, shipment_id, status) VALUES ('${wsA}', $1, 'created'), ('${wsB}', $2, 'created')`, [a.rows[0]!.id, b.rows[0]!.id]);
  await db.exec(`SET test.ws = '${wsA}'; SET ROLE authenticated;`);
  const rows = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM public.pos_shipments`);
  assert.deepEqual(rows.rows.map((r) => r.workspace_id), [wsA]);
  const ev = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM public.pos_shipment_events`);
  assert.deepEqual(ev.rows.map((r) => r.workspace_id), [wsA]);
  await assert.rejects(db.query(ship(wsA, null, accA)), /permission denied/);
  await assert.rejects(db.query(`UPDATE public.pos_shipments SET status='delivered'`), /permission denied/);
});

test("the same webhook event is stored only once", async () => {
  const db = await setup();
  const ins = `INSERT INTO public.pos_courier_events(workspace_id, source, payload, dedupe_key) VALUES ('${wsA}','confirmflow','{}','acc:evt-1')`;
  await db.query(ins);
  await assert.rejects(db.query(ins), /pos_courier_events_dedupe/);
});

test("encrypted courier keys are never readable or writable by signed-in users, even for their own firm", async () => {
  const db = await setup();
  await db.query(`INSERT INTO public.pos_courier_secrets(account_id, workspace_id, ciphertext, key_id) VALUES ('${accA}','${wsA}','v1.k1.aa.bb','k1')`);
  await db.exec(`SET test.ws = '${wsA}'; SET ROLE authenticated;`);
  await assert.rejects(db.query(`SELECT * FROM public.pos_courier_secrets`), /permission denied/);
  await assert.rejects(db.query(`SELECT credentials FROM public.pos_courier_accounts`), /permission denied/);
  await assert.rejects(db.query(`UPDATE public.pos_courier_accounts SET label='x'`), /permission denied/);
  await assert.rejects(db.query(`INSERT INTO public.pos_courier_secrets(account_id, workspace_id, ciphertext, key_id) VALUES ('${accB}','${wsA}','v1.k1.aa.bb','k1')`), /permission denied/);
});

test("a firm's key envelope cannot be attached to another firm's courier account; only envelopes are stored", async () => {
  const db = await setup();
  await assert.rejects(db.query(`INSERT INTO public.pos_courier_secrets(account_id, workspace_id, ciphertext, key_id) VALUES ('${accB}','${wsA}','v1.k1.aa.bb','k1')`), /does not belong to this firm/);
  await assert.rejects(db.query(`INSERT INTO public.pos_courier_secrets(account_id, workspace_id, ciphertext, key_id) VALUES ('${accA}','${wsA}','plain-token','k1')`), /check/i);
  await db.query(`INSERT INTO public.pos_courier_accounts(workspace_id, courier, label) VALUES ('${wsA}','custom','My courier')`);
  await assert.rejects(db.query(`INSERT INTO public.pos_courier_accounts(workspace_id, courier, label) VALUES ('${wsA}','unknown','x')`), /courier_check/);
});

test("accounts that held plaintext keys before the upgrade are flagged for securing", async () => {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_is_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.pos_sales(id uuid PRIMARY KEY, workspace_id uuid NOT NULL);`);
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0083_pos_courier_booking.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0084_pos_shipments_phase_b.sql", import.meta.url), "utf8"));
  await db.exec(`INSERT INTO public.pos_courier_accounts(workspace_id, courier, label, credentials) VALUES ('${wsA}','postex','P','{"token":"t"}'), ('${wsA}','manual','M','{}')`);
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0085_pos_courier_secrets.sql", import.meta.url), "utf8"));
  const r = await db.query<{ courier: string; credentials_status: string }>(`SELECT courier, credentials_status FROM public.pos_courier_accounts ORDER BY courier`);
  assert.deepEqual(r.rows, [{ courier: "manual", credentials_status: "none" }, { courier: "postex", credentials_status: "needs_migration" }]);
});

test("plaintext keys written into an account row are flagged for securing and cannot be marked secured", async () => {
  const db = await setup();
  const r = await db.query<{ credentials_status: string }>(`INSERT INTO public.pos_courier_accounts(workspace_id, courier, label, credentials, credentials_status) VALUES ('${wsA}','postex','P','{"token":"live-123"}','encrypted') RETURNING credentials_status`);
  assert.equal(r.rows[0]!.credentials_status, "needs_migration");
  const h = await db.query<{ credentials_status: string }>(`INSERT INTO public.pos_courier_accounts(workspace_id, courier, label, credentials) VALUES ('${wsA}','custom','C','{"header:X-Key":"abc"}') RETURNING credentials_status`);
  assert.equal(h.rows[0]!.credentials_status, "needs_migration");
  // A failed, switched-off migration keeps its "error" state; stripping the keys clears the guard.
  await db.query(`UPDATE public.pos_courier_accounts SET credentials_status='error' WHERE label='P'`);
  const e = await db.query<{ credentials_status: string }>(`SELECT credentials_status FROM public.pos_courier_accounts WHERE label='P'`);
  assert.equal(e.rows[0]!.credentials_status, "error");
  await db.query(`UPDATE public.pos_courier_accounts SET credentials='{"pickupAddressCode":"LHE"}', credentials_status='encrypted' WHERE label='P'`);
  // Plain, non-secret settings never trigger the flag.
  const ok = await db.query<{ credentials_status: string }>(`INSERT INTO public.pos_courier_accounts(workspace_id, courier, label, credentials) VALUES ('${wsA}','trax','T','{"pickupAddressId":"9","email":"a@b.pk"}') RETURNING credentials_status`);
  assert.equal(ok.rows[0]!.credentials_status, "none");
});

test("even with platform default grants, browsers get no access to courier accounts or webhook payloads and cannot write shipments", async () => {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_is_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.pos_sales(id uuid PRIMARY KEY, workspace_id uuid NOT NULL);
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;`);
  for (const m of ["0083_pos_courier_booking", "0084_pos_shipments_phase_b", "0085_pos_courier_secrets"]) await db.exec(readFileSync(new URL(`../../drizzle/migrations/${m}.sql`, import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0086_pos_courier_least_privilege_and_plaintext_guard.sql", import.meta.url), "utf8"));
  const r = await db.query<{ role: string; tbl: string; priv: string }>(`
    SELECT r.role, t.tbl, p.priv FROM (VALUES ('anon'),('authenticated')) r(role),
      (VALUES ('pos_courier_accounts'),('pos_courier_secrets'),('pos_courier_events'),('pos_shipments'),('pos_shipment_events')) t(tbl),
      (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(priv)
    WHERE has_table_privilege(r.role, 'public.' || t.tbl, p.priv) ORDER BY 1, 2, 3`);
  assert.deepEqual(r.rows, [
    { role: "authenticated", tbl: "pos_shipment_events", priv: "SELECT" },
    { role: "authenticated", tbl: "pos_shipments", priv: "SELECT" },
  ]);
});
