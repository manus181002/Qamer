import { useEffect, useState } from 'react';
import { Check, CircleAlert, Clock3, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type PricingRow = { user_id: string; display_name: string; live_price_sar: number; live_duration_minutes: number; live_pricing_status: string; is_verified: boolean };

export function AdminLivePricingReview() {
  const [rows, setRows] = useState<PricingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    if (!adminSupabase) return;
    setLoading(true); setError('');
    const { data, error: queryError } = await adminSupabase.from('qamar_teacher_profiles')
      .select('user_id,display_name,live_price_sar,live_duration_minutes,live_pricing_status,is_verified')
      .eq('live_pricing_status', 'pending_review').order('updated_at', { ascending: true });
    if (queryError) setError('تعذر تحميل أسعار المدرسين قيد المراجعة.');
    setRows((data ?? []) as PricingRow[]); setLoading(false);
  }
  useEffect(() => { void load(); }, []);

  async function review(row: PricingRow, approve: boolean) {
    if (!adminSupabase) return;
    setBusy(row.user_id); setError('');
    const reason = approve ? null : window.prompt('سبب رفض السعر (اختياري)');
    if (!approve && reason === null) { setBusy(null); return; }
    const { error: rpcError } = await adminSupabase.rpc('review_qamar_live_pricing', { p_teacher_id: row.user_id, p_approve: approve, p_reason: reason });
    setBusy(null);
    if (rpcError) { setError('تعذر حفظ قرار المراجعة.'); return; }
    setNotice(approve ? 'تم اعتماد السعر، وأصبح قابلاً للحجز.' : 'تم رفض السعر ولن يظهر للطلاب.');
    await load();
  }

  return <section className="dashboard-panel" dir="rtl">
    <div className="qedu-block-title"><div><span className="eyebrow"><Clock3 size={14} /> مراجعة مالية</span><h2>أسعار الجلسات المباشرة</h2></div><button type="button" className="qedu-refresh" onClick={() => void load()}>تحديث</button></div>
    <p className="field-hint">لا يظهر سعر للطلاب ولا يُقبل الحجز به قبل اعتماد الإدارة من قاعدة البيانات.</p>
    {error && <p className="form-error"><CircleAlert size={16} />{error}</p>}{notice && <p className="form-success"><Check size={16} />{notice}</p>}
    {loading ? <p className="qf-loading">جارٍ تحميل الطلبات…</p> : rows.length === 0 ? <div className="activity-empty">لا توجد أسعار بانتظار المراجعة.</div> : <div className="course-list">{rows.map(row => <article className="course-row" key={row.user_id}><div><strong>{row.display_name}</strong><small>{row.is_verified ? 'مدرس موثق' : 'حساب غير موثق'} · {row.live_duration_minutes} دقيقة</small></div><span>{row.live_price_sar ? `${row.live_price_sar} ر.س` : 'مجانية'}</span><button className="qedu-join" disabled={busy === row.user_id} onClick={() => void review(row, true)}><Check size={16} /> اعتماد</button><button className="qteacher-decline" disabled={busy === row.user_id} onClick={() => void review(row, false)}><X size={16} /> رفض</button></article>)}</div>}
  </section>;
}
