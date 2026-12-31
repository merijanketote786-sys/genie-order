/**
 * Builds self-hosting/complete_schema.sql (the one-time schema for a NEW, EMPTY project) from the authoritative sequence.
 * OFFLINE: reads files, writes only the snapshot, never connects to a database.
 *
 *   npx tsx tools/migrations/build-fresh-install.ts --check            exit 1 when the committed snapshot differs from what the sources produce
 *   npx tsx tools/migrations/build-fresh-install.ts --write            regenerate self-hosting/complete_schema.sql
 *   npx tsx tools/migrations/build-fresh-install.ts --through 0120 --check   reproduce the historical snapshot (proves the generator is faithful)
 *   npx tsx tools/migrations/build-fresh-install.ts --through 0120 --out <file>   write an OLDER snapshot to another file (e.g. a staging baseline)
 *   (--write together with --through is refused: it would overwrite the committed snapshot with an older one)
 *
 * Content, in order: header.txt, every file of supabase/migrations (name order, the frozen Lovable baseline), then every file of
 * drizzle/migrations in journal order up to --through (default: the newest). Migration text is copied VERBATIM. The only hand-written
 * parts are the two "ADDED" blocks in self-hosting/snapshot-extras/ (live-database differences that exist in no migration file):
 * after-0062.sql goes after 0062, after-0120.sql after 0120. Output uses CRLF, as the committed file does.
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lf = (s: string) => s.replace(/\r/g, "");

export function buildFreshInstall(rootDir: string, through?: string): string {
  const read = (p: string) => lf(readFileSync(join(rootDir, p), "utf8"));
  const journal = (JSON.parse(read("drizzle/migrations/meta/_journal.json")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  const upto = through ? journal.findIndex((t) => t.startsWith(through + "_")) : journal.length - 1;
  if (upto < 0) throw new Error(`unknown migration ${through}`);
  const tags = journal.slice(0, upto + 1);
  const extras: Record<string, string> = { "0062": read("self-hosting/snapshot-extras/after-0062.sql"), "0120": read("self-hosting/snapshot-extras/after-0120.sql") };
  const files = [
    ...readdirSync(join(rootDir, "supabase", "migrations")).filter((f) => f.endsWith(".sql")).sort().map((f) => `supabase/migrations/${f}`),
    ...tags.map((t) => `drizzle/migrations/${t}.sql`),
  ];
  let out = read("self-hosting/snapshot-extras/header.txt").replace("{{LAST}}", tags[tags.length - 1]!);
  for (const f of files) {
    const num = /drizzle\/migrations\/(\d{4})_/.exec(f)?.[1];
    const body = read(f).trimEnd();
    out += `\n-- >>> FILE: ${f} <<<\n` + body + (num && extras[num] !== undefined ? extras[num] : "\n");
  }
  out += "$hbpos_schema_file$, chr(13), '');\nEND $hbpos_run$;\n";
  return out.replace(/\n/g, "\r\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const a = process.argv.slice(2);
  const through = a.includes("--through") ? a[a.indexOf("--through") + 1] : undefined;
  const built = buildFreshInstall(root, through);
  const path = join(root, "self-hosting", "complete_schema.sql");
  const outIdx = a.indexOf("--out");
  if (a.includes("--write") && through) { console.error("REFUSED: --write with --through would replace the committed complete_schema.sql with an older snapshot. Use --out <file>."); process.exit(2); }
  if (outIdx >= 0) {
    const target = a[outIdx + 1];
    if (!target || target.startsWith("--")) { console.error("--out needs a file path"); process.exit(2); }
    if (resolve(target) === path) { console.error("REFUSED: --out must not be the committed complete_schema.sql (use --write without --through)"); process.exit(2); }
    writeFileSync(resolve(target), built); console.log(`written ${resolve(target)} (${built.length} bytes)`);
  } else if (a.includes("--write")) { writeFileSync(path, built); console.log(`written ${path} (${built.length} bytes)`); }
  else if (a.includes("--check")) {
    const same = readFileSync(path, "utf8").replace(/\r/g, "") === built.replace(/\r/g, ""); // line-ending neutral (git may normalise)
    console.log(same ? "ok: complete_schema.sql equals the generated output" : "DIFFERENT: complete_schema.sql is not what the sources produce");
    process.exit(same ? 0 : 1);
  } else process.stdout.write(built);
}
