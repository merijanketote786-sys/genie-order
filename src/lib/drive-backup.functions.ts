import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

export const DRIVE_FREQUENCIES = ["off", "daily", "weekly", "monthly"] as const;
const schedule = z.object({
  frequency: z.enum(DRIVE_FREQUENCIES),
  runHour: z.number().int().min(0).max(23),
  weekday: z.number().int().min(0).max(6),
  monthDay: z.number().int().min(1).max(28),
  keepCount: z.number().int().min(0).max(1000),
});
export type DriveSchedule = z.infer<typeof schedule>;

/** Only an admin of the firm: the file holds all of its data. */
async function gate(context: { supabase: unknown; userId: string }) {
  const sb = context.supabase as any;
  const [{ data: can }, { data: ws }] = await Promise.all([sb.rpc("pos_can", { _perm: "settings" }), sb.rpc("current_workspace")]);
  if (can !== true || !ws) throw new Error("Only admins can manage Google Drive backup");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as any;
  const { data: may, error } = await admin.rpc("pos_drive_may_backup", { _uid: context.userId, _ws: ws });
  if (error?.code === "PGRST202") return { ready: false as const };
  if (may !== true) throw new Error("Only admins can manage Google Drive backup");
  return { ready: true as const, ws: ws as string, admin };
}
async function open(context: { supabase: unknown; userId: string }) {
  const g = await gate(context);
  if (!g.ready) throw new Error("Google Drive backup is not switched on yet");
  return g;
}

export const getDriveBackup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const none = { ready: false, email: null as string | null, needsReconnect: false, schedule: null as DriveSchedule | null, nextRunAt: null as string | null, lastOkAt: null as string | null, lastError: null as string | null };
    const g = await gate(context);
    const { googleClient } = await import("./drive-backup.server");
    if (!g.ready || !googleClient()) return none;
    const { data: r, error } = await g.admin.from("pos_drive_backup").select("google_email, frequency, run_hour, weekday, month_day, keep_count, next_run_at, last_ok_at, last_error, needs_reconnect").eq("workspace_id", g.ws).maybeSingle();
    if (error) throw new Error("Could not load Google Drive backup");
    if (!r) return { ...none, ready: true };
    return {
      ready: true, email: r.google_email as string | null, needsReconnect: r.needs_reconnect as boolean,
      schedule: { frequency: r.frequency, runHour: r.run_hour, weekday: r.weekday, monthDay: r.month_day, keepCount: r.keep_count } as DriveSchedule | null,
      nextRunAt: r.next_run_at as string | null, lastOkAt: r.last_ok_at as string | null, lastError: r.last_error as string | null,
    };
  });

export const startDriveConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const g = await open(context);
    const { connectUrl } = await import("./drive-backup.server");
    return { url: await connectUrl(g.ws, context.userId, new URL(getRequest().url).origin) };
  });

export const saveDriveSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => schedule.parse(d))
  .handler(async ({ data, context }) => {
    const g = await open(context);
    const { data: rows, error } = await g.admin.from("pos_drive_backup")
      .update({ frequency: data.frequency, run_hour: data.runHour, weekday: data.weekday, month_day: data.monthDay, keep_count: data.keepCount })
      .eq("workspace_id", g.ws).select("workspace_id");
    if (error || !rows?.length) throw new Error("Could not save the backup schedule");
    return { ok: true };
  });

export const runDriveBackupNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const g = await open(context);
    const { runBackup } = await import("./drive-backup.server");
    const { data: row } = await g.admin.from("pos_drive_backup").select("*").eq("workspace_id", g.ws).maybeSingle();
    if (!row) throw new Error("Connect Google Drive first");
    const r = await runBackup(row, { admin: g.admin });
    if (!r.ok) throw new Error(r.error);
    return { file: r.file };
  });

export const disconnectDrive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const g = await open(context);
    const { disconnect } = await import("./drive-backup.server");
    await disconnect(g.ws, { admin: g.admin });
    return { ok: true };
  });
