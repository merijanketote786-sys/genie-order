import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const ws = "20000000-0000-4000-8000-000000000001";
const uid = "20000000-0000-4000-8000-000000000002";
const sale = "20000000-0000-4000-8000-000000000003";
const prod = "20000000-0000-4000-8000-000000000004";

// Stubs mirror the live cancel (stock back) and save (insert + stock out) behaviour.
async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${uid}'::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT '${ws}'::uuid $$;
    CREATE FUNCTION public.is_active_team_member(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_find_customer(uuid,text) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE TABLE public.pos_sales(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid,doc_type text,doc_number text,status text,payment_status text,client_ref uuid,customer_id uuid,customer_name text,customer_phone text,subtotal numeric,discount_total numeric,tax_total numeric,delivery numeric,grand_total numeric,paid_total numeric,balance numeric,notes text,payload jsonb,updated_at timestamptz,cost_total numeric);
    CREATE UNIQUE INDEX pos_sales_doc_number_uq ON public.pos_sales(workspace_id, doc_type, doc_number);
    CREATE TABLE public.pos_sale_items(sale_id uuid,workspace_id uuid,product_id uuid,stock_qty numeric);
    CREATE TABLE public.products(id uuid,workspace_id uuid,stock numeric);
    CREATE TABLE public.customers(id uuid,workspace_id uuid);
    CREATE TABLE public.pos_shipments(id uuid,workspace_id uuid,sale_id uuid);
    CREATE TABLE public.pos_confirmflow_pushes(id uuid,workspace_id uuid,sale_id uuid);
    CREATE TABLE public.audit_log(workspace_id uuid,action text,entity text,entity_id uuid,details jsonb,created_by uuid);
    CREATE FUNCTION public.pos_cancel_sale_core(_id uuid, _reason text) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE public.products p SET stock = p.stock + i.stock_qty FROM public.pos_sale_items i WHERE i.sale_id = _id AND i.product_id = p.id;
      UPDATE public.pos_sales SET status = 'cancelled' WHERE id = _id;
    END $$;
    CREATE FUNCTION public.pos_save_sale(_p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
    DECLARE sid uuid; it jsonb;
    BEGIN
      INSERT INTO public.pos_sales(workspace_id,doc_type,doc_number,status,grand_total)
      VALUES('${ws}',_p->>'doc_type',coalesce(nullif(_p->>'doc_number',''),'INV-NEW'),'completed',(_p->>'grand_total')::numeric) RETURNING id INTO sid;
      FOR it IN SELECT * FROM jsonb_array_elements(_p->'items') LOOP
        INSERT INTO public.pos_sale_items VALUES(sid,'${ws}',(it->>'product_id')::uuid,(it->>'stock_qty')::numeric);
        UPDATE public.products SET stock = stock - (it->>'stock_qty')::numeric WHERE id = (it->>'product_id')::uuid;
      END LOOP;
      RETURN jsonb_build_object('id',sid,'number',_p->>'doc_number','edit_from',_p->>'convert_from_id');
    END $$;
    INSERT INTO public.products VALUES('${prod}','${ws}',100);
    INSERT INTO public.pos_sales(id,workspace_id,doc_type,doc_number,status,grand_total) VALUES('${sale}','${ws}','sale','INV-2610-0125','completed',1000);
    INSERT INTO public.pos_sale_items VALUES('${sale}','${ws}','${prod}',5);
    UPDATE public.products SET stock = 95;
    INSERT INTO public.pos_shipments VALUES(gen_random_uuid(),'${ws}','${sale}');
  `);
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0092_pos_invoice_edit_keeps_number.sql", import.meta.url), "utf8"));
  return db;
}
const edit = async (db: PGlite, from: string, qty: number, docNumber = "") =>
  (await db.query<{ r: { id: string; number: string; edit_from: string | null } }>("select public.pos_save_doc_v3($1::jsonb) r", [JSON.stringify({ convert_from_id: from, doc_type: "sale", doc_number: docNumber, grand_total: qty * 200, items: [{ product_id: prod, stock_qty: qty }] })])).rows[0]!.r;
const stock = async (db: PGlite) => Number((await db.query<{ stock: string }>("select stock from products")).rows[0]!.stock);

test("edited invoice INV-2610-0125 saves under INV-2610-0125 even when no number is sent", async () => {
  const db = await setup();
  try {
    const r = await edit(db, sale, 5);
    assert.equal(r.number, "INV-2610-0125");
    assert.equal(r.edit_from, null);
    const rows = (await db.query<{ doc_number: string; status: string }>("select doc_number, status from pos_sales order by status")).rows;
    assert.deepEqual(rows, [{ doc_number: "INV-2610-0125 (old 1)", status: "cancelled" }, { doc_number: "INV-2610-0125", status: "completed" }]);
  } finally { await db.close(); }
});
test("raising quantity from 5 to 8 takes 3 more from stock; lowering to 2 puts 6 back", async () => {
  const db = await setup();
  try {
    const first = await edit(db, sale, 8, "INV-2610-0125");
    assert.equal(await stock(db), 92);
    await edit(db, first.id, 2);
    assert.equal(await stock(db), 98);
    const nums = (await db.query<{ doc_number: string }>("select doc_number from pos_sales order by doc_number")).rows.map((x) => x.doc_number);
    assert.deepEqual(nums, ["INV-2610-0125", "INV-2610-0125 (old 1)", "INV-2610-0125 (old 2)"]);
  } finally { await db.close(); }
});
test("shipment booked on the invoice moves to the edited invoice", async () => {
  const db = await setup();
  try {
    const r = await edit(db, sale, 5);
    assert.equal((await db.query<{ sale_id: string }>("select sale_id from pos_shipments")).rows[0]!.sale_id, r.id);
  } finally { await db.close(); }
});

test("editing a saved invoice needs the Edit sale permission", async () => {
  const db = await setup();
  try {
    const sql = readFileSync(new URL("../../drizzle/migrations/0114_security_hardening_batch.sql", import.meta.url), "utf8");
    const fn = /CREATE OR REPLACE FUNCTION public\.pos_save_doc_v3\(_p jsonb\)[\s\S]*?\$function\$;/.exec(sql)?.[0];
    assert.ok(fn);
    await db.exec(fn);
    await db.exec("CREATE OR REPLACE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT $1 <> 'edit_sale' $$");
    await assert.rejects(edit(db, sale, 8), /permission to edit saved invoices/);
    assert.equal(await stock(db), 95);
    await db.exec("CREATE OR REPLACE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$");
    assert.equal((await edit(db, sale, 8)).number, "INV-2610-0125");
  } finally { await db.close(); }
});
