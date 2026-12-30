/**
 * H5: read-only validation of the migration chain. No database access, no network, writes nothing (the CLI may write the manifest
 * only when asked). Pure functions over file contents so they can be unit-tested with fixtures.
 *
 * Authoritative source: drizzle/migrations/*.sql in the order of drizzle/migrations/meta/_journal.json.
 * (supabase/migrations/* is the frozen pre-Drizzle baseline that ends before drizzle 0000; see MIGRATION-RUNBOOK.md.)
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type JournalEntry = { idx: number; version: string; when: number; tag: string; breakpoints: boolean };
export type Chain = { journal: JournalEntry[]; files: Map<string, string>; fileNames: string[] };
export type Finding = { level: "error" | "warn"; code: string; message: string };

/** Windows checkouts have CRLF, git has LF: everything is compared on the LF form. */
export const lf = (s: string) => s.replace(/\r\n/g, "\n");
export const sha256 = (s: string) => createHash("sha256").update(lf(s)).digest("hex");

export function loadChain(dir: string): Chain {
  const raw = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as { entries?: JournalEntry[] };
  const journal = raw.entries ?? [];
  const fileNames = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => f.slice(0, -4)).sort();
  const files = new Map<string, string>();
  for (const n of fileNames) files.set(n, lf(readFileSync(join(dir, `${n}.sql`), "utf8")));
  return { journal, files, fileNames };
}

const TAG = /^(\d{4})_[a-z0-9_]+$/;

/** Statements drizzle's migrator cannot run safely: it wraps the whole pending batch in ONE transaction. */
const TX_UNSAFE: [string, RegExp][] = [
  ["CREATE/DROP INDEX CONCURRENTLY", /\b(CREATE|DROP)\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i],
  ["ALTER TYPE ... ADD VALUE", /\bALTER\s+TYPE\b[^;]*\bADD\s+VALUE\b/i],
  ["explicit BEGIN/COMMIT/ROLLBACK", /^\s*(BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK)\s*;/im], // BEGIN; / COMMIT; as statements ("BEGIN" and "END;" inside a function body are fine)
  ["VACUUM / CREATE DATABASE / REINDEX CONCURRENTLY", /^\s*(VACUUM|CREATE\s+DATABASE|DROP\s+DATABASE|REINDEX\b[^;]*CONCURRENTLY)\b/im],
  ["psql meta-command", /^\s*\\[a-z]+/im],
];

/** Prerequisites a migration declares in its header or in its own pre-check ("Needs 0127", "0128 must be applied before 0131"). */
export function declaredPrerequisites(sql: string): number[] {
  const head = sql.split("\n").slice(0, 60).join("\n");
  const out = new Set<number>();
  for (const m of head.matchAll(/\b(?:Needs|needs|[Aa]pplies after)\s+(\d{4})\b/g)) out.add(Number(m[1]));
  for (const m of sql.matchAll(/RAISE\s+EXCEPTION\s+'(\d{4}) must be applied before (\d{4})'/g)) out.add(Number(m[1]));
  return [...out];
}

/** A migration that refuses to run again once a newer layer is in place. */
export const hasRerunGuard = (sql: string) => /RAISE\s+EXCEPTION\s+'[^']*(already applied|do not re-?run|must not be re-?run)/i.test(sql);

export function validateChain(c: Chain): Finding[] {
  const out: Finding[] = [];
  const err = (code: string, message: string) => out.push({ level: "error", code, message });
  const warn = (code: string, message: string) => out.push({ level: "warn", code, message });
  const tags = c.journal.map((e) => e.tag);
  c.journal.forEach((e, i) => {
    if (e.idx !== i) err("journal-idx", `journal entry ${i} has idx ${e.idx} (indexes must be 0,1,2,... with no gap or repeat)`);
    if (!TAG.test(e.tag)) err("journal-tag", `journal tag "${e.tag}" is not NNNN_name`);
    else if (Number(e.tag.slice(0, 4)) !== i) err("journal-order", `journal position ${i} holds ${e.tag}: the file number must equal its position`);
    if (!Number.isFinite(e.when) || e.when <= 0) err("journal-when", `${e.tag}: "when" is not a positive number`);
    else if (i > 0 && e.when <= c.journal[i - 1]!.when) err("journal-when-order", `${e.tag}: "when" (${e.when}) is not greater than the previous entry (${c.journal[i - 1]!.when}). Drizzle only runs a migration whose "when" is greater than the latest applied one, so this migration would be SKIPPED silently on a database that already has the newer one.`);
    if (!c.files.has(e.tag)) err("journal-file", `${e.tag} is in the journal but ${e.tag}.sql does not exist`);
  });
  if (new Set(tags).size !== tags.length) err("journal-duplicate", "a tag appears twice in the journal");
  const nums = new Map<string, string[]>();
  for (const n of c.fileNames) (nums.get(n.slice(0, 4)) ?? nums.set(n.slice(0, 4), []).get(n.slice(0, 4))!).push(n);
  for (const [k, v] of nums) if (v.length > 1) err("file-duplicate-number", `two files share number ${k}: ${v.join(", ")}`);
  for (const n of c.fileNames) if (!tags.includes(n)) err("file-not-journaled", `${n}.sql exists but is not in the journal, so the migrator will never run it`);
  for (const n of c.fileNames) if (!TAG.test(n)) err("file-name", `${n}.sql does not match NNNN_name`);

  for (const [tag, sql] of c.files) {
    const my = Number(tag.slice(0, 4));
    for (const [what, re] of TX_UNSAFE) if (re.test(sql)) err("tx-unsafe", `${tag}: contains ${what}; the migrator runs the pending batch in one transaction, so this would fail or break atomicity`);
    for (const p of declaredPrerequisites(sql)) {
      if (!tags.some((t) => Number(t.slice(0, 4)) === p)) err("dependency-missing", `${tag}: declares prerequisite ${String(p).padStart(4, "0")} which is not in the chain`);
      else if (p >= my) err("dependency-order", `${tag}: declares a prerequisite ${String(p).padStart(4, "0")} that is not earlier than itself`);
    }
    if (c.journal.find((e) => e.tag === tag)?.breakpoints === false) warn("breakpoints", `${tag}: journal says breakpoints=false`);
  }
  return out;
}

// ------------------------------------------------------------------ function replacement history
export type FnHistory = { defs: string[]; renamedFrom: { from: string; tag: string }[]; renamedTo: { to: string; tag: string }[] };
const FN_DEF = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?"?([a-z_0-9]+)"?\s*\(/gi;
const FN_RENAME = /ALTER\s+FUNCTION\s+(?:public\.)?([a-z_0-9]+)\s*\([^)]*\)\s+RENAME\s+TO\s+([a-z_0-9]+)/gi;

export function functionHistory(c: Chain): Map<string, FnHistory> {
  const h = new Map<string, FnHistory>();
  const get = (n: string) => h.get(n) ?? (h.set(n, { defs: [], renamedFrom: [], renamedTo: [] }), h.get(n)!);
  for (const e of c.journal) {
    const sql = c.files.get(e.tag) ?? "";
    for (const m of sql.matchAll(FN_DEF)) { const x = get(m[1]!.toLowerCase()); if (!x.defs.includes(e.tag)) x.defs.push(e.tag); }
    for (const m of sql.matchAll(FN_RENAME)) { get(m[1]!.toLowerCase()).renamedTo.push({ to: m[2]!.toLowerCase(), tag: e.tag }); get(m[2]!.toLowerCase()).renamedFrom.push({ from: m[1]!.toLowerCase(), tag: e.tag }); }
  }
  return h;
}

/** Security-relevant functions whose older definitions must never come back. */
export const CRITICAL_FUNCTIONS = [
  "pos_check_sale_payload", "pos_check_line_products", "pos_move_stock", "pos_cancel_sale_core", "pos_cancel_sale_with_pin",
  "pos_manufacture", "pos_manufacture_v2", "pos_save_sale", "pos_save_doc_v2", "pos_save_doc_v3", "pos_save_purchase",
  "pos_save_unlinked_return", "pos_verify_pin", "pos_lock_stock_rows", "pos_lock_products", "pos_lock_recipe_rows",
];

export type Hazard = { fn: string; olderMigration: string; newestMigration: string; why: string };

/**
 * Re-running an OLDER migration that has an unguarded CREATE OR REPLACE of a function a NEWER migration also defines replaces the newer
 * definition (and for the wrap-by-rename pattern, silently drops the newer wrapper). Returns every such pair for the given functions.
 * A migration with a rerun guard (it raises when a newer layer is present) is not listed.
 */
export function overwriteHazards(c: Chain, fns: readonly string[] = CRITICAL_FUNCTIONS): Hazard[] {
  const h = functionHistory(c);
  const out: Hazard[] = [];
  for (const fn of fns) {
    const defs = h.get(fn)?.defs ?? [];
    if (defs.length < 2) continue;
    const newest = defs[defs.length - 1]!;
    for (const old of defs.slice(0, -1)) {
      if (hasRerunGuard(c.files.get(old) ?? "")) continue;
      out.push({ fn, olderMigration: old, newestMigration: newest, why: `${old} would replace the definition made by ${newest}` });
    }
  }
  return out;
}

/** The migrations a database that has the given migration as its newest can no longer safely re-run: every older one with a hazard. */
export function unsafeToRerun(c: Chain): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const x of overwriteHazards(c)) (m.get(x.olderMigration) ?? m.set(x.olderMigration, []).get(x.olderMigration)!).push(x.fn);
  return m;
}

// ------------------------------------------------------------------ manifest (detects edits to a migration after it was recorded)
export type Manifest = { version: 1; migrations: { tag: string; when: number; sha256: string }[] };
export const buildManifest = (c: Chain): Manifest => ({ version: 1, migrations: c.journal.map((e) => ({ tag: e.tag, when: e.when, sha256: sha256(c.files.get(e.tag) ?? "") })) });

export function compareManifest(c: Chain, m: Manifest): Finding[] {
  const out: Finding[] = [];
  const have = new Map(m.migrations.map((x) => [x.tag, x]));
  for (const e of c.journal) {
    const x = have.get(e.tag);
    if (!x) { out.push({ level: "error", code: "manifest-new", message: `${e.tag} is not in the manifest. A new migration must be added on purpose: review it, then run the audit with --update-manifest.` }); continue; }
    if (x.sha256 !== sha256(c.files.get(e.tag) ?? "")) out.push({ level: "error", code: "manifest-edited", message: `${e.tag}.sql changed after it was recorded in the manifest. A migration that may already be applied somewhere must never be edited: add a new migration instead.` });
    if (x.when !== e.when) out.push({ level: "error", code: "manifest-when", message: `${e.tag}: journal "when" changed (${x.when} -> ${e.when}); the migrator would treat it as a different point in the sequence.` });
  }
  for (const x of m.migrations) if (!c.journal.some((e) => e.tag === x.tag)) out.push({ level: "error", code: "manifest-removed", message: `${x.tag} is in the manifest but no longer in the journal.` });
  return out;
}

export function predecessorOf(c: Chain, target: string): { tag: string; when: number; count: number } | null {
  const i = c.journal.findIndex((e) => e.tag.startsWith(target));
  if (i < 0) return null;
  if (i === 0) return { tag: "(none)", when: 0, count: 0 };
  return { tag: c.journal[i - 1]!.tag, when: c.journal[i - 1]!.when, count: i };
}
export const hasFile = (p: string) => existsSync(p);
