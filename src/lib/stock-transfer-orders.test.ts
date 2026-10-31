import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const OWNER = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const FIRM_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const OUTSIDER = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const MAIN = "11111111-1111-1111-1111-111111111111";
const GODOWN = "11111111-1111-1111-1111-222222222222";
const B_STORE = "22222222-2222-2222-2222-222222222222";
const X_STORE = "44444444-4444-4444-4444-444444444444";
const SODA = "33333333-3333-3333-3333-333333333333";
const SODA_B = "33333333-3333-3333-3333-bbbbbbbbbbbb";

function migrationSql() {
  if (process.env.STO_SQL) return readFileSync(process.env.STO_SQL, "utf8");
  const dir = new URL("../../drizzle/migrations/", import.meta.url);
  const f = readdirSync(dir).find((n) => /stock_transfer_orders_setup\.sql$/.test(n));
  if (!f) throw new Error("transfer orders migration missing");
  return readFileSync(new URL(f, dir), "utf8");
}

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${OWNER}'::uuid $$;
    CREATE TABLE public.t_ctx(ws uuid);
    INSERT INTO public.t_ctx VALUES ('${OWNER}');
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT ws FROM public.t_ctx $$;
    CREATE FUNCTION public.pos_can(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.sub_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
    CREATE TABLE public.pos_firms(id uuid PRIMARY KEY, owner_id uuid, root_id uuid, name text, created_at timestamptz DEFAULT now());
    CREATE FUNCTION public.firm_root(_ws uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT coalesce((SELECT root_id FROM public.pos_firms WHERE id = _ws), _ws) $$;
    CREATE TABLE public.workspace_settings(workspace_id uuid, business_name text);
    CREATE TABLE public.audit_log(workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.pos_stores(id uuid PRIMARY KEY, workspace_id uuid, name text, kind text, is_default boolean, is_active boolean, created_at timestamptz DEFAULT now());
    CREATE TABLE public.products(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, name text, normalized_name text, unit text, scope text DEFAULT 'pos', stock numeric DEFAULT 0, is_active boolean DEFAULT true, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE public.pos_store_stock(workspace_id uuid, store_id uuid, product_id uuid, qty numeric, UNIQUE(store_id, product_id));
    CREATE TABLE public.stock_movements(workspace_id uuid, product_id uuid, kind text, qty numeric, ref_id uuid, note text, created_by uuid, store_id uuid);
    CREATE FUNCTION public.pos_transfer_stock(_from uuid, _to uuid, _items jsonb, _note text) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
    CREATE FUNCTION public.pos_transfer_firm_stock(_from_store uuid, _to_store uuid, _items jsonb, _note text) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;

    INSERT INTO public.pos_firms VALUES('${OWNER}', '${OWNER}', '${OWNER}', 'Main firm');
    INSERT INTO public.pos_firms VALUES('${FIRM_B}', '${OWNER}', '${OWNER}', 'Firm B');
    INSERT INTO public.pos_stores VALUES('${MAIN}', '${OWNER}', 'Main Store', 'store', true, true);
    INSERT INTO public.pos_stores VALUES('${GODOWN}', '${OWNER}', 'Godown', 'godown', false, true);
    INSERT INTO public.pos_stores VALUES('${B_STORE}', '${FIRM_B}', 'B Store', 'store', true, true);
    INSERT INTO public.pos_stores VALUES('${X_STORE}', '${OUTSIDER}', 'Other owner', 'store', true, true);
    INSERT INTO public.products(id, workspace_id, name, normalized_name, unit, stock) VALUES('${SODA}', '${OWNER}', 'Soda Ash', 'soda ash', 'kg', 50);
    INSERT INTO public.products(id, workspace_id, name, normalized_name, unit, stock) VALUES('${SODA_B}', '${FIRM_B}', 'Soda Ash', 'soda ash', 'kg', 0);
    INSERT INTO public.pos_store_stock VALUES('${OWNER}', '${GODOWN}', '${SODA}', 20), ('${OWNER}', '${MAIN}', '${SODA}', 30);
  `);
  await db.exec(migrationSql());
  return db;
}

const asFirm = (db: PGlite, ws: string) => db.query("UPDATE public.t_ctx SET ws = $1", [ws]);
const stock = async (db: PGlite, store: string, product: string) =>
  Number((await db.query<{ q: string }>("SELECT coalesce((SELECT qty FROM public.pos_store_stock WHERE store_id=$1 AND product_id=$2), 0) AS q", [store, product])).rows[0].q);
const create = async (db: PGlite, from: string, to: string, product: string, qty: number) =>
  (await db.query<{ r: { id: string; refNo: string } }>("SELECT public.pos_create_transfer_order($1) AS r", [JSON.stringify({ from_store: from, to_store: to, items: [{ product_id: product, qty }] })])).rows[0].r;
const fulfil = (db: PGlite, ref: string, qty: number) =>
  db.query("SELECT public.pos_fulfil_transfer_order($1, $2, $3)", [ref, JSON.stringify([{ line: 1, qty }]), ""]);

test("store-to-store: stock moves only after the order reference is entered", async () => {
  const db = await setup();
  try {
    const o = await create(db, GODOWN, MAIN, SODA, 8);
    assert.equal(o.refNo, "STO-00001");
    assert.equal(await stock(db, GODOWN, SODA), 20, "raising the order moves nothing");
    await assert.rejects(() => fulfil(db, "", 8), /reference number/);
    await assert.rejects(() => fulfil(db, "STO-00099", 8), /nahi mila/);
    await fulfil(db, "1", 8); // short form of STO-00001
    assert.equal(await stock(db, GODOWN, SODA), 12);
    assert.equal(await stock(db, MAIN, SODA), 38);
    await assert.rejects(() => fulfil(db, "STO-00001", 1), /band ho chuka/);
  } finally { await db.close(); }
});

test("cannot send more than the order asked for, or more than the store has", async () => {
  const db = await setup();
  try {
    const o = await create(db, GODOWN, MAIN, SODA, 25);
    await assert.rejects(() => fulfil(db, o.refNo, 26), /zyada nahi/);
    await assert.rejects(() => fulfil(db, o.refNo, 25), /Stock kam hai/);
    await assert.rejects(() => fulfil(db, o.refNo, 0), /Kam az kam/);
    assert.equal(await stock(db, GODOWN, SODA), 20);
  } finally { await db.close(); }
});

test("firm-to-firm: order raised in firm B is opened and sent by the main firm", async () => {
  const db = await setup();
  try {
    await asFirm(db, FIRM_B);
    const o = await create(db, GODOWN, B_STORE, SODA_B, 5);
    // firm B cannot send its own request out of the main firm's store
    await assert.rejects(() => fulfil(db, o.refNo, 5), /nahi mila/);
    await asFirm(db, OWNER);
    const opened = (await db.query<{ r: { items: Array<{ available: number; found: boolean }> } }>("SELECT public.pos_open_transfer_order($1) AS r", [o.refNo])).rows[0].r;
    assert.equal(opened.items[0].found, true);
    assert.equal(Number(opened.items[0].available), 20);
    await fulfil(db, o.refNo, 5);
    assert.equal(await stock(db, GODOWN, SODA), 15);
    assert.equal(await stock(db, B_STORE, SODA_B), 5);
    const p = await db.query<{ id: string; stock: string }>("SELECT id, stock FROM public.products ORDER BY id");
    assert.deepEqual(p.rows.map((r) => Number(r.stock)), [45, 5]);
  } finally { await db.close(); }
});

test("stores of a different owner cannot be asked for stock", async () => {
  const db = await setup();
  try {
    await assert.rejects(() => create(db, X_STORE, MAIN, SODA, 1), /Sending store not found/);
  } finally { await db.close(); }
});

test("requester cancels; sender rejects only with the reference", async () => {
  const db = await setup();
  try {
    await asFirm(db, FIRM_B);
    const a = await create(db, GODOWN, B_STORE, SODA_B, 1);
    const b = await create(db, GODOWN, B_STORE, SODA_B, 1);
    assert.equal(b.refNo, "STO-00002");
    await db.query("SELECT public.pos_close_transfer_order($1, NULL, 'not needed')", [a.id]);
    await asFirm(db, OWNER);
    await assert.rejects(() => db.query("SELECT public.pos_close_transfer_order($1, NULL, 'x')", [b.id]), /nahi mila/);
    await db.query("SELECT public.pos_close_transfer_order($1, $2, 'no stock')", [b.id, b.refNo]);
    const s = await db.query<{ status: string }>("SELECT status FROM public.pos_transfer_orders ORDER BY ref_no");
    assert.deepEqual(s.rows.map((r) => r.status), ["cancelled", "rejected"]);
  } finally { await db.close(); }
});
