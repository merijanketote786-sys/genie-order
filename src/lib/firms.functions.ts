import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type FirmRow = { id: string; name: string; current: boolean; has_pin: boolean };

/** Lists only the signed-in owner's firms (database function is server-only). */
export const listMyFirms = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: ws } = await (context.supabase as any).rpc("current_workspace");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("pos_list_firms_for", { _uid: context.userId });
    if (error) { console.error("firm list failed", error); throw new Error("Could not load firms"); }
    return ((data ?? []) as Omit<FirmRow, "current">[]).map((f) => ({ ...f, current: f.id === ws })) as FirmRow[];
  });
