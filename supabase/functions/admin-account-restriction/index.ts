import { json, parseBody, preflight, requireAdmin } from "../_shared/admin-utils.ts";

const MAX_PERMANENT_BAN_HOURS = 876000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ActionBody = {
  action?: unknown;
  ownerId?: unknown;
  reason?: unknown;
  durationHours?: unknown;
};

Deno.serve(async (req: Request) => {
  const early = preflight(req);
  if (early) return early;

  const admin = await requireAdmin(req);
  if (!admin) return json(req, { error: "admin_required" }, 403);

  const body = await parseBody(req) as ActionBody | null;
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
      if (!Number.isInteger(requested) || requested < 1 || requested > MAX_PERMANENT_BAN_HOURS) {
        return json(req, { error: "invalid_duration" }, 400);
      }
      durationHours = requested;
    }
  }

  if (ownerId === admin.userId) return json(req, { error: "cannot_restrict_self" }, 409);

  try {
    const client = admin.client;
    const [{ data: target, error: targetError }, { data: adminTarget, error: adminLookupError }] = await Promise.all([
      client.from("profiles").select("id").eq("id", ownerId).maybeSingle(),
      client.from("qamar_admins").select("user_id").eq("user_id", ownerId).maybeSingle(),
    ]);
    if (targetError || adminLookupError) throw new Error("target_lookup_failed");
    if (!target) return json(req, { error: "account_not_found" }, 404);
    if (adminTarget) return json(req, { error: "cannot_restrict_admin" }, 409);

    const now = new Date();
    if (action === "ban") {
      const expiresAt = durationHours === null
        ? null
        : new Date(now.getTime() + durationHours * 60 * 60 * 1000).toISOString();
      const authBanDuration = `${durationHours ?? MAX_PERMANENT_BAN_HOURS}h`;
      const { error: authError } = await client.auth.admin.updateUserById(ownerId, {
        ban_duration: authBanDuration,
      });
      if (authError) throw new Error("auth_ban_failed");

      const { error: restrictionError } = await client.from("qamar_account_restrictions").upsert({
        owner_id: ownerId,
        status: "suspended",
        reason,
        expires_at: expiresAt,
        updated_at: now.toISOString(),
        updated_by: admin.userId,
      }, { onConflict: "owner_id" });
      if (restrictionError) {
        await client.auth.admin.updateUserById(ownerId, { ban_duration: "none" });
        throw new Error("restriction_save_failed");
      }

      const { error: auditError } = await client.from("qamar_account_admin_events").insert({
        owner_id: ownerId,
        admin_id: admin.userId,
        action: "suspend",
        reason,
        duration_hours: durationHours,
      });
      return json(req, {
        ok: true,
        action,
        expiresAt,
        accessTokenMayRemainValid: true,
        auditRecorded: !auditError,
      });
    }

    const { error: authError } = await client.auth.admin.updateUserById(ownerId, { ban_duration: "none" });
    if (authError) throw new Error("auth_unban_failed");

    const { error: restrictionError } = await client.from("qamar_account_restrictions").upsert({
      owner_id: ownerId,
      status: "active",
      reason: null,
      expires_at: null,
      updated_at: now.toISOString(),
      updated_by: admin.userId,
    }, { onConflict: "owner_id" });
    if (restrictionError) {
      await client.auth.admin.updateUserById(ownerId, { ban_duration: `${MAX_PERMANENT_BAN_HOURS}h` });
      throw new Error("restriction_restore_failed");
    }

    const { error: auditError } = await client.from("qamar_account_admin_events").insert({
      owner_id: ownerId,
      admin_id: admin.userId,
      action: "restore",
      reason: null,
      duration_hours: null,
    });
    return json(req, { ok: true, action, auditRecorded: !auditError });
  } catch (error) {
    console.error("admin-account-restriction failed", error instanceof Error ? error.message : "unknown");
    const code = error instanceof Error ? error.message : "unknown";
    return json(req, { error: code }, 500);
  }
});
