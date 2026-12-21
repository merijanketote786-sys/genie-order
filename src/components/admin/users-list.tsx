import { Avatar, EmptyRow, FilterChips, LoadingRow, Pill, useConfirm } from "@/components/admin/parts";
import { CreateUserDialog, PasswordDialog } from "@/components/admin/user-dialogs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  adoptAppUser,
  approveSignup,
  confirmUserEmail,
  deleteAppUser,
  detachAppUser,
  getMyAccess,
  listAppUsers,
  updateUserAccess,
  type AdminUserRow,
} from "@/lib/admin.functions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, MailCheck, MoreVertical, Search, ShieldCheck, Trash2, UserCheck, UserPlus, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

export type UserFilter = "all" | "pending" | "unconfirmed" | "blocked" | "admins";

type Result = { ok: boolean; message: string };

/**
 * business = the admin's own team only (create, role, block, password, delete).
 * platform = every account on HB POS (Super Admin): adds signup approval and moving accounts between businesses.
 */
export function UsersList({ scope, businessName, initialFilter = "all" }: { scope: "business" | "platform"; businessName?: (workspaceId: string | null) => string; initialFilter?: UserFilter }) {
  const platform = scope === "platform";
  const users = useQuery({ queryKey: ["admin-users"], queryFn: () => listAppUsers() });
  const access = useQuery({ queryKey: ["my-access"], queryFn: () => getMyAccess(), staleTime: 5 * 60 * 1000 });
  const myEmail = access.data?.email ?? "";
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<UserFilter>(initialFilter);
  const [pwUser, setPwUser] = useState<AdminUserRow | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const { confirm, dialog } = useConfirm();
  const qc = useQueryClient();

  const done = (keys: string[]) => (res: Result) => {
    if (!res.ok) return void toast.error(res.message);
    toast.success(res.message);
    keys.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  };
  const access_ = useMutation({
    mutationFn: (input: { userId: string; role?: "admin" | "staff"; isActive?: boolean }) => updateUserAccess({ data: input }),
    onSuccess: done(["admin-users", "admin-stats", "pos-members"]),
    onError: () => toast.error("Update failed. Please try again."),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => deleteAppUser({ data: { userId } }),
    onSuccess: done(["admin-users", "admin-stats", "pos-members", "member-sections"]),
    onError: () => toast.error("Could not delete user."),
  });
  const confirmEmail = useMutation({
    mutationFn: (userId: string) => confirmUserEmail({ data: { userId } }),
    onSuccess: done(["admin-users"]),
    onError: () => toast.error("Could not confirm email."),
  });
  const approve = useMutation({
    mutationFn: (userId: string) => approveSignup({ data: { userId } }),
    onSuccess: done(["admin-users"]),
    onError: () => toast.error("Could not approve signup."),
  });
  const adopt = useMutation({
    mutationFn: (userId: string) => adoptAppUser({ data: { userId } }),
    onSuccess: done(["admin-users", "pos-members", "sub-list"]),
    onError: () => toast.error("Could not move user."),
  });
  const detach = useMutation({
    mutationFn: (userId: string) => detachAppUser({ data: { userId } }),
    onSuccess: done(["admin-users", "pos-members", "sub-list"]),
    onError: () => toast.error("Could not move user."),
  });
  const busy = access_.isPending || remove.isPending || confirmEmail.isPending || approve.isPending || adopt.isPending || detach.isPending;

  const all = useMemo(() => {
    const list = users.data?.ok ? users.data.users : [];
    return platform ? list : list.filter((u) => !u.separate);
  }, [users.data, platform]);
  const match = (u: AdminUserRow, f: UserFilter) =>
    f === "pending" ? u.pending : f === "unconfirmed" ? !u.confirmed : f === "blocked" ? !u.isActive : f === "admins" ? u.role === "admin" : true;
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((u) => match(u, filter) && (!q || `${u.email} ${u.fullName} ${platform && businessName ? businessName(u.workspaceId) : ""}`.toLowerCase().includes(q)));
  }, [all, filter, search, platform, businessName]);
  const count = (f: UserFilter) => all.filter((u) => match(u, f)).length;
  const chips: { key: UserFilter; label: string; count: number }[] = [
    { key: "all", label: platform ? "All accounts" : "All team", count: all.length },
    ...(platform ? [{ key: "pending" as const, label: "Waiting approval", count: count("pending") }] : []),
    { key: "unconfirmed", label: "Email not confirmed", count: count("unconfirmed") },
    { key: "admins", label: "Admins", count: count("admins") },
    { key: "blocked", label: "Blocked", count: count("blocked") },
  ];

  return (
    <section className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={platform ? "Search name, email or business" : "Search name or email"} aria-label="Search users" className="h-11 pl-9" />
        </div>
        {!platform ? <Button className="h-11 shrink-0 gap-1.5" onClick={() => setShowCreate(true)}><UserPlus className="size-4" /> <span className="hidden sm:inline">New user</span><span className="sm:hidden">New</span></Button> : null}
      </div>
      <FilterChips label="Filter users" value={filter} onChange={setFilter} options={chips} />

      {users.isLoading ? <LoadingRow>Loading users…</LoadingRow>
        : !users.data?.ok ? <div className="glass-panel rounded-2xl px-4 py-6 text-sm text-destructive">Could not load users. {users.data?.message}</div>
        : rows.length === 0 ? <EmptyRow>No users match this search or filter.</EmptyRow>
        : (
          <ul className="space-y-2">
            {rows.map((u) => {
              const self = !!myEmail && u.email === myEmail;
              const name = u.fullName || u.email;
              return (
                <li key={u.id} className="glass-panel rounded-2xl p-3">
                  <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3">
                    <Avatar name={name} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{u.fullName || "—"}{self ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span> : null}</p>
                      <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Pill tone={u.role === "admin" ? "primary" : "muted"}>{u.role === "admin" ? "Admin" : "Staff"}</Pill>
                        <Pill tone={u.isActive ? "success" : "danger"}>{u.isActive ? "Active" : "Blocked"}</Pill>
                        {!u.confirmed ? <Pill tone="danger">Email not confirmed</Pill> : null}
                        {u.pending ? <Pill tone="warning">Waiting approval</Pill> : null}
                        {platform && businessName ? <Pill tone="muted">{businessName(u.workspaceId)}</Pill> : null}
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">Last login: {u.lastSignInAt ? new Date(u.lastSignInAt).toLocaleString() : "Never"}</p>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="icon-sm" className="shrink-0" aria-label={`Actions for ${u.email}`}><MoreVertical className="size-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuItem className="gap-2" onSelect={() => setPwUser(u)}><KeyRound className="size-4" /> Password</DropdownMenuItem>
                        {!self ? (
                          <>
                            <DropdownMenuItem className="gap-2" disabled={busy} onSelect={() => access_.mutate({ userId: u.id, role: u.role === "admin" ? "staff" : "admin" })}>
                              <ShieldCheck className="size-4" /> {u.role === "admin" ? "Remove admin" : "Make admin"}
                            </DropdownMenuItem>
                            <DropdownMenuItem className="gap-2" disabled={busy} onSelect={() => access_.mutate({ userId: u.id, isActive: !u.isActive })}>
                              {u.isActive ? <UserX className="size-4" /> : <UserCheck className="size-4" />} {u.isActive ? "Block" : "Unblock"}
                            </DropdownMenuItem>
                            {platform && u.separate ? (
                              <DropdownMenuItem className="gap-2" disabled={busy} onSelect={() => confirm({ title: "Move into your business?", body: `${u.email} will become staff in your own business. Their admin rights and their own separate account will end.`, confirmLabel: "Make my staff", run: () => adopt.mutate(u.id) })}>
                                <UserPlus className="size-4" /> Make my staff
                              </DropdownMenuItem>
                            ) : null}
                            {platform && !u.separate ? (
                              <DropdownMenuItem className="gap-2" disabled={busy} onSelect={() => confirm({ title: "Give a separate account?", body: `${u.email} will become admin of a new empty POS account and lose access to your data. Activate it later in Businesses.`, confirmLabel: "Separate account", run: () => detach.mutate(u.id) })}>
                                <UserX className="size-4" /> Separate account
                              </DropdownMenuItem>
                            ) : null}
                            {!u.separate ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem className="gap-2 text-destructive focus:text-destructive" disabled={busy} onSelect={() => confirm({ title: "Delete this user?", body: `${u.email} will lose all access and only see the sign-in page. Their past bills stay in your records.`, confirmLabel: "Delete user", danger: true, run: () => remove.mutate(u.id) })}>
                                  <Trash2 className="size-4" /> Delete
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {!u.confirmed || (platform && u.pending) ? (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                      {!u.confirmed ? (
                        <Button size="sm" className="gap-1.5" disabled={busy} onClick={() => confirm({ title: "Confirm this email?", body: `${u.email} will be able to sign in right away, without the email link.`, confirmLabel: "Confirm email", run: () => confirmEmail.mutate(u.id) })}>
                          <MailCheck className="size-3.5" /> Confirm email
                        </Button>
                      ) : null}
                      {platform && u.pending ? (
                        <Button size="sm" className="gap-1.5" disabled={busy} onClick={() => approve.mutate(u.id)}><UserCheck className="size-3.5" /> Approve signup</Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

      <p className="px-1 text-xs text-muted-foreground">Old passwords are never visible to anyone. Set a new password or send a reset link. Blocked users cannot see any data.</p>
      <PasswordDialog user={pwUser} onClose={() => setPwUser(null)} />
      <CreateUserDialog open={showCreate} onClose={() => setShowCreate(false)} />
      {dialog}
    </section>
  );
}
