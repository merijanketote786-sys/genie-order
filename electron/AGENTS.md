# Desktop rules

- Keep Electron isolated from the deployed web runtime; load the published POS so secrets stay server-side.
- Windows NSIS builds run on a private GitHub Windows runner; never embed repository credentials. The owner asked for a public download: only the files listed in tools/app-files are published, nothing else.
- Automatic updates stay disabled until an authenticated private delivery service exists, so private files do not require shared tokens on customer PCs.
