import { json, parseJson, preflight, serviceClient, sha256Hex } from "./phone-auth.ts";

Deno.serve(async (req: Request) => {
  const early = preflight(req);
  if (early) return early;

  const body = await parseJson(req);
  const token = typeof body?.token === "string" ? body.token : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return json(req, { error: "رابط التفعيل غير صالح. افتح أحدث رابط أرسله الأدمن أو اطلب إعادة إصداره." }, 400);
  }
  if (!/^[A-Za-z0-9]{6}$/.test(password)) {
    return json(req, { error: "كلمة المرور يجب أن تتكوّن من 6 أحرف أو أرقام إنجليزية بالضبط." }, 400);
  }

  try {
    const client = serviceClient();
    const tokenHash = await sha256Hex(token);
    const now = new Date().toISOString();
    const { data: activation, error: tokenError } = await client
      .from("phone_activation_tokens")
      .select("id,request_id")
      .eq("token_hash", tokenHash)
      .gt("expires_at", now)
      .is("consumed_at", null)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();
    if (tokenError) throw new Error("activation_lookup_failed");
    if (!activation) {
      return json(req, { error: "هذا الرابط منتهي أو سبق استخدامه أو استُبدل برابط أحدث. اطلب من الأدمن إعادة إصداره." }, 400);
    }

    const { data: request, error: requestError } = await client
      .from("phone_access_requests")
      .select("id,display_name,phone_e164,status")
      .eq("id", activation.request_id)
      .maybeSingle();
    if (requestError) throw new Error("request_lookup_failed");
    if (!request || request.status !== "approved") {
      return json(req, { error: "لم يعد هذا الطلب في حالة تسمح بالتفعيل. تواصل مع الأدمن." }, 409);
    }

    // Reserve the approved request before consuming the token; a concurrent
    // attempt can no longer claim the same request while Auth creates the user.
    const { data: activating, error: stateError } = await client
      .from("phone_access_requests")
      .update({ status: "activating", activation_started_at: now })
      .eq("id", request.id)
      .eq("status", "approved")
      .select("id")
      .maybeSingle();
    if (stateError || !activating) {
      return json(req, { error: "بدأت محاولة تفعيل أخرى لهذا الطلب. انتظر قليلاً أو تواصل مع الأدمن." }, 409);
    }

    const { data: consumed, error: consumeError } = await client
      .from("phone_activation_tokens")
      .update({ consumed_at: now })
      .eq("id", activation.id)
      .gt("expires_at", now)
      .is("consumed_at", null)
      .is("revoked_at", null)
      .select("id")
      .maybeSingle();
    if (consumeError || !consumed) {
      await client.from("phone_access_requests")
        .update({ status: "approved", activation_started_at: null })
        .eq("id", request.id)
        .eq("status", "activating");
      return json(req, { error: "هذا الرابط استُخدم أو انتهت صلاحيته. اطلب من الأدمن رابطاً جديداً." }, 409);
    }

    // Auth's BEFORE INSERT trigger does not reliably see app_metadata at this
    // point. Prove approval with a short-lived claim created only by service_role.
    const claimToken = crypto.randomUUID();
    const { data: claimed, error: claimError } = await client.rpc("claim_qamar_phone_activation", {
      p_request_id: request.id,
      p_phone: request.phone_e164,
      p_claim_token: claimToken,
    });
    if (claimError || claimed !== true) {
      await client.from("phone_access_requests")
        .update({ status: "approved", activation_started_at: null })
        .eq("id", request.id)
        .eq("status", "activating");
      console.error("complete-phone-activation server claim failed");
      return json(req, { error: "تعذر تأمين إنشاء الحساب. أرسل للأدمن طلب إعادة إصدار رابط التفعيل." }, 503);
    }

    const { data: created, error: createError } = await client.auth.admin.createUser({
      phone: request.phone_e164,
      phone_confirm: true,
      password,
      user_metadata: { display_name: request.display_name },
      app_metadata: {
        provider: "phone",
        qamar_activation_request_id: request.id,
      },
    });

    await client.rpc("release_qamar_phone_activation", {
      p_request_id: request.id,
      p_claim_token: claimToken,
    });

    if (createError || !created.user) {
      await client.from("phone_access_requests")
        .update({ status: "approved", activation_started_at: null })
        .eq("id", request.id)
        .eq("status", "activating");
      console.error("complete-phone-activation createUser failed", createError?.message ?? "unknown");
      return json(req, { error: "تعذر إنشاء الحساب بعد التحقق من الرابط. أرسل للأدمن طلب إعادة إصدار رابط جديد؛ لا تنشئ طلباً مكرراً." }, 409);
    }

    const { error: finishError } = await client
      .from("phone_access_requests")
      .update({ status: "activated", activated_at: new Date().toISOString(), activation_started_at: null })
      .eq("id", request.id)
      .eq("status", "activating");
    if (finishError) {
      console.error("complete-phone-activation status update failed");
      // The Auth account exists; the admin recovery action can reconcile its status.
    }

    return json(req, {
      ok: true,
      phoneE164: request.phone_e164,
      message: "تم تفعيل الحساب. جارٍ تسجيل الدخول…",
    });
  } catch (error) {
    console.error("complete-phone-activation failed", error instanceof Error ? error.message : "unknown");
    return json(req, { error: "تعذر إكمال التفعيل الآن. أعد المحاولة أو تواصل مع الأدمن لإعادة إصدار الرابط." }, 500);
  }
});
