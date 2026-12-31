// The offline worker (sw.js + its workbox-*.js helper) is written to dist/client by the PWA plugin AFTER the server bundle copied
// dist/client into .output/public, so Cloudflare would deploy without it (/sw.js -> 404). That also leaves browsers that still hold an
// older worker for this address stuck on a stale cached app (blank page). Copy the two files across right after the build.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const from = "dist/client";
const to = ".output/public";
if (!existsSync(from) || !existsSync(to)) { console.log("copy-pwa-assets: nothing to do (no client build or no server output)"); process.exit(0); }
const files = readdirSync(from).filter((f) => f === "sw.js" || /^workbox-[\w-]+\.js$/.test(f));
if (!files.includes("sw.js")) { console.error("copy-pwa-assets: sw.js was not generated"); process.exit(1); }
mkdirSync(to, { recursive: true });
for (const f of files) copyFileSync(join(from, f), join(to, f));
console.log("copy-pwa-assets: copied " + files.join(", ") + " to " + to);
