import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, CircleAlert, Film, RefreshCw, ShieldCheck, Eye, History, Ban } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type ReportStatus = 'all' | 'pending_review' | 'under_review' | 'resolved' | 'dismissed';
type ReviewEvent = {
  id: string; from_status: string; to_status: string; note: string | null;
  content_action: 'none' | 'suspend_video'; actor_name: string; created_at: string;
};
type Report = {
  report_id: string; video_id: string | null; video_title: string; uploader_name: string; reporter_name: string;
  reason: string; details: string | null; report_status: Exclude<ReportStatus, 'all'>;
  report_created_at: string; review_note: string | null; review_history: ReviewEvent[] | null;
};
type Props = { onOpenVideoLibrary: (videoId: string) => void };
const PAGE_SIZE = 25;
const filters: { value: ReportStatus; label: string }[] = [
  { value: 'pending_review', label: 'جديدة' }, { value: 'under_review', label: 'قيد المتابعة' },
  { value: 'resolved', label: 'معالجة' }, { value: 'dismissed', label: 'مرفوضة' }, { value: 'all', label: 'الكل' },
];
const reasonLabels: Record<string, string> = {
  inappropriate_for_age: 'غير مناسب للعمر', violence_or_harm: 'عنف أو أذى',
  bullying_or_harassment: 'تنمر أو مضايقة', personal_information: 'معلومات شخصية',
  dangerous_behavior: 'سلوك خطر', copyright: 'حقوق ملكية', other: 'سبب آخر',
};
const statusLabels: Record<Exclude<ReportStatus, 'all'>, string> = {
  pending_review: 'بلاغ جديد', under_review: 'قيد المتابعة', resolved: 'تمت المعالجة', dismissed: 'تم رفض البلاغ',
};

export function AdminVideoReports({ onOpenVideoLibrary }: Props) {
  const [status, setStatus] = useState<ReportStatus>('pending_review');
  const [page, setPage] = useState(0);
  const [reports, setReports] = useState<Report[]>([]);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [suspendVideo, setSuspendVideo] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!adminSupabase) { setError('إعداد لوحة الإدارة غير مكتمل.'); setLoading(false); return; }
    setLoading(true); setError('');
    const { data, error: rpcError } = await adminSupabase.rpc('get_qamar_admin_video_reports', {
      p_status: status, p_limit: PAGE_SIZE + 1, p_offset: page * PAGE_SIZE,
    });
    if (rpcError) { setReports([]); setHasNext(false); setError('تعذر تحميل البلاغات. تحقق من صلاحية الأدمن وتطبيق تحديث قاعدة البيانات.'); }
    else {
      const rows = (data ?? []) as Report[];
      setReports(rows.slice(0, PAGE_SIZE)); setHasNext(rows.length > PAGE_SIZE);
    }
    setLoading(false);
  }, [status, page]);

  useEffect(() => { void load(); }, [load]);

  async function review(report: Report, next: Exclude<ReportStatus, 'all'>) {
    if (!adminSupabase) return;
    const note = (notes[report.report_id] ?? '').trim();
    if ((next === 'resolved' || next === 'dismissed') && note.length < 4) {
      setError('اكتب ملاحظة قرار واضحة من 4 أحرف على الأقل قبل إنهاء البلاغ.'); return;
    }
    const applyContentAction = next === 'resolved' && Boolean(suspendVideo[report.report_id]);
    if (applyContentAction && !report.video_id) { setError('الفيديو لم يعد متاحًا، فلا يمكن إيقافه.'); return; }
    setBusyId(report.report_id); setError(''); setNotice('');
    const { error: rpcError } = await adminSupabase.rpc('admin_review_qamar_video_report', {
      p_report_id: report.report_id,
      p_status: next,
      p_note: note || null,
      p_content_action: applyContentAction ? 'suspend_video' : 'none',
    });
    setBusyId('');
    if (rpcError) {
      const message = rpcError.message ?? '';
      setError(message.includes('invalid_report_transition')
        ? 'تغيّرت حالة البلاغ من جلسة أخرى. حدّث القائمة ثم أعد المراجعة.'
        : 'تعذر حفظ القرار أو سجل التدقيق. لم يُعتمد الإجراء؛ حدّث القائمة وحاول مرة أخرى.');
      return;
    }
    setNotice(applyContentAction
      ? `تم حفظ القرار وإيقاف الفيديو وتسجيل الإجراء.`
      : `تم تحديث حالة البلاغ إلى «${statusLabels[next]}» وتسجيل القرار.`);
    await load();
  }

  function changeFilter(next: ReportStatus) { setStatus(next); setPage(0); setNotice(''); }

  return <section className="admin-workspace admin-video-reports" dir="rtl" aria-labelledby="admin-video-reports-heading">
    <div className="workspace-heading"><div className="workspace-icon admin-workspace-icon"><AlertTriangle size={21}/></div><div><span className="eyebrow">سلامة المحتوى</span><h2 id="admin-video-reports-heading">بلاغات الفيديو</h2><p>يتطلب إغلاق البلاغ ملاحظة مراجعة. إيقاف الفيديو إجراء اختياري وصريح يُحفظ مع سجل القرار.</p></div><button className="refresh-button" type="button" onClick={() => void load()} disabled={loading} aria-label="تحديث البلاغات"><RefreshCw size={16}/></button></div>
    <div className="admin-filter-row" role="group" aria-label="تصفية البلاغات">{filters.map((item) => <button type="button" key={item.value} className={`select-chip${status === item.value ? ' selected' : ''}`} aria-pressed={status === item.value} onClick={() => changeFilter(item.value)}>{item.label}</button>)}</div>
    {error && <p className="form-error" role="alert"><CircleAlert size={16}/>{error}</p>}
    {notice && <p className="form-success" role="status"><ShieldCheck size={16}/>{notice}</p>}
    {loading ? <p className="empty-state">جارٍ تحميل البلاغات…</p> : reports.length === 0 ? <p className="empty-state"><Check size={18}/> لا توجد بلاغات في هذا القسم.</p> : <div className="admin-report-list">{reports.map((report) => {
      const openReport = report.report_status === 'pending_review' || report.report_status === 'under_review';
      const history = report.review_history ?? [];
      return <article className="admin-report-card" key={report.report_id}>
        <div className="admin-report-heading"><span className="admin-report-icon"><Film size={18}/></span><div><strong>{report.video_title || 'فيديو غير متاح'}</strong><small>رفع بواسطة {report.uploader_name || 'حساب غير معروف'}</small></div><span className={`admin-status-pill report-status-${report.report_status}`}>{statusLabels[report.report_status]}</span></div>
        <div className="admin-report-meta"><span><strong>سبب البلاغ:</strong> {reasonLabels[report.reason] ?? 'سبب آخر'}</span><span><strong>المبلّغ:</strong> {report.reporter_name || 'حساب غير معروف'}</span><time>{new Date(report.report_created_at).toLocaleString('ar-EG')}</time></div>
        {report.details && <p className="admin-report-details">تفاصيل البلاغ: {report.details}</p>}
        {report.review_note && <small className="admin-report-note">آخر ملاحظة مراجعة: {report.review_note}</small>}
        <div className="admin-report-actions">
          {report.video_id ? <button type="button" className="review-open-button" onClick={() => onOpenVideoLibrary(report.video_id!)}><Eye size={15}/> فتح الفيديو للمراجعة</button> : <span className="admin-report-note">الفيديو محذوف؛ تفاصيل البلاغ محفوظة للتدقيق.</span>}
          {openReport && <>
            <label className="admin-report-review-input"><span>ملاحظة المراجعة {report.report_status === 'pending_review' ? '(اختيارية عند بدء المراجعة)' : ''}</span><textarea maxLength={500} value={notes[report.report_id] ?? ''} onChange={(event) => setNotes((current) => ({ ...current, [report.report_id]: event.target.value }))} placeholder="اكتب ملخص التحقق أو القرار…" /></label>
            <label className="admin-report-content-action"><input type="checkbox" checked={Boolean(suspendVideo[report.report_id])} onChange={(event) => setSuspendVideo((current) => ({ ...current, [report.report_id]: event.target.checked }))} disabled={!report.video_id} /><span><Ban size={15}/> عند المعالجة، أوقف الفيديو عن الظهور</span></label>
            {report.report_status === 'pending_review' && <button type="button" className="admin-report-progress" disabled={busyId === report.report_id} onClick={() => void review(report, 'under_review')}>بدء المراجعة</button>}
            <button type="button" className="admin-report-resolve" disabled={busyId === report.report_id} onClick={() => void review(report, 'resolved')}><Check size={15}/> معالجة</button>
            <button type="button" className="admin-report-dismiss" disabled={busyId === report.report_id} onClick={() => void review(report, 'dismissed')}>رفض البلاغ</button>
          </>}
        </div>
        <details className="admin-report-history"><summary><History size={15}/> سجل المراجعة ({history.length})</summary>{history.length ? <ol>{history.map((event) => <li key={event.id}><strong>{statusLabels[event.to_status as Exclude<ReportStatus, 'all'>] ?? event.to_status}</strong><span>{event.actor_name} · {new Date(event.created_at).toLocaleString('ar-EG')}</span>{event.note && <p>{event.note}</p>}{event.content_action === 'suspend_video' && <small>تم إيقاف الفيديو ضمن هذا القرار.</small>}</li>)}</ol> : <p>لا توجد قرارات سابقة مسجلة.</p>}</details>
      </article>;
    })}</div>}
    <div className="admin-pagination"><button className="secondary-auth-button" type="button" disabled={page === 0 || loading} onClick={() => setPage((value) => Math.max(0, value - 1))}>السابق</button><span>صفحة {page + 1} · {reports.length} بلاغًا</span><button className="secondary-auth-button" type="button" disabled={!hasNext || loading} onClick={() => setPage((value) => value + 1)}>التالي</button></div>
  </section>;
}
