# Database migration runbook (H5)

Status of this document: written from the repository and the installed tool sources. Where something could **not** be proven from
the repository (who actually runs the migrations in production) it says so. Nothing here has been run against any database.

## 1. What is authoritative

| Item | Role |
|---|---|
| `drizzle/migrations/NNNN_name.sql` in the order of `drizzle/migrations/meta/_journal.json` | **The one sequence.** 138 migrations, 0000-0137. |
| `tools/migrations/migration-manifest.json` | Fingerprint (sha256, line-ending neutral) and journal stamp of every migration. Detects an edit made after a migration was recorded. |
| `supabase/migrations/*` (22 files, 2026-09-13 to 2026-09-16) | **Frozen pre-Drizzle baseline** made by Lovable. Drizzle 0000 starts on 2026-09-17. Never re-run; never add files here. |
| `self-hosting/complete_schema.sql` | One-time schema for a NEW empty project, **generated** by `tools/migrations/build-fresh-install.ts` from the sequence above, current through 0137 (section 11). It is not a migration and never hand-edited. |
| `drizzle/migrations/meta/*_snapshot.json` | Stops at 0120. Migrations 0121-0137 are hand-written and have no snapshot. **Never run `drizzle-kit generate` in this repository**: it would diff `schema.ts` against the 0120 snapshot and write a migration that re-creates 0121+ objects. Write migrations by hand. |

## 2. How migrations are executed (verified in `drizzle-orm` 0.45.2 / `drizzle-kit` 0.31.10)

- There is **no migration script** in `package.json` and no CI/CD step that migrates. `drizzle.config.ts` reads the connection from the
  environment variable named `DB_MIGRATION_URL`; `drizzle-kit migrate` hands the folder to `drizzle-orm`'s `dialect.migrate`.
  Migration headers (0121+) say "Not applied automatically". The repository does not show who runs it in production (Lovable's publish
  step, an operator, or the SQL editor). **Do not assume; ask and write it down in section 8 before any production run.**
- `dialect.migrate` (pg-core/dialect.js):
  1. creates `drizzle.__drizzle_migrations (id, hash, created_at)` if absent;
  2. reads **only the newest** row (`order by created_at desc limit 1`);
  3. runs **every pending migration in ONE transaction** (`session.transaction`) and inserts each ledger row inside it.
  So with `drizzle-kit migrate` a failure rolls back the whole batch and the ledger: "marked applied without completing" cannot happen on this path.
- What Drizzle does **not** do:
  - A migration runs only if its journal `when` is **greater than the newest applied `when`**. Anything else is **skipped silently**: an
    out-of-order or late-added migration is never applied and nothing is reported.
  - It never compares the stored `hash` with the file, never detects a gap (a missing older row), and never detects an edited file.
  - It does not protect against running an old file by hand.
- Statements that cannot sit in that single transaction (`CREATE INDEX CONCURRENTLY`, `ALTER TYPE ... ADD VALUE`, `BEGIN/COMMIT`, `VACUUM`) are
  rejected by the audit. None exists today.
- Other ways SQL reaches a database, and what they guarantee:
  - Supabase SQL editor: a multi-statement script is one implicit transaction, but the editor writes **no ledger row**.
  - `psql -f file.sql` **without** `--single-transaction` commits statement by statement: a failure leaves a **partial migration**. Always use
    `psql --single-transaction -v ON_ERROR_STOP=1 -f ...` for a manual run.
  - Supabase CLI keeps its own history in `supabase_migrations.schema_migrations`. Do not use `supabase db push` for this project's sequence.
- The Drizzle ledger and the real function definitions can disagree whenever a migration was applied by hand. The post-apply script therefore
  checks **both**.

## 3. Ordering and dependencies, 0122-0132

"Needs" is what the file itself declares (header or its own pre-check); the audit verifies each declared prerequisite exists and is earlier. Run them strictly in number order.

| # | Change | Needs | Replaces / wraps |
|---|---|---|---|
| 0122 | C2 sale validation | none declared in the file | `pos_check_sale_payload` (new); `pos_save_sale/doc_v3/doc_v2` renamed to `*_unchecked`, wrappers created |
| 0123 | stock_qty, returns, customer rate | 0122 | `pos_check_sale_payload` |
| 0124 | unlinked-return price guard | 0031 (declared) | `pos_save_unlinked_return` renamed to `_unchecked`, wrapper |
| 0125 | PIN brute-force guard | 0122 (declared), in practice 0124 | `pos_check_sale_payload`, `pos_save_sale/doc_v3/doc_v2`, `pos_save_unlinked_return`, `pos_verify_pin`, `pos_cancel_sale_with_pin` |
| 0126 | secret PIN guards | 0125 | PIN / settings functions |
| 0127 | firm-PIN re-auth, audit integrity | 0126 | `pos_check_sale_payload` renamed `_core`; new wrapper |
| 0128 | negative-stock enforcement (H1) | 0127 | `pos_move_stock`, `pos_check_sale_payload` wrapper, lock helpers |
| 0129 | manufacture `unit` fix | 0116 | `pos_manufacture_v2`; **refuses to run once 0130 exists** |
| 0130 | lock order (H1) | 0128, 0129 | `pos_cancel_sale_core` and both `pos_manufacture*` renamed `_core/_inner`, wrappers |
| 0131 | product mapping guard (H3) | 0128, 0130 | `pos_check_sale_payload` wrapper, `pos_move_stock` renamed `_h3_inner`, `pos_save_purchase` / `pos_save_unlinked_return` renamed `_h3_inner`, wrappers |
| 0132 | explicit custom lines (H3) | 0131 | `pos_check_line_products` |
| 0133 | owner / signup / demo hardening (H6/H7) | 0132 (own pre-check), 0055 (`signup_requests`) | `is_platform_owner`, `handle_new_user`, `grant_admin_for_owner_email` (retired), `current_workspace`; new: `platform_owners`, `is_platform_owner_user`, `bootstrap_platform_owner`, `demo_account_set_enabled`; disables the demo login |
| 0134 | demo switch works on Supabase; daily demo reset no longer restores the known password | 0133 (own pre-check) | `demo_account_set_enabled`; patches `pos_reset_demo_workspace` in place |
| 0135 | automatic Google Drive backups | 0046, 0071 (own pre-check) | new only: `pos_drive_backup`, `pos_drive_*`, `pos_backup_json` |
| 0136 | an edited bill keeps its original date | 0016, 0092 | new only: `pos_keep_edit_date` |
| 0137 | Courier CRM: TCS and M&P, follow-up and payout columns, courier payouts | 0083-0089, 0135 | new: `pos_courier_settlements`, `pos_courier_settle`, `pos_courier_unsettle`, `pos_shipment_stamp`; patches `pos_backup_json` in place |

The audit prints the full replacement history of 16 security functions and every dependency it can read from the headers
(`npx tsx tools/migrations/audit-migrations.ts`).

## 4. Dangerous re-run / overwrite scenarios (found by the audit: 36 pairs)

Re-running an **older** file over a database that already has a **newer** layer replaces the newer definition silently. The worst cases:

| If this is re-run ... | ... after this | it silently |
|---|---|---|
| 0123 / 0125 / 0127 / 0128 | 0131 | puts back an older `pos_check_sale_payload` body: loses the mapping check (0131), and 0123/0125 re-create the whole body in place of the wrapper, losing `_core`, the lock and the audit |
| 0128 | 0131 | puts the H1 `pos_move_stock` over the 0131 wrapper: a product outside the firm is skipped again; `_h3_inner` is left unused |
| 0131 | 0132 | puts back `pos_check_line_products` without the explicit-custom rule: a typo skips stock again |
| 0122 / 0125 | 0125 / 0131 | replaces the PIN-guarded `pos_save_sale/doc_v3/doc_v2` wrappers |
| 0124 / 0125 | 0131 | replaces `pos_save_unlinked_return` without the mapping check |
| 0114 | 0131 | replaces `pos_save_purchase` without the mapping check |
| 0020 / 0022 / 0043 / 0034 / 0035 / 0116 | 0130 | replaces the lock-order wrappers on cancel / manufacture |

Only **0129** carries a re-run guard. Old migrations are not rewritten (rule), so protection is: (a) never run a migration by hand;
(b) the ledger check in `pre-apply-check.sql` (the target must be the next row and nothing else may be newer);
(c) the function-definition check in `post-apply-verify.sql`, which fails when an older definition has come back.

## 5. The workflow

Offline, in the working copy and in CI (`.github/workflows/migration-check.yml`, no database, no secrets):

```
npm run migrations:check          # = npx tsx tools/migrations/audit-migrations.ts --check
npx tsx --test src/lib/migration-chain.test.ts
```

It fails on: a journal index gap or repeat, a tag that does not match its position, a `when` that is not strictly greater than the previous
(this is what makes Drizzle skip a migration), a journal entry without a file, a file without a journal entry, two files with one number,
a transaction-unsafe statement, a declared prerequisite that is missing or not earlier, and any file that differs from the manifest.
Adding a migration is a deliberate two-step: add the file and journal entry, review, run `--update-manifest`, commit the manifest in the same change.
A migration that may already be applied anywhere is **never edited**; add a new one.

Against a database (read-only SELECTs; they write nothing):

| Script | Proves |
|---|---|
| `pre-apply-check.sql` | connected to the database you named; the Drizzle ledger exists; it holds exactly the predecessor's rows (no missing, no extra, no newer, no repeated or out-of-order stamp); the target is not already applied |
| `post-apply-verify.sql` | the ledger matches; every security function has the definition of the newest migration (markers + grants); no internal function is callable by clients; no stale overload; from 0133: `platform_owners` exists with RLS and no client privilege or policy, `is_platform_owner()` reads that table (no e-mail), the operator functions are service-role only, `handle_new_user` / `grant_admin_for_owner_email` carry no e-mail rule, `current_workspace()` hides pending signups, the demo login is disabled, and (with `-v owner_email=...`) the owner was backfilled |

`tools/staging/h1-post-apply-verify.sql` is superseded (its first row is only valid while 0131 is not applied).

## 6. Reconciling Lovable, Supabase and Drizzle

1. One sequence: `drizzle/migrations`. Nothing is added to `supabase/migrations`.
2. The ledger of record is `drizzle.__drizzle_migrations`. `pre-apply-check.sql` refuses a database that has none.
3. A database that was migrated by hand (SQL editor / psql) has function changes but no ledger rows. Do not write ledger rows by hand. Report it;
   the ledger can be rebuilt by a separate, reviewed step after `post-apply-verify.sql` proves the function state. (Proposed, not done.)
4. If `supabase_migrations.schema_migrations` exists, `pre-apply-check.sql` prints that as information: a second workflow has touched the database.

## 7. Recovery from a partial or unexpected state

Rule: **stop at the first unexpected result; do not apply anything further; do not edit the ledger or re-run files by hand.**

| Situation | Action |
|---|---|
| `pre-apply-check.sql` stops | Read the STOP text. Wrong database: fix the connection. Count/newest mismatch: find which migration is missing or extra with `select id, created_at from drizzle.__drizzle_migrations order by id`; compare with the audit output. Only a person who understands the difference proceeds. |
| `drizzle-kit migrate` fails | The batch was rolled back (one transaction): ledger and schema are unchanged. Run `post-apply-verify.sql` with the predecessor to confirm, fix the cause, run again. If the failing file never reached any other database it may be corrected (update the manifest); otherwise add a new migration. |
| Manual run stopped half way (no `--single-transaction`) | Treat the database as contaminated. On staging: restore from backup / recreate and re-run the whole sequence. On production: restore point-in-time; do not patch by hand. |
| `post-apply-verify.sql` shows failed rows | The row name says which function reverted or is missing. An older file was run, or a migration was skipped. Stop; compare `pg_get_functiondef` of the named function with the newest migration that defines it (the audit lists the order). Restore the staging database from backup; on production use the restore point. |
| A migration was skipped silently (its `when` older than the newest applied) | `post-apply-verify.sql` fails its markers. Give the migration a `when` greater than the newest applied stamp **in a new migration file**; never reorder the old one. |
| Re-run of an older file by mistake | Same as the failed-verify row: restore, or apply the next newer migration's function definitions again **only** through a new migration reviewed like any other. |

Before any staging or production run: a verified backup / restore point and a written note of its id.

## 8. Exact staging procedure (nothing below has been executed)

Assumptions to confirm first and record: staging is currently at 0130 (this section applies 0131, 0132 and 0133 as one batch; if staging is already at 0132, use predecessor 0132 and only 0133), the connection string is held in the shell variable named
`DB_MIGRATION_URL` (name only; never print or paste its value), and `.env` is not trusted to point at staging.

1. Working copy at the reviewed state. `npm ci`; `npm run migrations:check`; `npx tsx --test src/lib/migration-chain.test.ts` all pass.
2. Backup / restore point of staging taken; its id written down.
3. Look up the numbers: `npx tsx tools/migrations/audit-migrations.ts --target 0131` (and `--target 0133` for the last step).
4. Predecessor state proven (the ledger can lie): 
   `psql "$DB_MIGRATION_URL" -v ON_ERROR_STOP=1 -v through=0130 -v expected_count=131 -v expected_when=1797980000000 -f tools/migrations/post-apply-verify.sql` (last row `ALL CHECKS OK`).
5. `psql "$DB_MIGRATION_URL" -v ON_ERROR_STOP=1 -v target=0131 -v expected_count=131 -v expected_when=1797980000000 -v confirm_db=<staging database name> -f tools/migrations/pre-apply-check.sql` (every statement `ok`).
   Use the same variable for step 6, so the check and the migration hit the same server.
6. Apply 0131, 0132 and 0133 as ONE batch (strict number order; 0133 needs 0132 and 0055) with `npx drizzle-kit migrate` (single transaction). Do not run any `.sql` file by hand.
7. `psql "$DB_MIGRATION_URL" -v ON_ERROR_STOP=1 -v through=0133 -v expected_count=134 -v expected_when=1798010000000 -v owner_email=<the platform owner's login address> -f tools/migrations/post-apply-verify.sql` -> `ALL CHECKS OK (n checks)`. For a staging copy that had the old demo seed: this proves the demo login is disabled. Before step 6 also run `pre-apply-check.sql` with `-v target=0133 -v expected_count=133 -v expected_when=1798000000000` on the 0132 state, and `pre-apply-info-0133.sql` (in the Supabase SQL editor as postgres, because it reads row-level-security tables) to read the three information rows (owner backfill count, pending signups, demo account).
8. Application checks on staging only: the existing `tools/staging` stock and PIN concurrency tests (disposable workspace), then one Standard POS sale, one Quick POS sale, one offline-replayed sale, one return, one purchase, one invoice edit.
9. Keep the outputs of steps 4, 5, 7 with the restore point id. Production follows the same steps with a second person confirming the database name; production is not touched until staging sign-off.

## 9. Platform owner: trusted first-owner bootstrap (0133)

**What changed.** The platform owner used to be whoever held one hardcoded e-mail address. After 0133 it is only an account listed in
`public.platform_owners`. The table has RLS on, no policy and no privilege for `anon`, `authenticated` or `PUBLIC`; `is_platform_owner()` is true
only for a listed user who is also a workspace admin. No e-mail address grants anything: `handle_new_user` gives every public signup its own
workspace (workspace-scoped admin, never platform-wide) and `grant_admin_for_owner_email` is a no-op. A public signup, a pending phone signup,
a staff or admin member of any workspace, and the demo login can never become platform owner.

**Existing deployment.** 0133 runs a one-time backfill: the confirmed account that held the old owner address is inserted into `platform_owners`.
Prove it with `post-apply-verify.sql ... -v owner_email=<that login address>` (row "backfill: confirmed owner account is in platform_owners").
The same row fails when no confirmed account with that address exists (account missing, address changed, e-mail never confirmed).

**Fresh install, or the backfill found nobody.** The platform has no owner until an operator runs the bootstrap. Who may: only someone who can
connect to the database as `service_role` / the database owner (the Supabase SQL editor or a service-role connection). Never from the app and
never with a client key: `bootstrap_platform_owner(uuid)` is not executable by `anon`, `authenticated` or `PUBLIC`.

1. The future owner signs up normally and confirms their e-mail. They become admin of their own workspace (this is the verification: the
   function refuses a user whose e-mail is not confirmed, and a user without the admin role in their own workspace).
2. The operator reads the user's id: `select id, email, email_confirmed_at from auth.users where email = '<address>';` (read-only).
3. The operator runs, once: `select public.bootstrap_platform_owner('<that id>');`
4. Check: `select * from public.platform_owners;` shows one row; the owner signs in again and the Owner / Subscriptions screens appear.

**Why it works only once.** The function raises "A platform owner already exists" as soon as the table has any row. A second or further owner
is a deliberate operator decision made directly in SQL by the database owner, outside the application; there is no client path.

**Recovery.** Owner locked out or the account was deleted: the table is empty or points to a deleted user. If it is empty, repeat the bootstrap
with a new confirmed admin. If it still holds the stale row (the function refuses), the database owner removes that one row in SQL under the
usual change control (backup first, second person present) and then runs the bootstrap. Do not insert rows from the application, do not
re-enable e-mail based rules, do not edit `is_platform_owner()`. Nothing in 0133, the tooling or this runbook runs the bootstrap.

## 10. Demo account (0079 / 0133)

- **Disabled by default.** 0079 seeded a demo admin login with a known password in every database that ran it. 0133 replaces its password with a
  random one and bans it (`banned_until = 2999-01-01`; never `infinity`, which makes Supabase Auth fail to list users). `post-apply-verify.sql` row "demo account disabled (banned) or absent" proves it.
- **Never enable it on production.** The account is a workspace admin and its credentials are shared by every visitor. Anyone can sign in, change
  its password, fill its workspace with data or use it to probe the system. It must live only in a separate demo or staging project that holds no
  real customer data. The demo user can never manage accounts (server functions refuse it) and is not a platform owner, but that does not make
  it safe next to real data.
- **Enable (demo / staging database only, service-role connection, nothing is run by this repository):**
  `select public.demo_account_set_enabled(true, '<a password of at least 12 characters you choose>');`
- **Reset the password** (for example daily, because a visitor can change it): run the same call again with a new password. Optionally re-run the
  demo seed reset (`pos_reset_demo_workspace()`, service-role only, 0097) to restore the sample data.
- **Disable again:** `select public.demo_account_set_enabled(false);`
- **Client demo button** is built only when these build variables are set (names only): `VITE_DEMO_ENABLED` (must be `true`), `VITE_DEMO_EMAIL`,
  `VITE_DEMO_PASSWORD`. Without all three there is no button and no credential in the bundle. Never set them for a production build, and remember a
  `VITE_` value is visible to every visitor of that build, which is exactly why the demo database must be separate.
- **No credentials in source control.** The password is chosen by the operator and lives only in the demo project's build settings. Old migration
  files still contain the historical seed text because applied migrations are never edited; 0133 is what makes that text harmless.
- Demo data stays inside the demo workspace (id `11111111-1111-4111-8111-111111111111`); every table is keyed by workspace and RLS applies as for any tenant.

## 11. Fresh-install schema (`self-hosting/complete_schema.sql`)

It is **generated**, not edited: `npx tsx tools/migrations/build-fresh-install.ts --write`. Recipe: header, every file of the frozen
`supabase/migrations` baseline in name order, then every `drizzle/migrations` file in journal order through the newest (verbatim, in one
transaction), plus two documented hand-written blocks kept in `self-hosting/snapshot-extras/` (differences that exist in the live database but
in no migration file; one after 0062, one after 0120). The generator was proven faithful first: `--through 0120 --check` reproduces the previous
committed snapshot byte for byte. `--check` (and a test in `migration-chain.test.ts`) fails whenever the committed file differs from what the
sources produce, so after adding a migration run `--write` in the same change.

Fresh-install state after loading it: the demo login is seeded by 0079 and then disabled by 0133 in the same run, `platform_owners` is empty
and no e-mail address has any privilege, so the first owner is created with the bootstrap in section 9. The file contains **all** migrations through
0137, so apply nothing from `drizzle/migrations` on top of it. Loading it writes no `drizzle.__drizzle_migrations` row: before running
`drizzle-kit migrate` for a later migration, decide how the ledger of that database is established (section 6, point 3); do not write ledger
rows by hand. The snapshot has not been executed against any database by this repository (it needs a real Supabase project); run it on an
empty staging project first and then `post-apply-verify.sql -v through=0133 ...`, which needs the ledger values to match, so for a snapshot
install expect only the ledger rows to differ and every definition / platform_owners / demo row to pass.

## 12. A database that was built by hand (no Drizzle ledger) - the real production case, and the staging rehearsal

**Verified facts (read-only queries run in the Supabase SQL editor on production):** there is no Drizzle ledger and no `supabase_migrations` history;
every table / function that migrations 0062-0120 create exists, with 61 public tables (a rebuild through 0120 gives about 61) and the 0121 behaviour is not
present. Conclusion: production stands at 0120 and has never had a ledger. 0121-0133 (13 migrations) are still to be applied, plus 0134 added later (14 in all). Nothing has been applied.

**Order for any such database (staging first, production only after staging sign-off):**
1. Prove the state: `post-apply-verify.sql` needs the ledger table to exist, so first create it EMPTY
   (`CREATE SCHEMA IF NOT EXISTS drizzle; CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint);`),
   then run it with `-v through=0120 -v expected_count=121 -v expected_when=1797883721225`: only the two ledger rows may fail; every definition row must pass.
2. Create the ledger once: `npx tsx tools/migrations/seed-ledger-baseline.ts --through 0120 > ledger-0120.sql`, read it, run it (it is one transaction,
   refuses to run if the ledger has any row, and checks the row count and the newest stamp itself). Rows = journal `when`; hash = manifest sha256.
3. Re-run `post-apply-verify.sql -v through=0120 -v expected_count=121 -v expected_when=1797883721225`: everything passes, including the ledger rows.
4. Apply 0121-0134 as ONE batch with `drizzle-kit migrate` (Drizzle sees the ledger at 0120 and runs only the newer ones), then
   `post-apply-verify.sql -v through=0134 -v expected_count=135 -v expected_when=1798020000000`.

**Rehearsal done on staging (HB POS STAGING), evidence:** the 0120 snapshot loaded in 18 s to 61 public tables and 169 functions (identical to production's 61 / 169);
empty ledger + verify through 0120 (only the 2 ledger rows failed) -> seed 121 rows -> verify OK (8 checks) -> `drizzle-kit migrate` applied 0121-0133 in one batch
-> `post-apply-verify.sql` through 0133: ALL CHECKS OK (89 checks), ledger 134 rows, newest 1798010000000, demo account banned, platform_owners empty.

**Staging rehearsal that mirrors production:** build the older snapshot WITHOUT touching the committed file:
`npx tsx tools/migrations/build-fresh-install.ts --through 0120 --out <scratch-file>` (`--write` together with `--through` is refused), load it into the
empty staging project, then follow steps 1-4 above. Staging then travels the same road production will.

Not done by any tool here: connecting, loading, seeding or applying. Each of those is run by a person, on the named database, after the checks above.

## 13. 0134 and the second rehearsal (2026-12-30)

The staging rehearsal in section 12 ended at 0133. **0134 has not been applied to the staging project yet; do that before production.**

A throw-away local PostgreSQL 16 database (stubbed Supabase `auth` / `storage`, `pgcrypto` in the `extensions` schema, invented data) was built
through 0120, given an empty ledger, seeded with 121 rows, and migrated 0121-0134 in one batch: ALL CHECKS OK (91 checks). Restoring a `pg_dump`
taken before the batch brought back the same row counts in every table and the 0120 functions. Two faults in 0133 were found this way and are
repaired by 0134: `demo_account_set_enabled` could not find `crypt()` on Supabase, and the daily demo reset wrote the known password back.
**Changing the demo password by hand is therefore not enough before 0134; ban the account.**

App and database must change together. The app from before this work, on a database with 0121-0134, cannot save custom (non-product) lines and
cannot cancel a bill with the manager PIN (`pos_cancel_sale_pin` is revoked). Rolling back only the app after the batch leaves those two faults.

## 14. 0135 Google Drive backups

0135 only adds new objects and does not depend on 0121-0134, so it may be run on its own in the Supabase SQL editor before the 0121-0134 batch.
Running it again is harmless, so the later batch (which then runs 0121-0135: `-v through=0135 -v expected_count=136 -v expected_when=1798030000000`)
can include it. Until it is applied the app shows "Google Drive backup is not switched on yet" and the timer does nothing.

Server secrets: `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` (a Google "Web application" OAuth client with the redirect address
`https://www.hbpos.click/api/public/google-drive/callback`, the Drive API switched on, and the app published: in Google's Testing mode a
connection ends after 7 days). `COURIER_CREDENTIALS_KEY` encrypts the saved connections; if it is replaced without keeping the old one as
`COURIER_CREDENTIALS_KEY_PREVIOUS`, every shop has to connect its Drive again.

## 15. 0136 Edited bills keep their date

0136 only adds the function `pos_keep_edit_date` and may be run on its own, also more than once. Until it is applied the app works as before: an
edited invoice or purchase is dated on the day of the edit. Accounting journals are not moved: the correction stays on the day of the edit.

## 16. 0137 Courier CRM

0137 only adds: columns on `pos_shipments` and `pos_confirmflow_pushes`, the table `pos_courier_settlements`, three functions, one trigger, and two
more couriers in the `pos_courier_accounts` list. It may be run on its own, also more than once. **Apply it before the app version that contains
Shipments > Courier CRM goes live**: that version writes the new columns when it books or tracks a parcel. The app from before keeps working on a
database that already has 0137.
