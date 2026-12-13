import { useCallback, useEffect, useState } from 'react';
import { Activity, Bookmark, CircleAlert, Clock3, Film, Heart, LockKeyhole, MessageCircle, RefreshCw, UnlockKeyhole, UserRound } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type ActivityType = 'all' | 'account_created' | 'video_uploaded' | 'video_viewed' | 'watch_session' | 'commented' | 'liked' | 'saved' | 'account_suspended' | 'account_restored';
type ActivityRow = {
  event_id: string;
  owner_id: string;
  account_name: string;
  event_type: Exclude<ActivityType, 'all'>;
  occurred_at: string;
  related_video_id: string | null;
  related_title: string | null;
  watch_seconds: number | null;
};

const PAGE_SIZE = 50;
const filters: { value: ActivityType; label: string }[] = [
  { value: 'all', label: 'كل النشاط' },
  { value: 'account_created', label: 'حسابات جديدة' },
  { value: 'video_uploaded', label: 'تحميل فيديو' },
  { value: 'video_viewed', label: 'مشاهدات' },
  { value: 'watch_session', label: 'جلسات المشاهدة' },
  { value: 'commented', label: 'تعليقات' },
  { value: 'liked', label: 'إعجابات' },
  { value: 'saved', label: 'محفوظات' },
  { value: 'account_suspended', label: 'حظر حساب' },
  { value: 'account_restored', label: 'رفع حظر' },
];

const eventCopy: Record<Exclude<ActivityType, 'all'>, { label: string; Icon: typeof UserRound }> = {
  account_created: { label: 'أنشأ حسابًا', Icon: UserRound },
  video_uploaded: { label: 'رفع فيديو', Icon: Film },
  video_viewed: { label: 'شاهد فيديو', Icon: Activity },
  watch_session: { label: 'جلسة مشاهدة', Icon: Clock3 },
  commented: { label: 'علّق على فيديو', Icon: MessageCircle },
  liked: { label: 'أعجب بفيديو', Icon: Heart },
  saved: { label: 'حفظ فيديو', Icon: Bookmark },
  account_suspended: { label: 'تم حظر الحساب', Icon: LockKeyhole },
  account_restored: { label: 'تم رفع الحظر', Icon: UnlockKeyhole },
};

export function AdminActivity() {
  const [items, setItems] = useState<ActivityRow[]>([]);
  const [filter, setFilter] = useState<ActivityType>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!adminSupabase) { setLoading(false); setError('إعداد Supabase الخاص بلوحة الإدارة غير مكتمل.'); return; }
    const searchTerm = search.trim();
    if (searchTerm.length === 1) { setItems([]); setHasNext(false); setLoading(false); setError(''); return; }
    setLoading(true);
    setError('');
    const { data, error: rpcError } = await adminSupabase.rpc('search_qamar_admin_activity', {
      p_limit: PAGE_SIZE + 1,
      p_offset: page * PAGE_SIZE,
      p_event_type: filter,
      p_search: searchTerm || null,
    });
    if (rpcError) {
      setItems([]);
      setHasNext(false);
      setError('تعذر تحميل نشاط المنصة. تحقق من صلاحية الأدمن وتطبيق تحديث قاعدة البيانات.');
    } else {
      const rows = (data ?? []) as ActivityRow[];
      setItems(rows.slice(0, PAGE_SIZE));
      setHasNext(rows.length > PAGE_SIZE);
    }
    setLoading(false);
  }, [filter, page, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  function changeFilter(next: ActivityType) { setFilter(next); setPage(0); }
  function changeSearch(next: string) { setSearch(next); setPage(0); }

  return (
    <section className="admin-review admin-activity" aria-labelledby="admin-activity-heading" dir="rtl">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><Activity size={21} /></div>
        <div><span className="eyebrow">متابعة المنصة</span><h2 id="admin-activity-heading">نشاط المستخدمين</h2><p>سجل زمني للمشاهدات والتحميلات والتفاعلات. لا تظهر أسماء ملفات الأطفال أو نصوص التعليقات أو بيانات الاتصال.</p></div>
        <button className="refresh-button" type="button" onClick={() => void load()} disabled={loading} aria-label="تحديث النشاط"><RefreshCw size={16} /></button>
      </div>

      <div className="admin-filter-row" role="group" aria-label="تصفية النشاط">
        {filters.map((item) => <button key={item.value} className={`select-chip ${filter === item.value ? 'selected' : ''}`} type="button" aria-pressed={filter === item.value} onClick={() => changeFilter(item.value)}>{item.label}</button>)}
      </div>
      <div className="admin-account-search admin-activity-search">
        <input className="onboarding-input" value={search} onChange={(event) => changeSearch(event.target.value)} placeholder="ابحث في سجل النشاط الكامل باسم الحساب أو الفيديو…" aria-label="البحث في النشاط" />
      </div>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {loading ? <p className="empty-state">جارٍ تحميل سجل النشاط…</p> : items.length === 0 ? <p className="empty-state">{search.trim().length === 1 ? 'اكتب حرفين على الأقل لبدء البحث في كامل السجل.' : 'لا توجد أحداث مطابقة.'}</p> : <div className="admin-activity-list">
        {items.map((item) => {
          const event = eventCopy[item.event_type];
          const Icon = event.Icon;
          return <article className="queue-item admin-activity-row" key={item.event_id}>
            <span className="admin-activity-icon"><Icon size={18} /></span>
            <div className="admin-activity-copy">
              <strong>{item.account_name || 'حساب بلا اسم'}</strong>
              <span>{event.label}{item.related_title ? ` · ${item.related_title}` : ''}{item.watch_seconds !== null ? ` · ${formatDuration(item.watch_seconds)}` : ''}</span>
              <small><Clock3 size={13} />{new Date(item.occurred_at).toLocaleString('ar-EG')}</small>
            </div>
          </article>;
        })}
      </div>}
      <div className="admin-pagination">
        <button className="secondary-auth-button" type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || loading}>السابق</button>
        <span>صفحة {page + 1} · {items.length} حدثًا</span>
        <button className="secondary-auth-button" type="button" onClick={() => setPage((current) => current + 1)} disabled={!hasNext || loading}>التالي</button>
      </div>
    </section>
  );
}

function formatDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return minutes > 0 ? `${minutes} د ${remainder} ث` : `${remainder} ث`;
}
