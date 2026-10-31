import { useEffect, useState } from "react";
import billing from "@/assets/slide-billing.webp";
import stock from "@/assets/slide-stock.webp";
import reports from "@/assets/slide-reports.webp";
import parties from "@/assets/slide-parties.webp";
import labels from "@/assets/slide-labels.webp";
import mobile from "@/assets/slide-mobile.webp";

// Real HB POS screens shown over shops from different trades (grocery, pharmacy, electronics, fashion, hardware, bakery).
const SLIDES = [
  { img: billing, tag: "Billing", title: "Fast counter billing", text: "Multiple bill tabs, barcode scanning, split payments and instant thermal or A4 printing — for any shop." },
  { img: stock, tag: "Inventory", title: "Multi-store stock control", text: "Grocery, pharmacy, fashion or hardware — per-store stock, transfers, purchase orders and low-stock alerts." },
  { img: reports, tag: "Reports", title: "40+ business reports", text: "Profit, day book, party ledgers, cash flow and balance sheet — export to Excel or PDF." },
  { img: parties, tag: "Parties", title: "Customers & suppliers ledger", text: "Balances, payments, statements and WhatsApp sharing for every party." },
  { img: labels, tag: "Labels", title: "Barcode labels in seconds", text: "Design your own label and print on Zebra, TSC or any label printer." },
  { img: mobile, tag: "Anywhere", title: "Works offline, syncs automatically", text: "Use it on PC, tablet or phone. Sales keep saving even when the internet drops." },
];

export function AuthShowcase({ compact = false }: { compact?: boolean }) {
  const [i, setI] = useState(0);
  // Only download a slide picture when it is about to be shown, so the login page opens faster.
  const [seen, setSeen] = useState<number[]>([0, 1]);
  useEffect(() => {
    setSeen((prev) => {
      const next = (i + 1) % SLIDES.length;
      return prev.includes(i) && prev.includes(next) ? prev : Array.from(new Set([...prev, i, next]));
    });
  }, [i]);
  useEffect(() => {
    const t = setInterval(() => setI((v) => (v + 1) % SLIDES.length), 5500);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="absolute inset-0 overflow-hidden bg-sidebar">
      {SLIDES.map((s, k) => !seen.includes(k) ? null : (
        <img
          key={s.tag}
          src={s.img}
          alt={s.title}
          width={1280}
          height={1600}
          loading={k === 0 ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={k === 0 ? "high" : "low"}
          className={`showcase-img absolute inset-0 size-full object-cover ${k === i ? "is-active" : ""}`}
        />
      ))}
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-sidebar from-5% via-sidebar/70 via-30% to-transparent to-55%" />
      <div className={`absolute inset-x-0 bottom-0 text-sidebar-foreground ${compact ? "px-5 pt-5 pb-12" : "p-12"}`}>
        <div key={i} className="auth-rise max-w-lg">
          <span className="inline-flex items-center gap-2 rounded-full border border-sidebar-border bg-sidebar/60 px-3 py-1 text-xs font-medium backdrop-blur">
            <span className="size-1.5 rounded-full bg-gold" /> {SLIDES[i].tag}
          </span>
          <h2 className={`font-display font-bold leading-tight ${compact ? "mt-2 text-xl" : "mt-4 text-4xl"}`}>{SLIDES[i].title}</h2>
          <p className={`text-sidebar-muted ${compact ? "mt-1 line-clamp-2 text-xs" : "mt-3"}`}>{SLIDES[i].text}</p>
        </div>
        <div className={`flex gap-2 ${compact ? "mt-3" : "mt-8"}`}>
          {SLIDES.map((s, k) => (
            <button
              key={s.tag}
              type="button"
              aria-label={`Show ${s.title}`}
              onClick={() => setI(k)}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-sidebar-foreground/20"
            >
              {k === i ? <span key={i} className="showcase-bar block h-full rounded-full bg-sidebar-primary" /> : k < i ? <span className="block h-full bg-sidebar-primary/70" /> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
