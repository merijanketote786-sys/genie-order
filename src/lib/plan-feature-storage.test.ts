import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { DETAIL_KEYS } from "./plan-feature-catalog";

test("feature save accepts all 223 independent switches and reads them back", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE public.workspace_subscriptions (
        workspace_id uuid PRIMARY KEY, expires_at timestamptz,
        features_off jsonb, business_type text, updated_at timestamptz
      );
      CREATE FUNCTION public.is_platform_owner() RETURNS boolean LANGUAGE sql
      AS $$ SELECT coalesce(current_setting('test.owner', true), 'false') = 'true' $$;
    `);
    await db.exec(readFileSync(new URL("../../drizzle/migrations/0113_independent_plan_feature_switches.sql", import.meta.url), "utf8"));
    await db.exec("SET test.owner = 'true'");
    const id = "00000000-0000-0000-0000-000000000001";
    await db.query("SELECT public.sub_set_features($1::uuid, 'custom', $2::jsonb)", [id, JSON.stringify(DETAIL_KEYS)]);
    const saved = await db.query<{ features_off: string[]; business_type: string }>("SELECT features_off, business_type FROM public.workspace_subscriptions WHERE workspace_id = $1::uuid", [id]);
    const row = saved.rows[0];
    assert.ok(row);
    assert.equal(row.features_off.length, 223);
    assert.deepEqual([...row.features_off].sort(), [...DETAIL_KEYS].sort());
    assert.equal(row.business_type, "custom");
    await db.query("SELECT public.sub_set_features($1::uuid, 'custom', '[]'::jsonb)", [id]);
    const restored = await db.query<{ features_off: string[] }>("SELECT features_off FROM public.workspace_subscriptions WHERE workspace_id = $1::uuid", [id]);
    assert.deepEqual(restored.rows[0]?.features_off, []);
    await assert.rejects(db.query("SELECT public.sub_set_features($1::uuid, 'custom', '[7]'::jsonb)", [id]), /Invalid feature key/);
    await assert.rejects(db.query("SELECT public.sub_set_features($1::uuid, 'custom', $2::jsonb)", [id, JSON.stringify(Array(501).fill("courier"))]), /Invalid feature list/);
    await db.exec("SET test.owner = 'false'");
    await assert.rejects(db.query("SELECT public.sub_set_features($1::uuid, 'custom', '[]'::jsonb)", [id]), /permission denied/);
  } finally {
    await db.close();
  }
});