# src/lib rules

- Courier shipments: the DB enforces firm consistency, one open shipment per invoice unless additional_parcel, idempotency keys and webhook dedupe_key; activity goes to pos_shipment_events; pure filter/duplicate/COD rules live in shipment-rules.ts so they stay testable.
- Courier secrets are AES-256-GCM envelopes in server-only pos_courier_secrets (key from the COURIER_CREDENTIALS_KEY server secret, AAD = firm+account, optional _PREVIOUS key for rotation) handled by courier-vault.ts; browsers only ever receive field names, so keys cannot leak through the UI or client queries.
- Courier accounts, secrets and webhook payloads have no anon/authenticated grants (shipments/events are SELECT-only under RLS); a DB trigger + CHECK flag any secret-named field in pos_courier_accounts.credentials as needs_migration, so plaintext can never sit there unnoticed even from older deployed code.
- All courier HTTP goes through safe-fetch.server.ts (HTTPS only, public-IP DNS check, same-host redirects, size/time limits, redaction) to block SSRF; adapters in courier-adapters.server.ts declare capabilities and throw UnsupportedOperation instead of simulating results.
- API documents (OpenAPI/Swagger JSON or YAML) are parsed as data only: YAML uses the JSON schema with alias/depth limits, so imports can never execute code or exhaust memory.
- ConfirmFlow posts to /api/public/confirmflow/$token (optional HMAC) and customers confirm at /confirm/$token.
