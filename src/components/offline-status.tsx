import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, Cloud, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { exportLegacyEntries, flushOutbox, removeOutboxItem, retryOutboxItemWithPin, warmOfflineData, setDevicePrefix, useOutboxStatus } from "@/lib/offline-sync";
import { HOLD_TEXT } from "@/lib/offline-identity";

export function OfflineStatus() {
  const s = useOutboxStatus();
  const qc = useQueryClient();
  useEffect(() => { if (s.online) void warmOfflineData(qc); }, [s.online, qc]);
  const [prefix, setPrefix] = useState("");
  const [pins, setPins] = useState<Record<string, string>>({});
  const waiting = s.items.length;
  const failed = s.items.filter((i) => i.error).length;
  const tone = !s.online ? "border-destructive/50 text-destructive" : failed ? "border-destructive/50 text-destructive" : waiting ? "border-primary/50 text-primary" : "border-border text-muted-foreground";
  const label = !s.online ? `Offline${waiting ? ` · ${waiting}` : ""}` : s.syncing ? "Syncing…" : waiting ? `${waiting} waiting` : "Synced";

  const syncNow = async () => {
    const r = await flushOutbox({ manual: true });
    if (r.skipped === "no-locks") toast.error("This browser cannot sync safely across tabs. Update the browser or use the desktop app.");
    if (r.held) toast.info(`${r.held} entr${r.held === 1 ? "y is" : "ies are"} held (made under another firm or account).`);
    if (r.sent) toast.success(`${r.sent} offline entr${r.sent === 1 ? "y" : "ies"} synced`);
    if (r.failed) toast.error(`${r.failed} entr${r.failed === 1 ? "y" : "ies"} could not sync — see details`);
  };

  const exportLegacy = async () => {
    if (!window.confirm(`Export ${s.legacy} older offline entr${s.legacy === 1 ? "y" : "ies"} to a file?\n\nThe file contains customers' names, phone numbers and bills. Keep it private and give it only to the shop owner. Nothing is sent or deleted by exporting.`)) return;
    try {
      const f = await exportLegacyEntries();
      const url = URL.createObjectURL(new Blob([f.json], { type: "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = f.filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`Exported ${f.count} entr${f.count === 1 ? "y" : "ies"}`);
    } catch { toast.error("Could not export"); }
  };

  const approve = async (id: string) => {
    const pin = (pins[id] ?? "").trim();
    setPins((p) => ({ ...p, [id]: "" })); // the PIN is not kept in the box after it is used
    try {
      const r = await retryOutboxItemWithPin(id, pin);
      if (r.sent) toast.success("Bill synced");
      else if (r.failed) toast.error("The bill still could not sync — see details");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not retry"); }
  };

  return (
    <Popover onOpenChange={(o) => o && setPrefix(s.prefix)}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={`h-10 shrink-0 gap-1.5 bg-card px-2.5 font-semibold ${tone}`} title="Offline & sync status" aria-label="Offline and sync status">
          {s.online ? (s.syncing ? <RefreshCw className="size-4 animate-spin" /> : <Cloud className="size-4" />) : <CloudOff className="size-4" />}
          <span className="hidden text-xs sm:inline">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div>
          <p className="text-sm font-bold text-foreground">{s.online ? "Online" : "Offline mode"}</p>
          <p className="text-xs text-muted-foreground">
            {s.online ? "Bills made offline are sent automatically." : "New bills, purchases and returns are saved on this device and sync when internet returns."}
          </p>
        </div>
        <div className="max-h-56 space-y-1.5 overflow-y-auto">
          {waiting === 0 ? <p className="text-xs text-muted-foreground">Nothing waiting to sync.</p> : s.items.map((i) => (
            <div key={i.id} className="rounded-md border border-border p-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">{i.label} · {i.number}</span>
                {i.error && (
                  <button type="button" className="text-destructive" aria-label="Discard entry" title="Discard entry"
                    onClick={() => { if (window.confirm(`Discard ${i.number}? It will not be saved.`)) void removeOutboxItem(i.id); }}>
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
              <p className="text-muted-foreground">{new Date(i.createdAt).toLocaleString()}</p>
              {s.holds[i.id] && <p className="text-muted-foreground">{HOLD_TEXT[s.holds[i.id]]}</p>}
              {i.error && <p className="text-destructive">{i.error}</p>}
              {i.nextAttemptAt && i.nextAttemptAt > Date.now() && !s.holds[i.id] && <p className="text-muted-foreground">Retrying automatically at {new Date(i.nextAttemptAt).toLocaleTimeString()}, or press Sync now.</p>}
              {i.error && /Insufficient stock/i.test(i.error) && (
                <p className="text-muted-foreground">Stock ran out before this bill synced, so nothing was deducted. It stays here and retries on its own: add stock (purchase or adjustment) or allow negative stock in Settings, then press Sync. Discard only if the sale did not happen.</p>
              )}
              {i.error && (i.kind === "posDoc" || i.kind === "unlinkedReturn") && /manager PIN|Discount permission required|Incorrect manager PIN/i.test(i.error) && (
                <div className="mt-1.5 flex gap-1.5">
                  <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="Manager PIN" aria-label={`Manager PIN for ${i.number}`}
                    value={pins[i.id] ?? ""} onChange={(e) => setPins((p) => ({ ...p, [i.id]: e.target.value.replace(/\D/g, "") }))}
                    className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs" />
                  <Button size="sm" variant="outline" className="h-8" disabled={!s.online || s.syncing || (pins[i.id] ?? "").length < 4} onClick={() => void approve(i.id)}>Approve</Button>
                </div>
              )}
            </div>
          ))}
        </div>
        <Button size="sm" className="w-full" disabled={!s.online || s.syncing || !waiting} onClick={() => void syncNow()}>
          <RefreshCw className="mr-1.5 size-4" /> Sync now
        </Button>
        {!s.syncAvailable && <p className="text-[11px] text-destructive">This browser cannot sync safely across tabs, so automatic sync is off. Entries stay saved on this device.</p>}
        {s.otherAccounts > 0 && <p className="text-[11px] text-muted-foreground">{s.otherAccounts} entr{s.otherAccounts === 1 ? "y" : "ies"} from other accounts are held on this device. They are not shown or sent here.</p>}
        {s.legacy > 0 && (
          <div className="space-y-1 rounded-md border border-border p-2">
            <p className="text-[11px] text-muted-foreground">{s.legacy} older offline entr{s.legacy === 1 ? "y" : "ies"} with no known owner are kept safe and are never sent automatically.</p>
            <Button size="sm" variant="outline" className="h-8 w-full" onClick={() => void exportLegacy()}>Export older entries…</Button>
          </div>
        )}
        <div className="space-y-1 border-t border-border pt-3">
          <label htmlFor="device-prefix" className="text-xs font-semibold text-foreground">This device's offline bill prefix</label>
          <div className="flex gap-2">
            <input id="device-prefix" value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} maxLength={6}
              className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm uppercase" />
            <Button size="sm" variant="outline" onClick={() => { const v = setDevicePrefix(prefix); if (v) toast.success(`Prefix set: ${v}`); }}>Save</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Offline bills are numbered {s.prefix || "A"}-0001, {s.prefix || "A"}-0002… Give every device a different prefix.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
