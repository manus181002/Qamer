import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock3, FileVideo2, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Submission = {
  id: string;
  title: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'suspended';
  submitted_at: string;
  rejection_note: string | null;
};

type Props = { userId: string };
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export function VideoUpload({ userId }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [items, setItems] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error: queryError } = await supabase
      .from('video_submissions')
      .select('id,title,status,submitted_at,rejection_note')
      .eq('submitted_by', userId)
      .order('submitted_at', { ascending: false })
      .limit(30);
    if (queryError) setError('تعذر تحميل سجل الرفع. تأكد من تطبيق تحديث قاعدة البيانات.');
    else setItems((data ?? []) as Submission[]);
    setLoading(false);
  }, [userId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    const cleanTitle = title.trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 120) {
      setError('عنوان الفيديو لازم يكون من 3 إلى 120 حرفاً.');
      return;
    }
    if (description.trim().length > 1000) {
      setError('الوصف أطول من الحد المسموح.');
      return;
    }
    if (!file) { setError('اختار ملف فيديو قبل الإرسال.'); return; }
    if (!['video/mp4', 'video/webm'].includes(file.type)) {
      setError('الصيغ المدعومة حالياً MP4 وWebM فقط.');
      return;
    }
    if (file.size < 1 || file.size > MAX_FILE_BYTES) {
      setError('حجم الفيديو يجب ألا يتجاوز 50 ميجابايت.');
      return;
    }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }

    setBusy(true);
    const id = crypto.randomUUID();
    const extension = file.type === 'video/webm' ? 'webm' : 'mp4';
    const storagePath = `${userId}/${id}.${extension}`;
    const { error: rowError } = await supabase.from('video_submissions').insert({
      id,
      submitted_by: userId,
      title: cleanTitle,
      description: description.trim(),
      storage_path: storagePath,
      file_name: file.name.slice(0, 255),
      mime_type: file.type,
      file_size_bytes: file.size,
    });
    if (rowError) {
      setBusy(false);
      setError('تعذر إنشاء طلب الرفع. راجع اتصالك أو إعداد قاعدة البيانات.');
      return;
    }

    const { error: uploadError } = await supabase.storage
      .from('qamar-videos')
      .upload(storagePath, file, { contentType: file.type, upsert: false, cacheControl: '3600' });
    if (uploadError) {
      await supabase.storage.from('qamar-videos').remove([storagePath]);
      await supabase.from('video_submissions').delete().eq('id', id).eq('submitted_by', userId);
      setBusy(false);
      setError('فشل رفع الملف إلى التخزين الخاص. تحقق من الاتصال وحجم الملف ثم حاول مرة أخرى.');
      return;
    }

    setTitle('');
    setDescription('');
    setFile(null);
    if (inputRef.current) inputRef.current.value = '';
    setMessage('تم رفع الفيديو إلى مساحة خاصة، وحالته الآن «قيد مراجعة الأدمن». لن يظهر للمشاهدين قبل الاعتماد.');
    await refresh();
    setBusy(false);
  }

  return (
    <section className="video-workspace" aria-labelledby="video-upload-heading">
      <div className="workspace-heading">
        <div className="workspace-icon"><Upload size={21} /></div>
        <div><span className="eyebrow">رفع للمراجعة</span><h2 id="video-upload-heading">إرسال فيديو جديد</h2><p>الملف يُحفظ في تخزين خاص، ولا يُنشر تلقائياً.</p></div>
      </div>
      <form className="video-upload-form" onSubmit={(event) => void submit(event)}>
        <label className="field-label" htmlFor="video-title">عنوان الفيديو</label>
        <input id="video-title" className="onboarding-input" required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="اكتب عنواناً واضحاً" />
        <label className="field-label" htmlFor="video-description">وصف مختصر <span className="optional">اختياري</span></label>
        <textarea id="video-description" className="onboarding-input video-description-input" maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="معلومات تساعد الأدمن في المراجعة" />
        <label className="field-label" htmlFor="video-file">ملف الفيديو</label>
        <input ref={inputRef} id="video-file" className="file-input" type="file" accept="video/mp4,video/webm,.mp4,.webm" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <p className="field-hint">MP4 أو WebM، بحد أقصى 50 ميجابايت. لا يوجد زر تنزيل للمشاهدين.</p>
        {file && <div className="selected-file"><FileVideo2 size={17} /><span>{file.name}</span><small>{(file.size / (1024 * 1024)).toFixed(1)} MB</small></div>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status"><ShieldCheck size={17} />{message}</p>}
        <button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ رفع الفيديو…' : 'رفع وإرسال للمراجعة'} <Upload size={17} /></button>
      </form>
      <div className="submission-list">
        <div className="submission-list-heading"><h3>طلبات الرفع السابقة</h3><button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث قائمة الفيديوهات"><RefreshCw size={16} /></button></div>
        {loading ? <p className="empty-state">جارٍ تحميل الطلبات…</p> : items.length === 0 ? <p className="empty-state">لا توجد فيديوهات مرفوعة حتى الآن.</p> : (
          <ul>{items.map((item) => <li className="submission-item" key={item.id}><div className="submission-title"><FileVideo2 size={17} /><span>{item.title}</span></div><span className={`review-status status-${item.status}`}><Clock3 size={14} />{statusLabel(item.status)}</span>{item.status === 'rejected' && item.rejection_note && <p className="rejection-note">ملاحظة المراجعة: {item.rejection_note}</p>}</li>)}</ul>
        )}
      </div>
    </section>
  );
}

function statusLabel(status: Submission['status']) {
  if (status === 'approved') return 'معتمد';
  if (status === 'rejected') return 'مرفوض';
  if (status === 'suspended') return 'موقوف';
  return 'قيد مراجعة الأدمن';
}
