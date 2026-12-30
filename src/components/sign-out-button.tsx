import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import { flushOutbox, ownPendingCount } from "@/lib/offline-sync";

export function SignOutButton({ className, showLabel }: { className?: string; showLabel?: boolean } = {}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const signOut = async () => {
    // Send this user's own unsynced entries first if possible. Nothing is deleted: entries that stay behind are kept for this user
    // and are sent only when the same user signs in again (nobody else can see or send them).
    try { if (navigator.onLine) await flushOutbox({ manual: true }); } catch { /* keep going */ }
    const left = await ownPendingCount();
    if (left > 0 && !window.confirm(`${left} offline entr${left === 1 ? "y has" : "ies have"} not been sent yet. They stay saved on this device and will be sent when you sign in again as this user. Sign out now?`)) return;
    await queryClient.cancelQueries();
    // Leave protected screens first so no mounted query refetches without a session
    await navigate({ to: "/auth", replace: true });
    await supabase.auth.signOut();
    queryClient.clear();
  };

  if (import.meta.env.VITE_OFFLINE === "1") return null;

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={signOut}
      aria-label="Sign out"
      className={cn("h-10 shrink-0 gap-1.5 border-border bg-card text-xs", className)}
    >
      <LogOut className="h-3.5 w-3.5" />
      <span className={showLabel ? undefined : "hidden sm:inline"}>Sign out</span>
    </Button>
  );
}
