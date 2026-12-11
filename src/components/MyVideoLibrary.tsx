import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, Clock3, Film, RefreshCw, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Submission = {
  id: string;
  title: string;
  description: string;
  storage_path: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'suspended';
  submitted_at: string;
  rejection_note: string | null;
};

export function MyVideoLibrary({ userId }: { userId: string }) {
  const [items, setItems] = useState<Submission[]>([]);
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); setError('إعداد Supabase غير مكتمل.'); return; }
    setLoading(true);
    const { data, error: queryError } = await supabase.from('video_submissions')
      .select('id,title,description,storage_path,status,submitted_at,rejection_note')
      .eq('submitted_by', userId).order('submitted_at', { ascending: false }).limit(50);
    if (queryError) setError('تعذر تحميل فيديوهاتك. حاول تحديث الصفحة.');
    else { setItems((data ?? []) as Submission[]); setError(''); }
    setLoading(false);
  }, [userId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function openPreview(item: Submission) {
    if (!supabase) return;
    setBusyId(item.id);
    setError('');
    const { data, error: urlError } = await supabase.storage.from('qamar-videos').createSignedUrl(item.storage_path, 600);
    setBusyId('');
    if (urlError || !data?.signedUrl) { setError('تعذر فتح الفيديو الخاص. أعد تحميل القائمة أو حاول لاحقاً.'); return; }
    setPreview({ id: item.id, url: data.signedUrl });
  }

  return (
    <section className="account-card my-video-library" aria-labelledby="my-videos-title">
      <div className="account-card-heading"><span className="account-card-icon"><Film size={20} /></span><div><h2 id="my-videos-title">فيديوهاتي</h2><p>تظهر هنا فيديوهاتك المنشورة وطلبات المراجعة الخاصة بك فقط.</p></div><button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث فيديوهاتي"><RefreshCw size={16} /></button></div>
      <p className="account-private-note"><ShieldCheck size={16} />الفيديوهات المعتمدة فقط تظهر للآخرين، وتظل مطابقة العمر والتفضيلات مطلوبة للمشاهدة.</p>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {loading ? <p className="empty-state">جارٍ تحميل فيديوهاتك…</p> : items.length === 0 ? <p className="empty-state">لم ترفع فيديوهات بعد. يمكنك التصوير أو اختيار ملف من تبويب رفع فيديو.</p> : <div className="my-video-list">{items.map((item) => <article className="my-video-item" key={item.id}>
        <div className="my-video-copy"><strong>{item.title}</strong><span>{new Date(item.submitted_at).toLocaleDateString('ar-EG')}</span>{item.status === 'rejected' && item.rejection_note && <p>ملاحظة المراجعة: {item.rejection_note}</p>}</div>
        <span className={`review-status status-${item.status}`}><Clock3 size={14} />{statusLabel(item.status)}</span>
        <button className="review-open-button" type="button" disabled={busyId === item.id} onClick={() => void openPreview(item)}>{busyId === item.id ? 'جارٍ التجهيز…' : 'معاينة خاصة'}</button>
        {preview?.id === item.id && <video className="my-video-preview" src={preview.url} controls playsInline controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture />}
      </article>)}</div>}
    </section>
  );
}

function statusLabel(status: Submission['status']) {
  if (status === 'approved') return 'منشور ومعتمد';
  if (status === 'rejected') return 'مرفوض';
  if (status === 'suspended') return 'موقوف من الإدارة';
  return 'قيد مراجعة الأدمن';
}
