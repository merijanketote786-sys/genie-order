# Desktop rules

- Keep Electron isolated from the deployed web runtime; load the published POS so secrets stay server-side.
- Windows NSIS builds run on a private GitHub Windows runner; never publish artifacts publicly or embed repository credentials.
- Automatic updates stay disabled until an authenticated private delivery service exists, so private files do not require shared tokens on customer PCs.
