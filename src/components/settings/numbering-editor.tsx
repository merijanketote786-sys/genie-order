import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { PosConfig } from "@/lib/pos-config";
import { permissionAwareError } from "@/lib/pos-errors";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NumberBox, SettingRow, inp } from "@/components/settings/ui";

const KINDS: { kind: string; label: string; key: string; def: string }[] = [
  { kind: "sale", label: "Sales invoice", key: "salePrefix", def: "INV-" },
  { kind: "quotation", label: "Estimate", key: "quotePrefix", def: "QT-" },
  { kind: "return", label: "Sales return", key: "returnPrefix", def: "SR-" },
  { kind: "purchase", label: "Purchase", key: "purchasePrefix", def: "PUR-" },
  { kind: "purchase_return", label: "Purchase return", key: "purchaseReturnPrefix", def: "PR-" },
  { kind: "purchase_order", label: "Purchase order", key: "purchaseOrderPrefix", def: "PO-" },
];

type Row = { kind: string; next_no: number | null; last_number: string | null };

export function NumberingEditor({ draft, upd, disabled }: { draft: PosConfig; upd: (path: string, v: unknown) => void; disabled: boolean }) {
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
    <div className="divide-y divide-border">
      {KINDS.map((k) => {
        const row = data?.find((r) => r.kind === k.kind);
        const prefix = String(num[k.key] ?? "") || k.def;
        const v = vals[k.kind] ?? "";
        const n = Number(v);
        const valid = v !== "" && Number.isInteger(n) && n >= 1 && n <= 9999999999;
        return (
          <div key={k.kind} className="grid min-w-0 gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_7rem_15rem] md:items-center">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{k.label}</p>
              <p className="break-words text-xs text-muted-foreground">{isLoading ? "Loading…" : <>Last: {row?.last_number ?? "none yet"} · {valid ? <>Next: <b className="text-foreground">{prefix}{String(n).padStart(digits, "0")}</b>{n !== row?.next_no ? " (press Set)" : ""}</> : "next number is automatic"}</>}</p>
            </div>
            <label className="text-xs text-muted-foreground">Prefix
              <input className={`${inp} mt-1`} disabled={disabled} maxLength={200} placeholder={k.def} value={String(num[k.key] ?? "")} onChange={(e) => upd(`numbering.${k.key}`, e.target.value)} aria-label={`${k.label} prefix`} />
            </label>
            <div className="text-xs text-muted-foreground">Next number
              <div className="mt-1 flex gap-2">
                <input className={inp} inputMode="numeric" placeholder="Automatic" disabled={disabled} value={v}
                  onChange={(e) => setVals((s) => ({ ...s, [k.kind]: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
                  aria-label={`${k.label} next number`} />
                {row?.next_no && (v === "" || n === row.next_no)
                  ? <Button size="sm" variant="outline" disabled={disabled || busy === k.kind} onClick={() => save(k.kind, null)}>Automatic</Button>
                  : <Button size="sm" variant="outline" disabled={disabled || !valid || busy === k.kind} onClick={() => save(k.kind, n)}>Set</Button>}
              </div>
            </div>
          </div>
        );
      })}
      <SettingRow label="Digits in the number" help={`Used where you set the next number yourself. ${digits} digits: ${"1".padStart(digits, "0")}`} htmlFor="num-digits">
        <NumberBox id="num-digits" value={digits} min={1} max={10} whole disabled={disabled} onChange={(v) => upd("numbering.digits", v)} />
      </SettingRow>
      <p className="px-4 py-3 text-xs text-muted-foreground">Prefixes and digits are saved with “Save changes”. A next number is saved when you press Set. Numbers already used are skipped.{disabled ? " Only Admin can change numbering." : ""}</p>
    </div>
  );
}
