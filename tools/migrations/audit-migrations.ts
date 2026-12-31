/**
 * H5 migration audit. READ-ONLY and offline: reads drizzle/migrations and writes nothing unless --update-manifest is given.
 *   npx tsx tools/migrations/audit-migrations.ts                 report
 *   npx tsx tools/migrations/audit-migrations.ts --check         exit 1 on any error (used by CI)
 *   npx tsx tools/migrations/audit-migrations.ts --target 0132   also print the values pre-apply-check.sql needs for that migration
 *   npx tsx tools/migrations/audit-migrations.ts --update-manifest   record the current files after a deliberate review
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildManifest, compareManifest, functionHistory, loadChain, overwriteHazards, predecessorOf, unsafeToRerun, validateChain, CRITICAL_FUNCTIONS, type Finding, type Manifest } from "./migration-chain";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const dir = join(root, "drizzle", "migrations");
const manifestPath = join(here, "migration-manifest.json");
const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const target = args.includes("--target") ? args[args.indexOf("--target") + 1] : undefined;

const chain = loadChain(dir);
if (flag("--update-manifest")) {
  writeFileSync(manifestPath, JSON.stringify(buildManifest(chain), null, 2) + "\n");
  console.log(`manifest written: ${chain.journal.length} migrations (review the diff before committing it)`);
  process.exit(0);
}

const findings: Finding[] = validateChain(chain);
if (existsSync(manifestPath)) findings.push(...compareManifest(chain, JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest));
else findings.push({ level: "error", code: "manifest-missing", message: "tools/migrations/migration-manifest.json is missing (create it with --update-manifest)" });

const last = chain.journal[chain.journal.length - 1];
console.log(`Authoritative source : drizzle/migrations (journal order). ${chain.journal.length} migrations, newest ${last?.tag} (when ${last?.when}).`);
console.log(`Frozen baseline      : supabase/migrations (pre-Drizzle). Not part of the sequence and never re-run.`);
console.log("");

const errors = findings.filter((f) => f.level === "error"), warns = findings.filter((f) => f.level === "warn");
console.log(`Chain checks: ${errors.length} error(s), ${warns.length} warning(s)`);
for (const f of findings) console.log(`  [${f.level.toUpperCase()}] ${f.code}: ${f.message}`);

const h = functionHistory(chain);
console.log("\nReplacement history of the security-critical functions (oldest -> newest definition):");
for (const fn of CRITICAL_FUNCTIONS) {
  const x = h.get(fn);
  console.log(`  ${fn.padEnd(28)} ${x ? x.defs.join(" ") : "-"}${x?.renamedTo.length ? `   (renamed to ${x.renamedTo.map((r) => `${r.to} by ${r.tag}`).join(", ")})` : ""}`);
}
const unsafe = unsafeToRerun(chain);
console.log("\nRe-running one of these OLDER migrations on a database that is already past it would overwrite a newer definition:");
for (const [m, fns] of [...unsafe].sort()) console.log(`  ${m}: ${[...new Set(fns)].join(", ")}`);
console.log(`\n${overwriteHazards(chain).length} hazard pair(s) in total. Never re-run any migration by hand; use pre-apply-check.sql before and post-apply-verify.sql after (see MIGRATION-RUNBOOK.md).`);

if (target) {
  const p = predecessorOf(chain, target);
  if (!p) { console.error(`\nno migration starting with ${target}`); process.exit(2); }
  const t = chain.journal.find((e) => e.tag.startsWith(target))!;
  console.log(`\nTarget ${t.tag}: predecessor ${p.tag}`);
  console.log(`  psql -v target=${target} -v expected_count=${p.count} -v expected_when=${p.when} -v confirm_db=<staging database name> -f tools/migrations/pre-apply-check.sql`);
  console.log(`  after the batch: psql -v through=${t.tag.slice(0, 4)} -v expected_count=${t.idx + 1} -v expected_when=${t.when} -f tools/migrations/post-apply-verify.sql`);
}
process.exit(flag("--check") && errors.length ? 1 : 0);
