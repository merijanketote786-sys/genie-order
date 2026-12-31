# H4: older offline entries with no known owner (legacy outbox)

Before H4 the offline outbox stored every pending entry in one list with no owner. Those entries cannot be tied to a person or firm, so
H4 never sends them and never assigns them to whoever is signed in.

## What the app does
- On the first start after the update the old list (IndexedDB key `pos-outbox-v1`, default store) is **copied** into quarantine
  (database `hbpos-outbox`, keys `leg:<id>`). The old list is **never deleted**; the only edit ever made to it is removing PIN / token fields,
  and only after every copy has been read back and compared. The copy is repeated on every start, so an interrupted upgrade loses nothing
  and never duplicates (the copy keys are deterministic). If an old browser tab saves into the old list later, the next start picks it up too.
- The offline panel shows only a **count** of these entries (no names, phones or totals) and an **Export older entries...** button.
- Export asks for confirmation, then downloads one JSON file with the entries exactly as saved (minus PIN/token fields). It reads only:
  nothing is sent, changed or deleted.

## Recovering the bills (manual, by the shop owner)
1. On the device that holds them, the **owner** exports the older entries and keeps the file private (it holds customer names, phone numbers and bills).
2. For each bill in the file, the owner checks in POS (Invoices) whether it already exists (offline bill numbers look like `D7-0001`; the old entry's `number` and `createdAt` identify it).
3. Bills that are missing are re-entered by the owner in the correct firm, normally. This is deliberate: the data in the file is not trusted to
   post itself, and re-entering is checked by the normal C2 / H1 rules (prices, stock, PINs).
4. If an entry carries a `clientRef`, an administrator may instead ask the developer to replay it **server-side in the right firm**
   (the database ignores a `clientRef` that already exists, so a bill that was in fact already saved is not duplicated). This is not available in the app.

## Limitations (by design in this phase)
- No in-app "claim" or "replay" for these entries.
- Anyone signed in on the device can press Export (after the confirmation); the app cannot tell which person owned an untagged entry. Keep devices under the owner's control.
- Old entries stay in quarantine until an operator removes them from the browser storage after a successful export. Clearing site data on the device
  deletes them for good, so export first.
- Entries made by this build or later are never affected: they carry their owner and are sent automatically when that user and firm are active.
