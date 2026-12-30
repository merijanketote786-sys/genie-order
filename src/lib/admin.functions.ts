import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

import { isDemoUser } from "@/lib/demo-guard";

export type AccessInfo = {
  isAdmin: boolean;
  isOwner: boolean;
  isActive: boolean;
  email: string;
  fullName: string;
};

export type AdminUserRow = {
  id: string;
  email: string;
  fullName: string;
  role: "admin" | "staff";
  isActive: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  confirmed: boolean;
  /** true when the user runs their own separate workspace (self signup) */
  separate: boolean;
  /** mobile signup waiting for owner approval */
  pending: boolean;
  /** business (workspace) the account belongs to */
  workspaceId: string | null;
};

type RpcClient = { rpc: (fn: "has_role", args: { _user_id: string; _role: "admin" }) => PromiseLike<{ data: unknown }> };

/** Password reset links may only point at this app's own sites; anything else falls back to the main domain. */
const RESET_DEFAULT_ORIGIN = "https://www.hbpos.click";
const RESET_HOSTS = new Set(["www.hbpos.click", "hbpos.click", "hbpos.lovable.app"]);
const PROJECT_ID = "988812f0-d856-4d93-97c8-0a6c99308d58";
export function resetOrigin(requested: string): string {
  try {
    const u = new URL(requested);
    const host = u.hostname.toLowerCase();
    if (u.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) return u.origin;
    if (u.protocol !== "https:" || u.port) return RESET_DEFAULT_ORIGIN;
    if (RESET_HOSTS.has(host)) return u.origin;
    const ownPreview =
      (host.endsWith(".lovable.app") || host.endsWith(".lovableproject.com")) &&
      new RegExp(`^(?:id-preview--|preview--)?${PROJECT_ID}$`).test(host.split(".")[0] ?? "");
    return ownPreview ? u.origin : RESET_DEFAULT_ORIGIN;
  } catch {
    return RESET_DEFAULT_ORIGIN;
  }
}

/** Role only (drives the UI). Account-management server functions use isAdminUser, which also refuses the public demo login. */
async function hasAdminRole(supabase: unknown, userId: string) {
  const { data } = await (supabase as RpcClient).rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  return data === true;
}

async function isAdminUser(supabase: unknown, userId: string) {
  // The shared public demo login is never an administrator of anything that touches accounts.
  if (isDemoUser(userId)) return false;
  return hasAdminRole(supabase, userId);
}

async function isPlatformOwner(supabase: unknown) {
  const { data } = await (supabase as any).rpc("is_platform_owner");
  return data === true;
}

/** Non-owner admins may only act on users inside their own workspace. */
async function canManageUser(supabase: unknown, callerId: string, targetId: string) {
  if (await isPlatformOwner(supabase)) return true;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [{ data: me }, { data: target }] = await Promise.all([
    supabaseAdmin.from("profiles").select("workspace_id").eq("id", callerId).maybeSingle(),
    supabaseAdmin.from("profiles").select("workspace_id").eq("id", targetId).maybeSingle(),
  ]);
  return Boolean(me?.workspace_id && target?.workspace_id && me.workspace_id === target.workspace_id);
}

/** The platform owner's login may only be changed by the platform owner, never by another admin of the same business. */
async function ownerAccountLocked(supabase: unknown, targetId: string) {
  if (await isPlatformOwner(supabase)) return false;
  return isPlatformOwnerAccount(targetId);
}

/** True when the account is listed in platform_owners (trusted list, not an e-mail address). */
async function isPlatformOwnerAccount(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await (supabaseAdmin as any).rpc("is_platform_owner_user", { _user_id: userId });
  return data === true;
}
const OWNER_LOCKED = "The owner account can only be changed by the owner.";

/**
 * Gives a non-admin member an explicit POS role. Without a row the database falls back to "staff"
 * (lowest role), so a missing row can never grant more than that. Existing rows are never changed.
 */
async function ensurePosStaffRole(userId: string, workspaceId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await (supabaseAdmin as any)
    .from("pos_member_roles")
    .upsert({ workspace_id: workspaceId, user_id: userId, role: "staff" }, { onConflict: "workspace_id,user_id", ignoreDuplicates: true });
  return error ? (error.message as string) : null;
}

export const getMyAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId, claims } = context;

    const [isAdmin, profile, isOwner] = await Promise.all([
      hasAdminRole(supabase, userId),
      supabase.from("profiles").select("full_name, is_active").eq("id", userId).maybeSingle(),
      isPlatformOwner(supabase),
    ]);

    const email = (claims as Record<string, unknown>)["email"];

    const emailStr = typeof email === "string" ? email : "";

    return {
      isAdmin,
      isOwner,
      isActive: profile.data?.is_active !== false,
      email: emailStr,
      fullName: profile.data?.full_name ?? "",
    } satisfies AccessInfo;
  });

export const listAppUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, users: [] as AdminUserRow[], message: "Sirf admin" };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: authData, error } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    if (error) return { ok: false as const, users: [] as AdminUserRow[], message: error.message };

    const owner = await isPlatformOwner(context.supabase);
    if (!owner) {
      const { data: me } = await supabaseAdmin.from("profiles").select("workspace_id").eq("id", context.userId).maybeSingle();
      const { data: wsRows } = await supabaseAdmin.from("profiles").select("id").eq("workspace_id", me?.workspace_id ?? "00000000-0000-0000-0000-000000000000");
      const allowed = new Set((wsRows ?? []).map((r) => r.id));
      authData.users = authData.users.filter((u) => allowed.has(u.id));
    }
    const ids = authData.users.map((u) => u.id);
    const [{ data: profiles }, { data: roles }, { data: pendingRows }] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, full_name, is_active, workspace_id").in("id", ids),
      supabaseAdmin.from("user_roles").select("user_id, role").in("user_id", ids),
      (supabaseAdmin as any).from("signup_requests").select("user_id").is("approved_at", null),
    ]);
    const pendingIds = new Set(((pendingRows ?? []) as { user_id: string }[]).map((r) => r.user_id));

    const profileMap = new Map((profiles ?? []).map((p) => [p.id, p]));
    const myWs = profileMap.get(context.userId)?.workspace_id;
    const adminIds = new Set((roles ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));

    const users: AdminUserRow[] = authData.users.map((u) => {
      const p = profileMap.get(u.id);
      return {
        id: u.id,
        email: u.email ?? "",
        fullName: p?.full_name ?? "",
        role: adminIds.has(u.id) ? "admin" : "staff",
        isActive: p?.is_active !== false,
        createdAt: u.created_at,
        lastSignInAt: u.last_sign_in_at ?? null,
        confirmed: Boolean(u.email_confirmed_at),
        separate: Boolean(p && myWs && p.workspace_id !== myWs),
        pending: pendingIds.has(u.id),
        workspaceId: p?.workspace_id ?? null,
      };
    });

    users.sort((a, b) => a.email.localeCompare(b.email));
    return { ok: true as const, users, message: "" };
  });

export const updateUserAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        role: z.enum(["admin", "staff"]).optional(),
        isActive: z.boolean().optional(),
        fullName: z.string().max(120).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Only an admin can make this change." };
    }
    if (data.userId === context.userId && (data.role === "staff" || data.isActive !== undefined)) {
      return { ok: false as const, message: "You cannot change your own access. Ask another admin." };
    }
    if (!(await canManageUser(context.supabase, context.userId, data.userId))) {
      return { ok: false as const, message: "User not found in your workspace." };
    }
    if (await ownerAccountLocked(context.supabase, data.userId)) return { ok: false as const, message: OWNER_LOCKED };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    if (data.role) {
      const { data: targetProfile } = await supabaseAdmin
        .from("profiles")
        .select("workspace_id")
        .eq("id", data.userId)
        .maybeSingle();
      const targetWs = targetProfile?.workspace_id;
      if (!targetWs) {
        return { ok: false as const, message: "Could not find the user's workspace." };
      }
      if (data.role === "admin") {
        await supabaseAdmin
          .from("user_roles")
          .upsert(
            { user_id: data.userId, role: "admin", workspace_id: targetWs },
            { onConflict: "user_id,role,workspace_id" },
          );
      } else {
        await supabaseAdmin
          .from("user_roles")
          .delete()
          .eq("user_id", data.userId)
          .eq("role", "admin");
        // A demoted admin gets an explicit lowest POS role (an existing role row is kept as is).
        const roleErr = await ensurePosStaffRole(data.userId, targetWs);
        if (roleErr) return { ok: false as const, message: "Access changed, but the POS role could not be saved: " + roleErr };
      }
      await supabaseAdmin
        .from("user_roles")
        .upsert(
          { user_id: data.userId, role: "staff", workspace_id: targetWs },
          { onConflict: "user_id,role,workspace_id" },
        );
    }


    const patch: {
      role?: string;
      is_active?: boolean;
      full_name?: string;
    } = {};
    if (data.role) patch.role = data.role;
    if (typeof data.isActive === "boolean") patch.is_active = data.isActive;
    if (typeof data.fullName === "string") patch.full_name = data.fullName;

    if (Object.keys(patch).length > 0) {
      const { error } = await supabaseAdmin.from("profiles").update(patch).eq("id", data.userId);
      if (error) return { ok: false as const, message: error.message };
    }

    return { ok: true as const, message: "Updated successfully" };
  });

/** Platform owner approves a pending mobile-number signup. */
export const approveSignup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ userId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: owner } = await (context.supabase as any).rpc("is_platform_owner");
    if (owner !== true) return { ok: false as const, message: "Only the main owner can approve signups." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any)
      .from("signup_requests")
      .update({ approved_at: new Date().toISOString() })
      .eq("user_id", data.userId);
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "Signup approved" };
  });

/** Admin manually confirms a user's email so they can sign in without the confirmation link. */
export const confirmUserEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ userId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Only an admin can confirm signups." };
    }
    const owner = await isPlatformOwner(context.supabase);
    if (!owner && !(await canManageUser(context.supabase, context.userId, data.userId))) {
      return { ok: false as const, message: "User not found in your workspace." };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, { email_confirm: true });
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "Email confirmed — the user can sign in now." };
  });

/** Platform owner moves a self-signed-up user (their own workspace) into the owner's workspace as staff. */
export const adoptAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ userId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: owner } = await (context.supabase as any).rpc("is_platform_owner");
    if (owner !== true) return { ok: false as const, message: "Only the main owner can do this." };
    if (data.userId === context.userId) return { ok: false as const, message: "You cannot move your own account." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: me }, { data: target }, { data: authUser }] = await Promise.all([
      supabaseAdmin.from("profiles").select("workspace_id").eq("id", context.userId).maybeSingle(),
      supabaseAdmin.from("profiles").select("workspace_id").eq("id", data.userId).maybeSingle(),
      supabaseAdmin.auth.admin.getUserById(data.userId),
    ]);
    void authUser;
    if (await isPlatformOwnerAccount(data.userId)) return { ok: false as const, message: "Owner accounts cannot be moved." };
    if (!me?.workspace_id || !target) return { ok: false as const, message: "User not found." };
    if (target.workspace_id === me.workspace_id) return { ok: false as const, message: "User is already in your workspace." };
    const ws = me.workspace_id;
    const sb = supabaseAdmin as any;
    const { error } = await sb.from("profiles").update({ workspace_id: ws, role: "staff" }).eq("id", data.userId);
    if (error) return { ok: false as const, message: "Could not move user: " + error.message };
    await sb.from("user_roles").delete().eq("user_id", data.userId);
    await sb.from("user_roles").insert({ user_id: data.userId, role: "staff", workspace_id: ws });
    await sb.from("pos_member_roles").delete().eq("user_id", data.userId);
    // The old business's role must not carry over; the user starts in this business as POS "staff" (lowest role).
    const roleErr = await ensurePosStaffRole(data.userId, ws);
    if (roleErr) return { ok: false as const, message: "User moved, but the POS role could not be saved (they have the lowest role until you set one): " + roleErr };
    await sb.from("user_settings").update({ workspace_id: ws }).eq("user_id", data.userId);
    await sb.from("label_settings").update({ workspace_id: ws }).eq("user_id", data.userId);
    return { ok: true as const, message: "User added to your workspace as staff" };
  });

/** Platform owner moves a staff user out into their own separate workspace, where they become admin. */
export const detachAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ userId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: owner } = await (context.supabase as any).rpc("is_platform_owner");
    if (owner !== true) return { ok: false as const, message: "Only the main owner can do this." };
    if (data.userId === context.userId) return { ok: false as const, message: "You cannot move your own account." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: target }, { data: authUser }] = await Promise.all([
      supabaseAdmin.from("profiles").select("workspace_id").eq("id", data.userId).maybeSingle(),
      supabaseAdmin.auth.admin.getUserById(data.userId),
    ]);
    void authUser;
    if (await isPlatformOwnerAccount(data.userId)) return { ok: false as const, message: "Owner accounts cannot be moved." };
    if (!target) return { ok: false as const, message: "User not found." };
    if (target.workspace_id === data.userId) return { ok: false as const, message: "User already has a separate account." };
    const ws = data.userId;
    const sb = supabaseAdmin as any;
    const { error } = await sb.from("profiles").update({ workspace_id: ws, role: "admin" }).eq("id", data.userId);
    if (error) return { ok: false as const, message: "Could not move user: " + error.message };
    await sb.from("user_roles").delete().eq("user_id", data.userId);
    await sb.from("user_roles").insert({ user_id: data.userId, role: "admin", workspace_id: ws });
    // The user becomes admin of their own business (admin is resolved from user_roles, not from this table),
    // so the old business's POS role is simply dropped. No role row is left that could grant anything else.
    await sb.from("pos_member_roles").delete().eq("user_id", data.userId);
    await sb.from("user_settings").update({ workspace_id: ws }).eq("user_id", data.userId);
    await sb.from("label_settings").update({ workspace_id: ws }).eq("user_id", data.userId);
    // new separate workspace starts inactive until the owner activates it in Subscriptions
    await sb.from("workspace_subscriptions").upsert({ workspace_id: ws, expires_at: new Date().toISOString() }, { onConflict: "workspace_id", ignoreDuplicates: true });
    return { ok: true as const, message: "User moved to a separate account" };
  });

/** Admin removes a user: access ends immediately and they only see the sign-in page. */
export const deleteAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ userId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Only an admin can delete users." };
    }
    if (data.userId === context.userId) return { ok: false as const, message: "You cannot delete your own account." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: me }, { data: target }, { data: authUser }] = await Promise.all([
      supabaseAdmin.from("profiles").select("workspace_id").eq("id", context.userId).maybeSingle(),
      supabaseAdmin.from("profiles").select("workspace_id").eq("id", data.userId).maybeSingle(),
      supabaseAdmin.auth.admin.getUserById(data.userId),
    ]);
    if (!target || target.workspace_id !== me?.workspace_id) return { ok: false as const, message: "User not found in your workspace." };
    void authUser;
    if (await isPlatformOwnerAccount(data.userId)) return { ok: false as const, message: "The owner account cannot be deleted." };
    await supabaseAdmin.from("profiles").update({ is_active: false }).eq("id", data.userId);
    await supabaseAdmin.from("user_roles").delete().eq("user_id", data.userId);
    await (supabaseAdmin as any).from("pos_member_roles").delete().eq("user_id", data.userId);
    // Soft delete keeps their past bills/orders linked, but the login is gone and sessions stop working.
    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId, true);
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "User deleted" };
  });

/** Admin sets a new password for a user. Existing passwords are hashed and can never be read back. */
export const setUserPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        password: z.string().min(8).max(72),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Only an admin can make this change." };
    }
    if (!(await canManageUser(context.supabase, context.userId, data.userId))) {
      return { ok: false as const, message: "User not found in your workspace." };
    }
    if (await ownerAccountLocked(context.supabase, data.userId)) return { ok: false as const, message: OWNER_LOCKED };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, {
      password: data.password,
    });
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "New password set successfully" };
  });

/** Sends the user an email with a password reset link. */
export const sendPasswordReset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z.object({ userId: z.string().uuid(), redirectTo: z.string().url() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Only an admin can do this." };
    }
    if (!(await canManageUser(context.supabase, context.userId, data.userId))) {
      return { ok: false as const, message: "User not found in your workspace." };
    }
    if (await ownerAccountLocked(context.supabase, data.userId)) return { ok: false as const, message: OWNER_LOCKED };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: target } = await supabaseAdmin.auth.admin.getUserById(data.userId);
    const email = target?.user?.email;
    if (!email) return { ok: false as const, message: "This user has no email address." };
    const { error } = await supabaseAdmin.auth.resetPasswordForEmail(email, {
      redirectTo: `${resetOrigin(data.redirectTo)}/reset-password`,
    });
    if (error) return { ok: false as const, message: error.message };
    return { ok: true as const, message: "Reset link sent by email" };
  });

/* ---------------------------- dashboard stats --------------------------- */

async function workspaceOf(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("workspace_id")
    .eq("id", userId)
    .maybeSingle();
  return data?.workspace_id ?? userId;
}

export type AdminStats = {
  users: number;
  activeUsers: number;
  blockedUsers: number;
  admins: number;
  invoices: number;
  invoicesToday: number;
  customers: number;
  unpaidInvoices: number;
  unpaidAmount: number;
  products: number;
  lastSyncAt: string | null;
};

export const getAdminStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, stats: null, message: "Sirf admin" };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ws = await workspaceOf(context.userId);
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const count = async (table: "customers" | "products") => {
      const { count: c } = await supabaseAdmin
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", ws);
      return c ?? 0;
    };
    const sales = () =>
      supabaseAdmin
        .from("pos_sales")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", ws)
        .eq("doc_type", "sale")
        .neq("status", "cancelled");

    const [customers, products, { count: invoices }, { count: invoicesToday }, { data: unpaid }, { data: lastSync }, { data: profiles }, { data: roles }] =
      await Promise.all([
        count("customers"),
        count("products"),
        sales(),
        sales().gte("created_at", startOfDay.toISOString()),
        supabaseAdmin
          .from("pos_sales")
          .select("balance")
          .eq("workspace_id", ws)
          .eq("doc_type", "sale")
          .neq("status", "cancelled")
          .gt("balance", 0)
          .limit(5000),
        supabaseAdmin
          .from("sync_logs")
          .select("synced_at")
          .eq("workspace_id", ws)
          .order("synced_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabaseAdmin.from("profiles").select("id, is_active").eq("workspace_id", ws),
        supabaseAdmin.from("user_roles").select("user_id, role").eq("role", "admin"),
      ]);

    const memberIds = new Set((profiles ?? []).map((p) => p.id));
    const stats: AdminStats = {
      users: profiles?.length ?? 0,
      activeUsers: (profiles ?? []).filter((p) => p.is_active !== false).length,
      blockedUsers: (profiles ?? []).filter((p) => p.is_active === false).length,
      admins: (roles ?? []).filter((r) => memberIds.has(r.user_id)).length,
      invoices: invoices ?? 0,
      invoicesToday: invoicesToday ?? 0,
      customers,
      unpaidInvoices: unpaid?.length ?? 0,
      unpaidAmount: (unpaid ?? []).reduce((sum, r) => sum + Number(r.balance ?? 0), 0),
      products,
      lastSyncAt: lastSync?.synced_at ?? null,
    };

    return { ok: true as const, stats, message: "" };
  });

/* --------------------------- user create/delete -------------------------- */

export const createAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        email: z.string().email().optional(),
        phone: z.string().max(20).optional(),
        fullName: z.string().max(120).optional(),
        password: z.string().min(8).max(72).optional(),
        role: z.enum(["admin", "staff"]).default("staff"),
        invite: z.boolean().default(false),
        redirectTo: z.string().url().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Sirf admin naya user bana sakta hai." };
    }
    // Phone number ko wahi internal email ID di jati hai jo sign-in page use karta hai,
    // taake staff apne number + password se login kar sake.
    let email = data.email;
    if (data.phone) {
      let digits = data.phone.replace(/\D/g, "");
      if (digits.startsWith("0")) digits = "92" + digits.slice(1);
      if (!digits.startsWith("92")) digits = "92" + digits;
      if (digits.length < 11) return { ok: false as const, message: "Enter a valid mobile number (e.g. 03001234567)" };
      email = `p${digits}@phone.hbchemicalspakistan.com`;
    }
    if (!email) return { ok: false as const, message: "Enter an email or mobile number." };
    const invite = data.invite && !data.phone; // phone users cannot receive invite emails
    if (!invite && !data.password) {
      return { ok: false as const, message: "Enter a password or send an invite email." };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ws = await workspaceOf(context.userId);

    let userId: string | null = null;
    if (invite) {
      // Invite links may only return to this app's own sites.
      const ALLOWED_ORIGINS = ["https://www.hbpos.click", "https://hbpos.click", "https://hbpos.lovable.app"];
      let redirectTo: string | undefined;
      if (data.redirectTo) {
        try {
          const u = new URL(data.redirectTo);
          const okHost = ALLOWED_ORIGINS.includes(u.origin) || /^https:\/\/[a-z0-9-]+\.lovable\.app$/.test(u.origin) || /^https:\/\/[a-z0-9-]+\.lovableproject\.com$/.test(u.origin);
          if (okHost) redirectTo = u.origin + u.pathname;
        } catch { /* ignored */ }
        if (!redirectTo) return { ok: false as const, message: "Invalid invite return link." };
      }
      // Limit invitation emails so the app cannot be used to mail people in bulk.
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const { count } = await supabaseAdmin.from("audit_log").select("id", { count: "exact", head: true })
        .eq("workspace_id", ws).eq("action", "invite_user").gte("created_at", since);
      if ((count ?? 0) >= 10) return { ok: false as const, message: "Daily invite limit reached (10). Create the user with a password instead." };
      const { data: res, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
        redirectTo,
        data: { full_name: data.fullName ?? "" },
      });
      if (error) return { ok: false as const, message: error.message };
      userId = res.user?.id ?? null;
      await supabaseAdmin.from("audit_log").insert({ workspace_id: ws, action: "invite_user", entity: "user", entity_id: userId, created_by: context.userId });
    } else {
      const { data: res, error } = await supabaseAdmin.auth.admin.createUser({
        email,
        password: data.password!,
        email_confirm: true,
        user_metadata: { full_name: data.fullName ?? "" },
      });
      if (error) return { ok: false as const, message: error.message };
      userId = res.user?.id ?? null;
    }

    if (!userId) return { ok: false as const, message: "User was created, but the id was not found." };

    await supabaseAdmin
      .from("profiles")
      .update({
        workspace_id: ws,
        full_name: data.fullName ?? "",
        role: data.role,
      })
      .eq("id", userId);

    // keep role rows in the same workspace as the profile
    await supabaseAdmin.from("user_roles").update({ workspace_id: ws }).eq("user_id", userId);

    if (data.role === "admin") {
      await supabaseAdmin
        .from("user_roles")
        .upsert(
          { user_id: userId, role: "admin", workspace_id: ws },
          { onConflict: "user_id,role,workspace_id" },
        );
    }

    // The signup trigger (handle_new_user) gives every new login an "admin" role row, and the update above
    // moved it into this business. A staff account must not keep it.
    let roleWarning = "";
    if (data.role !== "admin") {
      await supabaseAdmin.from("user_roles").delete().eq("user_id", userId).eq("role", "admin");
      await supabaseAdmin
        .from("user_roles")
        .upsert({ user_id: userId, role: "staff", workspace_id: ws }, { onConflict: "user_id,role,workspace_id" });
      // Explicit lowest POS role; the admin can raise it in Settings > Users.
      const roleErr = await ensurePosStaffRole(userId, ws);
      if (roleErr) roleWarning = " (POS role could not be saved; the user has the lowest role)";
    }

    // admin-created accounts never need signup approval
    await (supabaseAdmin as any).from("signup_requests").delete().eq("user_id", userId);

    return {
      ok: true as const,
      message:
        (invite
          ? "Invite email bhej diya"
          : data.phone
            ? "Naya user ban gaya — woh apne mobile number aur password se sign in karega"
            : "Naya user ban gaya") + roleWarning,
    };
  });

/* ------------------------------ CSV export ------------------------------ */

function toCsv(rows: Record<string, unknown>[]) {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]!);
  const esc = (v: unknown) => {
    const s = v == null ? "" : typeof v === "number" ? String(v) : /^[=+\-@\t\r]/.test(String(v)) ? `'${String(v)}` : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\n");
}

export const exportRecordsCsv = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z.object({ kind: z.enum(["pos_sales", "customers", "products"]) }).parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!(await isAdminUser(context.supabase, context.userId))) {
      return { ok: false as const, message: "Sirf admin export kar sakta hai." };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ws = await workspaceOf(context.userId);

    const columns: Record<string, string> = {
      pos_sales: "doc_number, doc_type, status, customer_name, customer_phone, subtotal, discount_total, tax_total, grand_total, paid_total, balance, payment_status, created_at",
      customers: "name, phone, city, address, created_at",
      products: "name, unit, sale_price, p100_staff_price, p250_staff_price, p500_staff_price, stock, updated_at",
    };

    const { data: rows, error } = await supabaseAdmin
      .from(data.kind)
      .select(columns[data.kind]!)
      .eq("workspace_id", ws)
      .limit(5000);
    if (error) return { ok: false as const, message: error.message };

    return {
      ok: true as const,
      fileName: `${data.kind === "pos_sales" ? "pos-invoices" : data.kind}-${new Date().toISOString().slice(0, 10)}.csv`,
      csv: toCsv((rows ?? []) as unknown as Record<string, unknown>[]),
      rows: rows?.length ?? 0,
      message: "",
    };
  });
