import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const ws = "20000000-0000-4000-8000-000000000001", other = "20000000-0000-4000-8000-0000000000ff", uid = "20000000-0000-4000-8000-000000000002";
const oldId = "20000000-0000-4000-8000-00000000000a", newId = "20000000-0000-4000-8000-00000000000b";
const OLD = "2026-10-20T09:00:00.000Z", PAID = "2026-11-02T09:00:00.000Z";

async function setup(can = true) {
  const db = new PGlite();
  const doc = "id uuid PRIMARY KEY, workspace_id uuid, doc_type text, status text, paid_total numeric DEFAULT 0, created_at timestamptz, updated_at timestamptz DEFAULT now(), created_by uuid";
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${uid}'::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT '${ws}'::uuid $$;
    CREATE FUNCTION public.is_active_team_member(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT ${can} $$;
    CREATE TABLE public.pos_sales(${doc}); CREATE TABLE public.purchases(${doc});
    CREATE TABLE public.pos_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, sale_id uuid, purchase_id uuid, method text, amount numeric, status text, created_at timestamptz);
    CREATE TABLE public.audit_log(workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
  `);
  await db.exec(readFileSync(new URL("../../drizzle/migrations/0136_keep_date_on_edit.sql", import.meta.url), "utf8"));
  return db;
}
type Opt = { oldStatus?: string; newPaid?: number; audit?: boolean; newWs?: string; newAt?: string; newType?: string };
async function pair(db: PGlite, kind: "sale" | "purchase", o: Opt = {}) {
  const table = kind === "sale" ? "pos_sales" : "purchases";
  await db.exec(`
    INSERT INTO public.${table} VALUES('${oldId}','${ws}','${kind}','${o.oldStatus ?? "cancelled"}',500,'${OLD}',now(),'${uid}');
    INSERT INTO public.${table} VALUES('${newId}','${o.newWs ?? ws}','${o.newType ?? kind}','completed',${o.newPaid ?? 500},${o.newAt ?? "now()"},now(),'${uid}');
    INSERT INTO public.pos_payments(workspace_id,${kind}_id,method,amount,status,created_at) VALUES('${ws}','${oldId}','Cash',500,'cancelled','${PAID}');
  `);
  if (kind === "sale" && o.audit !== false) await db.exec(`INSERT INTO public.audit_log VALUES('${ws}','edit','pos_sale','${newId}','{"replaced_id":"${oldId}"}','${uid}')`);
}
const pay = (db: PGlite, kind: string, method: string, amount: number) => db.exec(`INSERT INTO public.pos_payments(workspace_id,${kind}_id,method,amount,status,created_at) VALUES('${ws}','${newId}','${method}',${amount},'completed',now())`);
const call = async (db: PGlite, kind: string) => new Date((await db.query<{ d: string }>(`select public.pos_keep_edit_date('${kind}','${newId}','${oldId}') d`)).rows[0]!.d).toISOString();
const dateOf = async (db: PGlite, table: string) => new Date((await db.query<{ d: string }>(`select created_at d from public.${table} where id='${newId}'`)).rows[0]!.d).toISOString();
const payDates = async (db: PGlite, kind: string) => (await db.query<{ m: string; a: string; d: string }>(`select method m, amount a, created_at d from public.pos_payments where ${kind}_id='${newId}' order by method`)).rows.map((r) => [r.m, Number(r.a), new Date(r.d).toISOString().slice(0, 10)]);
const today = new Date().toISOString().slice(0, 10);

for (const kind of ["sale", "purchase"] as const) {
  const table = kind === "sale" ? "pos_sales" : "purchases";
  test(`${kind}: an edited bill and its payment keep their own dates`, async () => {
    const db = await setup();
    try {
      await pair(db, kind); await pay(db, kind, "Cash", 500);
      assert.equal(await call(db, kind), OLD);
      assert.equal(await dateOf(db, table), OLD);
      assert.deepEqual(await payDates(db, kind), [["Cash", 500, PAID.slice(0, 10)]]);
      assert.equal((await db.query("select 1 from audit_log where action='keep_date'")).rows.length, 1);
      // A second call changes nothing more.
      assert.equal(await call(db, kind), OLD);
    } finally { await db.close(); }
  });
  test(`${kind}: money added in the edit belongs to today`, async () => {
    const db = await setup();
    try {
      await pair(db, kind, { newPaid: 800 }); await pay(db, kind, "Cash", 500); await pay(db, kind, "Online", 300);
      await call(db, kind);
      assert.deepEqual(await payDates(db, kind), [["Cash", 500, PAID.slice(0, 10)], ["Online", 300, today]]);
    } finally { await db.close(); }
  });
  test(`${kind}: nothing moves unless the old record was just replaced`, async () => {
    for (const o of [{ oldStatus: "completed" }, { newType: "return" }, { newAt: "now() - interval '1 hour'" }, ...(kind === "sale" ? [{ audit: false }] : [])] as Opt[]) {
      const db = await setup();
      try {
        await pair(db, kind, o);
        const before = await dateOf(db, table);
        assert.equal(await call(db, kind), before);
        assert.equal(await dateOf(db, table), before);
      } finally { await db.close(); }
    }
  });
  test(`${kind}: another business or a missing permission is refused`, async () => {
    const a = await setup();
    try { await pair(a, kind, { newWs: other }); await assert.rejects(call(a, kind), /not found/); } finally { await a.close(); }
    const b = await setup(false);
    try { await pair(b, kind); await assert.rejects(call(b, kind), /permission/i); } finally { await b.close(); }
  });
}
