import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import tsConfigPaths from "vite-tsconfig-paths";

const LIVE_DATABASE = "ljyhcttatsikdrowoicp";

export default defineConfig(({ command, mode }) => {
  // Each build of the test website gets its own number, so an open page can tell that a newer one is out (test-site-mark.tsx).
  if (process.env["VITE_TEST_SITE"] === "1") process.env["VITE_TEST_BUILD"] ??= String(Date.now());
  const viteEnv = loadEnv(mode, process.cwd(), "VITE_");
  // The test website (Worker hb-pos-test) must never be built against the real shop's database, and needs no backup timer.
  const testSite = viteEnv["VITE_TEST_SITE"] === "1";
  if (testSite && (!viteEnv["VITE_SUPABASE_URL"] || JSON.stringify(viteEnv).includes(LIVE_DATABASE))) throw new Error("The test website must use the staging database, not the live one");
  if (testSite && command === "build") writeFileSync(fileURLToPath(new URL("./public/test-version.json", import.meta.url)), JSON.stringify({ build: viteEnv["VITE_TEST_BUILD"] }));
  return ({
  // Inline every VITE_* value in the server bundle too: src/lib/env-fallback.ts depends on it.
  define: Object.fromEntries(
    Object.entries(viteEnv).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)]),
  ),
  css: { transformer: "lightningcss" },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
  optimizeDeps: {
    include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
  server: { host: "::", port: 8080 },
  plugins: [
    tailwindcss(),
    tsConfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackStart({
      // Server-only files must never reach the browser bundle.
      importProtection: { behavior: "error", client: { files: ["**/server/**"], specifiers: ["server-only"] } },
      // Use src/server.ts (our SSR error wrapper) as the server entry.
      server: { entry: "server" },
    }),
    // Hosting output (.output) is only needed for a build; Cloudflare is the default target.
    // `previews` lets Cloudflare's branch builds run `wrangler preview`; the live deploy does not use it.
    // `placement` runs the server code next to the Supabase database (Singapore), so its many small queries do not each cross the sea.
    // `crons` wakes the app every 10 minutes for the Google Drive backups (src/nitro/drive-backup-timer.ts); a tick with nothing due does one small query.
    ...(command === "build" ? [nitro({ defaultPreset: "cloudflare-module", plugins: ["./src/nitro/drive-backup-timer.ts"], cloudflare: { wrangler: { previews: {}, placement: { region: "aws:ap-southeast-1" }, triggers: { crons: testSite ? [] : ["*/10 * * * *"] } } } })] : []),
    viteReact(),
    VitePWA({
      strategies: "generateSW",
      registerType: "autoUpdate",
      injectRegister: null,
      manifest: false,
      filename: "sw.js",
      // Browser files are served from dist/client; the default adds "client/" to every saved address (404), so the worker never installs.
      outDir: "dist/client",
      devOptions: { enabled: false },
      workbox: {
        globPatterns: ["**/*.{js,css,woff2,png,svg,ico}"],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: null,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // Start the page request while the worker is still waking up, instead of after it.
        navigationPreload: true,
        runtimeCaching: [
          // Fonts are needed before the first paint; keep them on the device so a repeat open never waits on Google.
          {
            urlPattern: ({ url }) => url.origin === "https://fonts.googleapis.com",
            handler: "StaleWhileRevalidate",
            options: { cacheName: "hbpos-font-css", cacheableResponse: { statuses: [0, 200] } },
          },
          {
            urlPattern: ({ url }) => url.origin === "https://fonts.gstatic.com",
            handler: "CacheFirst",
            options: { cacheName: "hbpos-font-files", cacheableResponse: { statuses: [0, 200] }, expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 } },
          },
          {
            urlPattern: ({ request, url }) => request.mode === "navigate",
            handler: "NetworkFirst",
            // No cacheName: pages live in the default runtime cache, which offline-sync.ts fills (pagesCacheName).
            options: { networkTimeoutSeconds: 4 },
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/assets/"),
            handler: "CacheFirst",
            options: { cacheName: "hbpos-assets", expiration: { maxEntries: 400 } },
          },
        ],
      },
    }),
  ],
  });
});
