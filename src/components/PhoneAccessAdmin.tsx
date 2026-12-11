import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, Copy, MessageCircle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

const supabase = adminSupabase;

type PhoneRequest = {
  id: string;
  display_name: string;
  phone_e164: string;
  status: 'pending' | 'approved' | 'rejected' | 'activating' | 'activated';
  created_at: string;
  reviewed_at: string | null;
  activated_at: string | null;
};
type PreparedMessage = { requestId: string; whatsappUrl: string; activationUrl: string; message: string; expiresAt: string };

const statusLabels: Record<PhoneRequest['status'], string> = {
  pending: 'بانتظار المراجعة',
  approved: 'تمت الموافقة — لم يكتمل التفعيل',
  rejected: 'مرفوض',
  activating: 'جارٍ إنشاء الحساب',
  activated: 'الحساب مفعّل',
};

export function PhoneAccessAdmin() {
  const [requests, setRequests] = useState<PhoneRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [prepared, setPrepared] = useState<PreparedMessage | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    setError('');
    const { data, error: queryError } = await supabase.from('phone_access_requests')
      .select('id,display_name,phone_e164,status,created_at,reviewed_at,activated_at')
      .order('created_at', { ascending: false })
      .limit(50);
    if (queryError) {
      setError('تعذر تحميل الطلبات. تأكد من أن حسابك ضمن قائمة أدمن قمر وأن migration مطبقة.');
    } else {
      setRequests((data ?? []) as PhoneRequest[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function decide(request: PhoneRequest, action: 'approve' | 'reject' | 'reissue' | 'recover') {
    if (!supabase) return;
    setError('');
    setMessage('');
    setBusyId(request.id);
    const { data, error: actionError } = await supabase.functions.invoke('admin-phone-access', {
      body: { requestId: request.id, action },
    });
    setBusyId('');
    if (actionError) {
      setError(typeof data?.error === 'string' ? data.error : 'تعذر حفظ القرار. حدّث القائمة وحاول مرة أخرى.');
      return;
    }
    if (action === 'reject') {
      setPrepared(null);
      setMessage('تم رفض الطلب.');
    } else if (data?.recovered === true) {
      setPrepared(null);
      setMessage(typeof data.message === 'string' ? data.message : 'تم استرداد حالة التفعيل.');
    } else {
      if (!data?.whatsappUrl || !data?.activationUrl || !data?.message || !data?.expiresAt) {
        setError('تم استلام استجابة غير مكتملة. أعد تجهيز رابط للطلب المعتمد.');
        return;
      }
      setPrepared({
        requestId: request.id,
        whatsappUrl: data.whatsappUrl,
        activationUrl: data.activationUrl,
        message: data.message,
        expiresAt: data.expiresAt,
      });
      setMessage(action === 'approve' ? 'تمت الموافقة وتجهيز الرسالة. لم تُرسل تلقائياً.' : action === 'recover' ? 'استُعيد الطلب وأُعيد إصدار رابط آمن. أرسل الرابط الجديد فقط.' : 'تم إلغاء الرابط السابق وتجهيز رابط جديد. أرسل الرابط الجديد فقط.');
    }
    await refresh();
  }

  async function copyMessage() {
    if (!prepared) return;
    try {
      await navigator.clipboard.writeText(prepared.message);
      setMessage('تم نسخ الرسالة كاملة. الإرسال ما زال يدوياً من WhatsApp.');
    } catch {
      setError('لم نتمكن من النسخ تلقائياً. حدّد نص الرسالة وانسخه يدوياً.');
    }
  }

  return (
    <section className="admin-review phone-access-admin" aria-labelledby="phone-access-heading">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><MessageCircle size={20} /></div>
        <div><span className="eyebrow">إدارة الحسابات</span><h2 id="phone-access-heading">طلبات الدخول برقم الهاتف</h2><p>الموافقة تجهز رابطاً أحادي الاستخدام لمدة 24 ساعة؛ لا تُرسل الرسالة تلقائياً.</p></div>
        <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث طلبات الهاتف"><RefreshCw size={16} /></button>
      </div>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {message && <p className="form-success" role="status"><ShieldCheck size={16} />{message}</p>}

      {prepared && (
        <div className="prepared-whatsapp">
          <div className="prepared-heading"><MessageCircle size={18} /><strong>رسالة جاهزة للإرسال يدوياً</strong></div>
          <p className="prepared-expiry">تنتهي صلاحية الرابط: {new Date(prepared.expiresAt).toLocaleString('ar-EG')}</p>
          <textarea aria-label="نص رسالة WhatsApp" readOnly value={prepared.message} rows={5} />
          <p className="activation-link-row"><span>رابط التفعيل:</span> <a href={prepared.activationUrl} target="_blank" rel="noopener noreferrer">{prepared.activationUrl}</a></p>
          <div className="prepared-actions">
            <a className="whatsapp-send-button" href={prepared.whatsappUrl} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /> فتح WhatsApp للرقم المسجل</a>
            <button className="secondary-auth-button" type="button" onClick={() => void copyMessage()}><Copy size={15} /> نسخ الرسالة</button>
          </div>
          <p className="admin-security-note">تحقق من الرقم قبل الإرسال. فتح WhatsApp يجهز النص ولا يرسله؛ اضغط إرسال يدوياً. لا تشارك الرابط في مجموعة أو مع شخص آخر.</p>
        </div>
      )}

      <div className="phone-request-queue">
        {loading ? <p className="empty-state">جارٍ تحميل طلبات الهاتف…</p> : requests.length === 0 ? <p className="empty-state">لا توجد طلبات حالياً.</p> : requests.map((request) => (
          <article className="phone-request-item" key={request.id}>
            <div className="phone-request-details">
              <h3>{request.display_name}</h3>
              <p dir="ltr">{request.phone_e164}</p>
              <small>{new Date(request.created_at).toLocaleString('ar-EG')}</small>
            </div>
            <span className={`phone-request-status status-${request.status}`}>{statusLabels[request.status]}</span>
            <div className="phone-request-actions">
              {request.status === 'pending' && <>
                <button className="approve-button" type="button" disabled={busyId === request.id} onClick={() => void decide(request, 'approve')}><Check size={16} />موافقة وتجهيز رسالة</button>
                <button className="reject-button" type="button" disabled={busyId === request.id} onClick={() => void decide(request, 'reject')}><X size={16} />رفض</button>
              </>}
              {request.status === 'approved' && <button className="review-open-button" type="button" disabled={busyId === request.id} onClick={() => void decide(request, 'reissue')}>إعادة إصدار رابط آمن</button>}
              {request.status === 'activating' && <button className="review-open-button" type="button" disabled={busyId === request.id} onClick={() => void decide(request, 'recover')}>استرداد التفعيل وإعادة المحاولة</button>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
