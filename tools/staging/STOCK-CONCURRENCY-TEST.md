# H1 staging procedure (migrations 0122-0130)

Nothing here runs automatically. Use a **staging** database and a **disposable workspace** only.

## 1. Apply, in this order (proved from the SQL; see the audit)
0122 -> 0123 -> 0124 -> 0125 -> 0126 -> 0127 -> 0128 -> 0129 -> 0130

- Apply each file once, through the migration runner. Never re-run an older file after a newer one (0125, 0127, 0129 each re-create a function that a later file wraps; 0129 now refuses to run after 0130, the others do not).
- 0129 only needs 0116, so it can be applied alone (for the `unit` fix). 0130 needs 0128 **and** 0129.

## 2. Verify the result (read-only)
Run `tools/staging/h1-post-apply-verify.sql` in the staging SQL editor. Every row must be `ok = true`. If one is false, stop: do not run the concurrency test.

## 3. Prepare the disposable workspace (once)
- A separate business/login whose profile workspace is the one under test (a fresh sign-up is fine). It must have **no real data**.
- One store named `H1-DISPOSABLE ...` (the default store may be renamed).
- Four POS products named `H1-DISPOSABLE ...` with **sale price 0**: two sellable items (P1, P2) and two batch products (OUT_A, OUT_B).
- Open POS settings once and save, so a settings row exists.
- A test user that is an admin/owner of that workspace (so rate/discount rules never get in the way).

## 4. Run
```
# 4a. preflight only - reads, writes nothing
STAGING_DATABASE_URL=...  STOCK_TEST_STAGING_HOST=<staging host text>  STOCK_TEST_CONFIRM_STAGING=yes \
STOCK_TEST_WORKSPACE=<ws>  STOCK_TEST_DISPOSABLE=<same ws>  STOCK_TEST_USER=<user>  STOCK_TEST_STORE=<store> \
STOCK_TEST_PRODUCT=<P1> STOCK_TEST_PRODUCT2=<P2> STOCK_TEST_OUT_A=<A> STOCK_TEST_OUT_B=<B> \
node tools/staging/stock-concurrency-test.mjs

# 4b. the same command with STOCK_TEST_RUN=yes
```
Pass = `ALL PASS`, exit code 0. A restore failure counts as a failure.

What the script restores: the negative-stock setting, the two recipes, the four products' stock and cost, their store stock. What it leaves (inside the disposable workspace only): the test bills, payments, stock movements, audit rows, document numbers and price history. They cannot be removed safely (audit rows are append-only by design and the save functions write to more tables than can be listed with certainty), which is why the script refuses any other workspace. A second run is allowed only while every bill in the workspace carries the test note; otherwise the preflight refuses.

## 5. Coverage

| Scenario | Script |
|---|---|
| Sale vs sale (limited stock, last unit) | S1, S2 |
| Opposite product order | S3 |
| Manufacturing vs manufacturing | S4 |
| Manufacturing vs sale | S5 |
| Invoice edit vs sales | S6 |
| Duplicate `client_ref` replay | S7 |
| Refused offline bill, then successful retry | S8 |
| Cancel vs edit of the same invoice | S9 |
| Cancel vs linked return | S10 |
| Transfer vs sale, purchase vs sale, purchase cancel vs sale, bulk update vs sale | **manual, section 6** (known gap; not fixed by H1) |

## 6. Manual: the known lock-order gap (expected to be able to deadlock)
These code paths lock in their own order, so a deadlock is possible (PostgreSQL aborts one side with `deadlock detected`; data stays correct; the app shows "Another bill or batch is using the same items... Try again."). The test only measures how it behaves; a deadlock here is **not** an H1 failure.

1. Deterministic proof of the order conflict (two SQL sessions, staging, disposable workspace, P1 id < P2 id):
   - Session A: `BEGIN; SELECT 1 FROM products WHERE id = '<P2>' FOR UPDATE;`
   - Session B (as the test user, same claims setup as the script): call `pos_save_sale` with a bill of P1 and P2. It locks P1, then waits for P2.
   - Session A: `SELECT 1 FROM products WHERE id = '<P1>' FOR UPDATE;` -> within about a second one session gets `deadlock detected`. Then `ROLLBACK`.
   This is what a purchase that lists P2 before P1 does against a sale.
2. Realistic load: in a copy of the script, replace the second half of S3 with 20 calls of the real RPC (`pos_save_purchase` with P2,P1 lines, `pos_cancel_purchase`, `pos_fulfil_transfer_order`, `pos_bulk_update_products`) racing 20 sales of P1,P2. Record the count of `deadlock detected` errors and confirm stock stays correct and no bill is half-saved.
3. Transfer vs sale in particular: the transfer locks the store-stock row first and then the product; a sale locks the product first and then the store-stock row. Run a transfer and a sale of the same product from the same store in parallel, 20 times.
