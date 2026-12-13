import { pf } from "@/lib/plan-gate";
import { useEffect, useState } from "react";
import { Contact } from "lucide-react";
import { toast } from "sonner";

type ContactsApi = { select: (props: string[], opts?: { multiple?: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>> };

/** +92 300 1234567 -> 03001234567 (Pakistan local format); other numbers keep digits/+ only. */
export function normalizeContactPhone(raw: string): string {
  const d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+92")) return "0" + d.slice(3);
  if (d.startsWith("0092")) return "0" + d.slice(4);
  if (/^92\d{10}$/.test(d)) return "0" + d.slice(2);
  return d;
}

/** Icon-only button: picks a party from the phone's contacts (Android Chrome / installed app). Hidden where the browser has no contact picker. */
export function ContactPickButton({ onPick, className = "" }: { onPick: (c: { name: string; phone: string }) => void; className?: string }) {
  const [api, setApi] = useState<ContactsApi | null>(null);
  useEffect(() => {
    const c = (navigator as unknown as { contacts?: ContactsApi }).contacts;
    if (c && typeof c.select === "function") setApi(c);
  }, []);
  if (!api) return null;
  return (
    <button
      data-pf={pf("parties", "Phone contact picker (supported devices)")}
      type="button"
      title="Select from contacts"
      aria-label="Select from contacts"
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-primary hover:bg-accent ${className}`}
      onClick={async () => {
        try {
          const [c] = await api.select(["name", "tel"], { multiple: false });
          if (!c) return;
          const phone = normalizeContactPhone(c.tel?.[0] ?? "");
          onPick({ name: (c.name?.[0] ?? "").trim(), phone });
        } catch (e) {
          toast.error((e as Error).message || "Could not open contacts");
        }
      }}
    >
      <Contact className="size-4" />
    </button>
  );
}
