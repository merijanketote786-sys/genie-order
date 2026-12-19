import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const WS = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const BASE = "11111111-1111-1111-1111-111111111111";
const CLEAR = "22222222-2222-2222-2222-222222222222";
const GOAT = "33333333-3333-3333-3333-333333333333";
const SHEA = "44444444-4444-4444-4444-444444444444";
const OIL = "55555555-5555-5555-5555-555555555555";
const OTHER = "66666666-6666-6666-6666-666666666666";

function migrationSql() {
  if (process.env.MFG_SQL) return readFileSync(process.env.MFG_SQL, "utf8");
  const dir = new URL("../../drizzle/migrations/", import.meta.url);
  const f = readdirSync(dir).find((n) => /mfg_loss_batch_products_tags\.sql$/.test(n));
  if (!f) throw new Error("manufacturing batch migration missing");
  return readFileSync(new URL(f, dir), "utf8");
}

async function setup() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${WS}'::uuid $$;
    CREATE FUNCTION public.current_workspace() RETURNS uuid LANGUAGE sql AS $$ SELECT '${WS}'::uuid $$;
    CREATE FUNCTION public.pos_can(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.audit_log(workspace_id uuid, action text, entity text, entity_id uuid, details jsonb, created_by uuid);
    CREATE TABLE public.products(id uuid PRIMARY KEY, workspace_id uuid, name text, scope text DEFAULT 'pos', stock numeric DEFAULT 0, purchase_price numeric);
    CREATE TABLE public.pos_recipes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, product_id uuid, output_qty numeric, materials jsonb DEFAULT '[]', expenses jsonb DEFAULT '[]', updated_by uuid, updated_at timestamptz DEFAULT now(), UNIQUE(workspace_id, product_id));
    CREATE FUNCTION public.pos_move_stock(_ws uuid, _product uuid, _qty numeric, _kind text, _ref uuid, _note text) RETURNS void LANGUAGE sql AS $$ UPDATE public.products SET stock = stock + _qty WHERE id = _product AND workspace_id = _ws $$;
    INSERT INTO public.products(id, workspace_id, name, stock, purchase_price) VALUES
      ('${BASE}', '${WS}', 'Soap Base', 0, 0), ('${CLEAR}', '${WS}', 'Transparent Soap Base', 0, 0), ('${GOAT}', '${WS}', 'Goat Milk Soap Base', 0, 0),
      ('${SHEA}', '${WS}', 'Shea Butter Soap Base', 0, 0), ('${OIL}', '${WS}', 'Oil', 1000, 100), ('${OTHER}', '${WS}', 'Not in setup', 0, 7);
  `);
  await db.exec(migrationSql());
  // Setup: 260 kg of oil (Rs 100/kg) is calculated to give 260 kg; total cost Rs 26,000.
  await db.query("SELECT public.pos_save_recipe($1)", [JSON.stringify({ product_id: BASE, output_qty: 260, materials: [{ product_id: OIL, qty: 260, cost: 100 }], expenses: [], outputs: [CLEAR, GOAT, SHEA] })]);
  return db;
}
const row = async (db: PGlite, id: string) => {
  const r = (await db.query<{ stock: string; purchase_price: string }>("SELECT stock, purchase_price FROM public.products WHERE id=$1", [id])).rows[0]!;
  return { stock: Number(r.stock), cost: Number(r.purchase_price) };
};
const make = (db: PGlite, qty: number, loss: number, outputs: { product_id: string; qty: number }[]) =>
  db.query("SELECT public.pos_manufacture_v2($1, $2, $3, $4, '')", [BASE, qty, loss, JSON.stringify(outputs)]);

test("a 260 kg batch with 10 kg loss adds 250 kg and spreads the whole cost over 250 kg", async () => {
  const db = await setup();
  await make(db, 260, 10, []);
  assert.deepEqual(await row(db, BASE), { stock: 250, cost: 104 });
  assert.equal((await row(db, OIL)).stock, 740);
});

test("a batch can be split into the products chosen in the setup", async () => {
  const db = await setup();
  await make(db, 260, 10, [{ product_id: CLEAR, qty: 150 }, { product_id: GOAT, qty: 50 }, { product_id: SHEA, qty: 50 }]);
  assert.deepEqual(await row(db, CLEAR), { stock: 150, cost: 104 });
  assert.deepEqual(await row(db, GOAT), { stock: 50, cost: 104 });
  assert.deepEqual(await row(db, SHEA), { stock: 50, cost: 104 });
  assert.equal((await row(db, BASE)).stock, 0);
});

test("whatever is not split stays with the main product", async () => {
  const db = await setup();
  await make(db, 260, 10, [{ product_id: CLEAR, qty: 150 }]);
  assert.equal((await row(db, BASE)).stock, 100);
  assert.equal((await row(db, CLEAR)).stock, 150);
});

test("a product that is not in the setup cannot be made from the batch", async () => {
  const db = await setup();
  await assert.rejects(make(db, 260, 0, [{ product_id: OTHER, qty: 10 }]), /not set as a batch product/);
  assert.deepEqual(await row(db, OTHER), { stock: 0, cost: 7 });
  assert.equal((await row(db, OIL)).stock, 1000);
});

test("split quantities cannot exceed the actual yield, and loss cannot swallow the batch", async () => {
  const db = await setup();
  await assert.rejects(make(db, 260, 10, [{ product_id: CLEAR, qty: 200 }, { product_id: GOAT, qty: 51 }]), /more than the actual yield/);
  await assert.rejects(make(db, 260, 260, []), /less than the batch quantity/);
  assert.equal((await row(db, OIL)).stock, 1000);
});
