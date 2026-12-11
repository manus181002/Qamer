import { isUuid, json, newActivationToken, parseJson, preflight, requireAdmin, serviceClient, sha256Hex } from "./phone-auth.ts";

const APP_URL = "https://qamer.vercel.app";
const TOKEN_TTL_HOURS = 24;

Deno.serve(async (req: Request) => {
  const early = preflight(req);
  if (early) return early;

  const admin = await requireAdmin(req);
  if (!admin) return json(req, { error: "هذه العملية مخصصة للأدمن." }, 403);

  const body = await parseJson(req);
  if (!body) {
    return json(req, { error: "بيانات الطلب غير صالحة." }, 400);
  }
  const requestId = body.requestId;
  const action = body.action;
  if (!isUuid(requestId) || !["approve", "reject", "reissue", "recover"].includes(String(action))) {
    return json(req, { error: "الطلب أو الإجراء غير صالح." }, 400);
  }

  try {
    const client = serviceClient();
    const { data: request, error: requestError } = await client
      .from("phone_access_requests")
      .select("id,display_name,phone_e164,status")
      .eq("id", requestId)
      .maybeSingle();
    if (requestError || !request) return json(req, { error: "لم يتم العثور على الطلب." }, 404);

    if (action === "reject") {
      if (request.status !== "pending") return json(req, { error: "يمكن رفض الطلبات المعلقة فقط." }, 409);
      const { data: updated, error: updateError } = await client
        .from("phone_access_requests")
        .update({ status: "rejected", reviewed_at: new Date().toISOString(), reviewed_by: admin.userId })
        .eq("id", request.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updateError || !updated) return json(req, { error: "تعذر حفظ قرار الرفض. حدّث القائمة وحاول مجدداً." }, 409);
      return json(req, { ok: true, message: "تم رفض الطلب." });
    }

    if (action === "approve") {
      if (request.status !== "pending") return json(req, { error: "يمكن اعتماد الطلبات المعلقة فقط." }, 409);
      const { data: updated, error: updateError } = await client
        .from("phone_access_requests")
        .update({ status: "approved", reviewed_at: new Date().toISOString(), reviewed_by: admin.userId })
        .eq("id", request.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updateError || !updated) return json(req, { error: "تعذر حفظ الموافقة. حدّث القائمة وحاول مجدداً." }, 409);
    } else if (action === "reissue" && request.status !== "approved") {
      return json(req, { error: "إعادة إصدار الرابط متاحة للطلبات المعتمدة فقط." }, 409);
    } else if (action === "recover") {
      if (request.status !== "activating") return json(req, { error: "يمكن استرداد الطلبات التي توقفت أثناء التفعيل فقط." }, 409);
      const { data: recovery, error: recoveryError } = await client.rpc("reconcile_phone_activation", {
        p_request_id: request.id,
      });
      if (recoveryError) throw new Error("activation_recovery_failed");
      if (recovery === "activated") {
        return json(req, { ok: true, recovered: true, message: "تمت مطابقة الحساب الموجود وتحديث حالة الطلب إلى مفعّل." });
      }
      if (recovery === "in_progress") {
        return json(req, { error: "عملية التفعيل ما زالت حديثة. انتظر 15 دقيقة قبل محاولة الاسترداد." }, 409);
      }
      if (recovery === "conflict") {
        return json(req, { error: "يوجد حساب آخر مرتبط بهذا الرقم. أوقف المحاولات وراجع الحساب يدوياً مع الأدمن." }, 409);
      }
      if (recovery !== "approved") {
        return json(req, { error: "تعذر استرداد الطلب تلقائياً. تحقّق من الحساب المرتبط بالرقم قبل أي إجراء آخر." }, 409);
      }
    }

    const token = newActivationToken();
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_HOURS * 60 * 60 * 1000).toISOString();

    const { error: revokeError } = await client
      .from("phone_activation_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("request_id", request.id)
      .is("consumed_at", null)
      .is("revoked_at", null);
    if (revokeError) throw new Error("token_revoke_failed");

    const { error: tokenError } = await client.from("phone_activation_tokens").insert({
      request_id: request.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      created_by: admin.userId,
    });
    if (tokenError) throw new Error("token_insert_failed");

    const activationUrl = `${APP_URL}/activate?token=${encodeURIComponent(token)}`;
    const message = `مرحباً ${request.display_name}، تمت الموافقة على طلبك في تطبيق قمر. لإكمال إنشاء حسابك واختيار كلمة المرور، افتح هذا الرابط لمرة واحدة خلال 24 ساعة: ${activationUrl}\n\nإذا لم تطلب الحساب، فتجاهل هذه الرسالة.`;
    const whatsappNumber = request.phone_e164.replace(/\D/g, "");
    const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;

    return json(req, {
      ok: true,
      expiresAt,
      activationUrl,
      whatsappUrl,
      message,
      note: "لم تُرسل الرسالة تلقائياً. افتح WhatsApp ثم أرسلها يدوياً للمستخدم.",
    });
  } catch (error) {
    console.error("admin-phone-access failed", error instanceof Error ? error.message : "unknown");
    return json(req, { error: "تعذر تجهيز رابط التفعيل. أعد المحاولة؛ يمكن إعادة إصدار رابط للطلب المعتمد." }, 500);
  }
});
