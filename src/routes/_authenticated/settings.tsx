import { AppShell } from "@/components/app-shell";
import { WorkspaceHeader } from "@/components/workspace-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { listCouriers } from "@/lib/courier-rates.functions";
import {
  exportMyRecordsCsv,
  getMySettings,
  saveMyProfileName,
  saveMySettings,
} from "@/lib/settings.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  Database,
  Download,
  KeyRound,
  Loader2,
  Moon,
  Package,
  ReceiptText,
  Save,
  Settings2,
  Sun,
  Trash2,
  UserCog,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings — HBPOS" },
      {
        name: "description",
        content: "Update your name, theme and password.",
      },
      { property: "og:title", content: "Settings — HBPOS" },
      {
        property: "og:description",
        content: "Every user can manage their own name, theme and password.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});


function SettingsPage() {
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ["my-settings"], queryFn: () => getMySettings() });

  return (
    <AppShell title="Settings" subtitle="Controls for your account" active="/settings" wide>
      <div className="shrink-0 pt-3 sm:pt-4">
        <WorkspaceHeader
          icon={Settings2}
          eyebrow="My settings"
          title="My settings"
          description="These are only your account's settings — each user has their own."
        />
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-8 pt-3">
        {mine.isLoading ? (
          <div className="glass-panel flex items-center gap-2 rounded-2xl px-4 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : (
          <ProfileTab data={mine.data} qc={qc} />
        )}
      </div>
    </AppShell>
  );
}

type MineData = Awaited<ReturnType<typeof getMySettings>> | undefined;
type QC = ReturnType<typeof useQueryClient>;

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="glass-panel space-y-3 rounded-2xl p-4">
      <h3 className="font-display text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Label className="text-[11px] font-semibold uppercase text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function applyTheme(theme: "light" | "dark" | "system") {
  const resolved =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.classList.toggle("light", resolved === "light");
  try {
    localStorage.setItem("app-theme", resolved);
  } catch {
    // ignore
  }
}

function ProfileTab({ data, qc }: { data: MineData; qc: QC }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");

  useEffect(() => {
    if (!data) return;
    setName(data.fullName);
    setTheme(data.settings.theme);
  }, [data]);

  const saveName = useMutation({
    mutationFn: () => saveMyProfileName({ data: { fullName: name } }),
    onSuccess: (r) => {
      r.ok ? toast.success(r.message) : toast.error(r.message);
      void qc.invalidateQueries({ queryKey: ["my-settings"] });
      void qc.invalidateQueries({ queryKey: ["my-access"] });
    },
  });

  const saveTheme = useMutation({
    mutationFn: (v: "system" | "light" | "dark") => saveMySettings({ data: { theme: v } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-settings"] }),
  });

  const changePassword = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    },
    onSuccess: () => {
      setPassword("");
      toast.success("Password changed");
    },
    onError: (e: Error) => toast.error(e.message || "Password change failed"),
  });

  return (
    <div className="space-y-4">
      <Panel title="Account">
        <Field label="Email">
          <Input value={data?.email ?? ""} readOnly className="bg-muted/40" />
        </Field>
        <Field label="Full name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
        </Field>
        <Button onClick={() => saveName.mutate()} disabled={saveName.isPending} className="gap-2">
          {saveName.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          Save name
        </Button>
      </Panel>

      <Panel title="Theme">
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { key: "light" as const, label: "Light", icon: Sun },
              { key: "dark" as const, label: "Dark", icon: Moon },
              { key: "system" as const, label: "System", icon: Settings2 },
            ]
          ).map((t) => {
            const Icon = t.icon;
            return (
              <Button
                key={t.key}
                variant={theme === t.key ? "default" : "outline"}
                className="h-11 gap-2"
                onClick={() => {
                  setTheme(t.key);
                  applyTheme(t.key);
                  saveTheme.mutate(t.key);
                }}
              >
                <Icon className="size-4" />
                {t.label}
              </Button>
            );
          })}
        </div>
      </Panel>

      <Panel title="Password">
        <Field label="New password (at least 8 characters)">
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </Field>
        <Button
          onClick={() => changePassword.mutate()}
          disabled={password.length < 8 || changePassword.isPending}
          className="gap-2"
        >
          {changePassword.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <KeyRound className="size-4" />
          )}
          Update password
        </Button>
      </Panel>
    </div>
  );
}
