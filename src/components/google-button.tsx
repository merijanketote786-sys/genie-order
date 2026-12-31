import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { googleSignInEnabled } from "@/lib/google-sign-in";

/** Google sign-in straight through Supabase Auth. Hidden until the Google provider is switched on in the Supabase dashboard. */
export function GoogleButton({ disabled, next }: { disabled?: boolean; next?: string }) {
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let live = true;
    void googleSignInEnabled(import.meta.env["VITE_SUPABASE_URL"], import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"]).then((on) => {
      if (live) setEnabled(on);
    });
    return () => { live = false; };
  }, []);

  if (!enabled) return null;

  const signIn = async () => {
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + (next ?? "") },
      });
      if (error) throw error;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Google sign-in failed");
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      onClick={signIn}
      disabled={disabled || busy}
      className="h-11 w-full gap-2 border-border bg-card"
    >
      Continue with Google
    </Button>
  );
}
