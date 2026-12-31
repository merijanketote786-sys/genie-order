// READ-ONLY backup of the PRODUCTION database into backups/prod-<time>/ (git-ignored).
// Reads PROD_DATABASE_URL from .env.production.local. Every statement runs inside a
// READ ONLY transaction, so nothing can be changed. Never prints the connection string.
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const PROD_REF = 'ljyhcttatsikdrowoicp';
const STAGING_REF = 'itjxoguftshyryolykpv';
const envFile = path.resolve('.env.production.local');
if (!fs.existsSync(envFile)) { console.error('STOP: .env.production.local not found'); process.exit(1); }
const env = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/)
  .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
const url = env.PROD_DATABASE_URL || '';
if (!url.includes(PROD_REF) || url.includes(STAGING_REF)) { console.error('STOP: PROD_DATABASE_URL must contain the production project ref'); process.exit(1); }
if (/YOUR-PASSWORD|\[YOUR/i.test(url)) { console.error('STOP: password placeholder still in the URL'); process.exit(1); }

const sql = postgres(url, { max: 1, ssl: 'require', connect_timeout: 30, idle_timeout: 20, onnotice: () => {} });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = path.resolve('backups', 'prod-' + stamp);
fs.mkdirSync(dir, { recursive: true });
const counts = {};
try {
  await sql.begin('read only', async (tx) => {
    const tables = await tx`select table_schema s, table_name t from information_schema.tables
      where table_type='BASE TABLE' and (table_schema='public' or (table_schema='auth' and table_name in ('users','identities')))
      order by 1,2`;
    for (const { s, t } of tables) {
      const rows = await tx.unsafe(`select row_to_json(x) j from "${s}"."${t}" x`);
      fs.writeFileSync(path.join(dir, `${s}.${t}.json`), JSON.stringify(rows.map((r) => r.j)));
      counts[`${s}.${t}`] = rows.length;
    }
    const fns = await tx`select p.oid::regprocedure::text n, pg_get_functiondef(p.oid) d from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') order by 1`;
    fs.writeFileSync(path.join(dir, '_functions.sql'), fns.map((f) => `-- ${f.n}\n${f.d};\n`).join('\n'));
    const pol = await tx`select * from pg_policies where schemaname='public' order by tablename, policyname`;
    fs.writeFileSync(path.join(dir, '_policies.json'), JSON.stringify(pol, null, 1));
    const trg = await tx`select pg_get_triggerdef(t.oid) d from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','auth') order by 1`;
    fs.writeFileSync(path.join(dir, '_triggers.sql'), trg.map((x) => x.d + ';').join('\n'));
    const cols = await tx`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_schema='public' order by table_name, ordinal_position`;
    fs.writeFileSync(path.join(dir, '_columns.json'), JSON.stringify(cols));
  });
  fs.writeFileSync(path.join(dir, '_summary.json'), JSON.stringify({ taken_at: new Date().toISOString(), tables: Object.keys(counts).length, rows: counts }, null, 1));
  console.log('BACKUP OK ->', dir);
  console.log('tables:', Object.keys(counts).length, ' total rows:', Object.values(counts).reduce((a, b) => a + b, 0));
} catch (e) {
  console.error('BACKUP FAILED:', e.message);
  process.exitCode = 1;
} finally { await sql.end({ timeout: 5 }); }
