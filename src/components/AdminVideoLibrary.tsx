import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CircleAlert, Film, MessageCircle, RefreshCw, Save, ShieldCheck, Trash2, Video, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type VideoItem = {
  id: string;
  title: string;
  description: string;
  storage_path: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'suspended';
  submitted_at: string;
  approved_at: string | null;
  rights_confirmed_at: string | null;
};
type CommentItem = { id: string; body: string; status: 'pending' | 'approved' | 'rejected'; created_at: string };
type StateFilter = 'all' | VideoItem['status'];
type Props = { focusVideoId?: string | null; onFocusConsumed?: () => void };
const PAGE_SIZE = 30;
const filters: { value: StateFilter; label: string }[] = [
  { value: 'all', label: 'الكل' }, { value: 'pending_review', label: 'قيد المراجعة' },
  { value: 'approved', label: 'معتمد' }, { value: 'rejected', label: 'مرفوض' }, { value: 'suspended', label: 'موقوف' },
];

export function AdminVideoLibrary({ focusVideoId, onFocusConsumed }: Props) {
  const [items, setItems] = useState<VideoItem[]>([]);
  const [filter, setFilter] = useState<StateFilter>('all');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<VideoItem | null>(null);
  const [signedUrl, setSignedUrl] = useState('');
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hasNext, setHasNext] = useState(false);

  const refresh = useCallback(async () => {
    if (!adminSupabase) { setLoading(false); setError('إعداد Supabase الخاص بلوحة الإدارة غير مكتمل.'); return; }
    setLoading(true);
    setError('');
    let query = adminSupabase.from('video_submissions')
      .select('id,title,description,storage_path,status,submitted_at,approved_at,rights_confirmed_at')
      .order('submitted_at', { ascending: false }).order('id', { ascending: false })
      .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
    if (filter !== 'all') query = query.eq('status', filter);
    const { data, error: queryError } = await query;
    if (queryError) {
      setError('تعذر تحميل مكتبة الفيديوهات. تحقق من صلاحية الأدمن وتطبيق تحديث قاعدة البيانات.');
      setItems([]); setHasNext(false);
    } else {
      const rows = (data ?? []) as VideoItem[];
      setItems(rows.slice(0, PAGE_SIZE));
      setHasNext(rows.length > PAGE_SIZE);
    }
    setLoading(false);
  }, [filter, page]);

  useEffect(() => { void refresh(); }, [refresh]);

  function changeFilter(next: StateFilter) { setFilter(next); setPage(0); setSelected(null); setNotice(''); }

  const openDetails = useCallback(async (item: VideoItem) => {
    if (!adminSupabase) return;
    setSelected(item); setTitle(item.title); setDescription(item.description ?? ''); setSignedUrl(''); setComments([]); setError(''); setNotice('');
    const [urlResult, commentResult] = await Promise.all([
      adminSupabase.storage.from('qamar-videos').createSignedUrl(item.storage_path, 300),
      adminSupabase.from('video_comments').select('id,body,status,created_at').eq('video_submission_id', item.id).order('created_at', { ascending: false }).limit(100),
    ]);
    if (urlResult.error || !urlResult.data?.signedUrl) setError('تعذر تجهيز معاينة الفيديو الخاصة المؤقتة.');
    else setSignedUrl(urlResult.data.signedUrl);
    if (commentResult.error) setError((current) => current ? `${current} تعذر تحميل التعليقات.` : 'تعذر تحميل التعليقات المرتبطة بهذا الفيديو.');
    else setComments((commentResult.data ?? []) as CommentItem[]);
  }, []);

  useEffect(() => {
    if (!focusVideoId || !adminSupabase) return;
    let active = true;
    setFilter('all'); setPage(0); setSelected(null); setError('');
    void adminSupabase.from('video_submissions')
      .select('id,title,description,storage_path,status,submitted_at,approved_at,rights_confirmed_at')
      .eq('id', focusVideoId)
      .maybeSingle()
      .then(async ({ data, error: queryError }) => {
        if (!active) return;
        if (queryError || !data) {
          setError('تعذر العثور على الفيديو المبلّغ عنه. قد يكون حُذف أو أن صلاحية المعاينة غير متاحة.');
          onFocusConsumed?.();
          return;
        }
        await openDetails(data as VideoItem);
        if (active) onFocusConsumed?.();
      });
    return () => { active = false; };
  }, [focusVideoId, onFocusConsumed, openDetails]);

  async function saveMetadata(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminSupabase || !selected) return;
    setBusy(true); setError(''); setNotice('');
    const { error: updateError } = await adminSupabase.rpc('admin_update_qamar_video_metadata', {
      p_video_id: selected.id, p_title: title.trim(), p_description: description.trim(),
    });
    setBusy(false);
    if (updateError) { setError('تعذر حفظ التعديل. تأكد من طول العنوان والوصف ثم أعد المحاولة.'); return; }
    setNotice('تم حفظ التعديل وتسجيله في سجل الإدارة.');
    await refresh();
    setSelected((current) => current ? { ...current, title: title.trim(), description: description.trim() } : null);
  }

  async function suspend(item: VideoItem) {
    if (!adminSupabase) return;
    const reason = window.prompt(`سبب إيقاف «${item.title}»؟ (4 أحرف على الأقل)`);
    if (reason === null) return;
    if (reason.trim().length < 4) { setError('اكتب سبباً واضحاً للإيقاف.'); return; }
    setBusy(true); setError(''); setNotice('');
    const { error: actionError } = await adminSupabase.rpc('admin_suspend_qamar_video', { p_video_id: item.id, p_reason: reason.trim() });
    setBusy(false);
    if (actionError) { setError('تعذر إيقاف الفيديو. تحقق من صلاحية الأدمن.'); return; }
    setNotice('تم إيقاف الفيديو وإخفاؤه من الموجز. يمكن حذفه نهائياً بعد ذلك.');
    await refresh();
    if (selected?.id === item.id) setSelected({ ...item, status: 'suspended' });
  }

  async function deleteVideo(item: VideoItem) {
    if (!adminSupabase) return;
    if (item.status !== 'suspended' && !window.confirm(`سيُوقف «${item.title}» أولاً ثم يُحذف نهائياً. هل تريد المتابعة؟`)) return;
    if (item.status === 'suspended' && !window.confirm(`حذف «${item.title}» نهائياً؟ لا يمكن استعادته من التطبيق.`)) return;
    const reason = window.prompt('سبب الحذف النهائي (4 أحرف على الأقل):');
    if (reason === null) return;
    if (reason.trim().length < 4) { setError('اكتب سبباً واضحاً للحذف.'); return; }
    setBusy(true); setError(''); setNotice('');
    let storagePath = item.storage_path;
    if (item.status !== 'suspended') {
      const { data: suspendedPath, error: suspendError } = await adminSupabase.rpc('admin_suspend_qamar_video', { p_video_id: item.id, p_reason: reason.trim() });
      if (suspendError) { setBusy(false); setError('تعذر إيقاف الفيديو قبل الحذف.'); return; }
      if (typeof suspendedPath === 'string') storagePath = suspendedPath;
    }
    const { error: storageError } = await adminSupabase.storage.from('qamar-videos').remove([storagePath]);
    if (storageError) { setBusy(false); setError('أُوقف الفيديو، لكن تعذر حذف ملف التخزين. بقي مخفياً ويمكن إعادة محاولة الحذف.'); await refresh(); return; }
    const { error: deleteError } = await adminSupabase.rpc('admin_delete_suspended_qamar_video', { p_video_id: item.id, p_reason: reason.trim() });
    setBusy(false);
    if (deleteError) { setError('حُذف الملف من التخزين لكن بقي سجل الفيديو موقوفاً. أعد محاولة الحذف لإكمال التنظيف.'); await refresh(); return; }
    setSelected(null); setNotice('تم حذف الفيديو وملفه الخاص، مع الاحتفاظ بسجل إداري لا يحتوي على الملف أو بيانات صاحب الحساب.');
    await refresh();
  }

  const visible = items;

  return (
    <section className="admin-review admin-video-library" aria-labelledby="admin-video-library-heading">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><Video size={21} /></div>
        <div><span className="eyebrow">جرد ومراقبة</span><h2 id="admin-video-library-heading">كل الفيديوهات</h2><p>الفيديوهات مفصولة حسب الحالة. الحذف يتطلب إيقافاً أولاً ويُسجل أثر الإدارة.</p></div>
        <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث مكتبة الفيديوهات"><RefreshCw size={16} /></button>
      </div>
      <div className="admin-filter-row" role="group" aria-label="تصفية الفيديوهات حسب الحالة">{filters.map((item) => <button key={item.value} className={`select-chip ${filter === item.value ? 'selected' : ''}`} type="button" aria-pressed={filter === item.value} onClick={() => changeFilter(item.value)}>{item.label}</button>)}</div>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {notice && <p className="form-success" role="status"><ShieldCheck size={16} />{notice}</p>}
      {selected && <div className="admin-video-detail">
        <button className="text-button review-back" type="button" onClick={() => { setSelected(null); setSignedUrl(''); }}>إغلاق التفاصيل <X size={15} /></button>
        <div className="review-video-heading"><Film size={19} /><div><h3>{selected.title}</h3><p>الحالة: {statusLabel(selected.status)} · {new Date(selected.submitted_at).toLocaleString('ar-EG')}</p></div></div>
        {signedUrl ? <video className="review-player" src={signedUrl} controls playsInline controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture preload="metadata">المتصفح لا يدعم تشغيل الفيديو.</video> : <div className="review-player-placeholder">جارٍ تجهيز رابط مراجعة خاص لمدة 5 دقائق…</div>}
        <p className={`rights-status ${selected.rights_confirmed_at ? 'rights-confirmed' : 'rights-missing'}`}><ShieldCheck size={16} />{selected.rights_confirmed_at ? `سُجل إقرار حقوق النشر بتاريخ ${new Date(selected.rights_confirmed_at).toLocaleDateString('ar-EG')}.` : 'تنبيه: هذا الفيديو قديم ولم يُسجل له إقرار حقوق. تحقق من الحقوق قبل إبقائه منشوراً.'}</p>
        <form className="admin-video-edit-form" onSubmit={(event) => void saveMetadata(event)}>
          <h3>تعديل بيانات النشر</h3>
          <label className="field-label" htmlFor="admin-video-title">العنوان</label><input id="admin-video-title" className="onboarding-input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required />
          <label className="field-label" htmlFor="admin-video-description">الوصف</label><textarea id="admin-video-description" className="onboarding-input video-description-input" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} />
          <button className="secondary-auth-button" type="submit" disabled={busy}><Save size={16} />حفظ التعديل</button>
        </form>
        <section className="admin-video-comments"><h3><MessageCircle size={17} /> التعليقات ({comments.length})</h3>{comments.length === 0 ? <p className="empty-state">لا توجد تعليقات مرتبطة بهذا الفيديو.</p> : <ul>{comments.map((comment) => <li key={comment.id}><p>{comment.body}</p><span>{commentStatus(comment.status)} · {new Date(comment.created_at).toLocaleString('ar-EG')}</span></li>)}</ul>}</section>
        <div className="admin-video-danger-actions">{selected.status !== 'suspended' && <button className="reject-button" type="button" disabled={busy} onClick={() => void suspend(selected)}>إيقاف وإخفاء الفيديو</button>}<button className="admin-delete-button" type="button" disabled={busy} onClick={() => void deleteVideo(selected)}><Trash2 size={16} />{busy ? 'جارٍ التنفيذ…' : 'حذف نهائي'}</button></div>
      </div>}
      {!selected && (loading ? <p className="empty-state">جارٍ تحميل المكتبة…</p> : visible.length === 0 ? <p className="empty-state">لا توجد فيديوهات في هذه الحالة.</p> : <div className="admin-video-list">{visible.map((item) => <article className="queue-item admin-video-row" key={item.id}>
        <div><h3>{item.title}</h3><p>{item.description || 'لا يوجد وصف'}</p><small>{statusLabel(item.status)} · {new Date(item.submitted_at).toLocaleDateString('ar-EG')} · {item.rights_confirmed_at ? 'إقرار الحقوق موجود' : 'إقرار الحقوق غير مسجل'}</small></div>
        <button className="review-open-button" type="button" onClick={() => void openDetails(item)}>التفاصيل والتعليقات</button>
      </article>)}</div>)}
      {!selected && <div className="admin-pagination"><button className="secondary-auth-button" type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || loading}>السابق</button><span>صفحة {page + 1}</span><button className="secondary-auth-button" type="button" onClick={() => setPage((current) => current + 1)} disabled={!hasNext || loading}>التالي</button></div>}
    </section>
  );
}

function statusLabel(status: VideoItem['status']) {
  const labels: Record<VideoItem['status'], string> = { pending_review: 'قيد المراجعة', approved: 'معتمد', rejected: 'مرفوض', suspended: 'موقوف' };
  return labels[status];
}
function commentStatus(status: CommentItem['status']) {
  return status === 'approved' ? 'معتمد' : status === 'rejected' ? 'مرفوض' : 'بانتظار المراجعة';
}
