import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../../drizzle/migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const read = (f: string) => readFileSync(new URL(f, dir), "utf8");
const norm = (s: string) => s.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The text of one CREATE OR REPLACE FUNCTION public.<name> ... up to its closing $$ / $function$. */
function body(sql: string, name: string): string {
  const start = sql.search(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(`));
  assert.notEqual(start, -1, `${name} not found`);
  const m = /\$(\w*)\$/.exec(sql.slice(start));
  assert.ok(m, "no dollar quote");
  const open = start + m.index!;
  const tag = m[0];
  const close = sql.indexOf(tag, open + tag.length);
  return sql.slice(start, close + tag.length);
}

test("pos_can: the live definition can only come from 0020/0040, and 0122 adds exactly the PIN override", () => {
  const definers = files.filter((f) => /FUNCTION public\.pos_can\(/.test(read(f)));
  assert.deepEqual(definers, ["0020_pos_roles_permissions_settings.sql", "0040_pos_member_custom_perms.sql", "0122_pos_server_side_sale_validation.sql"]);
  // no later migration rewrites pos_can by text replacement
  for (const f of files) {
    const t = read(f);
    assert.doesNotMatch(t, /pg_get_functiondef\([^)]*public\.pos_can\(/, `${f} patches pos_can at runtime`);
  }
  const base = norm(body(read("0040_pos_member_custom_perms.sql"), "pos_can"));
  const next = norm(body(read("0122_pos_server_side_sale_validation.sql"), "pos_can"));
  const stripped = next.replace(/ AND \( _perm = ANY\(public\.pos_user_perms\(auth\.uid\(\)\)\) OR \(_perm IN \('apply_discount','edit_price'\) AND coalesce\(current_setting\('pos\.pin_override', true\), ''\) = auth\.uid\(\)::text\) \)/,
    " AND _perm = ANY(public.pos_user_perms(auth.uid()))");
  assert.equal(stripped, base, "0122's pos_can differs from 0040's by more than the PIN-override branch");
});

test("pos_user_perms is only defined by 0040, so pos_can's input has no other source", () => {
  assert.deepEqual(files.filter((f) => /FUNCTION public\.pos_user_perms\(/.test(read(f))), ["0040_pos_member_custom_perms.sql"]);
});

test("pos_save_sale is wrapped, not copied: 0122 renames it and never restates its body", () => {
  const m = read("0122_pos_server_side_sale_validation.sql");
  assert.match(m, /ALTER FUNCTION public\.pos_save_sale\(jsonb\) RENAME TO pos_save_sale_unchecked/);
  assert.match(m, /pos_save_doc_v3_unchecked/);
  // the earlier migrations that patch the save functions at runtime all come BEFORE the wrapper
  const patchers = files.filter((f) => /pg_get_functiondef\([^)]*pos_save_(sale|doc_v2|doc_v3)|pg_get_functiondef\(p\.oid\)[^;]*pos_save_sale/.test(read(f)) || /proname = 'pos_save_sale'/.test(read(f)));
  assert.ok(patchers.length >= 4, "expected 0075, 0099, 0102 ... to patch the live save functions");
  for (const f of patchers) assert.ok(f < "0122", `${f} patches pos_save_sale after the wrapper exists and would patch the wrapper instead`);
});

test("0123 needs 0122, is additive, and is listed in the journal after it", () => {
  const m = read("0123_pos_c2_stock_returns_customer_rate.sql");
  assert.match(m, /0122 must be applied before 0123/);
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|FUNCTION|COLUMN|TRIGGER)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bALTER\s+TABLE\b/i);
  const j = JSON.parse(readFileSync(new URL("meta/_journal.json", dir), "utf8")) as { entries: { idx: number; tag: string; when: number }[] };
  const tags = j.entries.map((e) => e.tag);
  assert.ok(tags.indexOf("0122_pos_server_side_sale_validation") >= 0 && tags.indexOf("0123_pos_c2_stock_returns_customer_rate") === tags.indexOf("0122_pos_server_side_sale_validation") + 1);
  const whens = j.entries.map((e) => e.when);
  assert.deepEqual([...whens].sort((a, b) => a - b), whens, "journal timestamps are increasing");
  assert.equal(new Set(j.entries.map((e) => e.idx)).size, j.entries.length);
});

test("the read-only pre-flight script touches nothing", () => {
  const s = readFileSync(new URL("../../tools/sql/pos-c2-preflight.sql", import.meta.url), "utf8");
  assert.doesNotMatch(s.replace(/--[^\n]*/g, ""), /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE)\b/i);
});
