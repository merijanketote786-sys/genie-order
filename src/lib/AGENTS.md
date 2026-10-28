# src/lib rules

- Courier shipments: the DB enforces firm consistency, one open shipment per invoice unless additional_parcel, idempotency keys and webhook dedupe_key; activity goes to pos_shipment_events; pure filter/duplicate/COD rules live in shipment-rules.ts so they stay testable.
- Courier secrets are AES-256-GCM envelopes in server-only pos_courier_secrets (key from the COURIER_CREDENTIALS_KEY server secret, AAD = firm+account, optional _PREVIOUS key for rotation) handled by courier-vault.ts; browsers only ever receive field names, so keys cannot leak through the UI or client queries.
- All courier HTTP goes through safe-fetch.server.ts (HTTPS only, public-IP DNS check, same-host redirects, size/time limits, redaction) to block SSRF; adapters in courier-adapters.server.ts declare capabilities and throw UnsupportedOperation instead of simulating results.
- ConfirmFlow posts to /api/public/confirmflow/$token (optional HMAC) and customers confirm at /confirm/$token.
