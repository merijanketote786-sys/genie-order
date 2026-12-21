import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  getWorkspaceSettings,
  listMemberSections,
  saveMemberSections,
  saveWorkspaceSettings,
} from "@/lib/settings.functions";
import { listAppUsers, deleteAppUser } from "@/lib/admin.functions";
import { listPosMembers, setPosMemberRole, setPosMemberPerms, setPosMemberStores, POS_ROLES, POS_PERM_GROUPS, ROLE_PERMS } from "@/lib/pos-access.functions";
import { toggleStoreAccess } from "@/lib/store-access";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Loader2, Save, SlidersHorizontal, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

/** usersOnly = only roles & access; detailsOnly = only the business details form. Lists the admin's own business only. */
export function AdminWorkspaceSettings({ onAddUser, usersOnly, detailsOnly }: { onAddUser?: () => void; usersOnly?: boolean; detailsOnly?: boolean } = {}) {
  const qc = useQueryClient();
  const ws = useQuery({ queryKey: ["workspace-settings"], queryFn: () => getWorkspaceSettings() });
  const users = useQuery({ queryKey: ["admin-users"], queryFn: () => listAppUsers() });
  const members = useQuery({ queryKey: ["member-sections"], queryFn: () => listMemberSections() });
  const posMembers = useQuery({ queryKey: ["pos-members"], queryFn: () => listPosMembers() });
  const posRoleOf = (id: string) => posMembers.data?.members.find((m) => m.id === id)?.role;
  const delUser = useMutation({
    mutationFn: (userId: string) => deleteAppUser({ data: { userId } }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(r.message);
      toast.success("User deleted");
      ["admin-users", "pos-members", "member-sections", "admin-stats"].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: () => toast.error("Could not delete user"),
  });
  const posPermsOf = (id: string): string[] => {
    const m = posMembers.data?.members.find((x) => x.id === id);
    return m?.perms ?? ROLE_PERMS[m?.role ?? "manager"] ?? [];
  };
  const setPerms = useMutation({
    mutationFn: (v: { userId: string; perms: string[] }) => setPosMemberPerms({ data: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["pos-members"] }),
    onError: () => toast.error("Could not save POS access"),
  });
  const togglePerm = (userId: string, key: string) => {
    const cur = posPermsOf(userId);
    setPerms.mutate({ userId, perms: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] });
  };
  const posStores = posMembers.data?.stores ?? [];
  const storeAccessOf = (id: string) => {
    const m = posMembers.data?.members.find((x) => x.id === id);
    return { ids: m?.storeIds ?? null, def: m?.defaultStoreId ?? null };
  };
  const setStores = useMutation({
    mutationFn: (v: { userId: string; storeIds: string[] | null; defaultStoreId: string | null }) => setPosMemberStores({ data: v }),
    onSuccess: () => { toast.success("Store access saved"); void qc.invalidateQueries({ queryKey: ["pos-members"] }); },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save store access"),
  });
  const toggleStore = (userId: string, storeId: string) => {
    const { ids, def } = storeAccessOf(userId);
    const r = toggleStoreAccess(posStores.map((s) => s.id), { storeIds: ids, defaultStoreId: def }, storeId);
    if ("error" in r) return toast.error(r.error);
    setStores.mutate({ userId, ...r });
  };
  const setRole = useMutation({
    mutationFn: (v: { userId: string; role: (typeof POS_ROLES)[number] }) => setPosMemberRole({ data: v }),
    onSuccess: () => {
      toast.success("POS role saved");
      void qc.invalidateQueries({ queryKey: ["pos-members"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save role"),
  });

  const [form, setForm] = useState({
    businessName: "",
    businessPhone: "",
    businessAddress: "",
    currency: "Rs",
    invoicePrefix: "INV-",
    orderNumberStart: "370",
    defaultDelivery: "",
    defaultPaymentMethod: "COD" as "COD" | "CC",
  });

  useEffect(() => {
    const s = ws.data?.settings;
    if (!s) return;
    setForm({
      businessName: s.businessName,
      businessPhone: s.businessPhone,
      businessAddress: s.businessAddress,
      currency: s.currency,
      invoicePrefix: s.invoicePrefix,
      orderNumberStart: String(s.orderNumberStart),
      defaultDelivery: s.defaultDelivery,
      defaultPaymentMethod: s.defaultPaymentMethod,
    });
  }, [ws.data]);

  const save = useMutation({
    mutationFn: () =>
      saveWorkspaceSettings({
        data: {
          businessName: form.businessName,
          businessPhone: form.businessPhone,
          businessAddress: form.businessAddress,
          currency: form.currency,
          invoicePrefix: form.invoicePrefix,
          orderNumberStart: Number(form.orderNumberStart) || 370,
          defaultDelivery: form.defaultDelivery,
          defaultPaymentMethod: form.defaultPaymentMethod,
        },
      }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.message);
        void qc.invalidateQueries({ queryKey: ["workspace-settings"] });
      } else toast.error(res.message);
    },
    onError: () => toast.error("Save failed, please try again."),
  });

  const saveSections = useMutation({
    mutationFn: (v: { userId: string; allowedSections: string[] }) => saveMemberSections({ data: v }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.message);
        void qc.invalidateQueries({ queryKey: ["member-sections"] });
      } else toast.error(res.message);
    },
  });

  const rawSectionsFor = (userId: string) =>
    members.data?.members?.find((m) => m.userId === userId)?.allowedSections ?? [];
  const sectionsFor = (userId: string) => rawSectionsFor(userId).filter((k) => !k.startsWith("!"));
  const markersFor = (userId: string) => rawSectionsFor(userId).filter((k) => k.startsWith("!"));
  const toggleSide = (userId: string, marker: string) => {
    const m = markersFor(userId);
    const nextM = m.includes(marker) ? m.filter((k) => k !== marker) : [...m, marker];
    saveSections.mutate({ userId, allowedSections: [...sectionsFor(userId), ...nextM] });
  };

  return (
    <section className="space-y-4">
      <div className={usersOnly ? "hidden" : "glass-panel space-y-4 rounded-2xl p-4"}>
        <div className="flex items-center gap-2">
          <Building2 className="size-4 text-primary" />
          <h3 className="font-display text-sm font-bold">Business details</h3>
        </div>

        {ws.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Business name">
              <Input
                value={form.businessName}
                onChange={(e) => setForm((f) => ({ ...f, businessName: e.target.value }))}
                placeholder="HB Chemicals Pakistan"
              />
            </Field>
            <Field label="Phone">
              <Input
                value={form.businessPhone}
                onChange={(e) => setForm((f) => ({ ...f, businessPhone: e.target.value }))}
                placeholder="03xx-xxxxxxx"
              />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <Input
                value={form.businessAddress}
                onChange={(e) => setForm((f) => ({ ...f, businessAddress: e.target.value }))}
                placeholder="Shop / office address"
              />
            </Field>
            <Field label="Currency">
              <Input
                value={form.currency}
                onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value }))}
                placeholder="Rs"
              />
            </Field>
          </div>
        )}

        <Button onClick={() => save.mutate()} disabled={save.isPending} className="w-full gap-2 sm:w-auto">
          {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          Save business details
        </Button>
      </div>

      <div className={detailsOnly ? "hidden" : "glass-panel space-y-3 rounded-2xl p-4"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-primary" />
            <h3 className="font-display text-sm font-bold">Users and feature access</h3>
          </div>
          {onAddUser ? (
            <Button size="sm" className="gap-1.5" onClick={onAddUser}>
              <UserPlus className="size-4" /> Add user
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          Add as many users as you need. Turn POS access on or off for each user, and choose their POS
          role to control what they can do inside POS.
        </p>

        {users.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading users…
          </p>
        ) : (
          <div className="space-y-3">
            {(users.data?.users ?? []).filter((u) => !u.separate).map((u) => {
              const posRole = posRoleOf(u.id);
              return (
                <div key={u.id} className="rounded-xl border border-border bg-card p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{u.fullName || u.email}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{u.email}</p>
                    </div>
                    {posRole !== "admin" ? (
                      <Button type="button" size="sm" variant="outline" className="h-8 gap-1 text-destructive" disabled={delUser.isPending}
                        onClick={() => { if (window.confirm(`Delete ${u.email}? They will lose all access and only see the sign-in page.`)) delUser.mutate(u.id); }}
                        aria-label={`Delete ${u.email}`}>
                        <Trash2 className="size-3.5" /> Delete
                      </Button>
                    ) : null}
                    {posRole === "admin" ? (
                      <span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">POS: Admin (full access)</span>
                    ) : (
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                        POS role
                        <select
                          value={posRole ?? "manager"}
                          onChange={(e) => setRole.mutate({ userId: u.id, role: e.target.value as (typeof POS_ROLES)[number] })}
                          className="h-8 rounded-md border border-border bg-background px-2 text-xs capitalize text-foreground"
                          aria-label={`POS role for ${u.email}`}
                        >
                          {POS_ROLES.map((r) => (
                            <option key={r} value={r} className="capitalize">{r}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {posRole !== "admin" ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-background/50 p-2">
                      <span className="text-[11px] font-bold uppercase text-muted-foreground">Access</span>
                      {(() => {
                        const on = !markersFor(u.id).includes("!pos");
                        return (
                          <Button type="button" size="sm" variant={on ? "default" : "outline"} className="h-8 px-3 text-[11px]"
                            disabled={saveSections.isPending} onClick={() => toggleSide(u.id, "!pos")} aria-pressed={on}>
                            {on ? "✓ POS access on" : "POS access off"}
                          </Button>
                        );
                      })()}
                    </div>
                  ) : null}
                  {posRole && posRole !== "admin" && posStores.length ? (() => {
                    const { ids, def } = storeAccessOf(u.id);
                    const allowed = (sid: string) => ids === null || ids.includes(sid);
                    const onCount = posStores.filter((st) => allowed(st.id)).length;
                    return (
                      <div className="mt-2 rounded-lg border border-border bg-background/50 p-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase text-muted-foreground">Stores ({ids === null ? "all" : `${onCount} of ${posStores.length}`})</span>
                          <label className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                            Default store
                            <select
                              value={def ?? ""}
                              disabled={setStores.isPending}
                              onChange={(e) => setStores.mutate({ userId: u.id, storeIds: ids, defaultStoreId: e.target.value || null })}
                              className="h-8 max-w-44 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                              aria-label={`Default store for ${u.email}`}
                            >
                              <option value="">Not set</option>
                              {posStores.filter((st) => st.active && allowed(st.id)).map((st) => (
                                <option key={st.id} value={st.id}>{st.name}{st.kind === "godown" ? " (Godown)" : ""}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {posStores.map((st) => {
                            const on = allowed(st.id);
                            return (
                              <Button key={st.id} type="button" size="sm" variant={on ? "default" : "outline"} className="h-8 px-3 text-[11px]"
                                disabled={setStores.isPending} aria-pressed={on} onClick={() => toggleStore(u.id, st.id)}
                                aria-label={`${st.name} access for ${u.email}`}>
                                {on ? "✓ " : ""}{st.name}{def === st.id ? " (default)" : ""}{!st.active ? " · inactive" : ""}
                              </Button>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 text-[10px] text-muted-foreground">
                          Tap a store to turn access on or off. The default store opens first every time the POS is opened; the user can still switch to their other stores.
                          {ids !== null ? " New stores will need to be turned on here." : ""}
                        </p>
                      </div>
                    );
                  })() : null}
                  {posRole && posRole !== "admin" ? (
                    <details className="mt-3 rounded-lg border border-border bg-background/50 p-2">
                      <summary className="cursor-pointer text-xs font-semibold">POS features ({posPermsOf(u.id).length} on)</summary>
                      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {POS_PERM_GROUPS.map((g) => (
                          <div key={g.title}>
                            <p className="mb-1 text-[11px] font-bold uppercase text-muted-foreground">{g.title}</p>
                            <ul className="space-y-1">
                              {g.items.map((it) => (
                                <li key={it.key}>
                                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                                    <input type="checkbox" className="size-4 accent-primary"
                                      checked={posPermsOf(u.id).includes(it.key)}
                                      disabled={setPerms.isPending}
                                      onChange={() => togglePerm(u.id, it.key)} />
                                    {it.label}
                                  </label>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 text-[10px] text-muted-foreground">Changing the POS role resets these ticks to that role's defaults.</p>
                    </details>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <Label className="text-[11px] font-semibold uppercase text-muted-foreground">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}
