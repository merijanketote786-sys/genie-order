import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { Toaster } from "@/components/ui/sonner";
import { MODULE_RECOVERY_SCRIPT } from "../lib/module-recovery";
import { Button } from "@/components/ui/button";
import { TestSiteMark } from "@/components/test-site-mark";
import { TEST_SITE } from "@/lib/test-site";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("pos:module-error", { detail: error }));
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              const message = error instanceof Error ? error.message : String(error);
              if (/module script|dynamically imported module|Loading chunk/i.test(message)) {
                window.location.reload();
                return;
              }
              void router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </Button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: TEST_SITE ? "PREVIEW — HBPOS" : "HBPOS — Smart POS & Business Management" },
      ...(TEST_SITE ? [{ name: "robots", content: "noindex, nofollow" }] : []),
      {
        name: "description",
        content: "Cloud POS for billing, invoices, estimates, inventory, purchases, parties, reports and courier shipments — works offline on mobile and desktop.",
      },
      { name: "author", content: "HBPOS" },
      { name: "google-site-verification", content: "xCfc4zqqQS1PWOd1JVCwyT-hgs5gr5H7apCkKQmixuY" },
      { property: "og:title", content: "HBPOS — Smart POS & Business Management" },
      {
        property: "og:description",
        content: "Cloud POS for billing, invoices, estimates, inventory, purchases, parties, reports and courier shipments — works offline on mobile and desktop.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "theme-color", content: "#172554" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: TEST_SITE ? "HBPOS PREVIEW" : "HBPOS" },
      { name: "twitter:title", content: "HBPOS — Smart POS & Business Management" },
      { name: "twitter:description", content: "Cloud POS for billing, invoices, estimates, inventory, purchases, parties, reports and courier shipments — works offline on mobile and desktop." },
    ],


    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap",
      },
      { rel: "icon", type: "image/png", href: "/app-icon.png" },
      { rel: "apple-touch-icon", href: "/app-icon.png" },
      { rel: "manifest", href: TEST_SITE ? "/manifest-test.webmanifest" : "/manifest.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="light">
      <head>
        <script dangerouslySetInnerHTML={{ __html: MODULE_RECOVERY_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <TestSiteMark />
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/offline-boot").then((m) => { if (!cancelled) stop = m.bootOffline(queryClient); });
    return () => { cancelled = true; stop?.(); };
  }, [queryClient]);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/ui-unfreeze").then((m) => { if (!cancelled) stop = m.startUnfreezeWatch(); });
    return () => { cancelled = true; stop?.(); };
  }, []);


  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster position="top-center" richColors />
    </QueryClientProvider>
  );
}
