# Shipments upgrade — Phase A findings and plan

## What exists today (inspected)

- **Ownership model:** every firm is a workspace. A user's firm comes from their profile; roles are admin (owner) or staff with POS permissions (`view_pos`, `create_sale`, …). No separate "organizations" table is needed. Shipments will reuse this same model.
- **Shipments page:** one simple list with status chips, a text search, 300-row limit, inline status menu and history. No pagination, sorting, date/courier/payment filters, bulk actions or detail drawer.
- **Invoice link:** POS Invoices already opens a "Book courier" window that prefills from the invoice. The shipment stores the invoice number and id, but there is no hard database link and nothing stops the same invoice being booked twice.
- **Couriers:** fixed built-in adapters for PostEx, Trax, Leopards, Manual and ConfirmFlow (webhook + customer confirm link). Requests run on the server with a 20-second timeout.
- **Security gaps found:**
  1. Courier API secrets are stored as readable plain text. The owner can read them directly from the database, even though screens mask them.
  2. Shipment writes go through a privileged server client. Firm checks are done in code, not enforced by the database.
  3. No duplicate-booking protection (no idempotency key or unique invoice→shipment rule).
  4. Webhook events are not de-duplicated.
  5. History is a capped list inside the shipment row. There is no separate tracking-event or audit table.
  6. Bulk work has no background job or retry tracking.

## Phases (each one ends with a build, tests and a report)

**Phase B — Data model and invoice workflow**
- Add shipment tracking events, shipment action results, idempotency keys, webhook de-duplication and job/retry tables, all scoped to the firm with database security.
- Add a proper invoice→shipment link and a duplicate guard: one active shipment per invoice unless "additional parcel" is chosen explicitly.
- Add "Create Shipment" to the invoice actions with a prefill, editable shipment-only fields, a booking preview and a manual order option inside Shipments.
- Upgrade the Shipments dashboard: summary cards, search (invoice, customer, phone, tracking, consignment), filters (courier, booking, delivery, date, payment), pagination, sorting, column visibility, row selection and a detail drawer with full history. It will work on both phone and desktop.

**Phase C — Courier settings and secure secrets**
- Move secrets into encrypted server-only storage. Screens only ever see masked values, and every credential change is audited.
- Keep the built-in adapters and add a "Custom courier" configuration: HTTPS base URL, endpoints, methods, auth type, field/response mappings, sandbox/production, enable/disable and Test connection.
- Outbound protection: HTTPS only, block private, loopback, link-local and metadata addresses, check redirects, and never run pasted code.
- Add a capability registry so unsupported actions (rates, labels, cancel) appear disabled.

**Phase D — Actions and bulk**
- Book, track, refresh, labels and cancel through one shared interface, with timeouts, backoff and rate limits.
- Uncertain bookings are marked "needs check" and never retried silently.
- Bulk book, refresh, labels (combined print), cancel and export, with success/fail/retry shown per shipment.
- Scheduled status refresh, and webhooks with signature checks and de-duplication.

**Phase E — Tests**
- Firm isolation and permissions, duplicate-booking prevention, failed API calls, webhook verification, retries, partial bulk failures, and checks that invoices never change.

## Rules kept throughout
- No new POS, inventory or order system. Existing invoices, customers and products are reused.
- No made-up courier endpoints or fake "successful" bookings. Real booking only starts once real courier documents and credentials are provided.
- Changes are additive only. Existing shipments and ConfirmFlow keep working.

## Technical notes
- The tenant key is `workspace_id = current_workspace()`. Permission checks use `pos_can()` / `pos_is_admin()`; new RLS policies reuse these helpers.
- New tables: `pos_shipment_events`, `pos_shipment_jobs`, `pos_shipment_job_items`, `pos_courier_secrets` (service-role only, encrypted with a server secret), plus `idempotency_key` and `external_ref` columns on `pos_shipments` and a partial unique index on `(workspace_id, sale_id)` where the shipment is active and not marked as an additional parcel.
- `pos_courier_events` gets a unique `(source, dedupe_key)`.
