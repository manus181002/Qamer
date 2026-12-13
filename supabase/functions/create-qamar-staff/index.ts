import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://qamer.vercel.app", "http://localhost:5173"]);
const allowedPermissions = new Set(["wallet", "comments"]);
const encoder = new TextEncoder();

type RequestBody = { phone?: unknown; password?: unknown; displayName?: unknown; permissions?: unknown };

function response(req: Request, data: unknown, status = 200): Response {
  const origin = req.headers.get("origin") ?? "null";
  return new Response(JSON.stringify(data), { status, headers: {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  } });
}

function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("server_configuration_missing");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function bodyOf(req: Request): Promise<RequestBody | null> {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as RequestBody : null;
  } catch { return null; }
}

function validPhone(value: unknown): value is string { return typeof value === "string" && /^\+[1-9][0-9]{7,14}$/.test(value); }
function validPassword(value: unknown): value is string { return typeof value === "string" && value.length >= 12 && value.length <= 72 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value); }

async function keyHash(value: string): Promise<string> {
  const pepper = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!pepper) throw new Error("server_configuration_missing");
  const key = await crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map((part) => part.toString(16).padStart(2, "0")).join("");
}

async function consumeLimit(client: SupabaseClient, scope: "ip" | "phone", value: string): Promise<boolean> {
  const { data, error } = await client.rpc("consume_phone_signup_limit", {
    p_scope: scope,
    p_key_hash: await keyHash(value),
    p_max_hits: 20,
    p_window_seconds: 86400,
  });
  return !error && data === true;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "86400", Vary: "Origin",
  } });
  if (!origin || !allowedOrigins.has(origin)) return response(req, { error: "origin_not_allowed" }, 403);
  if (req.method !== "POST") return response(req, { error: "method_not_allowed" }, 405);

  try {
    const body = await bodyOf(req);
    const phone = body?.phone;
    const password = body?.password;
    const displayName = typeof body?.displayName === "string" ? body.displayName.trim() : "";
    const rawPermissions = body?.permissions;
    const permissions = Array.isArray(rawPermissions) ? [...new Set(rawPermissions.filter((value): value is string => typeof value === "string"))] : [];
    if (!validPhone(phone) || !validPassword(password) || displayName.length < 2 || displayName.length > 80
      || permissions.length < 1 || permissions.some((permission) => !allowedPermissions.has(permission))) {
      return response(req, { error: "invalid_staff_details" }, 400);
    }

    const authorization = req.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return response(req, { error: "admin_required" }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    if (!url || !anonKey) throw new Error("server_configuration_missing");
    const publicClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: { user }, error: authError } = await publicClient.auth.getUser(authorization.slice(7));
    if (authError || !user) return response(req, { error: "admin_required" }, 401);
    const client = serviceClient();
    const { data: admin, error: adminError } = await client.from("qamar_admins").select("user_id").eq("user_id", user.id).maybeSingle();
    if (adminError || !admin) return response(req, { error: "admin_required" }, 403);

    const ip = req.headers.get("cf-connecting-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const [ipAllowed, actorAllowed] = await Promise.all([
      consumeLimit(client, "ip", `qamar-staff-create:${ip}`),
      consumeLimit(client, "phone", `qamar-staff-create:${user.id}`),
    ]);
    if (!ipAllowed || !actorAllowed) return response(req, { error: "rate_limited" }, 429);

    const email = `qamar-staff-${crypto.randomUUID()}@example.com`;
    const { data: created, error: createError } = await client.auth.admin.createUser({ email, password, email_confirm: true });
    if (createError || !created.user) return response(req, { error: "account_creation_failed" }, 409);
    const { data: updated, error: updateError } = await client.auth.admin.updateUserById(created.user.id, { phone, phone_confirm: true });
    if (updateError || !updated.user) {
      await client.auth.admin.deleteUser(created.user.id);
      return response(req, { error: "account_creation_failed" }, 409);
    }

    const { error: staffError } = await client.from("qamar_admin_staff").insert({
      user_id: updated.user.id, display_name: displayName, permissions, is_active: true, granted_by: user.id,
    });
    if (staffError) {
      await client.auth.admin.deleteUser(updated.user.id);
      return response(req, { error: "staff_role_grant_failed" }, 500);
    }
    const { error: auditError } = await client.from("qamar_admin_team_events").insert({
      actor_id: user.id, staff_user_id: updated.user.id, action: "created", permissions_before: [], permissions_after: permissions,
    });
    if (auditError) {
      await client.from("qamar_admin_staff").delete().eq("user_id", updated.user.id);
      await client.auth.admin.deleteUser(updated.user.id);
      return response(req, { error: "staff_audit_failed" }, 500);
    }
    return response(req, { success: true });
  } catch {
    return response(req, { error: "staff_creation_unavailable" }, 500);
  }
});
