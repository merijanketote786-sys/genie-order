# Phone app rules

- The phone app is a shell around the published POS (components/PosShell.tsx), not a second POS: all screens, data and sign-in stay in the web app, so POS changes never need duplicating here.
- Only POS addresses load inside the app and only a POS page may ask the phone to print (lib/pos-shell.ts, tested); every other link opens outside, so a foreign page can never run inside the signed-in shell.
- Installs come from Lovable's Install / Publish buttons; do not add a GitHub APK workflow or put signing keys in the repository.
