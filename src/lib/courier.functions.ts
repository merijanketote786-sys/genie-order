import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fetchAll } from "./fetch-all";
import { capabilitiesFor, splitCredentials, validateCustomConfig, type CustomCourierConfig } from "./courier-config";
import { checkOutboundUrl } from "./outbound-guard";
import { COURIER_FIELDS } from "./courier-ui";
import { credentialSummary } from "./courier-vault";
import { POSTEX_BUCKETS, POSTEX_BUCKET_KEYS, postexDashboard } from "./postex-dashboard";
import { CRM_VIEW_KEYS, CRM_VIEWS, OPEN_STATUSES } from "./courier-crm";
import { BOOKING_FILTERS, DELIVERY_FILTERS, PAYMENT_FILTERS, duplicateShipmentError, shipmentFieldErrors, statusesFor, summarize } from "./shipment-rules";

type Ctx = { supabase: any; userId: string };

type Perm = "view_pos" | "create_sale" | "admin";
const guard = async (ctx: Ctx, perm: Perm) => (await import("./courier-guard.server")).guard(ctx, perm);

function newToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/* ---------- Courier accounts (admin) ---------- */

const COURIERS = ["postex", "trax", "leopards", "tcs", "mnp", "manual", "confirmflow", "custom"] as const;

async function audit(a: any, ws: string, userId: string, action: string, id: string | null, details: Record<string, unknown>) {
  // Field names and flags only — never credential values.
  try { await a.from("audit_log").insert({ workspace_id: ws, action, entity: "pos_courier_accounts", entity_id: id, details, created_by: userId }); } catch { /* audit must not block */ }
}

/** Safe view of an account for the browser: no secret values, ever. */
function toSafeAccount(r: any, secretRow: { field_names: string[] } | null, isAdmin: boolean) {
  const summary = credentialSummary(r, secretRow);
  const config = r.courier === "custom" ? (r.config as CustomCourierConfig) : null;
  return {
    id: r.id as string, courier: r.courier as string, label: r.label as string, isActive: r.is_active as boolean, isDefault: r.is_default as boolean,
    settings: (r.settings ?? {}) as Record<string, boolean | string | string[]>,
    capabilities: capabilitiesFor(r.courier, config),
    ...(isAdmin ? {
      credentialSettings: summary.settings, secretFields: summary.secretFields, credentialsStatus: r.credentials_status as string,
      config, lastValidatedAt: (r.last_validated_at as string | null) ?? null, lastTestAt: (r.last_test_at as string | null) ?? null,
      lastTestResult: (r.last_test_result as string | null) ?? null, webhookToken: (r.webhook_token as string | null) ?? null,
    } : { credentialSettings: {}, secretFields: [], credentialsStatus: "", config: null, lastValidatedAt: null, lastTestAt: null, lastTestResult: null, webhookToken: null }),
  };
}

export const listCourierAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const sb = context.supabase as any;
    const isAdmin = !!(await sb.rpc("pos_is_admin")).data;
    const { a, ws } = await guard(context as Ctx, "view_pos");
    let { data } = await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).order("created_at");
    const notices: string[] = [];
    if (isAdmin && (data ?? []).some((r: any) => r.credentials_status === "needs_migration")) {
      const { migrateAccount } = await import("./courier-secrets.server");
      for (const r of (data ?? []).filter((x: any) => x.credentials_status === "needs_migration")) {
        const res = await migrateAccount(a, r).catch(() => ({ status: "failed" as const, reason: "Saved courier keys could not be secured." }));
        await audit(a, ws, context.userId, res.status === "failed" ? "courier_credentials_migration_failed" : "courier_credentials_migrated", r.id, res.status === "migrated" ? { fields: res.fields } : { status: res.status });
        if (res.status === "failed") notices.push(`${r.label}: ${res.reason}`);
      }
      data = (await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).order("created_at")).data;
    }
    const ids = (data ?? []).map((r: any) => r.id);
    const { data: sec } = isAdmin && ids.length ? await a.from("pos_courier_secrets").select("account_id, field_names").eq("workspace_id", ws).in("account_id", ids) : { data: [] };
    const byId = new Map(((sec ?? []) as any[]).map((x) => [x.account_id, x]));
    return { isAdmin, notices, accounts: ((data ?? []) as any[]).map((r) => toSafeAccount(r, byId.get(r.id) ?? null, isAdmin)) };
  });

/** Chooses the firm's shipping method: the courier account (ConfirmFlow or one with an API key) used by every push button. Stored as the default courier account. */
export const saveShippingMethod = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ accountId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    const { data: acc } = await a.from("pos_courier_accounts").select("id, courier, label, is_active").eq("id", data.accountId).eq("workspace_id", ws).maybeSingle();
    if (!acc || !acc.is_active) throw new Error("Choose an active courier account");
    if (acc.courier === "manual") throw new Error("Choose ConfirmFlow or a courier with an API key");
    const now = new Date().toISOString();
    await a.from("pos_courier_accounts").update({ is_default: false, updated_at: now }).eq("workspace_id", ws).neq("id", acc.id);
    const { error } = await a.from("pos_courier_accounts").update({ is_default: true, updated_at: now }).eq("id", acc.id).eq("workspace_id", ws);
    if (error) throw new Error("Could not save the shipping method");
    await audit(a, ws, context.userId, "shipping_method_selected", acc.id, { courier: acc.courier, label: acc.label });
    return { ok: true };
  });

export const saveCourierAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    id: z.string().uuid().optional(),
    courier: z.enum(COURIERS),
    label: z.string().trim().min(1).max(60),
    /** Non-secret settings (pickup codes, outbound URL…). */
    credentialSettings: z.record(z.string().max(40), z.string().max(500)).default({}),
    /** Secret changes only: a value replaces, "" removes, missing keeps the saved value. */
    secretChanges: z.record(z.string().max(80), z.string().max(4000)).default({}),
    config: z.unknown().optional(),
    settings: z.object({ autoBookOnConfirm: z.boolean().optional(), requireConfirmation: z.boolean().optional(), bookWithAccountId: z.string().max(40).optional() }),
    isActive: z.boolean(),
    isDefault: z.boolean(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    let prev: any = null;
    if (data.id) {
      prev = (await a.from("pos_courier_accounts").select("*").eq("id", data.id).eq("workspace_id", ws).maybeSingle()).data;
      if (!prev) throw new Error("Account not found");
      if (prev.courier !== data.courier) throw new Error("The courier type of an account cannot be changed");
    }
    let config: CustomCourierConfig | Record<string, never> = {};
    if (data.courier === "custom") {
      const v = validateCustomConfig(data.config);
      if (!v.config) throw new Error(v.errors[0] ?? "Courier configuration is not valid");
      config = v.config;
    }
    if (prev && data.courier === "custom") {
      const hosts = (c: unknown) => (["sandbox", "production"] as const).map((k) => {
        try { return new URL(String((c as CustomCourierConfig | null)?.baseUrls?.[k] ?? "")).host.toLowerCase(); } catch { return ""; }
      }).filter(Boolean);
      const before = hosts(prev.config);
      if (hosts(config).some((h) => !before.includes(h))) {
        const { data: sec } = await a.from("pos_courier_secrets").select("field_names").eq("account_id", prev.id).eq("workspace_id", ws).maybeSingle();
        const missing = ((sec?.field_names ?? []) as string[]).filter((f) => data.secretChanges[f] === undefined);
        if (missing.length) throw new Error("The courier address changed. Enter the saved keys again so they are not sent to a new address.");
      }
    }
    // Secret fields are never accepted through the plain settings channel.
    const { plain, secret: misplaced } = splitCredentials(data.courier, data.credentialSettings, data.courier === "custom" ? (config as CustomCourierConfig) : null);
    if (data.courier === "confirmflow" && plain["outboundUrl"]) {
      const c = checkOutboundUrl(plain["outboundUrl"]);
      if (!c.ok) throw new Error(`ConfirmFlow URL: ${c.reason}`);
    }
    if (data.isDefault) await a.from("pos_courier_accounts").update({ is_default: false }).eq("workspace_id", ws);
    const row = {
      workspace_id: ws, courier: data.courier, label: data.label, credentials: plain, settings: { ...(prev?.settings ?? {}), ...data.settings }, config,
      is_active: data.isActive, is_default: data.isDefault, updated_at: new Date().toISOString(),
      webhook_token: prev?.webhook_token ?? (data.courier === "confirmflow" || (data.courier === "custom" && (config as CustomCourierConfig).webhook.enabled) ? newToken() : null),
    };
    const { data: saved, error } = data.id
      ? await a.from("pos_courier_accounts").update(row).eq("id", data.id).eq("workspace_id", ws).select("*").single()
      : await a.from("pos_courier_accounts").insert(row).select("*").single();
    if (error || !saved) throw new Error("Could not save the courier account");
    const changes = { ...misplaced, ...data.secretChanges };
    const { saveSecrets } = await import("./courier-secrets.server");
    let fields: string[] = [];
    try {
      // Always re-run so fields the new configuration no longer uses are dropped.
      fields = await saveSecrets(a, context.userId, saved, changes);
    } catch {
      if (!data.id) await a.from("pos_courier_accounts").delete().eq("id", saved.id).eq("workspace_id", ws);
      throw new Error("Credentials could not be saved securely. Nothing was stored; please try again.");
    }
    const changedSecrets = Object.keys(changes).filter((k) => changes[k] !== undefined);
    await audit(a, ws, context.userId, data.id ? "courier_account_updated" : "courier_account_created", saved.id, {
      courier: data.courier, label: data.label, active: data.isActive, default: data.isDefault,
      ...(prev && prev.is_active !== data.isActive ? { toggled: data.isActive ? "enabled" : "disabled" } : {}),
      ...(changedSecrets.length ? { credentials_changed: changedSecrets.sort() } : {}), credential_fields: fields,
      ...(data.courier === "custom" ? { config_changed: JSON.stringify(prev?.config ?? {}) !== JSON.stringify(config) } : {}),
    });
    return { ok: true, id: saved.id as string };
  });

export const deleteCourierAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    const { data: prev } = await a.from("pos_courier_accounts").select("id, courier, label").eq("id", data.id).eq("workspace_id", ws).maybeSingle();
    if (!prev) throw new Error("Account not found");
    const { count } = await a.from("pos_shipments").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("account_id", data.id).in("status", OPEN_STATUSES);
    if (count) throw new Error(`${count} parcel${count > 1 ? "s are" : " is"} still on the way with this account. Switch it off instead, and delete it when they are finished.`);
    const { error } = await a.from("pos_courier_accounts").delete().eq("id", data.id).eq("workspace_id", ws);
    if (error) throw new Error("Could not delete the courier account");
    await audit(a, ws, context.userId, "courier_account_deleted", data.id, { courier: prev.courier, label: prev.label });
    return { ok: true };
  });

export const rotateWebhookToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    const { data: up } = await a.from("pos_courier_accounts").update({ webhook_token: newToken() }).eq("id", data.id).eq("workspace_id", ws).select("id").maybeSingle();
    if (!up) throw new Error("Account not found");
    await audit(a, ws, context.userId, "courier_webhook_url_rotated", data.id, {});
    return { ok: true };
  });

/** Admin: the pickup addresses registered with the courier, so the right code can be picked. */
export const fetchCourierAddresses = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.id).eq("workspace_id", ws).maybeSingle();
    if (!acc) throw new Error("Account not found");
    const { openAccount } = await import("./courier-core.server");
    const { adapter, ctx } = await openAccount(a, acc);
    if (!adapter.pickups) throw new Error("This courier has no address list");
    return { addresses: await adapter.pickups(ctx) };
  });

export const fetchPostexOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.id).eq("workspace_id", ws).eq("courier", "postex").eq("is_active", true).maybeSingle();
    if (!acc) throw new Error("Active PostEx account not found");
    const { credentialsFor } = await import("./courier-secrets.server");
    const { postexOptions } = await import("./courier-booking.server");
    return await postexOptions(await credentialsFor(a, acc));
  });

export const downloadPostexLabels = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const { data: rows, error } = await a.from("pos_shipments").select("id, account_id, courier, tracking_number").eq("workspace_id", ws).in("id", data.ids);
    if (error || rows?.length !== new Set(data.ids).size || rows.some((r: any) => r.courier !== "postex" || !r.tracking_number)) throw new Error("Select only PostEx shipments with tracking numbers");
    const first = rows[0];
    if (!first || rows.some((r: any) => r.account_id !== first.account_id)) throw new Error("Select shipments from one PostEx account");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).eq("id", first.account_id).maybeSingle();
    if (!acc) throw new Error("PostEx account not found");
    const { credentialsFor } = await import("./courier-secrets.server");
    const { postexAirwayBills } = await import("./courier-booking.server");
    return { pdf: await postexAirwayBills(await credentialsFor(a, acc), rows.map((r: any) => String(r.tracking_number))) };
  });

/** Admin-only security check of every courier account in the firm: names and flags only, never values. */
export const verifyCourierCredentials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    const { migrateAccount, verifyStored } = await import("./courier-secrets.server");
    let { data } = await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).order("created_at");
    for (const r of (data ?? []).filter((x: any) => x.credentials_status === "needs_migration")) {
      const res = await migrateAccount(a, r).catch(() => ({ status: "failed" as const }));
      await audit(a, ws, context.userId, res.status === "failed" ? "courier_credentials_migration_failed" : "courier_credentials_migrated", r.id, res.status === "migrated" ? { fields: res.fields } : { status: res.status });
    }
    data = (await a.from("pos_courier_accounts").select("*").eq("workspace_id", ws).order("created_at")).data;
    const results: { id: string; label: string; status: string; ok: boolean; problems: string[] }[] = [];
    for (const r of (data ?? []) as any[]) {
      const problems: string[] = [];
      try {
        const v = await verifyStored(a, r);
        if (v.plaintextFields.length) problems.push(`Unencrypted keys still in the account: ${v.plaintextFields.join(", ")}`);
        if (v.encrypted && !v.decrypts) problems.push("Saved keys cannot be unlocked with the current server key — re-enter them");
        if (v.encrypted && v.decrypts && !v.fieldsMatch) problems.push("Saved key list does not match — re-save the account");
        if (v.missing.length) problems.push(`Not saved yet: ${v.missing.join(", ")}`);
        if (v.encrypted && v.decrypts && !v.currentKey) problems.push("Uses the previous server key; it moves to the new key on next use");
        results.push({ id: r.id, label: r.label, status: r.credentials_status, ok: v.ok, problems });
      } catch {
        results.push({ id: r.id, label: r.label, status: r.credentials_status, ok: false, problems: ["The server encryption key is not available"] });
      }
    }
    await audit(a, ws, context.userId, "courier_credentials_verified", null, { accounts: results.length, problems: results.filter((x) => !x.ok).length });
    return { checkedAt: new Date().toISOString(), results };
  });

export const testCourierConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "admin");
    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.id).eq("workspace_id", ws).maybeSingle();
    if (!acc) throw new Error("Account not found");
    if (acc.last_test_at && Date.now() - new Date(acc.last_test_at).getTime() < 10_000) throw new Error("Please wait a few seconds before testing again");
    await a.from("pos_courier_accounts").update({ last_test_at: new Date().toISOString() }).eq("id", acc.id).eq("workspace_id", ws);
    const { adapterFor } = await import("./courier-adapters.server");
    const { credentialsFor } = await import("./courier-secrets.server");
    const adapter = adapterFor(acc.courier);
    let result: { ok: boolean; message: string };
    try {
      if (acc.courier === "confirmflow") {
        const creds = await credentialsFor(a, acc);
        const { testConfirmFlowKey } = await import("./confirmflow.server");
        result = creds["apiKey"] ? await testConfirmFlowKey(creds["apiKey"]) : { ok: false, message: "Save the ConfirmFlow Order API key first" };
      } else {
      const ctx = { creds: await credentialsFor(a, acc), config: acc.courier === "custom" ? (acc.config as CustomCourierConfig) : null };
      // Only the keys are needed to connect; pickup codes and the like can be chosen after the connection works.
      const missing = acc.courier === "custom" ? adapter.validateCredentials(ctx) : (COURIER_FIELDS[acc.courier] ?? []).filter((f) => f.secret && !ctx.creds[f.key]).map((f) => `Save the ${f.label} first`);
      const still = acc.courier === "custom" ? [] : adapter.validateCredentials(ctx);
      result = missing.length ? { ok: false, message: missing[0]! } : adapter.capabilities(ctx.config).testConnection === "available" ? await adapter.testConnection(ctx) : { ok: true, message: "All required credentials are saved. This courier has no test endpoint, so the keys were not checked with the courier." };
      if (result.ok && still.length) result = { ok: true, message: `${result.message}. Still needed for booking: ${still.map((x) => x.replace(/^Missing: /, "")).join(", ")}` };
      }
    } catch (e) {
      result = { ok: false, message: e instanceof Error ? e.message.slice(0, 200) : "Test failed" };
    }
    await a.from("pos_courier_accounts").update({ last_test_result: result.message.slice(0, 300), ...(result.ok ? { last_validated_at: new Date().toISOString() } : {}) }).eq("id", acc.id).eq("workspace_id", ws);
    await audit(a, ws, context.userId, "courier_connection_tested", acc.id, { ok: result.ok });
    return result;
  });

/* ---------- Shipments ---------- */

const SORTABLE = ["created_at", "doc_number", "consignee_name", "city", "cod_amount", "status", "booked_at", "courier"] as const;

export const listShipments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    search: z.string().max(80).optional(),
    saleId: z.string().uuid().optional(),
    courier: z.string().max(30).optional(),
    accountId: z.string().uuid().optional(),
    /** "crm" leaves ConfirmFlow orders out: they have their own area. */
    area: z.enum(["all", "crm"]).default("all"),
    view: z.enum(CRM_VIEW_KEYS).optional(),
    booking: z.enum(BOOKING_FILTERS).default("all"),
    delivery: z.enum(DELIVERY_FILTERS).default("all"),
    payment: z.enum(PAYMENT_FILTERS).default("all"),
    pending: z.boolean().optional(),
    bucket: z.enum(POSTEX_BUCKET_KEYS).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    sort: z.enum(SORTABLE).default("created_at"),
    dir: z.enum(["asc", "desc"]).default("desc"),
    page: z.number().int().min(1).max(10000).default(1),
    pageSize: z.number().int().min(10).max(100).default(25),
  }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const sale = data.payment !== "all" ? "pos_sales!pos_shipments_sale_fk!inner(id, doc_number, doc_type, status, payment_status, grand_total, balance)" : "pos_sales!pos_shipments_sale_fk(id, doc_number, doc_type, status, payment_status, grand_total, balance)";
    const applyFilters = (q: any, withStatus: boolean) => {
      q = q.eq("workspace_id", ws);
      if (data.saleId) q = q.eq("sale_id", data.saleId);
      if (data.courier && data.courier !== "all") q = q.eq("courier", data.courier);
      if (data.accountId) q = q.eq("account_id", data.accountId);
      if (data.area === "crm") q = q.neq("courier", "confirmflow");
      if (data.from) q = q.gte("created_at", `${data.from}T00:00:00+05:00`);
      if (data.to) q = q.lte("created_at", `${data.to}T23:59:59.999+05:00`);
      if (data.search) {
        const t = data.search.replace(/[%,()*\\]/g, "").trim();
        if (t) q = q.or(`doc_number.ilike.%${t}%,consignee_name.ilike.%${t}%,consignee_phone.ilike.%${t}%,tracking_number.ilike.%${t}%,consignment_number.ilike.%${t}%`);
      }
      if (withStatus) {
        const st = statusesFor(data.booking, data.delivery);
        if (st) q = st.length ? q.in("status", st) : q.eq("status", "__none__");
        const inView = data.view ? CRM_VIEWS[data.view] : null;
        if (inView) q = q.in("status", inView);
        if (data.pending) q = q.eq("confirmation", "pending");
        if (data.bucket) {
          const b = POSTEX_BUCKETS.find((x) => x.key === data.bucket)!;
          const parts = b.like.map((p) => `courier_status.ilike."${p}"`);
          if (b.statuses.length) parts.push(`and(courier_status.is.null,status.in.(${b.statuses.join(",")}))`);
          q = q.or(parts.join(","));
        }
      }
      if (data.payment !== "all") q = q.eq("pos_sales.payment_status", data.payment);
      return q;
    };
    const fromRow = (data.page - 1) * data.pageSize;
    const rowsQ = applyFilters(a.from("pos_shipments").select(`*, sale:${sale}`, { count: "exact" }), true)
      .order(data.sort, { ascending: data.dir === "asc", nullsFirst: false }).order("id").range(fromRow, fromRow + data.pageSize - 1);
    const sumQ = fetchAll(() => applyFilters(a.from("pos_shipments").select(data.payment !== "all" ? `id, status, ${sale}` : "id, status"), false));
    const [r, sm] = await Promise.all([rowsQ, sumQ]);
    if (r.error) throw new Error(r.error.message);
    return {
      shipments: (r.data ?? []) as any[],
      total: r.count ?? 0,
      summary: summarize(sm.map((x) => ({ status: String(x.status) }))),
      byStatus: sm.reduce<Record<string, number>>((m, x) => { const k = String(x.status); m[k] = (m[k] ?? 0) + 1; return m; }, {}),
    };
  });

export const getShipmentDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const { data: s } = await a.from("pos_shipments").select("*, sale:pos_sales!pos_shipments_sale_fk(doc_number, payment_status, grand_total, paid_total, balance, created_at)").eq("id", data.id).eq("workspace_id", ws).maybeSingle();
    if (!s) throw new Error("Shipment not found");
    const { data: ev } = await a.from("pos_shipment_events").select("id, kind, status, note, actor, created_at").eq("shipment_id", data.id).eq("workspace_id", ws).order("created_at", { ascending: false }).limit(200);
    return { shipment: s as any, events: (ev ?? []) as any[] };
  });

export const createShipment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    idempotencyKey: z.string().uuid(),
    saleId: z.string().uuid().nullable(),
    docNumber: z.string().trim().min(1).max(40),
    accountId: z.string().uuid(),
    additionalParcel: z.boolean().default(false),
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(7).max(20),
    address: z.string().trim().min(3).max(400),
    city: z.string().trim().min(2).max(60),
    cityCode: z.string().trim().max(20).optional(),
    postalCode: z.string().trim().max(12).optional(),
    cod: z.number().min(0).max(1e8),
    shippingCharges: z.number().min(0).max(1e7).default(0),
    weightKg: z.number().positive().max(500),
    lengthCm: z.number().positive().max(500).optional(),
    widthCm: z.number().positive().max(500).optional(),
    heightCm: z.number().positive().max(500).optional(),
    pieces: z.number().int().min(1).max(500),
    items: z.string().max(600),
    remarks: z.string().max(300).optional(),
    requireConfirmation: z.boolean(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "create_sale");
    const core = await import("./courier-core.server");
    const fresh = async (id: string) => (await a.from("pos_shipments").select("*").eq("id", id).single()).data;

    // Same request sent twice (double click, retry after timeout): return the first result.
    const { data: same } = await a.from("pos_shipments").select("id").eq("workspace_id", ws).eq("idempotency_key", data.idempotencyKey).maybeSingle();
    if (same) return { shipment: await fresh(same.id), bookError: null, duplicate: true };

    const { data: acc } = await a.from("pos_courier_accounts").select("*").eq("id", data.accountId).eq("workspace_id", ws).eq("is_active", true).maybeSingle();
    if (!acc) throw new Error("Choose an active courier account");
    const fieldErr = shipmentFieldErrors(acc.courier, { ...data, cityCode: data.cityCode });
    if (fieldErr.length) throw new Error(fieldErr[0]);

    let docNumber = data.docNumber;
    if (data.saleId) {
      const { data: sale } = await a.from("pos_sales").select("id, doc_number, doc_type, status").eq("id", data.saleId).eq("workspace_id", ws).maybeSingle();
      if (!sale || sale.doc_type !== "sale") throw new Error("Invoice not found");
      if (sale.status === "cancelled") throw new Error("This invoice is cancelled");
      docNumber = sale.doc_number;
      const { data: existing } = await a.from("pos_shipments").select("status, doc_number, tracking_number, additional_parcel").eq("workspace_id", ws).eq("sale_id", data.saleId);
      const dup = duplicateShipmentError((existing ?? []) as any[], data.additionalParcel);
      if (dup) throw new Error(dup);
    }

    const { data: row, error } = await a.from("pos_shipments").insert({
      workspace_id: ws, sale_id: data.saleId, doc_number: docNumber, account_id: acc.id, courier: acc.courier,
      source: data.saleId ? "invoice" : "manual", idempotency_key: data.idempotencyKey, additional_parcel: !!data.saleId && data.additionalParcel,
      confirmation: data.requireConfirmation ? "pending" : "not_required",
      status: data.requireConfirmation ? "awaiting_confirmation" : "draft",
      consignee_name: data.name, consignee_phone: data.phone, consignee_address: data.address, city: data.city,
      city_code: data.cityCode || null, postal_code: data.postalCode || null, cod_amount: data.cod, shipping_charges: data.shippingCharges,
      weight_kg: data.weightKg, length_cm: data.lengthCm ?? null, width_cm: data.widthCm ?? null, height_cm: data.heightCm ?? null,
      pieces: data.pieces, item_summary: data.items, remarks: data.remarks || null, created_by: context.userId,
      history: core.pushHistory([], { status: "created", by: "user" }),
    }).select("*").single();
    if (error?.code === "23505") {
      const { data: again } = await a.from("pos_shipments").select("id").eq("workspace_id", ws).eq("idempotency_key", data.idempotencyKey).maybeSingle();
      if (again) return { shipment: await fresh(again.id), bookError: null, duplicate: true };
      throw new Error("This invoice already has an open shipment. Tick \"Additional parcel\" to send another one.");
    }
    if (error) throw new Error(error.message);
    await core.logEvent(a, row, { status: "created", note: data.saleId ? `From invoice ${docNumber}` : "Manual order", by: "user", kind: "created", actorId: context.userId });
    try {
      await a.from("audit_log").insert({ workspace_id: ws, action: "shipment_created", entity: "pos_shipments", entity_id: row.id, details: { doc: docNumber, courier: acc.courier, source: row.source }, created_by: context.userId });
    } catch { /* audit must not block */ }

    let bookError: string | null = null;
    if (acc.courier === "confirmflow") {
      try {
        const { pushToConfirmFlow } = await import("./confirmflow.server");
        const r = await pushToConfirmFlow(a, ws, context.userId, { shipmentId: row.id });
        if (!r.ok) {
          bookError = "error" in r ? r.error : `Missing: ${r.needs.missing.join(", ")}`;
          await a.from("pos_shipments").update({ status: "awaiting_confirmflow", last_error: bookError }).eq("id", row.id);
        }
      } catch (e) { bookError = e instanceof Error ? e.message : String(e); await a.from("pos_shipments").update({ last_error: bookError }).eq("id", row.id); }
    } else if (!data.requireConfirmation && core.canBookByApi(acc)) {
      try { await core.bookRow(a, row.id, "user"); } catch (e) { bookError = e instanceof Error ? e.message : String(e); }
    }
    return { shipment: await fresh(row.id), bookError, duplicate: false };
  });

/* ---------- ConfirmFlow order push (one click from invoices and shipments) ---------- */

export const pushOrderToConfirmFlow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    saleId: z.string().uuid().optional(),
    shipmentId: z.string().uuid().optional(),
    draft: z.object({
      clientRef: z.string().uuid(),
      orderNumber: z.string().trim().max(50).optional(),
      kind: z.enum(["sale", "quotation"]),
      sourceSaleId: z.string().uuid().optional(),
      name: z.string().max(255).default(""),
      phone: z.string().max(50).default(""),
      city: z.string().max(100).default(""),
      address: z.string().max(2000).default(""),
      total: z.number().min(0).max(99_999_999.99),
      delivery: z.number().min(0).max(99_999_999.99).default(0),
      paid: z.number().min(0).max(99_999_999.99).default(0),
      note: z.string().max(6000).optional(),
      lines: z.array(z.object({ name: z.string().max(255), qty: z.number().positive().max(1_000_000), rate: z.number().min(0).max(99_999_999.99).optional(), sku: z.string().max(100).optional(), unit: z.string().max(40).optional() })).min(1).max(200),
    }).optional(),
    overrides: z.object({
      name: z.string().trim().min(1).max(255).optional(),
      phone: z.string().trim().min(7).max(50).optional(),
      city: z.string().trim().min(2).max(100).optional(),
      address: z.string().trim().min(3).max(2000).optional(),
    }).default({}),
  }).refine((x) => [x.saleId, x.shipmentId, x.draft].filter(Boolean).length === 1, "Choose an invoice, a shipment or the current bill").parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "create_sale");
    const { pushToConfirmFlow } = await import("./confirmflow.server");
    return await pushToConfirmFlow(a, ws, context.userId, data.draft ? { draft: data.draft } : data.saleId ? { saleId: data.saleId } : { shipmentId: data.shipmentId! }, data.overrides);
  });

export const confirmFlowPushStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ saleIds: z.array(z.string().uuid()).max(200).optional(), shipmentId: z.string().uuid().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const { pushStatus } = await import("./confirmflow.server");
    return await pushStatus(a, ws, data);
  });

const idInput = (d: unknown) => z.object({ id: z.string().uuid() }).parse(d);

async function ownRow(a: any, ws: string, id: string) {
  const { data } = await a.from("pos_shipments").select("*").eq("id", id).eq("workspace_id", ws).maybeSingle();
  if (!data) throw new Error("Shipment not found");
  return data;
}

export const bookShipmentNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid(), /** After an unclear answer: the user looked and the parcel is not on the courier's portal. */ checkedPortal: z.boolean().default(false) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "create_sale");
    await ownRow(a, ws, data.id);
    const { bookRow } = await import("./courier-core.server");
    return { shipment: await bookRow(a, data.id, "user", { checkedPortal: data.checkedPortal }) };
  });

export const trackShipmentNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth]).validator(idInput)
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    await ownRow(a, ws, data.id);
    const { trackRow } = await import("./courier-core.server");
    return await trackRow(a, data.id);
  });

/** Parcels on the way that can be tracked, longest unchecked first. The screen then refreshes them one by one. */
export const trackableShipments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const { data: accs } = await a.from("pos_courier_accounts").select("id, courier, config").eq("workspace_id", ws);
    const ids = ((accs ?? []) as any[]).filter((x) => capabilitiesFor(x.courier, x.courier === "custom" ? x.config : null).track === "available").map((x) => x.id);
    if (!ids.length) return { ids: [] as string[] };
    const { data: rows, error } = await a.from("pos_shipments").select("id").eq("workspace_id", ws).in("account_id", ids).in("status", OPEN_STATUSES).not("tracking_number", "is", null)
      .order("last_tracked_at", { ascending: true, nullsFirst: true }).limit(300);
    if (error) throw new Error("Could not load the parcels");
    return { ids: ((rows ?? []) as { id: string }[]).map((r) => r.id) };
  });

export const updateShipment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({
    id: z.string().uuid(),
    action: z.enum(["confirm", "cancel", "set_tracking", "set_status"]),
    tracking: z.string().trim().max(60).optional(),
    status: z.enum(["booked", "in_transit", "out_for_delivery", "delivered", "returning", "returned", "attempted", "cancelled"]).optional(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "create_sale");
    const s = await ownRow(a, ws, data.id);
    const core = await import("./courier-core.server");
    if (data.action === "confirm" || data.action === "cancel") {
      await core.applyConfirmation(a, s, data.action === "confirm" ? "confirmed" : "cancelled", "staff");
    } else if (data.action === "set_tracking") {
      if (!data.tracking) throw new Error("Enter a tracking number");
      if (s.status === "cancelled") throw new Error("This shipment is cancelled");
      const { data: twin } = await a.from("pos_shipments").select("doc_number").eq("workspace_id", ws).eq("tracking_number", data.tracking).neq("id", s.id).neq("status", "cancelled").limit(1).maybeSingle();
      if (twin) throw new Error(`This tracking number is already on ${twin.doc_number}`);
      await a.from("pos_shipments").update({ tracking_number: data.tracking, booking_uncertain: false, booking_started_at: null, status: "booked", booked_at: new Date().toISOString(), last_error: null, history: core.pushHistory(s.history, { status: "booked", note: `Tracking ${data.tracking}`, by: "staff" }), updated_at: new Date().toISOString() }).eq("id", s.id);
      await core.logEvent(a, s, { status: "booked", note: `Tracking ${data.tracking} (entered by staff)`, by: "staff", actorId: context.userId });
    } else if (data.status) {
      if (s.settlement_id) throw new Error("This parcel is in a courier payout. Remove the payout first.");
      if (!s.tracking_number && s.courier !== "manual") throw new Error("Book the parcel or enter its tracking number first");
      await a.from("pos_shipments").update({ status: data.status, history: core.pushHistory(s.history, { status: data.status, by: "staff" }), updated_at: new Date().toISOString() }).eq("id", s.id);
      await core.logEvent(a, s, { status: data.status, by: "staff", actorId: context.userId });
    }
    return { ok: true };
  });

export const cancelShipmentNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth]).validator(idInput)
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "create_sale");
    const s = await ownRow(a, ws, data.id);
    const { cancelRow } = await import("./courier-core.server");
    return await cancelRow(a, s, "staff", context.userId);
  });

export const requestCourierPickup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "create_sale");
    const { data: rows } = await a.from("pos_shipments").select("*").eq("workspace_id", ws).in("id", data.ids);
    const { requestPickup } = await import("./courier-core.server");
    return await requestPickup(a, (rows ?? []) as any[], "staff", context.userId);
  });

/* ---------- Public customer confirmation page ---------- */

const tokenInput = (d: unknown) => z.object({ token: z.string().regex(/^[a-f0-9]{48,80}$/) }).parse(d);

export const getConfirmInfo = createServerFn({ method: "GET" })
  .validator(tokenInput)
  .handler(async ({ data }) => {
    const { admin } = await import("./courier-core.server");
    const a = await admin();
    const { data: s } = await a.from("pos_shipments").select("doc_number, item_summary, cod_amount, city, confirmation, consignee_name, workspace_id").eq("confirm_token", data.token).maybeSingle();
    if (!s) return null;
    const { data: st } = await a.from("pos_settings").select("config").eq("workspace_id", s.workspace_id).maybeSingle();
    const business = (st as any)?.config?.business?.name || "Our store";
    return { business: String(business), doc: s.doc_number, items: s.item_summary, cod: Number(s.cod_amount), city: s.city, firstName: String(s.consignee_name).split(" ")[0] ?? "", confirmation: s.confirmation };
  });

export const submitConfirmation = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ token: z.string().regex(/^[a-f0-9]{48,80}$/), decision: z.enum(["confirmed", "cancelled"]) }).parse(d))
  .handler(async ({ data }) => {
    const core = await import("./courier-core.server");
    const a = await core.admin();
    const { data: s } = await a.from("pos_shipments").select("*").eq("confirm_token", data.token).maybeSingle();
    if (!s) throw new Error("Link is not valid");
    if (s.confirmation !== "pending") return { confirmation: s.confirmation as string };
    await core.applyConfirmation(a, s, data.decision, "customer");
    return { confirmation: data.decision as string };
  });

/** PostEx portal-style dashboard: status buckets for the last N days, today's orders and pending COD. */
export const getPostexDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ days: z.number().int().min(1).max(365).default(7) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { a, ws } = await guard(context as Ctx, "view_pos");
    const pk = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
    const todayIso = new Date(`${pk}T00:00:00+05:00`).toISOString();
    const sinceIso = new Date(new Date(todayIso).getTime() - (data.days - 1) * 86400_000).toISOString();
    const lookback = new Date(Date.now() - 180 * 86400_000).toISOString();
    const rows = await fetchAll(() => a.from("pos_shipments").select("id, status, courier_status, cod_amount, created_at")
      .eq("workspace_id", ws).eq("courier", "postex").gte("created_at", sinceIso < lookback ? sinceIso : lookback));
    const norm = rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
    return { days: data.days, ...postexDashboard(norm, sinceIso, todayIso), sinceDate: new Date(new Date(sinceIso).getTime() + 5 * 3600_000).toISOString().slice(0, 10) };
  });
