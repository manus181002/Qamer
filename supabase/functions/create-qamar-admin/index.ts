import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { consumeLimit, json, parseBody, preflight, requestIp, requireAdmin, safeEqual, validPassword, validPhone } from "../_shared/admin-utils.ts";

Deno.serve(async (req: Request) => {
  const blocked = preflight(req);
  if (blocked) return blocked;
  try {
    const body = await parseBody(req);
    const phone = body?.phone;
    const password = body?.password;
    const setupCode = body?.setupCode;
    if (!validPhone(phone) || !validPassword(password) || typeof setupCode !== "string" || !/^\d{6}$/.test(setupCode)) {
      return json(req, { error: "invalid_account_details" }, 400);
    }

    const expectedCode = Deno.env.get("QAMAR_ADMIN_SETUP_PIN");
    if (!expectedCode || !/^\d{6}$/.test(expectedCode)) return json(req, { error: "admin_setup_not_configured" }, 503);
    const actor = await requireAdmin(req);
    if (!actor) return json(req, { error: "admin_required" }, 401);
    const [ipAllowed, actorAllowed] = await Promise.all([
      consumeLimit(actor.client, "ip", `qamar-admin-create:${requestIp(req)}`, 20),
      consumeLimit(actor.client, "phone", `qamar-admin-create:${actor.userId}`, 20),
    ]);
    if (!ipAllowed || !actorAllowed) return json(req, { error: "rate_limited" }, 429);
    if (!safeEqual(setupCode, expectedCode)) return json(req, { error: "invalid_setup_code" }, 403);

    const provisioningToken = crypto.randomUUID();
    const { data: phoneClaimed, error: phoneClaimError } = await actor.client.rpc("claim_qamar_admin_phone_provisioning", {
      p_phone: phone,
      p_claim_token: provisioningToken,
    });
    if (phoneClaimError || phoneClaimed !== true) return json(req, { error: "admin_account_creation_unavailable" }, 503);

    const { data: created, error: createError } = await actor.client.auth.admin.createUser({
      phone,
      password,
      phone_confirm: true,
      app_metadata: { qamar_admin_provisioning: "true" },
    });
    await actor.client.rpc("release_qamar_admin_phone_provisioning", { p_phone: phone, p_claim_token: provisioningToken });
    if (createError || !created.user) return json(req, { error: "account_creation_failed" }, 409);

    const { error: grantError } = await actor.client.from("qamar_admins").insert({ user_id: created.user.id });
    if (grantError) {
      await actor.client.auth.admin.deleteUser(created.user.id);
      return json(req, { error: "admin_role_grant_failed" }, 500);
    }
    return json(req, { success: true });
  } catch {
    return json(req, { error: "admin_account_creation_unavailable" }, 500);
  }
});
