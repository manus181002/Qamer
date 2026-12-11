import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, MessageCircle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type PendingComment = { id: string; body: string; created_at: string; video_submission_id: string };

export function AdminCommentReview() {
  const [comments, setComments] = useState<PendingComment[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    if (!adminSupabase) return;
    setLoading(true);
    setError('');
    const { data, error: queryError } = await adminSupabase.from('video_comments')
      .select('id,body,created_at,video_submission_id')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(100);
    if (queryError) {
      setError('تعذر تحميل قائمة التعليقات. تحقق من صلاحية الأدمن وتطبيق migration الموجز.');
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as PendingComment[];
    setComments(rows);
    const videoIds = [...new Set(rows.map((row) => row.video_submission_id))];
    if (videoIds.length) {
      const { data: videos, error: videoError } = await adminSupabase.from('video_submissions')
        .select('id,title').in('id', videoIds).limit(100);
      if (videoError) setError('تم تحميل التعليقات، لكن تعذر تحميل عناوين الفيديوهات المرتبطة.');
      else setTitles(Object.fromEntries((videos ?? []).map((video) => [video.id as string, video.title as string])));
    } else {
      setTitles({});
    }
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function decide(commentId: string, decision: 'approved' | 'rejected') {
    if (!adminSupabase) return;
    setBusyId(commentId);
    setError('');
    setMessage('');
    const { error: actionError } = await adminSupabase.rpc('moderate_video_comment', {
      p_comment_id: commentId,
      p_decision: decision,
    });
    setBusyId('');
    if (actionError) {
      setError('تعذر حفظ قرار المراجعة. ربما عولج التعليق من جلسة أدمن أخرى.');
      return;
    }
    setMessage(decision === 'approved' ? 'تم اعتماد التعليق وسيظهر لمشاهدي الفيديو المطابق.' : 'تم رفض التعليق ولن يظهر للمشاهدين.');
    await refresh();
  }

  return (
    <section className="admin-review admin-comment-review" aria-labelledby="comment-review-heading">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><MessageCircle size={20} /></div>
        <div><span className="eyebrow">مراجعة قبل النشر</span><h2 id="comment-review-heading">التعليقات</h2><p>التعليق يبقى مخفياً حتى يعتمد الأدمن ظهوره.</p></div>
        <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث التعليقات"><RefreshCw size={16} /></button>
      </div>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {message && <p className="form-success" role="status"><ShieldCheck size={16} />{message}</p>}
      <div className="review-queue">
        {loading ? <p className="empty-state">جارٍ تحميل التعليقات…</p> : comments.length === 0 ? <p className="empty-state">لا توجد تعليقات بانتظار المراجعة.</p> : comments.map((comment) => (
          <article className="pending-comment-card" key={comment.id}>
            <div className="pending-comment-meta"><strong>{titles[comment.video_submission_id] || 'فيديو معتمد'}</strong><time dateTime={comment.created_at}>{new Date(comment.created_at).toLocaleString('ar-EG')}</time></div>
            <p>{comment.body}</p>
            <div className="review-actions"><button className="approve-button" type="button" disabled={busyId === comment.id} onClick={() => void decide(comment.id, 'approved')}><Check size={16} />اعتماد</button><button className="reject-button" type="button" disabled={busyId === comment.id} onClick={() => void decide(comment.id, 'rejected')}><X size={16} />رفض</button></div>
          </article>
        ))}
      </div>
      <p className="admin-security-note">لا تعرض هذه القائمة أسماء المشاهدين أو معرّفات ملفاتهم، ولا تُرسل التعليقات خارج لوحة الإدارة.</p>
    </section>
  );
}
