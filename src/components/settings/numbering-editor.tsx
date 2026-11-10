import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { PosConfig } from "@/lib/pos-config";
import { permissionAwareError } from "@/lib/pos-errors";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { inp } from "@/components/settings/sections";

const KINDS: { kind: string; label: string; key: string; def: string }[] = [
  { kind: "sale", label: "Sales invoice", key: "salePrefix", def: "INV-" },
  { kind: "quotation", label: "Estimate", key: "quotePrefix", def: "QT-" },
  { kind: "return", label: "Sales return", key: "returnPrefix", def: "SR-" },
  { kind: "purchase", label: "Purchase", key: "purchasePrefix", def: "PUR-" },
  { kind: "purchase_return", label: "Purchase return", key: "purchaseReturnPrefix", def: "PR-" },
  { kind: "purchase_order", label: "Purchase order", key: "purchaseOrderPrefix", def: "PO-" },
];

type Row = { kind: string; next_no: number | null; last_number: string | null };

export function NumberingEditor({ draft, disabled, dirty }: { draft: PosConfig; disabled: boolean; dirty: boolean }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["pos-doc-counters"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("pos_doc_counters_list" as never);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    setVals(Object.fromEntries(data.map((r) => [r.kind, r.next_no ? String(r.next_no) : ""])));
  }, [data]);

  const num = (draft as { numbering?: Record<string, unknown> }).numbering ?? {};
  const digits = Math.min(10, Math.max(1, Number(num.digits) || 5));

  const save = async (kind: string, next: number | null) => {
    setBusy(kind);
    const { error } = await supabase.rpc("pos_set_doc_counter" as never, { _kind: kind, _next: next } as never);
    setBusy(null);
    if (error) return toast.error(permissionAwareError(error, "Could not save numbering").message);
    toast.success(next == null ? "Automatic numbering restored" : `Next number set to ${next}`);
    qc.invalidateQueries({ queryKey: ["pos-doc-counters"] });
  };

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-3">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Next serial number</h3>
        <p className="text-xs text-muted-foreground">Set the number the next document should start from. Leave “Automatic” to keep the current numbering. Old documents never change. Numbers already used are skipped automatically.</p>
        {dirty ? <p className="mt-1 text-xs font-medium text-foreground">Save your prefix changes above first so the preview below matches.</p> : null}
      </div>
      {isLoading ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
      <div className="grid gap-2">
        {KINDS.map((k) => {
          const row = data?.find((r) => r.kind === k.kind);
          const prefix = String(num[k.key] ?? "") || k.def;
          const v = vals[k.kind] ?? "";
          const n = Number(v);
          const valid = v !== "" && Number.isInteger(n) && n >= 1 && n <= 9999999999;
          return (
            <div key={k.kind} className="grid min-w-0 grid-cols-1 items-center gap-2 rounded-md border border-border p-2 sm:grid-cols-[10rem_1fr_auto]">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">{k.label}</div>
                <div className="truncate text-xs text-muted-foreground">Last: {row?.last_number ?? "—"} · {row?.next_no ? "Manual" : "Automatic"}</div>
              </div>
              <div className="min-w-0">
                <input className={inp} inputMode="numeric" placeholder="Automatic" disabled={disabled} value={v}
                  onChange={(e) => setVals((s) => ({ ...s, [k.kind]: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
                  aria-label={`${k.label} next number`} />
                {valid ? <div className="mt-1 text-xs text-muted-foreground">Next: <span className="font-semibold text-foreground">{prefix}{String(n).padStart(digits, "0")}</span></div> : null}
              </div>
              <div className="flex gap-2">
                <Button size="sm" disabled={disabled || !valid || busy === k.kind} onClick={() => save(k.kind, n)}>Set</Button>
                {row?.next_no ? <Button size="sm" variant="outline" disabled={disabled || busy === k.kind} onClick={() => save(k.kind, null)}>Automatic</Button> : null}
              </div>
            </div>
          );
        })}
      </div>
      {disabled ? <p className="text-xs text-muted-foreground">Only Admin can change numbering.</p> : null}
    </div>
  );
}
