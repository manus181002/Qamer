import { useEffect, useState } from 'react';
import { BarChart3, Clock3, CreditCard, GraduationCap, History, Plus, ShieldCheck, WalletCards } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Dashboard = { child_count: number; wallet_balance_sar: number; today_seconds: number; week_seconds: number; pending_topups: number; pending_lessons: number; recent_activity: unknown[] };
type Props = { onBack: () => void };
const sar = (value: number) => `${Number(value || 0).toLocaleString('ar-SA')} ر.س`;

export function ParentDashboard({ onBack }: Props) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void (async () => { if (!supabase) return; const { data: row } = await supabase.rpc('get_qamar_parent_dashboard'); setData(row?.[0] ?? null); })(); }, []);
  async function requestTopup(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setNotice('');
    const { error } = await supabase!.rpc('request_qamar_wallet_topup', { p_amount_sar: Number(amount), p_note: note || null });
    setBusy(false); setNotice(error ? 'تعذر إرسال الطلب. الحد الأدنى 10 ر.س.' : 'تم إرسال طلب الشحن للإدارة.');
    if (!error) { setAmount(''); setNote(''); }
  }
  return <section className="dashboard-page" dir="rtl"><button className="qback-button" onClick={onBack}>رجوع</button><header className="dashboard-hero"><span className="eyebrow"><ShieldCheck size={16}/> مركز ولي الأمر</span><h1>لوحة العائلة الآمنة</h1><p>تابع نشاط الأطفال، وافق على الدروس، وتحكم في الرصيد من مكان واحد.</p></header>
    <div className="dashboard-cards"><article><WalletCards/><small>الرصيد المتاح</small><strong>{sar(data?.wallet_balance_sar ?? 0)}</strong></article><article><Clock3/><small>وقت المشاهدة اليوم</small><strong>{Math.round((data?.today_seconds ?? 0) / 60)} دقيقة</strong></article><article><GraduationCap/><small>طلبات دروس نشطة</small><strong>{data?.pending_lessons ?? 0}</strong></article><article><BarChart3/><small>ملفات الأطفال</small><strong>{data?.child_count ?? 0}</strong></article></div>
    <div className="dashboard-grid"><section className="dashboard-panel"><h2><CreditCard size={19}/> طلب رصيد من الإدارة</h2><p>يتم الشحن بعد مراجعة الإدارة، ولا يمكن للواجهة تعديل الرصيد مباشرة.</p><form onSubmit={requestTopup}><label>المبلغ بالريال السعودي<input required min="10" max="10000" type="number" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="مثال: 100"/></label><label>ملاحظة اختيارية<textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="سبب الطلب أو تفاصيله"/></label><button className="primary-button" disabled={busy}><Plus size={16}/> {busy ? 'جارٍ الإرسال…' : 'إرسال طلب الشحن'}</button></form>{notice && <p className="form-notice">{notice}</p>}</section><section className="dashboard-panel"><h2><History size={19}/> نشاط العائلة</h2><div className="activity-empty">سيظهر هنا سجل المشاهدة، الإعجابات، الحفظ، وحضور الدروس بعد تسجيل النشاط.</div></section></div></section>;
}
