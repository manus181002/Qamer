import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://qamer.vercel.app", "http://localhost:5173"]);
const MAX_PERMANENT_BAN_HOURS = 876000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type ActionBody = { action?: unknown; ownerId?: unknown; reason?: unknown; durationHours?: unknown };
type RestrictionSnapshot = {
  owner_id: string;
  status: "active" | "suspended";
  reason: string | null;
  expires_at: string | null;
  updated_at: string;
  updated_by: string | null;
  last_operation_id: string | null;
};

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
function parsedBanTimestamp(value: string | null | undefined): number | null {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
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

async function restoreAuthBan(client: SupabaseClient, ownerId: string, bannedUntil: string | null | undefined): Promise<boolean> {
  const expiresAt = bannedUntil ? Date.parse(bannedUntil) : Number.NaN;
  const remainingHours = Number.isFinite(expiresAt) && expiresAt > Date.now()
    ? Math.min(MAX_PERMANENT_BAN_HOURS, Math.max(1, Math.ceil((expiresAt - Date.now()) / 3_600_000)))
    : null;
  try {
    const { error } = await client.auth.admin.updateUserById(ownerId, {
      ban_duration: remainingHours === null ? "none" : `${remainingHours}h`,
    });
    return !error;
  } catch { return false; }
}

async function restoreRestriction(
  client: SupabaseClient,
  ownerId: string,
  previous: RestrictionSnapshot | null,
  operationId: string,
): Promise<boolean> {
  try {
    if (!previous) {
      const { data, error } = await client.from("qamar_account_restrictions")
        .delete().eq("owner_id", ownerId).eq("last_operation_id", operationId).select("owner_id");
      return !error && data?.length === 1;
    }
    const { data, error } = await client.from("qamar_account_restrictions")
      .update({
        status: previous.status,
        reason: previous.reason,
        expires_at: previous.expires_at,
        updated_at: previous.updated_at,
        updated_by: previous.updated_by,
        last_operation_id: previous.last_operation_id,
      })
      .eq("owner_id", ownerId).eq("last_operation_id", operationId).select("owner_id");
    return !error && data?.length === 1;
  } catch { return false; }
}

async function restrictionMatchesSnapshot(
  client: SupabaseClient,
  ownerId: string,
  previous: RestrictionSnapshot | null,
): Promise<boolean> {
  try {
    const { data, error } = await client.from("qamar_account_restrictions")
      .select("owner_id,status,reason,expires_at,updated_at,updated_by,last_operation_id")
      .eq("owner_id", ownerId).maybeSingle();
    if (error) return false;
    if (!previous) return data === null;
    return Boolean(data)
      && data.status === previous.status
      && data.reason === previous.reason
      && data.expires_at === previous.expires_at
      && data.updated_at === previous.updated_at
      && data.updated_by === previous.updated_by
      && data.last_operation_id === previous.last_operation_id;
  } catch { return false; }
}

async function currentRestrictionOperationId(client: SupabaseClient, ownerId: string): Promise<string | null | undefined> {
  try {
    const { data, error } = await client.from("qamar_account_restrictions")
      .select("last_operation_id").eq("owner_id", ownerId).maybeSingle();
    if (error) return undefined;
    return data?.last_operation_id ?? null;
  } catch { return undefined; }
}

async function renewRestrictionLock(client: SupabaseClient, ownerId: string, operationId: string): Promise<boolean> {
  try {
    const { data, error } = await client.rpc("renew_qamar_account_restriction_lock", {
      p_owner_id: ownerId,
      p_operation_id: operationId,
    });
    return !error && data === true;
  } catch { return false; }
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

  const client = admin.client;
  const operationId = crypto.randomUUID();
  let lockHeld = false;
  let lockLost = false;
  let lockRenewalTimer: ReturnType<typeof setInterval> | null = null;
  const ensureLock = async () => {
    if (lockLost) return false;
    const renewed = await renewRestrictionLock(client, ownerId, operationId);
    if (!renewed) lockLost = true;
    return renewed;
  };
  try {
    const { data: lockAcquired, error: lockError } = await client.rpc("claim_qamar_account_restriction_lock", {
      p_owner_id: ownerId,
      p_operation_id: operationId,
    });
    if (lockError) throw new Error("restriction_lock_unavailable");
    if (lockAcquired !== true) return json(req, { error: "account_restriction_in_progress" }, 409);
    lockHeld = true;
    lockRenewalTimer = setInterval(() => {
      if (lockLost) return;
      void renewRestrictionLock(client, ownerId, operationId).then((renewed) => {
        if (!renewed) lockLost = true;
      }).catch(() => { lockLost = true; });
    }, 60_000);

    const [{ data: target, error: targetError }, { data: adminTarget, error: adminLookupError }, { data: staffTarget, error: staffLookupError }] = await Promise.all([
      client.from("profiles").select("id").eq("id", ownerId).maybeSingle(),
      client.from("qamar_admins").select("user_id").eq("user_id", ownerId).maybeSingle(),
      client.from("qamar_admin_staff").select("user_id").eq("user_id", ownerId).maybeSingle(),
    ]);
    if (targetError || adminLookupError || staffLookupError) throw new Error("target_lookup_failed");
    if (!target) return json(req, { error: "account_not_found" }, 404);
    if (adminTarget || staffTarget) return json(req, { error: "cannot_restrict_admin" }, 409);

    const [authUserResult, restrictionResult] = await Promise.all([
      client.auth.admin.getUserById(ownerId),
      client.from("qamar_account_restrictions")
        .select("owner_id,status,reason,expires_at,updated_at,updated_by,last_operation_id")
        .eq("owner_id", ownerId).maybeSingle(),
    ]);
    if (authUserResult.error || !authUserResult.data.user) throw new Error("auth_user_lookup_failed");
    if (restrictionResult.error) throw new Error("restriction_lookup_failed");
    const previousBanUntil = authUserResult.data.user.banned_until ?? null;
    const previousRestriction = (restrictionResult.data as RestrictionSnapshot | null) ?? null;
    const now = new Date();
    const nowIso = now.toISOString();

    if (!await ensureLock()) return json(req, { error: "restriction_lock_lost", recoveryRequired: false }, 409);
    let authUpdateError: unknown = null;
    try {
      const { error } = await client.auth.admin.updateUserById(ownerId, {
        ban_duration: action === "ban" ? `${durationHours ?? MAX_PERMANENT_BAN_HOURS}h` : "none",
      });
      authUpdateError = error;
    } catch (error) { authUpdateError = error; }
    if (authUpdateError) {
      const authCheck = await client.auth.admin.getUserById(ownerId);
      if (authCheck.error || !authCheck.data.user) {
        console.error("admin-account-restriction auth update outcome unknown", { operationId });
        return json(req, { error: "auth_update_outcome_unknown", recoveryRequired: true }, 500);
      }
      const observedBanUntil = parsedBanTimestamp(authCheck.data.user.banned_until);
      const expectedBanUntil = action === "ban"
        ? now.getTime() + (durationHours ?? MAX_PERMANENT_BAN_HOURS) * 3_600_000
        : null;
      const desiredStateObserved = action === "unban"
        ? observedBanUntil === null || observedBanUntil <= Date.now()
        : observedBanUntil !== null && expectedBanUntil !== null
          && Math.abs(observedBanUntil - expectedBanUntil) <= 10 * 60_000;
      const previousBanUntilTimestamp = parsedBanTimestamp(previousBanUntil);
      if (!desiredStateObserved) {
        if (observedBanUntil === previousBanUntilTimestamp) {
          console.error("admin-account-restriction auth update failed without changing the previous state", { operationId });
          return json(req, { error: "auth_update_failed", recoveryRequired: false }, 500);
        }
        console.error("admin-account-restriction auth update left an unrecognized state", { operationId });
        return json(req, { error: "auth_update_outcome_unknown", recoveryRequired: true }, 500);
      }
      console.warn("admin-account-restriction auth update response was ambiguous; desired state is present", { operationId });
    }
    if (!await ensureLock()) return json(req, { error: "restriction_lock_lost_after_auth_update", recoveryRequired: true }, 500);

    let restrictionWriteError: string | null = null;
    try {
      if (!await ensureLock()) return json(req, { error: "restriction_lock_lost_after_auth_update", recoveryRequired: true }, 500);
      const restrictionWrite = action === "ban"
        ? await client.from("qamar_account_restrictions").upsert({
            owner_id: ownerId,
            status: "suspended",
            reason,
            expires_at: durationHours === null ? null : new Date(now.getTime() + durationHours * 3_600_000).toISOString(),
            updated_at: nowIso,
            updated_by: admin.userId,
            last_operation_id: operationId,
          }, { onConflict: "owner_id" })
        : await client.from("qamar_account_restrictions").upsert({
            owner_id: ownerId,
            status: "active",
            reason: null,
            expires_at: null,
            updated_at: nowIso,
            updated_by: admin.userId,
            last_operation_id: operationId,
          }, { onConflict: "owner_id" });
      restrictionWriteError = restrictionWrite.error?.message ?? null;
    } catch { restrictionWriteError = "restriction_request_failed"; }

    if (restrictionWriteError) {
      const observedOperationId = await currentRestrictionOperationId(client, ownerId);
      if (observedOperationId === operationId) {
        // The server may have committed the upsert even though its response was lost.
        // Continue to audit that committed state rather than rolling Auth back.
        console.warn("admin-account-restriction write response was ambiguous; operation is present", { operationId });
        restrictionWriteError = null;
      } else if (observedOperationId === undefined) {
        console.error("admin-account-restriction write outcome unknown; manual reconciliation required", {
          operationId, error: restrictionWriteError,
        });
        return json(req, { error: "restriction_save_outcome_unknown", recoveryRequired: true }, 500);
      } else {
        const previousOperationId = previousRestriction?.last_operation_id ?? null;
        if (observedOperationId !== previousOperationId) {
          console.error("admin-account-restriction write failed after a newer action superseded it", {
            operationId, observedOperationId, error: restrictionWriteError,
          });
          return json(req, { error: "restriction_save_failed_superseded", recoveryRequired: false }, 500);
        }
        const snapshotStillCurrent = await restrictionMatchesSnapshot(client, ownerId, previousRestriction);
        if (!snapshotStillCurrent) {
          console.error("admin-account-restriction write outcome could not be reconciled safely", {
            operationId, error: restrictionWriteError,
          });
          return json(req, { error: "restriction_save_outcome_unknown", recoveryRequired: true }, 500);
        }
        if (!await ensureLock()) {
          return json(req, { error: "restriction_lock_lost_after_auth_update", recoveryRequired: true }, 500);
        }
        const authRestored = await restoreAuthBan(client, ownerId, previousBanUntil);
        console.error("admin-account-restriction restriction write failed; auth rollback attempted", {
          operationId, authRestored, error: restrictionWriteError,
        });
        return json(req, {
          error: authRestored ? "restriction_save_failed" : "partial_state_auth_rollback_failed",
          recoveryRequired: !authRestored,
        }, 500);
      }
    }

    let auditError: string | null = null;
    let auditRecorded = false;
    let auditOutcomeKnown = false;
    try {
      if (!await ensureLock()) return json(req, { error: "restriction_lock_lost_after_state_update", recoveryRequired: true }, 500);
      const auditResult = await client.from("qamar_account_admin_events").insert({
        operation_id: operationId,
        owner_id: ownerId,
        admin_id: admin.userId,
        action: action === "ban" ? "suspend" : "restore",
        reason: action === "ban" ? reason : null,
        duration_hours: action === "ban" ? durationHours : null,
      });
      auditError = auditResult.error?.message ?? null;
      auditRecorded = !auditResult.error;
      auditOutcomeKnown = !auditResult.error;
    } catch { auditError = "audit_request_failed"; }
    if (!auditRecorded) {
      try {
        const auditCheck = await client.from("qamar_account_admin_events")
          .select("id").eq("operation_id", operationId).maybeSingle();
        if (!auditCheck.error) {
          auditRecorded = Boolean(auditCheck.data);
          auditOutcomeKnown = true;
        } else {
          auditError = `${auditError ?? "audit_insert_failed"}; audit_check_failed`;
        }
      } catch { auditError = `${auditError ?? "audit_insert_failed"}; audit_check_failed`; }
    }
    if (!auditRecorded && !auditOutcomeKnown) {
      console.error("admin-account-restriction audit outcome unknown; state left unchanged pending reconciliation", {
        operationId, error: auditError,
      });
      return json(req, { error: "partial_state_audit_outcome_unknown", recoveryRequired: true }, 500);
    }
    if (!auditRecorded) {
      if (!await ensureLock()) return json(req, { error: "restriction_lock_lost_before_compensation", recoveryRequired: true }, 500);
      const restrictionRestored = await restoreRestriction(client, ownerId, previousRestriction, operationId);
      let authRollbackComplete = false;
      if (restrictionRestored) {
        if (!await ensureLock()) return json(req, { error: "restriction_lock_lost_before_auth_compensation", recoveryRequired: true }, 500);
        authRollbackComplete = await restoreAuthBan(client, ownerId, previousBanUntil);
      } else {
        const latestOperationId = await currentRestrictionOperationId(client, ownerId);
        if (latestOperationId !== undefined && latestOperationId !== operationId) {
          console.error("admin-account-restriction audit failed after a newer action superseded compensation", {
            operationId, latestOperationId, error: auditError,
          });
          return json(req, { error: "audit_write_failed_superseded", recoveryRequired: false }, 500);
        }
      }
      console.error("admin-account-restriction audit failed; compensation attempted", {
        operationId, restrictionRestored, authRestored: authRollbackComplete, error: auditError,
      });
      const rollbackSucceeded = restrictionRestored && authRollbackComplete;
      return json(req, {
        error: rollbackSucceeded ? "audit_write_failed" : "partial_state_audit_rollback_failed",
        recoveryRequired: !rollbackSucceeded,
      }, 500);
    }

    return json(req, {
      ok: true,
      action,
      expiresAt: action === "ban" && durationHours !== null
        ? new Date(now.getTime() + durationHours * 3_600_000).toISOString()
        : null,
      accessTokenMayRemainValid: action === "ban",
      auditRecorded: true,
    });
  } catch (error) {
    console.error("admin-account-restriction failed", error instanceof Error ? error.message : "unknown");
    const code = error instanceof Error ? error.message : "unknown";
    return json(req, { error: code }, 500);
  } finally {
    if (lockRenewalTimer !== null) clearInterval(lockRenewalTimer);
    if (lockHeld) {
      try {
        const { error: releaseError } = await client.rpc("release_qamar_account_restriction_lock", {
          p_owner_id: ownerId,
          p_operation_id: operationId,
        });
        if (releaseError) console.error("admin-account-restriction lock release failed", { operationId });
      } catch { console.error("admin-account-restriction lock release request failed", { operationId }); }
    }
  }
});
