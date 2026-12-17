# HB POS private Windows desktop

## What is ready

- A separate Electron application that opens https://www.hbpos.click. It uses the existing POS account and Lovable Cloud data. No server secrets or old `dist-offline` Workspace bundle are shipped.
- Windows x64 NSIS setup, desktop shortcut and Start Menu entry. Windows 10/11 supported by the chosen Electron version. The first open needs internet; after that the published POS keeps a copy on the PC and opens without internet (dashboard when signed in before, login page otherwise). This is not a separate standalone offline POS.
- Private GitHub Actions artifacts only. The workflow refuses public repositories and has no release/upload publishing step. Artifacts expire after 30 days, so download your installer for safekeeping.
- Update prompts and consent rules are tested with a simulated updater. Live startup updates are **disabled** until an authenticated private delivery service exists. File → Check for Updates explains this rather than pretending to work.
- Google blocks OAuth in embedded desktop windows. Use existing email/password sign-in; this change does not alter web sign-in.

## Make the first setup

1. After Lovable syncs these changes, open the connected **private** GitHub repository.
2. Open **Actions → Private Windows installer → Run workflow**. Select the synced branch and enter a desktop version, starting with `1.0.0`.
3. Wait for the Windows job to finish. Open that run and download **HBPOS-Windows-Setup-…** under **Artifacts** while signed in to GitHub with repository access.
4. Unzip and run `HBPOS-Setup-1.0.0-x64.exe` on a Windows PC. Test email sign-in, an unsaved draft, printing and File → Check for Updates.
5. Later versions can use the same manual workflow with a larger version or a tag like `v1.0.1` (tag must exist on the connected repository).

Nothing in Lovable chat executes this Windows job or creates a GitHub release. The Windows setup has not been run locally in this Linux environment.

## Two different updates

**Website update:** Publish in Lovable. On the next launch/Refresh POS the desktop loads the published site; no reinstall is required. Publishing does not build a desktop release.

**Desktop installer update:** Build a higher desktop version in GitHub. Merely building a private artifact does not create a feed that customer PCs can access.

## Private automatic updates: prerequisite still open

GitHub private artifacts require repository access and are not an end-user updater feed. Do not put a shared GitHub PAT or other repository credential in `main.cjs`, a package, a web page or an installer.

To finish private auto-updates, provide an authenticated HTTPS delivery service which authorizes each POS user, serves `latest.yml`, the installer and optional blockmap, and permits downloads only to authorized users. Credentials for reading private releases must remain server-side; each PC needs scoped user authentication, not repository access. Implement and test this before enabling `setupUpdater`. The current package deliberately has `publish: null` and `enabled: false`; it does not claim that a bare private URL is enough.

Until then, only the owner/collaborators can download the private installer artifact and distribute it privately. No public storage destination has been authorized.

## Signing

The workflow currently makes an unsigned installer. Windows may show an unknown-publisher/SmartScreen warning. A Windows code-signing certificate and secure signing service need separate configuration; none is fabricated or embedded here.

## Local checks

From `electron/`: `bun install --frozen-lockfile`, then `bun run test`.
On Windows: `bun run dist:win`. The package remains isolated from the deployed web runtime.
