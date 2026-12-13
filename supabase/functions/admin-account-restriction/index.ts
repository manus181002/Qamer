import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://qamer.vercel.app", "http://localhost:5173"]);
const MAX_PERMANENT_BAN_HOURS = 876000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type ActionBody = { action?: unknown; ownerId?: unknown; reason?: unknown; durationHours?: unknown };

function headers(req: Request): HeadersInit {
  const origin = req.headers.get("origin") ?? "null";
  return {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400", Vary: "Origin",
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
  };
}
function json(req: Request, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: headers(req) });
}
function preflight(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(req) });
  const origin = req.headers.get("origin");
  if (!origin || !allowedOrigins.has(origin)) return json(req, { error: "origin_not_allowed" }, 403);
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  return null;
}
function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("server_configuration_missing");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
async function parseBody(req: Request): Promise<ActionBody | null> {
  if (!req.body) return null;
  const reader = req.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as ActionBody : null;
  } catch { return null; }
}
async function requireAdmin(req: Request): Promise<{ userId: string; client: SupabaseClient } | null> {
  const authorization = req.headers.get("authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!authorization?.startsWith("Bearer ") || !url || !anonKey) return null;
  const publicClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user }, error } = await publicClient.auth.getUser(authorization.slice(7));
  if (error || !user) return null;
  const client = serviceClient();
  const { data: admin, error: adminError } = await client.from("qamar_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (adminError || !admin) return null;
  return { userId: user.id, client };
}

Deno.serve(async (req: Request) => {
  const early = preflight(req);
  if (early) return early;
  const admin = await requireAdmin(req);
  if (!admin) return json(req, { error: "admin_required" }, 403);

  const body = await parseBody(req);
  if (!body || !UUID_PATTERN.test(String(body.ownerId ?? "")) || !["ban", "unban"].includes(String(body.action))) {
    return json(req, { error: "invalid_request" }, 400);
  }

  const ownerId = String(body.ownerId);
  const action = String(body.action);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  let durationHours: number | null = null;
  if (action === "ban") {
    if (reason.length < 4 || reason.length > 500) return json(req, { error: "invalid_reason" }, 400);
    if (body.durationHours !== null && body.durationHours !== undefined) {
      const requested = Number(body.durationHours);
      if (!Number.isInteger(requested) || requested < 1 || requested > MAX_PERMANENT_BAN_HOURS) return json(req, { error: "invalid_duration" }, 400);
      durationHours = requested;
    }
  }
  if (ownerId === admin.userId) return json(req, { error: "cannot_restrict_self" }, 409);

  try {
    const client = admin.client;
    const [{ data: target, error: targetError }, { data: adminTarget, error: adminLookupError }, { data: staffTarget, error: staffLookupError }] = await Promise.all([
      client.from("profiles").select("id").eq("id", ownerId).maybeSingle(),
      client.from("qamar_admins").select("user_id").eq("user_id", ownerId).maybeSingle(),
      client.from("qamar_admin_staff").select("user_id").eq("user_id", ownerId).maybeSingle(),
    ]);
    if (targetError || adminLookupError || staffLookupError) throw new Error("target_lookup_failed");
    if (!target) return json(req, { error: "account_not_found" }, 404);
    if (adminTarget || staffTarget) return json(req, { error: "cannot_restrict_admin" }, 409);

    const now = new Date();
    if (action === "ban") {
      const expiresAt = durationHours === null ? null : new Date(now.getTime() + durationHours * 60 * 60 * 1000).toISOString();
      const authBanDuration = `${durationHours ?? MAX_PERMANENT_BAN_HOURS}h`;
      const { error: authError } = await client.auth.admin.updateUserById(ownerId, { ban_duration: authBanDuration });
      if (authError) throw new Error("auth_ban_failed");
      const { error: restrictionError } = await client.from("qamar_account_restrictions").upsert({
        owner_id: ownerId, status: "suspended", reason, expires_at: expiresAt, updated_at: now.toISOString(), updated_by: admin.userId,
      }, { onConflict: "owner_id" });
      if (restrictionError) {
        await client.auth.admin.updateUserById(ownerId, { ban_duration: "none" });
        throw new Error("restriction_save_failed");
      }
      const { error: auditError } = await client.from("qamar_account_admin_events").insert({
        owner_id: ownerId, admin_id: admin.userId, action: "suspend", reason, duration_hours: durationHours,
      });
      return json(req, { ok: true, action, expiresAt, accessTokenMayRemainValid: true, auditRecorded: !auditError });
    }

    const { error: authError } = await client.auth.admin.updateUserById(ownerId, { ban_duration: "none" });
    if (authError) throw new Error("auth_unban_failed");
    const { error: restrictionError } = await client.from("qamar_account_restrictions").upsert({
      owner_id: ownerId, status: "active", reason: null, expires_at: null, updated_at: now.toISOString(), updated_by: admin.userId,
    }, { onConflict: "owner_id" });
    if (restrictionError) {
      await client.auth.admin.updateUserById(ownerId, { ban_duration: `${MAX_PERMANENT_BAN_HOURS}h` });
      throw new Error("restriction_restore_failed");
    }
    const { error: auditError } = await client.from("qamar_account_admin_events").insert({
      owner_id: ownerId, admin_id: admin.userId, action: "restore", reason: null, duration_hours: null,
    });
    return json(req, { ok: true, action, auditRecorded: !auditError });
  } catch (error) {
    console.error("admin-account-restriction failed", error instanceof Error ? error.message : "unknown");
    const code = error instanceof Error ? error.message : "unknown";
    return json(req, { error: code }, 500);
  }
});
