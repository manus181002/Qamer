import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowRight, BarChart3, BookOpen, CalendarClock, CheckCircle2, Clock3, CreditCard,
  ExternalLink, Film, GraduationCap, History, Plus, RefreshCw, Search, ShieldCheck,
  Settings2, UserRound, WalletCards,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

type ParentSummary = { child_count: number; wallet_balance_sar: number; today_seconds: number; week_seconds: number; pending_topups: number; pending_lessons: number; recent_activity: unknown[] };
type ChildSummary = {
  child_profile_id: string; display_name: string; age_band: string; created_at: string;
  today_seconds: number; week_seconds: number; videos_watched: number; lesson_count: number;
  completed_lesson_count: number; average_score_percent: number | null; purchased_course_count: number;
};
type WatchHistory = { video_id: string; child_profile_id: string; child_name: string; video_title: string; video_status: string; viewed_at: string };
type Lesson = {
  session_id: string; child_profile_id: string; child_name: string; teacher_name: string; subject: string | null;
  status: 'requested' | 'accepted' | 'live' | 'ended' | 'cancelled' | 'declined'; requested_at: string;
  scheduled_at: string | null; duration_minutes: number; score_percent: number | null; teacher_feedback: string | null;
};
type CoursePurchase = {
  purchase_id: string; course_id: string; title: string; subject: string; school_grade: string; teacher_name: string;
  amount_sar: number; purchase_status: string; purchased_at: string;
};
type Props = {
  onBack: () => void;
  onOpenVideo?: (videoId: string, childProfileId: string) => void;
  onManageChildProfile?: (childProfileId: string) => void;
};
const PAGE_SIZE = 30;
const sar = (value: number) => `${Number(value || 0).toLocaleString('ar-SA')} ر.س`;
const minutes = (seconds: number) => `${Math.floor(Math.max(0, Number(seconds) || 0) / 60)} دقيقة`;
const ageLabels: Record<string, string> = { '3_5': '3–5 سنوات', '6_8': '6–8 سنوات', '9_12': '9–12 سنة', '13_15': '13–15 سنة', '16_17': '16–17 سنة' };
const lessonStatus: Record<Lesson['status'], string> = {
  requested: 'بانتظار رد المدرس', accepted: 'مقبولة ومجدولة', live: 'جارية الآن', ended: 'انتهت', cancelled: 'ملغاة', declined: 'اعتذر المدرس',
};

export function ParentDashboard({ onBack, onOpenVideo, onManageChildProfile }: Props) {
  const [summary, setSummary] = useState<ParentSummary | null>(null);
  const [children, setChildren] = useState<ChildSummary[]>([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [history, setHistory] = useState<WatchHistory[]>([]);
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [courses, setCourses] = useState<CoursePurchase[]>([]);
  const [historyPage, setHistoryPage] = useState(0);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadOverview = useCallback(async () => {
    const client = supabase;
    if (!client) { setError('إعداد الاتصال بالخادم غير مكتمل.'); setLoading(false); return; }
    setLoading(true); setError('');
    const [summaryResult, childrenResult] = await Promise.all([
      client.rpc('get_qamar_parent_dashboard'),
      client.rpc('get_qamar_parent_children'),
    ]);
    if (summaryResult.error || childrenResult.error) {
      setError('تعذر تحميل لوحة العائلة. تأكد من تطبيق تحديث قاعدة البيانات ثم أعد المحاولة.');
      setLoading(false);
      return;
    }
    const summaryRow = ((summaryResult.data ?? []) as ParentSummary[])[0] ?? null;
    const childRows = (childrenResult.data ?? []) as ChildSummary[];
    setSummary(summaryRow);
    setChildren(childRows);
    setSelectedChildId((current) => childRows.some((child) => child.child_profile_id === current) ? current : childRows[0]?.child_profile_id ?? '');
    setLoading(false);
  }, []);

  useEffect(() => { void loadOverview(); }, [loadOverview]);

  useEffect(() => {
    const client = supabase;
    if (!client || !selectedChildId) { setHistory([]); setLessons([]); setCourses([]); return; }
    let active = true;
    setDetailsLoading(true); setError('');
    void (async () => {
      const [historyResult, lessonsResult, coursesResult] = await Promise.all([
        client.rpc('get_qamar_parent_watch_history', { p_child_profile_id: selectedChildId, p_limit: PAGE_SIZE + 1, p_offset: historyPage * PAGE_SIZE }),
        client.rpc('get_qamar_parent_live_lessons', { p_child_profile_id: selectedChildId }),
        client.rpc('get_qamar_parent_course_purchases', { p_child_profile_id: selectedChildId }),
      ]);
      if (!active) return;
      if (historyResult.error || lessonsResult.error || coursesResult.error) {
        setError('تعذر تحميل سجل الطفل الدراسي أو سجل المشاهدة. حدّث قاعدة البيانات ثم حاول مرة أخرى.');
        setHistory([]); setLessons([]); setCourses([]); setHasMoreHistory(false);
      } else {
        const historyRows = (historyResult.data ?? []) as WatchHistory[];
        setHistory(historyRows.slice(0, PAGE_SIZE));
        setHasMoreHistory(historyRows.length > PAGE_SIZE);
        setLessons((lessonsResult.data ?? []) as Lesson[]);
        setCourses((coursesResult.data ?? []) as CoursePurchase[]);
      }
      setDetailsLoading(false);
    })();
    return () => { active = false; };
  }, [selectedChildId, historyPage]);

  const selectedChild = children.find((child) => child.child_profile_id === selectedChildId) ?? null;
  const scoredLessons = useMemo(() => lessons.filter((lesson) => lesson.status === 'ended' && lesson.score_percent !== null), [lessons]);
  const averageScore = scoredLessons.length ? scoredLessons.reduce((sum, lesson) => sum + Number(lesson.score_percent), 0) / scoredLessons.length : null;
  const eligibleLessons = lessons.filter((lesson) => !['cancelled', 'declined'].includes(lesson.status));
  const finishedLessons = eligibleLessons.filter((lesson) => lesson.status === 'ended').length;
  const lessonProgress = eligibleLessons.length ? Math.round((finishedLessons / eligibleLessons.length) * 100) : 0;
  const visibleHistory = history.filter((item) => `${item.video_title} ${item.child_name}`.toLocaleLowerCase('ar').includes(search.trim().toLocaleLowerCase('ar')));
  const todayMinutes = children.reduce((total, child) => total + Number(child.today_seconds || 0), 0);
  const weekMinutes = children.reduce((total, child) => total + Number(child.week_seconds || 0), 0);

  function selectChild(id: string) { setSelectedChildId(id); setHistoryPage(0); setSearch(''); }

  async function requestTopup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = supabase;
    if (!client) { setError('تعذر الاتصال بالخادم.'); return; }
    setBusy(true); setNotice(''); setError('');
    const { error: rpcError } = await client.rpc('request_qamar_wallet_topup', { p_amount_sar: Number(amount), p_note: note || null });
    setBusy(false);
    setNotice(rpcError ? 'تعذر إرسال الطلب. الحد الأدنى 10 ر.س.' : 'تم إرسال طلب الشحن للإدارة.');
    if (!rpcError) { setAmount(''); setNote(''); await loadOverview(); }
  }

  return <section className="dashboard-page parent-dashboard-page" dir="rtl">
    <div className="parent-dashboard-toolbar"><button className="qback-button" type="button" onClick={onBack}><ArrowRight size={16} /> رجوع</button><button className="qedu-refresh" type="button" onClick={() => void loadOverview()} disabled={loading} aria-label="تحديث لوحة العائلة"><RefreshCw size={16} /></button></div>
    <header className="dashboard-hero parent-dashboard-hero"><span className="eyebrow"><ShieldCheck size={16} /> مركز وليّ الأمر</span><h1>لوحة متابعة العائلة</h1><p>اطّلع على وقت المشاهدة، الفيديوهات التي شاهدها كل طفل، الدروس وحالتها والتقييمات المسجّلة من المدرس.</p></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p className="form-notice" role="status">{notice}</p>}

    {loading ? <p className="activity-empty" role="status">جارٍ تحميل بيانات العائلة…</p> : <>
      <div className="dashboard-cards parent-dashboard-kpis">
        <article><WalletCards/><small>الرصيد المتاح</small><strong>{sar(summary?.wallet_balance_sar ?? 0)}</strong></article>
        <article><Clock3/><small>وقت مشاهدة الأطفال اليوم</small><strong>{minutes(todayMinutes)}</strong></article>
        <article><History/><small>وقت المشاهدة آخر 7 أيام</small><strong>{minutes(weekMinutes)}</strong></article>
        <article><UserRound/><small>ملفات الأطفال</small><strong>{children.length}</strong></article>
      </div>

      <section className="parent-children-section">
        <div className="parent-section-heading"><div><span className="eyebrow">ملفات تحت إشرافك</span><h2>أطفالي</h2></div><span>{children.length} ملف</span></div>
        {children.length === 0 ? <div className="parent-empty"><UserRound size={25}/><p>لا توجد ملفات أطفال مرتبطة بحسابك بعد.</p><small>أضف ملف طفل من «حسابي ← ملفات المشاهدة» للبدء بالمتابعة.</small></div> : <div className="parent-child-cards">
          {children.map((child) => {
            const progressCount = Number(child.lesson_count) ? Math.round((Number(child.completed_lesson_count) / Number(child.lesson_count)) * 100) : 0;
            return <button type="button" key={child.child_profile_id} className={`parent-child-card${selectedChildId === child.child_profile_id ? ' is-selected' : ''}`} onClick={() => selectChild(child.child_profile_id)} aria-pressed={selectedChildId === child.child_profile_id}>
              <span className="parent-child-avatar"><UserRound size={22}/></span><span className="parent-child-copy"><strong>{child.display_name || 'ملف طفل'}</strong><small>{ageLabels[child.age_band] ?? 'طفل بإشراف ولي الأمر'}</small></span>
              <span className="parent-child-stats"><small><Clock3 size={13}/> اليوم {minutes(child.today_seconds)}</small><small><Film size={13}/> {child.videos_watched} فيديو</small><small><GraduationCap size={13}/> {child.completed_lesson_count}/{child.lesson_count} حصص مكتملة · {progressCount}%</small></span>
            </button>;
          })}
        </div>}
      </section>

      {selectedChild && <>
        <div className="parent-child-focus"><label htmlFor="parent-child-select">تفاصيل الطفل</label><select id="parent-child-select" className="onboarding-input" value={selectedChildId} onChange={(event) => selectChild(event.target.value)}>{children.map((child) => <option key={child.child_profile_id} value={child.child_profile_id}>{child.display_name || 'ملف طفل'}</option>)}</select><span>{selectedChild.display_name} · {ageLabels[selectedChild.age_band] ?? 'ملف طفل'}</span><button className="parent-manage-child" type="button" onClick={() => onManageChildProfile?.(selectedChild.child_profile_id)}><Settings2 size={16}/>إدارة حساب الطفل</button></div>

        <div className="parent-child-kpis">
          <article><Clock3 size={18}/><span><small>مشاهدة اليوم</small><strong>{minutes(selectedChild.today_seconds)}</strong></span></article>
          <article><Film size={18}/><span><small>فيديوهات شوهدت</small><strong>{Number(selectedChild.videos_watched || 0)}</strong></span></article>
          <article><BookOpen size={18}/><span><small>إنجاز الحصص</small><strong>{finishedLessons}/{eligibleLessons.length} · {lessonProgress}%</strong></span></article>
          <article><BarChart3 size={18}/><span><small>متوسط درجات الحصص</small><strong>{averageScore === null ? 'لم تُسجّل بعد' : `${averageScore.toFixed(1)}%`}</strong></span></article>
        </div>

        <div className="parent-dashboard-detail-grid">
          <section className="dashboard-panel parent-watch-panel">
            <div className="parent-section-heading"><div><h2><Film size={19}/> سجل الفيديوهات المشاهَدة</h2><p>اختر طفلاً وابحث في الفيديوهات التي ظهرت في سجل مشاهدته.</p></div><span>{selectedChild.videos_watched} إجمالي</span></div>
            <label className="parent-watch-search"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث بعنوان الفيديو…" aria-label="البحث في سجل المشاهدة"/></label>
            {detailsLoading ? <p className="activity-empty">جارٍ تحميل سجل المشاهدة…</p> : visibleHistory.length === 0 ? <p className="activity-empty">لا توجد فيديوهات مطابقة في سجل هذا الطفل.</p> : <div className="parent-watch-list">{visibleHistory.map((item) => {
              const canOpen = item.video_status === 'approved' && Boolean(onOpenVideo);
              return <article className="parent-watch-row" key={`${item.child_profile_id}:${item.video_id}`}>
                <span className="parent-watch-icon"><Film size={18}/></span><span className="parent-watch-copy"><strong>{item.video_title}</strong><small>{item.child_name} · {new Date(item.viewed_at).toLocaleString('ar-EG')}</small></span>
                {canOpen && <button type="button" className="parent-watch-open" onClick={() => onOpenVideo?.(item.video_id, item.child_profile_id)} aria-label={`فتح الفيديو ${item.video_title}`}><ExternalLink size={16}/></button>}
                {item.video_status !== 'approved' && <span className="parent-video-unavailable">غير متاح حالياً</span>}
              </article>;
            })}</div>}
            <div className="parent-history-pager"><button className="secondary-auth-button" type="button" disabled={historyPage === 0 || detailsLoading} onClick={() => setHistoryPage((page) => Math.max(0, page - 1))}>الأحدث</button><span>صفحة {historyPage + 1}</span><button className="secondary-auth-button" type="button" disabled={!hasMoreHistory || detailsLoading} onClick={() => setHistoryPage((page) => page + 1)}>أقدم</button></div>
          </section>

          <section className="dashboard-panel parent-lessons-panel">
            <div className="parent-section-heading"><div><h2><GraduationCap size={19}/> الدروس المباشرة</h2><p>حالة كل حصة ودرجة المدرس إن سجّلها بعد انتهائها.</p></div><span>{lessons.length} حصة</span></div>
            {detailsLoading ? <p className="activity-empty">جارٍ تحميل الدروس…</p> : lessons.length === 0 ? <p className="activity-empty">لا توجد حصص مسجلة لهذا الطفل حتى الآن.</p> : <div className="parent-lesson-list">{lessons.map((lesson) => <article className="parent-lesson-row" key={lesson.session_id}>
              <span className={`parent-lesson-status status-${lesson.status}`}><CalendarClock size={16}/></span><div className="parent-lesson-copy"><strong>{lesson.subject || 'درس مباشر'}</strong><small>{lesson.teacher_name} · {lessonStatus[lesson.status]}</small><small>{new Date(lesson.scheduled_at || lesson.requested_at).toLocaleString('ar-EG')} · {lesson.duration_minutes} دقيقة</small>{lesson.teacher_feedback && <p>{lesson.teacher_feedback}</p>}</div>
              {lesson.score_percent !== null && <span className="parent-score-badge">{Number(lesson.score_percent).toFixed(1)}%</span>}
              {lesson.status === 'ended' && lesson.score_percent === null && <span className="parent-score-pending">بانتظار التقييم</span>}
            </article>)}</div>}
            {lessons.length > 0 && <div className="parent-progress-summary"><span><CheckCircle2 size={16}/> أُنجزت {finishedLessons} من {eligibleLessons.length} حصص</span><div className="parent-progress-track"><i style={{ width: `${lessonProgress}%` }}/></div><strong>{lessonProgress}%</strong><small>نسبة الحصص المنتهية؛ الدرجات تعرض منفصلة ولا تُحسب من هذه النسبة.</small></div>}
          </section>
        </div>

        <section className="dashboard-panel parent-courses-panel">
          <div className="parent-section-heading"><div><h2><BookOpen size={19}/> الدروس المسجلة والمشتراة</h2><p>المحتوى الذي تم شراؤه لهذا الطفل وحالة عملية الشراء.</p></div><span>{courses.length} درس</span></div>
          {detailsLoading ? <p className="activity-empty">جارٍ تحميل الدروس المسجلة…</p> : courses.length === 0 ? <p className="activity-empty">لا توجد دروس مسجلة مشتراة لهذا الطفل حتى الآن.</p> : <div className="parent-course-grid">{courses.map((course) => <article className="parent-course-card" key={course.purchase_id}><span className="parent-course-icon"><BookOpen size={19}/></span><div><strong>{course.title}</strong><small>{course.subject} · {course.school_grade}</small><small>{course.teacher_name} · {new Date(course.purchased_at).toLocaleDateString('ar-EG')}</small></div><span className={`parent-course-status ${course.purchase_status}`}>{course.purchase_status === 'paid' ? 'مفعّل' : course.purchase_status === 'refunded' ? 'مسترد' : 'ملغي'}</span></article>)}</div>}
        </section>
      </>}

      <div className="dashboard-grid parent-dashboard-bottom-grid">
        <section className="dashboard-panel"><h2><CreditCard size={19}/> طلب رصيد من الإدارة</h2><p>يتم الشحن بعد مراجعة الإدارة، ولا يمكن للواجهة تعديل الرصيد مباشرة. الطلبات المعلقة: {summary?.pending_topups ?? 0}.</p><form onSubmit={(event) => void requestTopup(event)}><label>المبلغ بالريال السعودي<input required min="10" max="10000" type="number" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="مثال: 100"/></label><label>ملاحظة اختيارية<textarea maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} placeholder="سبب الطلب أو تفاصيله"/></label><button className="primary-button" disabled={busy}><Plus size={16}/>{busy ? 'جارٍ الإرسال…' : 'إرسال طلب الشحن'}</button></form></section>
        <section className="dashboard-panel parent-security-note"><h2><ShieldCheck size={19}/> خصوصية بيانات الأطفال</h2><p>تظهر هذه التفاصيل لصاحب حساب وليّ الأمر فقط. سجل المشاهدة يحتفظ بآخر وقت مشاهدة لكل فيديو، ولا يعرض بيانات دخول الطفل أو بيانات شخصية إضافية.</p></section>
      </div>
    </>}
  </section>;
}
