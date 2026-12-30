# PIN guard – concurrency test on STAGING (real PostgreSQL connections)

The unit tests run on PGlite, which has **one** connection, so they cannot prove that simultaneous requests cannot slip past the
limit. This procedure does, against a **staging** database only. Never run it against production.

## 0. Before you start
- Staging database = a copy/branch of the schema with migrations **0122 → 0123 → 0124 → 0125 → 0126** applied (in that order).
  Run `tools/sql/pos-c2-preflight.sql` first; every row must say `ok = true`.
- A staging business with: a manager PIN set, and 3+ active members (7+ for the business cool-down test), one of them an admin.
  Optional: a manufacturing PIN (S7) and a firm with a PIN owned by one user (S8).
- The connecting role must be able to `SET ROLE authenticated` (Supabase: the `postgres` role) and write `pos_pin_guard`.
- Nothing in this test changes business data. It writes guard rows and `pin_failed` audit rows for the test business only.
  Guard rows are deleted before and after. Audit rows stay (they are the evidence); remove them on staging if you like:
  `delete from audit_log where workspace_id = '<ws>' and action like '%pin_%' and created_at > '<test start>';`

## 1. Run
```
export STAGING_DATABASE_URL='postgres://…staging…'
export PIN_TEST_CONFIRM_STAGING=yes
export PIN_TEST_PRODUCTION_HOST='<production db host>'      # optional safety net
export PIN_TEST_WORKSPACE='<business uuid>'
export PIN_TEST_USERS='<uuid1>,<uuid2>,<uuid3>[,…up to 7+]'
export PIN_TEST_ADMIN='<admin uuid of that business>'
export PIN_TEST_CORRECT_PIN='<the staging manager PIN>'
# optional
export PIN_TEST_FIRM_ID='<firm uuid with a PIN>' PIN_TEST_FIRM_OWNER='<its owner uuid>'
node tools/staging/pin-concurrency-test.mjs
```
The script prints the target host (no password) and exits non-zero if any check fails. It never prints a PIN.

## 2. What each scenario proves
| # | Scenario | Pass means |
|---|----------|------------|
| S1 | one user, 40 simultaneous wrong PINs on 40 connections | counter = **6** (not 40), user locked, exactly 6 `pin_failed` rows |
| S2 | correct PIN during the lock | refused, reported as locked with a retry time |
| S3 | lock expires (script moves `locked_until` into the past) | correct PIN works and resets the counter |
| S4 | 3 users × 15 simultaneous wrong PINs | each counter = 6, business counter = 18, no cool-down; a fourth user is unaffected |
| S5 | 7+ users together (≥ 40 wrong in 15 min) | business cool-down appears, even an innocent user is paused, admin `pos_pin_clear_lockout(null)` lifts it |
| S6 | admin clears one user | that user can verify again |
| S7 | manufacturing PIN, 30 simultaneous wrong PINs | `pos_secret_guard` counter = 6 |
| S8 | firm PIN, 30 simultaneous wrong PINs | counter = 6 and the user was **not** moved to the firm |

## 3. Manual checks to add (5 minutes, browser)
1. Two browser tabs signed in as different cashiers; type wrong PINs alternately: each user locks on their own 6th wrong PIN; the manager can still unlock.
2. Edit an invoice with a wrong PIN: the old invoice must still be there (not cancelled), the error says "Incorrect manager PIN".
3. Queue a bill offline that needs a PIN, close the tab, reopen online: the bill shows an error with the Approve box; a wrong PIN there counts, the right one syncs it.
4. Cancel a bill with a wrong PIN 6 times: the 7th attempt (even correct) says the PIN is locked; wait / clear and it works.

## 4. If something fails
- Counter above 6 in S1/S4/S7/S8 → the advisory lock is not serialising. Stop; do not promote 0125/0126. Check the connection pooler mode
  (transaction-level advisory locks work with PgBouncer **transaction** mode, session-level ones do not; this code uses `pg_advisory_xact_lock`).
- S5 never triggers with 7+ users → check the business row (`user_id = 00000000-0000-0000-0000-000000000000`) and the 15-minute window.
- Roll-back of the guard itself: the functions can be restored from 0020/0039/0073/0023/0114 (originals are kept as `*_unchecked` where they were renamed).
