import { useState } from 'react';
import { Bell, Check, CircleAlert, Send } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

export function AdminNotificationComposer() {
  const [audience, setAudience] = useState('all');
  const [type, setType] = useState('system');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!adminSupabase) return;
    setBusy(true); setError(''); setNotice('');
    const { data, error: rpcError } = await adminSupabase.rpc('admin_broadcast_qamar_notification', { p_audience: audience, p_title: title.trim(), p_body: body.trim(), p_type: type });
    setBusy(false);
    if (rpcError) { setError('تعذر إرسال الإشعار. تأكد من العنوان والنص وصلاحية الأدمن.'); return; }
    setNotice(`تم إرسال الإشعار إلى ${Number(data ?? 0).toLocaleString('ar-SA')} حساب.`); setTitle(''); setBody('');
  }
  return <section className="dashboard-panel admin-notification-composer" dir="rtl"><div className="qedu-block-title"><div><span className="eyebrow"><Bell size={14} /> تواصل الإدارة</span><h2>إرسال إشعار داخل التطبيق</h2></div></div><p className="field-hint">لا يظهر الإشعار خارج التطبيق، ولا يتضمن بيانات أطفال أو معلومات حساسة.</p><form onSubmit={(event) => void submit(event)}><div className="form-two"><label>المستلمون<select value={audience} onChange={(event) => setAudience(event.target.value)}><option value="all">كل المستخدمين</option><option value="parents">أولياء الأمور</option><option value="teachers">المدرسون</option></select></label><label>نوع الرسالة<select value={type} onChange={(event) => setType(event.target.value)}><option value="system">تنبيه عام</option><option value="product">أخبار وميزات</option><option value="safety">الأمان</option><option value="lesson">التعليم</option></select></label></div><label>العنوان<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="مثال: تحديث مهم في قمر" /></label><label>النص<textarea required maxLength={500} value={body} onChange={(event) => setBody(event.target.value)} placeholder="اكتب الرسالة التي ستظهر للمستخدمين…" /></label>{error && <p className="form-error"><CircleAlert size={16} />{error}</p>}{notice && <p className="form-success"><Check size={16} />{notice}</p>}<button className="primary-button" disabled={busy}><Send size={16} />{busy ? 'جارٍ الإرسال…' : 'إرسال الإشعار'}</button></form></section>;
}
