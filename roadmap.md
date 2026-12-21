# Roadmap

- [x] Keep bill, estimate, purchase and purchase-order items directly under entry in insertion order; anchored suggestions no longer push rows or scroll the page. Eight signed-in desktop/440px checks passed with three real items per draft; no documents saved. Popups and Demand Order reuse the same pages (code checked).

- [x] Keep Payment In/Out Save reachable above the mobile keyboard with separately scrolling fields. Dashboard/Billing click and Enter reached submission with writes blocked; Payment Out, Parties popup, invoice collection and desktop checked. Optional-reference tests passed; real-phone keyboard not tested; no live payment posted.

- [x] Every listed POS feature has a saved independent On/Off switch; group presets and search-safe group changes preserved. 15 tests passed including 213-key database save/read-back and owner rejection; signed-in desktop/mobile controls verified with simulated writes, leaving live plans unchanged. Individual switches store configuration; full inline feature enforcement is not implemented.

- [x] Expand Super Admin feature list: 213 core and optional-group details with search, existing group controls preserved; 10 tests passed and signed-in desktop/mobile list/search verified without changing live subscriptions.

- [x] Inventory Demand Order: selected-store Out / Low / All shortage lists, explicit quantities, guarded existing purchase-order form, conversion stock refresh; 16 tests passed and signed-in desktop/mobile selection-to-form verified without posting live purchases.

- [x] Correct billing credit tax: automatic remaining amount, device-saved percentage and on/off switch, payload settings/payment restoration and shared printed charge. 11 tests passed; signed-in real-item calculation, held-bill save/read-back/close, settings reload and phone layout verified without posting stock or payments.

- [x] Party product activity: ranked purchases from / sales to the selected party, saved quantities and amounts, date filters, return adjustment, and mobile checks.

- [x] Remove every visible Workspace element (admin panel Records tab, Workspace access buttons/tick box, old order defaults, page titles, help answers, login text); old /labels opens POS Labels.
- [x] Speed: faster access check, delayed background offline downloads, no per-page sign-in calls, lazy menu popups, lighter login pictures, faster accounting reads.

- [x] Test POS billing on mobile/desktop: labeled mobile entry fields, larger clear/edit/close targets, keyboard-accessible pencil and bill tabs, persistent visible New bill button, narrow-phone action layout; authenticated browser checks and 19 calculation tests passed (no saved transaction created).

- [x] Mobile login header: subscription plan pills + Plans button visible on phones (plans must exist to show; list currently empty).
- [x] Login footer renamed from "© HB Chemicals Pakistan" to "© HB POS".
- [x] Monitoring: AI chat/invoice "Forbidden" errors — dead Workspace-era AI routes already removed; deleted unused src/lib/ai-gateway.server.ts, src/components/lightweight-chat.tsx, src/components/ai-elements/, and the unused `ai` / `@ai-sdk/*` packages.
- [x] Monitoring: SSR 500s (superCtor TypeError) — xlsx server helpers now use the Worker-safe `xlsx/dist/xlsx.core.min.js` bundle; imports were already lazy.
- [ ] User: add real subscription plans in Super Admin → Plans tab (no prices may be invented; header shows them once added).

## Shipments upgrade (phased)
- [x] Separate PostEx shipping view and settings; live connection, service types, delivery cities and pickup/return/store address lookup; booking weight/service/return code, tracking error handling and official airway bill downloads. Authenticated live lookup verified (904 delivery cities); no parcel or payment posted. Automatic CPR excluded; additional merchant APIs (address creation, shipper advice, portal-order import) not included.
- [x] Phase A: inspection + plan.
- [x] Phase B: invoice link, duplicate/idempotency guards, activity history, job tables, webhook dedupe; Create Shipment with preview; manual orders; dashboard with filters, sorting, paging, columns, selection, export, detail drawer.
- [x] Phase C: encrypted courier secrets (existing PostEx key migrated and verified), custom courier configuration + OpenAPI import, outbound URL protection, adapter interface and capability registry.
- [x] Phase C hardening: browser access removed from courier tables, database plaintext guard, admin key security check, YAML OpenAPI import, extra security tests.
- [ ] Phase D: bulk book/track/labels/cancel with per-item results, scheduled refresh, uncertain-booking handling.
- [ ] Phase E: remaining tests (failed API calls, retries, webhook signatures, partial bulk failures).

## Items, barcode scanning & stock transfer
- [x] Items list: show item code, barcode, sale, purchase, wholesale price and min wholesale qty per item.
- [x] Barcode scan buttons: Inventory search, New item, item edit, Items list, Purchases/purchase return entry.
- [x] Stock transfer button in POS side menu and dashboard Quick actions.
- [x] Barcode scan button in Stock transfer.

## Support & access
- [x] WhatsApp support button (+923034323640) in POS side menu, login page and login Plans popup.
- [x] Audit: no super-admin-only access (Super Admin panel, plans, subscriptions, all-firm data) visible to newly registered admins or staff.
- [x] Remove the Vyapar sync system (page, uploads, auto-sync, API link, settings) while keeping all data.

## Labels
- [x] Label profiles: one-click switch between saved label designs (Standard, Name + quantity, Barcode only, custom copies), each with its own sticker size; bulk add items to print many labels at once.

- [x] Extend barcode generation to every item-edit barcode field (Inventory, shared Billing edit, Bulk update), keeping custom codes and mirrored item codes; 10 helper tests and signed-in Inventory/Bulk/mobile Billing checks passed without saving product changes.

- [x] Plan features: every individual switch now hides/disables its feature inside the POS (billing, invoices, items, parties, settings, reports and all optional areas); 23 basics are locked as "Always on". Checked on screen with 15 switches off; Super Admin list not viewed as owner.

## Private Windows desktop installer
- [x] Configure private GitHub Actions Windows NSIS installer artifacts without publishing any files; workflow YAML and official builder schema validated.
- [x] Replace obsolete offline Workspace desktop launcher with the published POS, retain guarded printing; mocked startup and unauthorized printer checks passed.
- [x] Add update prompts and tests, never restart or download without consent; 10 desktop tests passed. Live checks stay disabled pending authenticated private delivery.
- [ ] Private update delivery: needs an authenticated HTTPS download service; do not embed a shared GitHub token.
- [ ] First Windows installer/run check: needs the workflow to run on the user’s GitHub repository and a Windows PC.

## Android app
- [x] Phone app opens the published POS with the same login and data (no separate records); phone back button, WhatsApp/outside links, barcode camera permission and printing through the phone's print screen are wired. 7 rule tests passed; Quick view checked and the POS sign-in page opened on an Android emulator (sign-in, print, camera and WhatsApp not exercised there).
- [ ] Check on a real Android phone: sign-in, a draft bill, barcode camera, print and WhatsApp. Needs the user to press Install on the phone.
- [x] Website published, so the print hook is live for the phone app (printing on a real phone still unchecked).

## Public website & Google
- [x] Public home page at / with real features, plans and WhatsApp; signed-in devices and the Windows/Android apps still open the POS directly. robots.txt and sitemap.xml added. 4 entry-rule tests passed; checked as visitor, phone, app and signed-in device.
- [x] Android download button on the login page and home page, serving the .apk the user shared on Google Drive (package and POS address checked inside the file); hidden inside the Windows/Android apps.
- [x] Published; Google Search Console connected, www.hbpos.click verified and sitemap submitted. Live home page, robots.txt and sitemap.xml confirmed.
- [x] Windows download button on the login page and home page, serving the setup file the user uploaded (121 MB, checked complete against the zip); hidden inside the Windows/Android apps.

## Quick POS
- [x] Keyboard-first Quick POS screen (Alt+X from any POS screen, side menu, dashboard Quick actions): scan/search, F2 qty, F3 discount, F4 remove, F6 unit, F7 price, F8 customer, F9 payment mode, F10 received, Ctrl+P save & print; saves through the same bill save as Billing. 10 rule tests passed; signed-in desktop/phone shortcut checks passed with a real item; no bill saved or printed during the check.
- [x] Quick POS Modify Item popup (double-click a bill row, or Enter on an empty search): quantity, unit, discount % or amount, new price, free quantity, update item price permanently, weighing scale (Web Serial, computer browser only). Not tried with a real scale; permanent price update and saving a bill with free quantity were not exercised against live data.
- [x] Quick POS fits short computer screens (save buttons and item keys always in view; one-line top bar when the menu is hidden).
- [x] Quick POS bill buttons: Additional Charges [Alt+A], Bill Discount [Alt+D], Remarks [Alt+K], Other/Credit Payments [Ctrl+M] (split over several methods, rest on credit). 5 rule tests passed; keys checked signed in without saving a bill. Loyalty Points declined by the owner for now.
- [x] Quick POS on/off: subscription switch "Quick POS screen" (Billing & rates) and a per-user "Quick POS screen" switch in Feature access; existing users keep it on. Signed-in check: screen still opens for an existing user after the change; switching it off for a user was not exercised against live data.

- [x] Salesman commission: per-staff % of bill profit, Salesman box on billing, Salesman Commission reports with Paid / Balance, and Pay commission saving an expense. Database rules and report maths tested; reports and billing opened signed in. Setting a %, choosing a salesman and paying were not exercised in the live business (would change its real data).
