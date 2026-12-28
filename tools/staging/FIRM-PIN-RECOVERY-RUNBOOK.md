# Firm PIN recovery for owners who cannot re-authenticate in the app

Self-service recovery (migration 0127) needs a fresh **password** (+ authenticator code if MFA is on).
A **Google-only** owner has no password, and an ordinary signed-in session is never accepted as proof, so they use this procedure.

## Why Google re-authentication is not used
- Google sign-in goes through the Lovable Cloud auth broker. Whether it forwards `prompt=login` / `max_age=0` (forcing Google to ask again) is not documented in the package we ship; without that, the flow can finish silently for anyone using the owner's unlocked browser, which is exactly the stolen-session case we defend against.
- The tokens come back to the browser. The server cannot tell "owner just re-authenticated" from "existing session refreshed" except by claims (`iat`/`amr`) that the broker does not guarantee.
- Letting the owner "add a password" from the live session would also defeat the check: a thief with the session could set one. So the app does not offer it.

## Procedure (operator)
1. The owner contacts support from the **business's registered phone/email**, not from inside the app session.
2. Verify identity outside the app: call back on the registered business phone, confirm owner name, business name and two recent facts only the owner knows (last invoice number, last stock purchase). Optional: owner signs a short message from the registered Google email.
3. Record the verification reference (`ticket_ref`). A second team member approves.
4. Run `tools/sql/firm-pin-operator-recovery.sql` for that firm (it clears the PIN, lifts the lock, voids tickets, writes the `firm_pin_operator_reset` audit row). The operator never sets or learns a PIN.
5. Tell the owner to open Settings → Firm PIN and set a new PIN immediately; the firm is unlocked until they do.
6. Review the audit log entry the next day.

## Recommended hardening (needs dashboard access - not changed here)
- Enable Supabase **Secure password change** and, for owners, enrol an authenticator (MFA). Otherwise a thief holding a live session could set a password and then pass the password check.
- Prefer owners adding a password + MFA while they still know their Firm PIN.
