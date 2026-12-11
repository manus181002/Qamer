import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const encoder = new TextEncoder();
const allowedOrigins = new Set(["https://qamer.vercel.app", "http://localhost:5173"]);

export function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  return !!origin && allowedOrigins.has(origin);
}

export function corsHeaders(req: Request): HeadersInit {
  const origin = req.headers.get("origin") ?? "null";
  return {
    "Access-Control-Allow-Origin": originAllowed(req) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
}

export function json(req: Request, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(req) });
}

export function preflight(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (!originAllowed(req)) return json(req, { error: "origin_not_allowed" }, 403);
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  return null;
}

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("server_configuration_missing");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export function publicClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !key) throw new Error("server_configuration_missing");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function createPhoneAdminAuthUser(
  client: SupabaseClient,
  phone: string,
  password: string,
): Promise<{ id: string } | null> {
  // Insert without a phone so the auth.users INSERT guard continues to block
  // ordinary phone signups. Only this trusted, server-side admin flow adds the
  // confirmed phone afterward through Supabase Auth's Admin API.
  const email = `qamar-admin-${crypto.randomUUID()}@example.com`;
  const { data: created, error: createError } = await client.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { qamar_admin_provisioning: "true" },
  });
  if (createError || !created.user) return null;

  const { data: updated, error: updateError } = await client.auth.admin.updateUserById(created.user.id, {
    phone,
    phone_confirm: true,
  });
  if (updateError || !updated.user) {
    await client.auth.admin.deleteUser(created.user.id);
    return null;
  }

  return { id: updated.user.id };
}

export async function requireAdmin(req: Request): Promise<{ userId: string; client: SupabaseClient } | null> {
  const authorization = req.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  const { data: { user }, error } = await publicClient().auth.getUser(authorization.slice(7));
  if (error || !user) return null;
  const client = serviceClient();
  const { data: admin, error: adminError } = await client
    .from("qamar_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (adminError || !admin) return null;
  return { userId: user.id, client };
}

export async function keyedHash(value: string): Promise<string> {
  const pepper = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!pepper) throw new Error("server_configuration_missing");
  const key = await crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map((part) => part.toString(16).padStart(2, "0")).join("");
}

export async function consumeLimit(client: SupabaseClient, scope: "ip" | "phone", key: string, maximum: number): Promise<boolean> {
  const { data, error } = await client.rpc("consume_phone_signup_limit", {
    p_scope: scope,
    p_key_hash: await keyedHash(key),
    p_max_hits: maximum,
    p_window_seconds: 86400,
  });
  return !error && data === true;
}

export function requestIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const cloudflare = req.headers.get("cf-connecting-ip")?.trim();
  return cloudflare || forwarded || "unknown";
}

export async function parseBody(req: Request): Promise<Record<string, unknown> | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 16_384) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function validPhone(value: unknown): value is string {
  return typeof value === "string" && /^\+[1-9][0-9]{7,14}$/.test(value);
}

export function validPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 72 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value);
}

export function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}
