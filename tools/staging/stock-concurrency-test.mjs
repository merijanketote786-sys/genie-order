#!/usr/bin/env node
/**
 * H1 negative-stock / lock-order concurrency test for a DISPOSABLE STAGING workspace (migrations 0122-0130 applied).
 * NOT part of `npm test`. Real parallel connections; PGlite cannot prove any of this.
 *
 * WHY A DISPOSABLE WORKSPACE: a saved bill writes invoices, items, payments, stock movements, audit rows, document numbers and
 * price history, some of which are append-only by design. A safe, complete clean-up of a real business cannot be guaranteed, so this
 * script REFUSES to run unless the workspace is clearly a throw-away one (see preflight). It restores what it overwrites
 * (setting, recipes, products' stock/cost, store stock) even on failure or Ctrl-C, but it does NOT delete the test bills/movements:
 * they stay inside the disposable workspace, which you discard.
 *
 * Two steps. Default is CHECK ONLY (read-only preflight, writes nothing). Add STOCK_TEST_RUN=yes to execute.
 *
 *   STAGING_DATABASE_URL=postgres://...      staging database
 *   STOCK_TEST_STAGING_HOST=<host part>      REQUIRED allow-list: the URL must contain this text (e.g. the staging project ref)
 *   STOCK_TEST_PRODUCTION_HOST=<host part>   optional deny-list: refuse when the URL contains it
 *   STOCK_TEST_CONFIRM_STAGING=yes
 *   STOCK_TEST_DISPOSABLE=<workspace uuid>   must equal STOCK_TEST_WORKSPACE (you confirm it is throw-away)
 *   STOCK_TEST_WORKSPACE=<uuid>   STOCK_TEST_USER=<uuid>  (that user's profile workspace must be this workspace)
 *   STOCK_TEST_STORE=<uuid>       name must start with "H1-DISPOSABLE"
 *   STOCK_TEST_PRODUCT / STOCK_TEST_PRODUCT2 = two sellable POS products, and STOCK_TEST_OUT_A / STOCK_TEST_OUT_B = two batch products;
 *       all four named "H1-DISPOSABLE ...", sale price 0, same workspace
 *   STOCK_TEST_RUN=yes                       actually run (otherwise preflight only)
 */
import postgres from "postgres";

const need = (k) => { const v = process.env[k]; if (!v) { console.error(`Missing ${k}`); process.exit(2); } return v; };
const refuse = (m) => { console.error(`REFUSING: ${m}`); process.exit(2); };
const url = need("STAGING_DATABASE_URL");
if (process.env.STOCK_TEST_CONFIRM_STAGING !== "yes") refuse("set STOCK_TEST_CONFIRM_STAGING=yes to confirm this is NOT production.");
if (!url.includes(need("STOCK_TEST_STAGING_HOST"))) refuse("the database URL does not contain STOCK_TEST_STAGING_HOST.");
if (process.env.STOCK_TEST_PRODUCTION_HOST && url.includes(process.env.STOCK_TEST_PRODUCTION_HOST)) refuse("the URL contains the production host.");
const WS = need("STOCK_TEST_WORKSPACE"), USER = need("STOCK_TEST_USER"), STORE = need("STOCK_TEST_STORE");
const P1 = need("STOCK_TEST_PRODUCT"), P2 = need("STOCK_TEST_PRODUCT2"), OUT_A = need("STOCK_TEST_OUT_A"), OUT_B = need("STOCK_TEST_OUT_B");
if (need("STOCK_TEST_DISPOSABLE") !== WS) refuse("STOCK_TEST_DISPOSABLE must be the same uuid as STOCK_TEST_WORKSPACE.");
const ALL4 = [P1, P2, OUT_A, OUT_B];
if (new Set(ALL4).size !== 4) refuse("the four products must be four different products.");
const RUN = process.env.STOCK_TEST_RUN === "yes";
const MARK = "H1-DISPOSABLE";
const TAG = `H1-STOCK-TEST ${new Date().toISOString()}`;

const sql = postgres(url, { max: 40, idle_timeout: 5, onnotice: () => {} });
const results = [];
const check = (n, v, d = "") => { results.push(!!v); console.log(`${v ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); };

// ---------- preflight (read-only) ----------
const problems = [];
const need1 = (cond, msg) => { if (!cond) problems.push(msg); };
const prof = (await sql`select workspace_id from public.profiles where id = ${USER}`)[0];
need1(prof?.workspace_id === WS, "the test user's profile workspace is not the disposable workspace (bills would land in another business)");
need1((await sql`select public.is_active_team_member(${USER}) ok`)[0].ok === true, "the test user is not an active team member");
const store = (await sql`select name, workspace_id from public.pos_stores where id = ${STORE}`)[0];
need1(store?.workspace_id === WS && String(store?.name).startsWith(MARK), `the store must belong to the workspace and be named "${MARK}..."`);
const prods = await sql`select id, name, unit, sale_price, scope, workspace_id from public.products where id in ${sql(ALL4)}`;
need1(prods.length === 4, "one of the four products does not exist");
for (const p of prods) {
  need1(p.workspace_id === WS && p.scope === "pos", `product ${p.id} is not a POS product of the workspace`);
  need1(String(p.name).startsWith(MARK), `product "${p.name}" must be named "${MARK}..."`);
  need1(Number(p.sale_price ?? 0) === 0, `product "${p.name}" must have sale price 0 (zero-value bills need no payment)`);
}
need1(Number((await sql`select count(*) n from public.products where workspace_id = ${WS}`)[0].n) <= 12, "the workspace has more than 12 products: it does not look like a throw-away workspace");
need1(Number((await sql`select count(*) n from public.pos_sales where workspace_id = ${WS} and coalesce(notes,'') not like 'H1-STOCK-TEST%'`)[0].n) === 0, "the workspace already has bills that are not from this test");
need1((await sql`select count(*) n from public.pos_settings where workspace_id = ${WS}`)[0].n > 0, "the workspace has no POS settings row yet (open POS settings once and save)");
const src = async (n) => (await sql`select coalesce(string_agg(prosrc, ' '), '') s from pg_proc where proname = ${n} and pronamespace = 'public'::regnamespace`)[0].s;
need1((await src("pos_check_sale_payload")).includes("pos_lock_stock_rows"), "0128 is not applied (sale check does not take the ordered lock)");
need1((await src("pos_move_stock")).includes("Insufficient stock"), "0128 is not applied (pos_move_stock has no guard)");
need1((await src("pos_manufacture_v2")).includes("pos_lock_recipe_rows"), "0130 is not applied (manufacturing wrapper missing)");
need1((await src("pos_manufacture_v2_core")).includes("unit_cost"), "0129 is not applied (manufacturing unit ambiguity)");
need1((await src("pos_cancel_sale_core")).includes("pos_lock_products"), "0130 is not applied (cancel wrapper missing)");
if (problems.length) { console.error("PREFLIGHT FAILED:\n - " + problems.join("\n - ")); await sql.end(); process.exit(2); }
console.log("Preflight OK: disposable workspace, users, store, products and migrations 0128-0130 look right.");
if (!RUN) { console.log("CHECK ONLY: nothing was written. Re-run with STOCK_TEST_RUN=yes to execute the scenarios."); await sql.end(); process.exit(0); }

// ---------- helpers ----------
const info = Object.fromEntries(prods.map((p) => [p.id, p]));
const asUser = (fn) => sql.begin(async (tx) => {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: USER, role: "authenticated" })}, true)`;
  await tx`select set_config('request.jwt.claim.sub', ${USER}, true)`;
  await tx`select set_config('request.headers', ${JSON.stringify({ "x-pos-store": STORE })}, true)`;
  await tx`set local role authenticated`;
  return fn(tx);
});
const bill = (items, extra = {}) => ({ doc_type: "sale", subtotal: 0, discount_total: 0, tax_total: 0, delivery: 0, grand_total: 0, payments: [], items, ui: {}, notes: TAG, ...extra });
const line = (p, q) => ({ product_id: p, name: info[p].name, unit: info[p].unit, rate_type: "sale", qty: q, stock_qty: q, rate: 0, discount: 0, tax_percent: 0, tax_amount: 0, line_total: 0 });
const rpc = (fn, args) => asUser(async (tx) => (await tx.unsafe(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args))[0].r)
  .then((r) => ({ ok: true, r }), (e) => ({ ok: false, msg: String(e.message) }));
const sell = (items, extra) => rpc("pos_save_sale", [JSON.stringify(bill(items, extra))]);
const make = (p, q) => rpc("pos_manufacture_v2", [p, q, 0, JSON.stringify([]), ""]);
const qty = async (p) => Number((await sql`select coalesce((select qty from public.pos_store_stock where store_id = ${STORE} and product_id = ${p}), 0) q`)[0].q);
const setStock = (p, q) => sql`insert into public.pos_store_stock(workspace_id, store_id, product_id, qty) values (${WS}, ${STORE}, ${p}, ${q}) on conflict (store_id, product_id) do update set qty = ${q}`;
const deadlock = (x) => !x.ok && /deadlock/i.test(x.msg);
const insufficient = (x) => !x.ok && /Insufficient stock/.test(x.msg);

// ---------- baseline, captured BEFORE the first write; restored in finally / on Ctrl-C ----------
const base = {
  cfg: (await sql`select config from public.pos_settings where workspace_id = ${WS}`)[0] ?? null,
  recipes: await sql`select * from public.pos_recipes where workspace_id = ${WS} and product_id in ${sql([OUT_A, OUT_B])}`,
  products: await sql`select id, stock, purchase_price from public.products where id in ${sql(ALL4)}`,
  store: await sql`select * from public.pos_store_stock where workspace_id = ${WS} and product_id in ${sql(ALL4)}`,
};
let restored = false;
async function restore() {
  if (restored) return; restored = true;
  const fail = (what) => (e) => { results.push(false); console.error(`FAIL  could not restore ${what}: ${e.message}`); };
  await sql`delete from public.pos_recipes where workspace_id = ${WS} and product_id in ${sql([OUT_A, OUT_B])}`.catch(fail("recipes (delete)"));
  for (const r of base.recipes) await sql`insert into public.pos_recipes ${sql(r)}`.catch(fail("a recipe"));
  if (base.cfg) await sql`update public.pos_settings set config = ${sql.json(base.cfg.config)} where workspace_id = ${WS}`.catch(fail("settings"));
  else await sql`update public.pos_settings set config = config #- '{inventory,allowNegativeStock}' where workspace_id = ${WS}`.catch(fail("settings"));
  await sql`delete from public.pos_store_stock where workspace_id = ${WS} and product_id in ${sql(ALL4)}`.catch(fail("store stock (delete)"));
  for (const r of base.store) await sql`insert into public.pos_store_stock ${sql(r)}`.catch(fail("store stock"));
  for (const p of base.products) await sql`update public.products set stock = ${p.stock}, purchase_price = ${p.purchase_price} where id = ${p.id} and workspace_id = ${WS}`.catch(fail("product stock/cost"));
  console.log("Restored: setting, recipes, store stock, products' stock and cost. Test bills and stock movements remain in the disposable workspace.");
}
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, async () => { await restore().catch(() => {}); await sql.end({ timeout: 2 }).catch(() => {}); process.exit(130); });

try {
  await sql`update public.pos_settings set config = jsonb_set(coalesce(config,'{}'::jsonb), '{inventory,allowNegativeStock}', 'false'::jsonb, true) where workspace_id = ${WS}`;

  // S1 sale vs sale: 30 parallel 1-unit bills against 10 units.
  await setStock(P1, 10);
  const r1 = await Promise.all(Array.from({ length: 30 }, () => sell([line(P1, 1)])));
  check("S1 30 parallel 1-unit sales vs stock 10: exactly 10 succeed", r1.filter((x) => x.ok).length === 10, `ok=${r1.filter((x) => x.ok).length}`);
  check("S1 stock ends at exactly 0 and refusals say Insufficient stock", (await qty(P1)) === 0 && r1.filter((x) => !x.ok).every(insufficient), r1.find((x) => !x.ok && !insufficient(x))?.msg ?? "");

  // S2 the last unit, 20 buyers.
  await setStock(P1, 1);
  const r2 = await Promise.all(Array.from({ length: 20 }, () => sell([line(P1, 1)])));
  check("S2 last unit: exactly one winner, stock 0", r2.filter((x) => x.ok).length === 1 && (await qty(P1)) === 0);

  // S3 opposite product order.
  await setStock(P1, 50); await setStock(P2, 50);
  const r3 = await Promise.all(Array.from({ length: 30 }, (_, i) => sell(i % 2 ? [line(P1, 1), line(P2, 1)] : [line(P2, 1), line(P1, 1)])));
  check("S3 30 bills, products in opposite order: all succeed, no deadlock", r3.every((x) => x.ok), r3.find((x) => !x.ok)?.msg ?? "");
  check("S3 both products reduced by exactly 30", (await qty(P1)) === 20 && (await qty(P2)) === 20);

  // S4 manufacturing vs manufacturing: same two materials listed in opposite order, 40 batches.
  await sql`delete from public.pos_recipes where workspace_id = ${WS} and product_id in ${sql([OUT_A, OUT_B])}`;
  await sql`insert into public.pos_recipes(workspace_id, product_id, output_qty, materials) values
    (${WS}, ${OUT_A}, 1, ${sql.json([{ product_id: P1, qty: 1 }, { product_id: P2, qty: 1 }])}), (${WS}, ${OUT_B}, 1, ${sql.json([{ product_id: P2, qty: 1 }, { product_id: P1, qty: 1 }])})`;
  await setStock(P1, 40); await setStock(P2, 40);
  const r4 = await Promise.all(Array.from({ length: 40 }, (_, i) => make(i % 2 ? OUT_A : OUT_B, 1)));
  check("S4 40 opposite-order batches: none fail, no deadlock (also proves 0129: batches run)", r4.every((x) => x.ok), r4.find((x) => !x.ok)?.msg ?? "");
  check("S4 both materials used exactly 40", (await qty(P1)) === 0 && (await qty(P2)) === 0);

  // S5 manufacturing vs sale: 30 batches and 30 one-unit sales compete for 30 units of P1 (P2 is ample).
  await setStock(P1, 30); await setStock(P2, 100);
  const mix = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? make(OUT_A, 1) : sell([line(P1, 1)]))));
  check("S5 batch vs sale: no deadlock, only Insufficient stock refusals", mix.every((x) => x.ok || insufficient(x)), mix.find((x) => !x.ok && !insufficient(x))?.msg ?? "");
  check("S5 P1 never negative and exactly spent", (await qty(P1)) >= 0 && 30 - (await qty(P1)) === mix.filter((x) => x.ok).length, `P1=${await qty(P1)}`);

  // S6 invoice edit vs sales over the same products in opposite order.
  await setStock(P1, 100); await setStock(P2, 100);
  const first = (await sell([line(P1, 5), line(P2, 5)])).r;
  const s6 = await Promise.all([
    ...Array.from({ length: 10 }, () => sell([line(P2, 1), line(P1, 1)])),
    rpc("pos_save_doc_v3", [JSON.stringify(bill([line(P2, 6), line(P1, 4)], { convert_from_id: first.id }))]),
    ...Array.from({ length: 10 }, () => sell([line(P1, 1), line(P2, 1)])),
  ]);
  check("S6 edit + 20 opposite-order sales: no deadlock", s6.every((x) => x.ok || insufficient(x)), s6.find((x) => !x.ok && !insufficient(x))?.msg ?? "");
  check("S6 stock = 100 - 20 sales - edited bill (P1 4, P2 6), nothing negative", s6.every((x) => x.ok) ? (await qty(P1)) === 100 - 20 - 4 && (await qty(P2)) === 100 - 20 - 6 : (await qty(P1)) >= 0 && (await qty(P2)) >= 0);

  // S7 duplicate client_ref replay.
  await setStock(P1, 10);
  const ref = crypto.randomUUID();
  const r7 = await Promise.all(Array.from({ length: 15 }, () => rpc("pos_save_doc_v3", [JSON.stringify(bill([line(P1, 4)], { client_ref: ref }))])));
  check("S7 15 parallel replays of one client_ref all answered", r7.every((x) => x.ok), r7.find((x) => !x.ok)?.msg ?? "");
  check("S7 one invoice and one deduction (10 - 4 = 6)", (await sql`select count(*)::int n from public.pos_sales where workspace_id = ${WS} and client_ref = ${ref}`)[0].n === 1 && (await qty(P1)) === 6);

  // S8 refused offline bill, then retried after restock with the same client_ref.
  await setStock(P1, 1);
  const ref8 = crypto.randomUUID();
  const refused = await rpc("pos_save_doc_v3", [JSON.stringify(bill([line(P1, 3)], { client_ref: ref8 }))]);
  check("S8 refused while stock is short", insufficient(refused), refused.msg ?? "");
  check("S8 the refused bill left no invoice behind", (await sql`select count(*)::int n from public.pos_sales where workspace_id = ${WS} and client_ref = ${ref8}`)[0].n === 0);
  await setStock(P1, 5);
  const retried = await rpc("pos_save_doc_v3", [JSON.stringify(bill([line(P1, 3)], { client_ref: ref8 }))]);
  check("S8 retry after restocking succeeds, stock 5 - 3 = 2", retried.ok && (await qty(P1)) === 2, retried.msg ?? "");

  // S9 cancel vs edit of the SAME invoice: exactly one wins, stock always consistent, never a deadlock.
  let s9bad = "";
  for (let i = 0; i < 12 && !s9bad; i++) {
    await setStock(P1, 100); await setStock(P2, 100);
    const inv = (await sell([line(P1, 5), line(P2, 5)])).r;
    const [c, e] = await Promise.all([
      rpc("pos_cancel_sale", [inv.id, "h1 test cancel"]),
      rpc("pos_save_doc_v3", [JSON.stringify(bill([line(P2, 3), line(P1, 2)], { convert_from_id: inv.id }))]),
    ]);
    const p1 = await qty(P1), p2 = await qty(P2);
    if (deadlock(c) || deadlock(e)) s9bad = `round ${i}: deadlock`;
    else if (c.ok === e.ok) s9bad = `round ${i}: cancel ok=${c.ok}, edit ok=${e.ok} (${c.msg ?? e.msg ?? ""})`;
    else if (c.ok && !(p1 === 100 && p2 === 100)) s9bad = `round ${i}: cancel won but stock is ${p1}/${p2}`;
    else if (e.ok && !(p1 === 98 && p2 === 97)) s9bad = `round ${i}: edit won but stock is ${p1}/${p2}`;
  }
  check("S9 cancel vs edit (12 rounds): exactly one wins, stock consistent, no deadlock", !s9bad, s9bad);

  // S10 cancel vs linked return of the same invoice: never both; stock always back where it started.
  let s10bad = "";
  for (let i = 0; i < 12 && !s10bad; i++) {
    await setStock(P1, 100);
    const inv = (await sell([line(P1, 5)])).r;
    const item = (await sql`select id from public.pos_sale_items where sale_id = ${inv.id}`)[0].id;
    const ret = bill([line(P1, 5)], { doc_type: "return", ref_sale_id: inv.id, ui: { lines: [{ itemId: item, qty: 5 }] } });
    const [c, r] = await Promise.all([rpc("pos_cancel_sale", [inv.id, "h1 test cancel"]), rpc("pos_save_sale", [JSON.stringify(ret)])]);
    const active = Number((await sql`select count(*) n from public.pos_sales where ref_sale_id = ${inv.id} and doc_type = 'return' and status <> 'cancelled'`)[0].n);
    const cancelled = (await sql`select status from public.pos_sales where id = ${inv.id}`)[0].status === "cancelled";
    if (deadlock(c) || deadlock(r)) s10bad = `round ${i}: deadlock`;
    else if (c.ok && r.ok) s10bad = `round ${i}: BOTH succeeded (stock would be restored twice)`;
    else if (!c.ok && !r.ok) s10bad = `round ${i}: both failed (${c.msg} / ${r.msg})`;
    else if (cancelled && active > 0) s10bad = `round ${i}: cancelled invoice has an active return`;
    else if ((await qty(P1)) !== 100) s10bad = `round ${i}: stock ${await qty(P1)} instead of 100`;
  }
  check("S10 cancel vs linked return (12 rounds): never both, no active return on a cancelled invoice, stock exact", !s10bad, s10bad);
} catch (e) {
  results.push(false);
  console.error("FAIL  the run stopped with an error:", e.message);
} finally {
  await restore().catch((e) => { results.push(false); console.error("restore error:", e.message); });
  await sql.end({ timeout: 5 }).catch(() => {});
}
const pass = results.length > 0 && results.every(Boolean);
console.log(pass ? "\nALL PASS" : "\nFAILURES");
process.exit(pass ? 0 : 1);
