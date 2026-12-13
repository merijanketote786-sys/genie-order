<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep POS product search and staged field editing in the invoice table's entry row, aligned to the invoice columns; this makes keyboard entry and the bill a single continuous workflow.
- Billing tabs retain mounted drafts, rove keyboard focus and keep New bill outside horizontal scrolling so it stays reachable.
- Save bill-free sales returns through a dedicated permission-checked atomic database function; this keeps linked returns' invoice quantity limits intact while posting stock, refund, and accounting records together.

- POS stock is per store in pos_store_stock (products.stock = total). The browser sends the selected store as x-pos-store; pos_request_store honours it only if pos_store_allowed (pos_member_roles.store_ids, NULL = all, admins all), else the user's default store, so per-user store access is enforced in the database for every stock move. “All stores” is a read-only combined view; stock-moving actions need one concrete store.
- Billing entry strips use the shared `entry-bar` / `entry-add` utilities in src/styles.css instead of per-screen background classes; this keeps the most-used row on every POS billing screen visually identical and clearly the primary control.
- Hand-made centered overlays carry `app-popup` (dvh height, safe-area padding, scrolling panel) and grid children get min-width 0 globally; keep `@supports not (translate / dvh / color-mix)` fallbacks at the end of src/styles.css. Phones (iPhone toolbars, old Android) otherwise cut popups and pages off-screen.
- Invoice typography overrides live in POS printing config and are applied in the shared HTML print renderer; this keeps preview, print, and PDF consistent without changing historical transaction data.
- Custom invoice charges are opt-in per field, stored in each sale payload, and included in the saved grand total; this preserves reprints and all downstream balances/accounting.
- Manufacturing runs through the atomic pos_manufacture database function (per-store stock check, raw-material out + finished-goods in, unit cost set as purchase price); this keeps stock moves attributable and consistent.
- Render the shared POS navigation in AppShell's dedicated POS sidebar rather than per-page strips; this keeps every POS screen's links consistent across desktop and mobile.
- Render Parties transaction actions through the shared portal dropdown and use compact transaction rows on phones; this prevents clipping inside scroll areas while keeping ledger amounts readable.
- Keep historical sales and purchase party IDs in their existing records, and present same-phone contacts together in POS; this preserves transaction links and balances without destructive data migration.
- POS party selectors request only POS-scoped customers so unrelated contacts cannot be selected.
- POS units/categories use pos_units / pos_categories under RLS (edit_stock/admin); sub-unit factor = sub units per main unit.
- Other POS screens open as EmbeddedShell popups (side-work), not iframes; keeps auth and bills mounted.
- Handle rotation with shared AppShell/dialog safe-area and short-landscape CSS rather than orientation listeners or remounts, so in-progress entries survive viewport changes.

- Fixed assets use a POS-only register with workspace-scoped RLS, edit_stock writes, subscription guards and UUID upserts; register changes do not post inventory, payments or accounting journals.
- POS D-O conversion and customer-output filtering live in the shared print helper and apply to preview, print, PDF and sharing; source invoices and global customer print settings remain unchanged.
- POS saves use pos_save_doc_v3: estimate edits update in place; conversion derives the invoice number in the DB; invoice/return edits cancel the old row ("(old N)", shipments relinked) and re-save under the same number so stock/payments/journals net; other writes go to pos_save_sale. pos_delete_doc_v2 checks POS sales permission and writes audit directly.
- POS invoice saves/cancellations write only POS tables, never Workspace mirrors; historical invoice_id links are reference-only.
- POS party details are edited by existing customer/supplier IDs through the invoker-rights atomic pos_edit_party_details function; combined parties update both records together without changing historical links or balances.
- POS purchase orders are purchases rows with doc_type order: saving posts no stock/payment/accounting; pos_convert_purchase_order atomically creates the linked purchase and marks it converted; only open orders can be cancelled.
- Purchase reports use only purchase/return docs; purchase saves and order conversion enforce store/credit-party guards (conversion server-side, atomically), so orders never affect balances or bypass read-only store mode.
- Expenses have an optional store_id (same-workspace trigger); moving an expense between stores only changes store_id + audit, never journals.
- Multi-firm: each firm is its own workspace (pos_firms); pos_switch_firm switches the owner, enforces the bcrypt firm PIN server-side, then the app clears device cache and reloads. Subscriptions resolve via firm_root; staff stay in their firm.
- Stock transfers (store or sister-firm) move only via pos_transfer_orders: the receiver raises an order (no stock moves); the sender passes its reference to pos_fulfil_transfer_order, which atomically checks per-store stock and store access, caps qty at the order and matches cross-firm items by normalized_name. Direct transfer RPCs are revoked from app users; incoming orders are listed without their reference.
- ModuleAccessGate opens from recent saved access, re-checks once per app open, then realtime + slow polling; shell avoids per-page network calls, offline warm-up waits for idle; keeps pages fast yet revocations redirect.
- Use the database's is_platform_owner check for owner UI and server permissions, requiring authenticated identity plus the protected admin role; shared checks prevent staff privilege exemptions and inconsistent admin menus.
- POS Guide matches free-text questions to a local curated FAQ catalog, filtering disabled-module topics before matching; it never calls AI or fabricates missing answers. POS Admin links reuse the existing panel authorization and preserve POS shell context through a validated search parameter.
- Detailed POS reports use a shared catalog and pure calculation engine behind a workspace-scoped, paginated, permission-checked server function; saved transaction costs and explicit limitations prevent historical margins or missing traceability from being fabricated.
- The Workspace module and its data are permanently removed; every page is POS (routeModule returns pos except shared /admin), / redirects to /pos-dashboard, and all future changes stay POS-only — no Workspace entry point, feature or data may be reintroduced.
- Scale barcodes use an opt-in firm profile and shared decoder with check-digit/unit validation; never guess regional layouts.
- New lines prefer product tax including zero; payloads retain inclusive mode. Shared saved-invoice adapters use persisted totals/tax, never double-deduct item discounts. Bill discounts stay post-tax; per-line two-decimal rounding matches database writes, not display precision.
- Courier booking/shipments are written only via admin-checked courier.functions.ts and never touch stock or accounting; detailed courier security rules live in src/lib/AGENTS.md.
- Subdirectories have their own AGENTS.md (e.g. src/lib); read it before changing files there.
- Product item code (sku) and barcode are one value, mirrored by the products_sync_codes trigger (item code wins conflicts) and setWithCodes in forms, so scans, searches and labels agree.
- Bill and estimate saves copy the typed customer name/city/address/courier/goods adda onto the customer record via pos_apply_bill_customer (non-empty values only), so the next bill for that phone fills them automatically.
- Print/PDF product barcode is a per-page setting (printing.barcode, barcodePageOf).
- Low stock: only isLowStock (src/lib/low-stock.ts) so all screens agree.
- Manual serial numbers: pos_doc_counters via pos_doc_number in save functions (auto fallback); admin sets via pos_set_doc_counter.
- Plan features: optional POS areas are switched off per business in workspace_subscriptions.features_off (list of OFF keys, resolved via firm_root, written only by platform-owner sub_set_features); the pure src/lib/plan-features.ts catalog drives menu, dashboard and the ModuleAccessGate redirect, so new features default on and one list hides every entry point. It is menu/page hiding, not a database write block.
