import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { consumeLimit, json, parseBody, preflight, requestIp, safeEqual, serviceClient, validPassword, validPhone } from "../_shared/admin-utils.ts";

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
    const expectedPhone = Deno.env.get("QAMAR_ADMIN_BOOTSTRAP_PHONE");
    if (!expectedCode || !/^\d{6}$/.test(expectedCode) || !expectedPhone || !validPhone(expectedPhone)) {
      return json(req, { error: "admin_setup_not_configured" }, 503);
    }

    const client = serviceClient();
    const ip = requestIp(req);
    const [ipAllowed, phoneAllowed] = await Promise.all([
      consumeLimit(client, "ip", `qamar-admin-bootstrap-recovery-20261212:${ip}`, 5),
      consumeLimit(client, "phone", `qamar-admin-bootstrap-recovery-20261212:${phone}`, 3),
    ]);
    if (!ipAllowed || !phoneAllowed) return json(req, { error: "rate_limited" }, 429);

    const { data: admins, error: adminQueryError } = await client.from("qamar_admins").select("user_id").limit(1);
    if (adminQueryError) return json(req, { error: "admin_setup_unavailable" }, 503);
    if (admins?.length) return json(req, { error: "admin_setup_already_used" }, 409);
    if (!safeEqual(setupCode, expectedCode) || phone !== expectedPhone) return json(req, { error: "invalid_setup_code_or_phone" }, 403);

    const bootstrapToken = crypto.randomUUID();
    const { data: claimed, error: claimError } = await client.rpc("claim_qamar_admin_bootstrap", { p_claim_token: bootstrapToken });
    if (claimError || claimed !== true) return json(req, { error: "admin_setup_already_used" }, 409);

    const provisioningToken = crypto.randomUUID();
    const { data: phoneClaimed, error: phoneClaimError } = await client.rpc("claim_qamar_admin_phone_provisioning", {
      p_phone: phone,
      p_claim_token: provisioningToken,
    });
    if (phoneClaimError || phoneClaimed !== true) {
      await client.rpc("release_qamar_admin_bootstrap", { p_claim_token: bootstrapToken });
      return json(req, { error: "admin_setup_unavailable" }, 503);
    }

    const { data: created, error: createError } = await client.auth.admin.createUser({
      phone,
      password,
      phone_confirm: true,
      app_metadata: { qamar_admin_provisioning: "true" },
    });
    await client.rpc("release_qamar_admin_phone_provisioning", { p_phone: phone, p_claim_token: provisioningToken });
    if (createError || !created.user) {
      await client.rpc("release_qamar_admin_bootstrap", { p_claim_token: bootstrapToken });
      return json(req, { error: "account_creation_failed" }, 409);
    }

    const { error: grantError } = await client.from("qamar_admins").insert({ user_id: created.user.id });
    if (grantError) {
      await client.auth.admin.deleteUser(created.user.id);
      await client.rpc("release_qamar_admin_bootstrap", { p_claim_token: bootstrapToken });
      return json(req, { error: "admin_role_grant_failed" }, 500);
    }

    await client.rpc("finish_qamar_admin_bootstrap", { p_claim_token: bootstrapToken });

    return json(req, { success: true });
  } catch {
    return json(req, { error: "admin_setup_unavailable" }, 500);
  }
});
