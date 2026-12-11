import { json, keyedHash, parseJson, preflight, serviceClient } from "./phone-auth.ts";

Deno.serve(async (req: Request) => {
  const early = preflight(req);
  if (early) return early;

  const body = await parseJson(req);
  const displayName = typeof body?.displayName === "string" ? body.displayName.trim() : "";
  const phone = typeof body?.phoneE164 === "string" ? body.phoneE164.trim() : "";
  if (displayName.length < 1 || displayName.length > 80 || !/^\+[1-9][0-9]{7,14}$/.test(phone)) {
    return json(req, { error: "الاسم أو رقم الهاتف غير صحيح. اكتب الرقم بصيغة دولية مثل +2010…" }, 400);
  }

  try {
    const client = serviceClient();
    const forwardedFor = (req.headers.get("x-forwarded-for") ?? "").split(",").map((value) => value.trim()).filter(Boolean);
    const forwarded = req.headers.get("cf-connecting-ip")?.trim() || forwardedFor.at(-1) || "unknown";
    const ipHash = await keyedHash(`ip:${forwarded}`);
    const phoneHash = await keyedHash(`phone:${phone}`);

    const { data: ipAllowed, error: ipError } = await client.rpc("consume_phone_signup_limit", {
      p_scope: "ip", p_key_hash: ipHash, p_max_hits: 5, p_window_seconds: 3600,
    });
    if (ipError) throw new Error("rate_limit_unavailable");
    const { data: phoneAllowed, error: phoneError } = await client.rpc("consume_phone_signup_limit", {
      p_scope: "phone", p_key_hash: phoneHash, p_max_hits: 3, p_window_seconds: 3600,
    });
    if (phoneError) throw new Error("rate_limit_unavailable");
    if (ipAllowed !== true || phoneAllowed !== true) {
      return json(req, { error: "وصلت إلى حد الطلبات المسموح مؤقتاً. حاول مرة أخرى بعد ساعة." }, 429);
    }

    const { data: existing, error: lookupError } = await client
      .from("phone_access_requests")
      .select("id")
      .eq("phone_e164", phone)
      .in("status", ["pending", "approved", "activating", "activated"])
      .limit(1)
      .maybeSingle();
    if (lookupError) throw new Error("request_lookup_failed");

    if (!existing) {
      const { error: insertError } = await client.from("phone_access_requests").insert({
        display_name: displayName,
        phone_e164: phone,
        status: "pending",
      });
      // A concurrent duplicate request is intentionally answered the same way as a successful submission.
      if (insertError && insertError.code !== "23505") throw new Error("request_insert_failed");
    }

    return json(req, {
      ok: true,
      message: "تم استلام الطلب. سيبقى قيد المراجعة، ويمكنك استخدام المعاينة المحدودة الآن.",
    }, 202);
  } catch (error) {
    console.error("request-phone-access failed", error instanceof Error ? error.message : "unknown");
    return json(req, { error: "تعذر تسجيل الطلب حالياً. حاول مرة أخرى لاحقاً." }, 500);
  }
});
