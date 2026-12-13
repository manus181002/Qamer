import { useCallback, useEffect, useState } from 'react';
import { Activity, BookOpen, CircleAlert, DollarSign, Film, GraduationCap, MessageCircle, RefreshCw, ShieldCheck, UsersRound, WalletCards } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type Overview = {
  total_accounts: number; total_children: number; total_teachers: number; pending_teachers: number;
  total_videos: number; pending_videos: number; approved_videos: number; pending_comments: number;
  pending_courses: number; open_sessions: number; pending_topups: number; wallet_balance_sar: number; generated_at: string;
  suspended_accounts: number; views_last_7_days: number;
};
type Props = { onOpenPanel: (panel: string) => void };

export function AdminOverview({ onOpenPanel }: Props) {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!adminSupabase) return;
    setLoading(true); setError('');
    const { data: rows, error: rpcError } = await adminSupabase.rpc('get_qamar_admin_overview');
    const row = (Array.isArray(rows) ? rows[0] : rows) as Overview | null;
    if (rpcError || !row) setError('تعذر تحميل إحصاءات المنصة. حدّث الصفحة وحاول مرة أخرى.');
    else setData(row);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const cards = data ? [
    ['الحسابات', data.total_accounts, UsersRound, 'accounts'], ['ملفات الأطفال', data.total_children, UsersRound, 'accounts'],
    ['حسابات محظورة', data.suspended_accounts, ShieldCheck, 'accounts'], ['مشاهدات آخر 7 أيام', data.views_last_7_days, Activity, 'activity'],
    ['المدرسون الموثقون', data.total_teachers, GraduationCap, 'teachers'], ['طلبات مدرسين', data.pending_teachers, GraduationCap, 'teachers'],
    ['كل الفيديوهات', data.total_videos, Film, 'library'], ['فيديوهات بانتظار المراجعة', data.pending_videos, Film, 'videos'],
    ['التعليقات المعلقة', data.pending_comments, MessageCircle, 'comments'], ['الحصص بانتظار المراجعة', data.pending_courses, BookOpen, 'education'],
    ['جلسات مفتوحة', data.open_sessions, Activity, 'live-pricing'], ['طلبات شحن معلقة', data.pending_topups, WalletCards, 'wallet'],
  ] as const : [];

  return <section className="admin-overview" aria-labelledby="admin-overview-title" dir="rtl">
    <div className="workspace-heading admin-overview-heading"><div className="workspace-icon admin-workspace-icon"><Activity size={22} /></div><div><span className="eyebrow">مركز القيادة</span><h2 id="admin-overview-title">نظرة عامة على المنصة</h2><p>مؤشرات موحّدة للمحتوى والتعليم والحسابات والعمليات المالية.</p></div><button className="refresh-button" type="button" onClick={() => void load()} disabled={loading} aria-label="تحديث الإحصاءات"><RefreshCw size={16} /></button></div>
    {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
    {loading && !data ? <p className="empty-state">جارٍ تجميع إحصاءات المنصة…</p> : <>
      <div className="admin-kpi-grid">{cards.map(([label, value, Icon, panel]) => <button type="button" className="admin-kpi-card" key={label} onClick={() => onOpenPanel(panel)}><span className="admin-kpi-icon"><Icon size={19} /></span><span className="admin-kpi-value">{Number(value).toLocaleString('ar-SA')}</span><span className="admin-kpi-label">{label}</span></button>)}</div>
      <div className="admin-control-summary"><div><span><DollarSign size={17} /> إجمالي الأرصدة</span><strong>{Number(data?.wallet_balance_sar ?? 0).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س</strong></div><div><span><ShieldCheck size={17} /> آخر تحديث</span><strong>{data?.generated_at ? new Date(data.generated_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '—'}</strong></div></div>
      <div className="admin-quick-actions"><h3>إجراءات سريعة</h3><div><button type="button" onClick={() => onOpenPanel('accounts')}><UsersRound size={17} /> إدارة الحسابات</button><button type="button" onClick={() => onOpenPanel('wallet')}><WalletCards size={17} /> شحن ومراجعة طلبات الرصيد</button><button type="button" onClick={() => onOpenPanel('activity')}><Activity size={17} /> مراجعة النشاط</button><button type="button" onClick={() => onOpenPanel('videos')}><Film size={17} /> مراجعة المحتوى</button><button type="button" onClick={() => onOpenPanel('education')}><BookOpen size={17} /> مراجعة التعليم</button><button type="button" onClick={() => onOpenPanel('notifications')}><MessageCircle size={17} /> بث إشعار</button></div></div>
    </>}
  </section>;
}
