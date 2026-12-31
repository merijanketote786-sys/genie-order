import { Button } from "@/components/ui/button";
import { disconnectDrive, getDriveBackup, runDriveBackupNow, saveDriveSchedule, startDriveConnect, type DriveSchedule } from "@/lib/drive-backup.functions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudUpload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const sel = "h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus:border-primary";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EVERY = [["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["off", "Off"]] as const;
const KEEP = [[7, "Last 7"], [30, "Last 30"], [60, "Last 60"], [100, "Last 100"], [0, "All"]] as const;
const hour = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`;
const when = (s: string) => new Date(s).toLocaleString("en-PK", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" });
/** What Google's page came back with (?drive=...). */
const RESULT: Record<string, string> = {
  cancelled: "Google Drive was not connected — you pressed Cancel.",
  noaccess: "Google Drive was not connected. Try again and tick the box that allows Google Drive.",
  expired: "That took too long. Press Connect Google Drive again.",
  denied: "Only an admin of this firm can connect Google Drive.",
  failed: "Google Drive could not be connected. Please try again.",
};

export function DriveBackup() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["drive-backup"], queryFn: () => getDriveBackup(), staleTime: 30_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<DriveSchedule | null>(null);
  useEffect(() => { if (data?.schedule) setDraft(data.schedule); }, [data?.schedule]);

  const act = useCallback(async (name: string, work: () => Promise<string>) => {
    setBusy(name);
    try { toast.success(await work()); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Something went wrong"); }
    finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: ["drive-backup"] });
      void qc.invalidateQueries({ queryKey: ["sync-overview"] });
    }
  }, [qc]);
  const backupNow = useCallback(() => act("now", async () => `Backup saved in Google Drive: ${(await runDriveBackupNow()).file}`), [act]);

  // Back from Google: make the first backup at once, so the shop sees that it works.
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current) return;
    returned.current = true;
    const result = new URLSearchParams(window.location.search).get("drive");
    if (!result) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?s=backup`);
    if (result === "connected") void backupNow();
    else toast.error(RESULT[result] ?? RESULT["failed"]);
  }, [backupNow]);

  const connect = async () => {
    setBusy("connect");
    try { window.location.href = (await startDriveConnect()).url; }
    catch (e) { setBusy(null); toast.error(e instanceof Error ? e.message : "Could not open Google"); }
  };
  const set = (p: Partial<DriveSchedule>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const dirty = JSON.stringify(draft) !== JSON.stringify(data?.schedule ?? null);

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <p className="text-sm font-bold">Automatic backup to Google Drive</p>
        <p className="text-xs text-muted-foreground">A full backup of this firm is saved in your own Google Drive, in the folder “HB POS Backups”, even when the app is closed. The app can only open files it made itself. Each firm has its own connection.</p>
      </div>
      {error ? <p className="text-sm text-destructive">{error.message}</p> : !data ? <p className="text-sm text-muted-foreground">Loading…</p>
        : !data.ready ? <p className="text-sm text-muted-foreground">Google Drive backup is not switched on yet.</p>
        : data.email === null ? <Button disabled={!!busy} onClick={connect}><CloudUpload /> {busy === "connect" ? "Opening Google…" : "Connect Google Drive"}</Button>
        : <>
          <div className="space-y-0.5 text-sm">
            <p>Connected: <b>{data.email || "Google Drive"}</b></p>
            <p className="text-xs text-muted-foreground">Last backup: {data.lastOkAt ? when(data.lastOkAt) : "none yet"} · Next backup: {data.nextRunAt ? when(data.nextRunAt) : "off"}</p>
            {data.lastError && busy !== "now" ? <p className="text-xs text-destructive">{data.lastError}</p> : null}
          </div>
          {data.needsReconnect ? <Button disabled={!!busy} onClick={connect}><CloudUpload /> Connect Google Drive again</Button> : null}
          {draft ? (
            <div className="grid gap-2 sm:grid-cols-4">
              <label className="text-xs text-muted-foreground">How often
                <select className={sel} value={draft.frequency} onChange={(e) => set({ frequency: e.target.value as DriveSchedule["frequency"] })}>{EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              </label>
              {draft.frequency === "weekly" ? <label className="text-xs text-muted-foreground">Day
                <select className={sel} value={draft.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
              </label> : null}
              {draft.frequency === "monthly" ? <label className="text-xs text-muted-foreground">Date
                <select className={sel} value={draft.monthDay} onChange={(e) => set({ monthDay: Number(e.target.value) })}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
              </label> : null}
              {draft.frequency !== "off" ? <label className="text-xs text-muted-foreground">Time (Pakistan)
                <select className={sel} value={draft.runHour} onChange={(e) => set({ runHour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{hour(i)}</option>)}</select>
              </label> : null}
              <label className="text-xs text-muted-foreground">Backups to keep
                <select className={sel} value={draft.keepCount} onChange={(e) => set({ keepCount: Number(e.target.value) })}>{KEEP.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              </label>
            </div>
          ) : null}
          {draft?.keepCount ? <p className="text-xs text-muted-foreground">Older backups move to the Google Drive bin, where Google keeps them for 30 days.</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!!busy || !dirty || !draft} onClick={() => act("save", async () => { await saveDriveSchedule({ data: draft! }); return "Backup schedule saved"; })}>{busy === "save" ? "Saving…" : "Save schedule"}</Button>
            <Button variant="outline" disabled={!!busy || data.needsReconnect} onClick={backupNow}><CloudUpload /> {busy === "now" ? "Backing up…" : "Back up now"}</Button>
            <Button variant="outline" disabled={!!busy} onClick={() => { if (window.confirm("Disconnect Google Drive? Automatic backups will stop. Files already in your Drive stay there.")) void act("off", async () => { await disconnectDrive(); return "Google Drive disconnected"; }); }}>Disconnect</Button>
          </div>
        </>}
    </div>
  );
}
