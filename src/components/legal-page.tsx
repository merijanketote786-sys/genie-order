import { Link } from "@tanstack/react-router";
import { SUPPORT_WHATSAPP } from "@/lib/support";

/** Plain public page (privacy, terms). Google asks for both links before shops can connect Google Drive. */
export function LegalPage({ title, updated, sections }: { title: string; updated: string; sections: [string, string][] }) {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-10 text-foreground">
      <Link to="/" className="text-sm font-medium text-primary hover:underline">HB POS</Link>
      <div><h1 className="text-2xl font-bold">{title}</h1><p className="text-sm text-muted-foreground">Last updated: {updated}</p></div>
      {sections.map(([h, t]) => <section key={h} className="space-y-1"><h2 className="text-base font-semibold">{h}</h2><p className="text-sm leading-relaxed">{t}</p></section>)}
      <p className="text-sm">Questions: WhatsApp {SUPPORT_WHATSAPP}</p>
    </main>
  );
}
