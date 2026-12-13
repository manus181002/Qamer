import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, MessageCircle, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type ModerationStatus = 'pending' | 'approved' | 'rejected' | 'all';
type ModeratedComment = { comment_id: string; video_id: string; video_title: string; body: string; status: 'pending' | 'approved' | 'rejected'; created_at: string; account_name: string };
const PAGE_SIZE = 30;
const filters: { value: ModerationStatus; label: string }[] = [
  { value: 'pending', label: 'معلقة' }, { value: 'approved', label: 'معتمدة' },
  { value: 'rejected', label: 'مرفوضة' }, { value: 'all', label: 'كل التعليقات' },
];

export function AdminCommentReview() {
  const [comments, setComments] = useState<ModeratedComment[]>([]);
  const [status, setStatus] = useState<ModerationStatus>('pending');
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    if (!adminSupabase) return;
    setLoading(true); setError('');
    const { data, error: queryError } = await adminSupabase.rpc('get_qamar_admin_comments', {
      p_status: status, p_limit: PAGE_SIZE + 1, p_offset: page * PAGE_SIZE,
    });
    if (queryError) {
      setError('تعذر تحميل التعليقات. تحقق من تحديث الصلاحيات وإجراء المراجعة.');
      setComments([]); setHasNext(false); setLoading(false); return;
    }
    const rows = (data ?? []) as ModeratedComment[];
    setComments(rows.slice(0, PAGE_SIZE)); setHasNext(rows.length > PAGE_SIZE); setLoading(false);
  }, [status, page]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function decide(comment: ModeratedComment, decision: 'approved' | 'rejected') {
    if (!adminSupabase) return;
    setBusyId(comment.comment_id); setError(''); setMessage('');
    const { error: actionError } = await adminSupabase.rpc('moderate_video_comment', {
      p_comment_id: comment.comment_id, p_decision: decision,
    });
    setBusyId('');
    if (actionError) { setError('تعذر حفظ قرار المراجعة. ربما عولج التعليق من جلسة أدمن أخرى.'); return; }
    setMessage(decision === 'approved' ? 'تم اعتماد التعليق وسيظهر لمشاهدي الفيديو.' : 'تم رفض التعليق وسيبقى مخفيًا عن المشاهدين.');
    await refresh();
  }

  async function remove(comment: ModeratedComment) {
    if (!adminSupabase) return;
    if (!window.confirm(`حذف هذا التعليق نهائيًا من فيديو «${comment.video_title}»؟ سيبقى سجل تدقيق بالعملية دون الاحتفاظ بنص التعليق.`)) return;
    setBusyId(comment.comment_id); setError(''); setMessage('');
    const { error: actionError } = await adminSupabase.rpc('admin_delete_qamar_comment', {
      p_comment_id: comment.comment_id, p_reason: 'حذف تعليق من لوحة الإدارة',
    });
    setBusyId('');
    if (actionError) { setError('تعذر حذف التعليق. ربما حُذف من جلسة إدارة أخرى.'); return; }
    setMessage('تم حذف التعليق نهائيًا وتسجيل العملية في سجل الإدارة.');
    await refresh();
  }

  function changeStatus(next: ModerationStatus) { setStatus(next); setPage(0); }
  return (
    <section className="admin-review admin-comment-review" aria-labelledby="comment-review-heading" dir="rtl">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><MessageCircle size={20} /></div>
        <div><span className="eyebrow">مراجعة المحتوى والتفاعل</span><h2 id="comment-review-heading">إدارة التعليقات</h2><p>اعرض التعليقات بجميع الحالات، اعتمدها أو ارفضها أو احذفها نهائيًا.</p></div>
        <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث التعليقات"><RefreshCw size={16} /></button>
      </div>
      <div className="admin-filter-row" role="group" aria-label="تصفية التعليقات حسب حالة المراجعة">{filters.map((filter) => <button key={filter.value} className={`select-chip ${status === filter.value ? 'selected' : ''}`} type="button" aria-pressed={status === filter.value} onClick={() => changeStatus(filter.value)}>{filter.label}</button>)}</div>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {message && <p className="form-success" role="status"><ShieldCheck size={16} />{message}</p>}
      <div className="review-queue">
        {loading ? <p className="empty-state">جارٍ تحميل التعليقات…</p> : comments.length === 0 ? <p className="empty-state">لا توجد تعليقات بهذا التصنيف.</p> : comments.map((comment) => (
          <article className="pending-comment-card admin-moderated-comment" key={comment.comment_id}>
            <div className="pending-comment-meta"><strong>{comment.video_title || 'فيديو معتمد'}</strong><time dateTime={comment.created_at}>{new Date(comment.created_at).toLocaleString('ar-EG')}</time></div>
            <div className="admin-comment-owner-status"><span>الحساب: {comment.account_name}</span><span className={`admin-status-pill ${comment.status === 'approved' ? 'is-active' : comment.status === 'pending' ? '' : 'is-suspended'}`}>{comment.status === 'pending' ? 'معلق' : comment.status === 'approved' ? 'معتمد' : 'مرفوض'}</span></div>
            <p>{comment.body}</p>
            <div className="review-actions">
              {comment.status === 'pending' && <><button className="approve-button" type="button" disabled={busyId === comment.comment_id} onClick={() => void decide(comment, 'approved')}><Check size={16} />اعتماد</button><button className="reject-button" type="button" disabled={busyId === comment.comment_id} onClick={() => void decide(comment, 'rejected')}><X size={16} />رفض</button></>}
              <button className="admin-comment-delete-button" type="button" disabled={busyId === comment.comment_id} onClick={() => void remove(comment)}><Trash2 size={15} />حذف نهائي</button>
            </div>
          </article>
        ))}
      </div>
      <div className="admin-pagination"><button className="secondary-auth-button" type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || loading}>السابق</button><span>صفحة {page + 1} · {comments.length} تعليقًا</span><button className="secondary-auth-button" type="button" onClick={() => setPage((current) => current + 1)} disabled={!hasNext || loading}>التالي</button></div>
      <p className="admin-security-note">الحذف نهائي ولا يمكن التراجع عنه؛ يحتفظ النظام بمعرّف التعليق والفيديو والمنفّذ والتاريخ في سجل التدقيق، ولا يحتفظ بنص التعليق المحذوف.</p>
    </section>
  );
}
