import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const ws = "a0000000-0000-4000-8000-000000000001", other = "b0000000-0000-4000-8000-000000000001", uid = "a0000000-0000-4000-8000-000000000009";
const acc = "a0000000-0000-4000-8000-0000000000c1", acc2 = "a0000000-0000-4000-8000-0000000000c2", accOther = "b0000000-0000-4000-8000-0000000000c1";
const file = (n: string) => readFileSync(new URL(`../../drizzle/migrations/${n}.sql`, import.meta.url), "utf8");
const ref = (n: number) => `c0000000-0000-4000-8000-00000000000${n}`;

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA public TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT '${ws}'::uuid $$;
    CREATE FUNCTION public.pos_can(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.pos_is_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.pos_sales(id uuid PRIMARY KEY, workspace_id uuid NOT NULL);
  `);
  for (const f of ["0083_pos_courier_booking", "0084_pos_shipments_phase_b", "0085_pos_courier_secrets", "0086_pos_courier_least_privilege_and_plaintext_guard", "0087_shipment_courier_status", "0089_pos_confirmflow_pushes"]) await db.exec(file(f));
  await db.exec(`INSERT INTO public.pos_courier_accounts(id, workspace_id, courier, label) VALUES ('${acc}','${ws}','postex','P'), ('${acc2}','${ws}','trax','T'), ('${accOther}','${other}','postex','O');`);
  // A parcel from before the migration keeps its data and gets a delivered time.
  await db.exec(`INSERT INTO public.pos_shipments(workspace_id, doc_number, account_id, courier, status) VALUES ('${ws}','OLD','${acc}','postex','delivered')`);
  await db.exec(file("0137_courier_crm"));
  await db.exec(file("0137_courier_crm")); // safe to run again
  return db;
}
const add = async (db: PGlite, o: { ws?: string; acc?: string; status?: string; tn?: string } = {}) =>
  (await db.query<{ id: string }>(`INSERT INTO public.pos_shipments(workspace_id, doc_number, account_id, courier, status, tracking_number, cod_amount) VALUES ($1,'INV',$2,'postex',$3,$4,1000) RETURNING id`, [o.ws ?? ws, o.acc ?? acc, o.status ?? "booked", o.tn ?? "T1"])).rows[0]!.id;
const row = async (db: PGlite, id: string) => (await db.query<any>(`SELECT * FROM public.pos_shipments WHERE id=$1`, [id])).rows[0];
const settle = async (db: PGlite, r: string, lines: { id: string; cod: number; charge: number; tax: number }[], net: number | null = null, account = acc) =>
  (await db.query<{ id: string }>(`SELECT public.pos_courier_settle($1,$2,$3,$4,'CPR-1','2027-01-02','Bank','',$5,$6) id`, [ws, uid, r, account, net, JSON.stringify(lines)])).rows[0]!.id;

test("delivered, returned and attempts are stamped when the status changes", async () => {
  const db = await setup();
  const old = (await db.query<any>(`SELECT delivered_at FROM public.pos_shipments WHERE doc_number='OLD'`)).rows[0];
  assert.ok(old.delivered_at);
  const id = await add(db);
  const set = (s: string) => db.query(`UPDATE public.pos_shipments SET status=$2 WHERE id=$1`, [id, s]);
  await set("attempted"); await set("out_for_delivery"); await set("attempted"); await set("attempted");
  assert.equal((await row(db, id)).attempt_count, 2);
  await set("delivered");
  assert.ok((await row(db, id)).delivered_at);
  await set("returned");
  let r = await row(db, id);
  assert.ok(r.returned_at); assert.equal(r.delivered_at, null);
  await db.query(`UPDATE public.pos_shipments SET return_received_at=now() WHERE id=$1`, [id]);
  await set("in_transit");
  r = await row(db, id);
  assert.equal(r.returned_at, null); assert.equal(r.return_received_at, null);
});

test("TCS and M&P accounts can be saved; an unknown courier cannot", async () => {
  const db = await setup();
  for (const c of ["tcs", "mnp"]) await db.query(`INSERT INTO public.pos_courier_accounts(workspace_id, courier) VALUES ($1,$2)`, [ws, c]);
  await assert.rejects(db.query(`INSERT INTO public.pos_courier_accounts(workspace_id, courier) VALUES ($1,'nope')`, [ws]), /courier_check/);
});

test("a payout marks its parcels once; saving it twice returns the same payout", async () => {
  const db = await setup();
  const a = await add(db, { tn: "A" }), b = await add(db, { tn: "B", status: "returned" });
  const lines = [{ id: a, cod: 1000, charge: 150, tax: 24 }, { id: b, cod: 0, charge: 100, tax: 16 }];
  const s1 = await settle(db, ref(1), lines);
  assert.equal(await settle(db, ref(1), lines), s1);
  const st = (await db.query<any>(`SELECT * FROM public.pos_courier_settlements`)).rows;
  assert.equal(st.length, 1);
  assert.deepEqual([st[0].parcels, +st[0].cod_total, +st[0].charge_total, +st[0].tax_total, +st[0].net_expected, +st[0].net_received], [2, 1000, 250, 40, 710, 710]);
  assert.deepEqual([(await row(db, a)).settlement_id, +(await row(db, a)).cod_received], [s1, 1000]);
  await assert.rejects(settle(db, ref(2), [{ id: a, cod: 1000, charge: 0, tax: 0 }]), /Already in another payout: A/);
  const c = await add(db, { tn: "C" });
  await assert.rejects(settle(db, ref(2), [{ id: c, cod: 1, charge: 0, tax: 0 }, { id: a, cod: 1, charge: 0, tax: 0 }]), /Already/);
  assert.equal((await row(db, c)).settlement_id, null);
  await db.query(`SELECT public.pos_courier_unsettle($1,$2)`, [ws, s1]);
  assert.deepEqual([(await row(db, a)).settlement_id, (await row(db, a)).cod_received], [null, null]);
  assert.equal(+(await settle(db, ref(3), [{ id: a, cod: 1000, charge: 0, tax: 0 }], 900)).length > 0, true);
  assert.equal(+(await db.query<any>(`SELECT net_received FROM public.pos_courier_settlements`)).rows[0].net_received, 900);
});

test("a payout refuses other firms, other accounts, duplicates and negative amounts", async () => {
  const db = await setup();
  const a = await add(db), o = await add(db, { ws: other, acc: accOther }), t = await add(db, { acc: acc2 });
  const line = (id: string, cod = 10) => ({ id, cod, charge: 0, tax: 0 });
  await assert.rejects(settle(db, ref(1), [line(o)]), /do not belong/);
  await assert.rejects(settle(db, ref(1), [line(t)]), /do not belong/);
  await assert.rejects(settle(db, ref(1), [line(a), line(a)]), /listed twice/);
  await assert.rejects(settle(db, ref(1), [line(a, -5)]), /negative/);
  await assert.rejects(settle(db, ref(1), []), /at least one/);
  await assert.rejects(settle(db, ref(1), [line(o)], null, accOther), /account not found/);
  const s = await settle(db, ref(1), [line(a)]);
  await assert.rejects(db.query(`SELECT public.pos_courier_unsettle($1,$2)`, [other, s]), /Payout not found/);
});

test("browsers can neither read payouts nor call the payout functions", async () => {
  const db = await setup();
  await db.exec(`SET ROLE authenticated`);
  await assert.rejects(db.query(`SELECT * FROM public.pos_courier_settlements`), /permission denied/);
  await assert.rejects(db.query(`SELECT public.pos_courier_unsettle($1,$1)`, [ws]), /permission denied/);
  await db.exec(`RESET ROLE; SET ROLE service_role`);
  assert.equal((await db.query(`SELECT * FROM public.pos_courier_settlements`)).rows.length, 0);
});
