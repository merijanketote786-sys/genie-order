import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { BarChart3, Barcode, LogIn, MessageCircle, Monitor, Package, Receipt, Smartphone, Users, WifiOff } from "lucide-react";
import logo from "@/assets/logo.webp";
import billing from "@/assets/slide-billing.webp";
import stock from "@/assets/slide-stock.webp";
import reports from "@/assets/slide-reports.webp";
import parties from "@/assets/slide-parties.webp";
import labels from "@/assets/slide-labels.webp";
import mobile from "@/assets/slide-mobile.webp";
import { POS_ENTRY_SCRIPT, markKnownDevice, readEntryEnv, shouldEnterPos } from "@/lib/pos-entry";
import { SUPPORT_TEXT, SUPPORT_WHATSAPP } from "@/lib/support";
import { AndroidDownloadButton } from "@/components/android-download";
import { WindowsDownloadButton } from "@/components/windows-download";

const HomePlans = lazy(() => import("@/components/home-plans"));

const SITE = "https://www.hbpos.click/";
const TITLE = "HB POS — POS Software for Billing, Stock & Accounts";
const DESCRIPTION =
  "HB POS is cloud POS software for shops: fast billing, barcode scanning, multi-store stock, purchases, party ledgers and 40+ reports. Works on PC, phone and offline.";

const FEATURES = [
  { icon: Receipt, img: billing, title: "Fast counter billing", text: "Multiple bill tabs, barcode scanning, split payments and instant thermal or A4 printing — for any shop." },
  { icon: Package, img: stock, title: "Multi-store stock control", text: "Grocery, pharmacy, fashion or hardware — per-store stock, transfers, purchase orders and low-stock alerts." },
  { icon: BarChart3, img: reports, title: "40+ business reports", text: "Profit, day book, party ledgers, cash flow and balance sheet — export to Excel or PDF." },
  { icon: Users, img: parties, title: "Customers & suppliers ledger", text: "Balances, payments, statements and WhatsApp sharing for every party." },
  { icon: Barcode, img: labels, title: "Barcode labels in seconds", text: "Design your own label and print on Zebra, TSC or any label printer." },
  { icon: WifiOff, img: mobile, title: "Works offline, syncs automatically", text: "Use it on PC, tablet or phone. Sales keep saving even when the internet drops." },
];

const whatsappHref = `https://wa.me/${SUPPORT_WHATSAPP.replace(/\D/g, "")}?text=${encodeURIComponent(SUPPORT_TEXT.help)}`;

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: SITE },
      { property: "og:site_name", content: "HB POS" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: SITE }],
    scripts: [
      { children: POS_ENTRY_SCRIPT },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "SoftwareApplication",
          name: "HB POS",
          url: SITE,
          description: DESCRIPTION,
          applicationCategory: "BusinessApplication",
          operatingSystem: "Web, Windows, Android",
        }),
      },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): { home?: boolean } => (s["home"] === undefined ? {} : { home: true }),
  component: HomePage,
});

function HomePage() {
  const navigate = useNavigate();
  const [mounted, setMounted] = useState(false);

  // Only a browser that has never signed in stays here; apps and returning users go to the POS / login page.
  useEffect(() => {
    setMounted(true);
    let cancelled = false;
    const show = () => { document.documentElement.style.visibility = ""; };
    const enter = () => { void navigate({ to: "/pos-dashboard", replace: true }).finally(show); };
    const env = readEntryEnv();
    if (shouldEnterPos(env)) { enter(); return; }
    show();
    if (env.askedForHome) return; // came from the login page logo: stay on the home page
    // Preview keeps the sign-in elsewhere, so also ask the sign-in service itself.
    void import("@/integrations/supabase/client")
      .then(({ supabase }) => supabase.auth.getSession())
      .then(({ data }) => { if (!cancelled && data.session) { markKnownDevice(); enter(); } })
      .catch(() => { /* stay on the home page */ });
    return () => { cancelled = true; };
  }, [navigate]);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur" style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}>
        <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 sm:px-6">
          <button type="button" onClick={() => window.location.reload()} aria-label="HB POS, refresh page" className="flex min-w-0 items-center gap-2.5 rounded-lg text-left">
            <img src={logo} alt="" width={36} height={36} className="size-9 shrink-0 rounded-lg" />
            <span className="truncate font-display text-lg font-bold">HB POS</span>
          </button>
          <div className="flex shrink-0 items-center gap-2">
            <a href="#features" className="hidden rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground sm:inline-block">Features</a>
            <Link to="/auth" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
              <LogIn className="size-4" /> Sign in
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="bg-sidebar text-sidebar-foreground">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:py-20">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-2 rounded-full border border-sidebar-border px-3 py-1 text-xs font-medium text-sidebar-muted">
                <span className="size-1.5 rounded-full bg-sidebar-primary" /> Billing · Stock · Accounts
              </p>
              <h1 className="mt-4 font-display text-4xl font-bold leading-tight text-sidebar-foreground sm:text-5xl">
                POS software that runs your whole shop
              </h1>
              <p className="mt-4 max-w-xl text-base text-sidebar-muted sm:text-lg">
                HB POS handles billing, invoices and estimates, inventory, purchases, customers and suppliers, reports and courier
                shipments — on PC, tablet or phone, even when the internet drops.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link to="/auth" className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
                  <LogIn className="size-4" /> Sign in or create account
                </Link>
                <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-sidebar-border px-5 font-semibold text-sidebar-foreground hover:bg-sidebar-accent">
                  <MessageCircle className="size-4" /> Chat on WhatsApp
                </a>
                <AndroidDownloadButton wrapClassName="inline-flex items-center gap-2" infoClassName="grid size-12 shrink-0 cursor-pointer place-items-center rounded-lg border border-sidebar-border text-sidebar-foreground hover:bg-sidebar-accent" className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-sidebar-border px-5 font-semibold text-sidebar-foreground hover:bg-sidebar-accent" />
                <WindowsDownloadButton wrapClassName="inline-flex items-center gap-2" infoClassName="grid size-12 shrink-0 cursor-pointer place-items-center rounded-lg border border-sidebar-border text-sidebar-foreground hover:bg-sidebar-accent" className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-sidebar-border px-5 font-semibold text-sidebar-foreground hover:bg-sidebar-accent" />
              </div>
              <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-sm text-sidebar-muted">
                <li className="inline-flex items-center gap-2"><Monitor className="size-4" /> Windows PC</li>
                <li className="inline-flex items-center gap-2"><Smartphone className="size-4" /> Android phone & tablet</li>
                <li className="inline-flex items-center gap-2"><WifiOff className="size-4" /> Works offline</li>
              </ul>
            </div>
            <div className="mx-auto w-full max-w-sm lg:max-w-md">
              <img
                src={billing}
                alt="HB POS billing screen with bill tabs and barcode scanning"
                width={1280}
                height={1600}
                fetchPriority="high"
                className="aspect-[4/5] w-full rounded-3xl border border-sidebar-border object-cover object-top shadow-[var(--shadow-elegant)]"
              />
            </div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2 className="font-display text-2xl font-bold sm:text-3xl">Everything a shop needs, in one place</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            One system for the counter, the store room and the accounts — for grocery, pharmacy, electronics, fashion, hardware and more.
          </p>
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <article key={f.title} className="overflow-hidden rounded-2xl border border-border bg-card">
                <img src={f.img} alt={f.title} width={1280} height={1600} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover object-top" />
                <div className="p-5">
                  <h3 className="flex items-center gap-2 font-display text-lg font-bold">
                    <f.icon className="size-5 shrink-0 text-primary" /> {f.title}
                  </h3>
                  <p className="mt-2 text-sm text-muted-foreground">{f.text}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {mounted ? <Suspense fallback={null}><HomePlans /></Suspense> : null}

        <section className="bg-sidebar text-sidebar-foreground">
          <div className="mx-auto flex max-w-6xl flex-col items-start gap-5 px-4 py-12 sm:px-6 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-bold text-sidebar-foreground">Start billing with HB POS</h2>
              <p className="mt-1 text-sidebar-muted">Sign in, or message us on WhatsApp and we will help you set up.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/auth" className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
                <LogIn className="size-4" /> Sign in
              </Link>
              <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-lg border border-sidebar-border px-5 font-semibold hover:bg-sidebar-accent">
                <MessageCircle className="size-4" /> {SUPPORT_WHATSAPP}
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <span>HB POS — Smart POS & business management</span>
          <span className="flex flex-wrap gap-4">
            <Link to="/privacy" className="hover:underline">Privacy</Link>
            <Link to="/terms" className="hover:underline">Terms</Link>
            <Link to="/auth" className="font-medium text-foreground hover:underline">Sign in</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
