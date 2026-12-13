import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, CircleAlert, Clock3, FileVideo2, RefreshCw, Square, Upload } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Submission = {
  id: string;
  title: string;
  description?: string;
  storage_path: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'suspended';
  submitted_at: string;
  rejection_note: string | null;
};
type Props = { userId: string };
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_RECORDING_MS = 90_000;

export function VideoUpload({ userId }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraPreviewRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const stopTimerRef = useRef<number | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [items, setItems] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error: queryError } = await supabase.from('video_submissions')
      .select('id,title,description,storage_path,status,submitted_at,rejection_note')
      .eq('submitted_by', userId).order('submitted_at', { ascending: false }).limit(30);
    if (queryError) setError('تعذر تحميل سجل الرفع. تأكد من تطبيق تحديث قاعدة البيانات.');
    else setItems((data ?? []) as Submission[]);
    setLoading(false);
  }, [userId]);

  function beginEdit(item: Submission) {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditDescription(item.description ?? '');
    setError('');
    setMessage('');
  }

  async function saveEdit(item: Submission) {
    if (!supabase) return;
    const titleValue = editTitle.trim();
    if (titleValue.length < 3 || titleValue.length > 120) { setError('عنوان الفيديو لازم يكون من 3 إلى 120 حرفاً.'); return; }
    if (editDescription.trim().length > 1000) { setError('الوصف أطول من الحد المسموح.'); return; }
    setActionBusyId(item.id);
    setError('');
    const { error: updateError } = await supabase.rpc('update_qamar_own_video_metadata', {
      p_video_id: item.id,
      p_title: titleValue,
      p_description: editDescription.trim(),
    });
    setActionBusyId(null);
    if (updateError) { setError('تعذر تعديل الفيديو. حدّث الصفحة وحاول مرة أخرى.'); return; }
    setEditingId(null);
    setMessage('تم تعديل الفيديو وإرساله لمراجعة الأدمن من جديد.');
    await refresh();
  }

  async function deleteSubmission(item: Submission) {
    if (!supabase || !window.confirm(`هل تريد حذف «${item.title}» نهائياً؟`)) return;
    setActionBusyId(item.id);
    setError('');
    const { error: storageError } = await supabase.storage.from('qamar-videos').remove([item.storage_path]);
    if (storageError) {
      setActionBusyId(null);
      setError('تعذر حذف ملف الفيديو من التخزين. لم يتم حذف السجل.');
      return;
    }
    const { error: deleteError } = await supabase.rpc('delete_qamar_own_video', { p_video_id: item.id });
    setActionBusyId(null);
    if (deleteError) { setError('تم حذف الملف لكن تعذر إنهاء السجل. تواصل مع الإدارة إذا ظل ظاهراً.'); return; }
    setMessage('تم حذف الفيديو نهائياً.');
    await refresh();
  }

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!cameraOpen || !streamRef.current || !cameraPreviewRef.current) return;
    cameraPreviewRef.current.srcObject = streamRef.current;
    void cameraPreviewRef.current.play().catch(() => setError('تعذر تشغيل معاينة الكاميرا. تحقق من إذن الكاميرا ثم أعد المحاولة.'));
  }, [cameraOpen]);

  useEffect(() => {
    if (!file) { setRecordedPreviewUrl(''); return; }
    const url = URL.createObjectURL(file);
    setRecordedPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => () => {
    if (stopTimerRef.current !== null) window.clearTimeout(stopTimerRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function closeCamera() {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    else {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraOpen(false);
      setRecording(false);
    }
  }

  async function openCamera() {
    setError(''); setMessage('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('التصوير المباشر غير مدعوم في هذا المتصفح. استخدم زر اختيار فيديو أو خيار الكاميرا في منتقي الملفات.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 720 }, height: { ideal: 1280 } },
        audio: true,
      });
      streamRef.current = stream;
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      setCameraOpen(true);
    } catch {
      setError('لم نتمكن من فتح الكاميرا أو الميكروفون. اسمح بالوصول من إعدادات المتصفح، أو استخدم اختيار ملف الفيديو.');
    }
  }

  function beginRecording() {
    const stream = streamRef.current;
    if (!stream) { setError('افتح الكاميرا أولاً.'); return; }
    if (typeof MediaRecorder === 'undefined') { setError('التسجيل المباشر غير مدعوم في هذا المتصفح؛ استخدم منتقي الملفات أو كاميرا الجهاز.'); return; }
    setError(''); setMessage('');
    try {
      const candidates = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
      const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onerror = () => {
        setError('توقف التسجيل بسبب خطأ في الكاميرا. حاول مرة أخرى أو اختر ملفاً جاهزاً.');
        closeCamera();
      };
      recorder.onstop = () => {
        const recorded = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'video/webm' });
        const normalizedType = recorded.type.toLowerCase().includes('mp4') ? 'video/mp4' : 'video/webm';
        if (recorded.size < 1) setError('لم يُلتقط فيديو. جرّب التسجيل مرة أخرى.');
        else if (recorded.size > MAX_FILE_BYTES) setError('حجم التسجيل تجاوز 50 ميجابايت. سجّل مقطعاً أقصر ثم حاول مرة أخرى.');
        else {
          const extension = normalizedType === 'video/mp4' ? 'mp4' : 'webm';
          setFile(new File([recorded], `qamar-${Date.now()}.${extension}`, { type: normalizedType }));
          setMessage('تم تجهيز المقطع من الكاميرا. راجعه قبل رفعه.');
        }
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setCameraOpen(false);
        setRecording(false);
        if (stopTimerRef.current !== null) window.clearTimeout(stopTimerRef.current);
        stopTimerRef.current = null;
      };
      recorder.start(1000);
      setRecording(true);
      stopTimerRef.current = window.setTimeout(() => {
        setMessage('وصل التسجيل إلى الحد الآمن البالغ 90 ثانية.');
        if (recorder.state !== 'inactive') recorder.stop();
      }, MAX_RECORDING_MS);
    } catch {
      setError('تعذر بدء التسجيل في هذا المتصفح. استخدم اختيار فيديو من الجهاز.');
    }
  }

  function handleFileChange(nextFile: File | null) {
    setFile(nextFile);
    setError(''); setMessage('');
    if (cameraOpen) closeCamera();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(''); setMessage('');
    const cleanTitle = title.trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 120) { setError('عنوان الفيديو لازم يكون من 3 إلى 120 حرفاً.'); return; }
    if (description.trim().length > 1000) { setError('الوصف أطول من الحد المسموح.'); return; }
    if (!file) { setError('صوّر مقطعاً أو اختار ملف فيديو قبل الإرسال.'); return; }
    if (!['video/mp4', 'video/webm'].includes(file.type)) { setError('الصيغ المدعومة حالياً MP4 وWebM فقط.'); return; }
    if (file.size < 1 || file.size > MAX_FILE_BYTES) { setError('حجم الفيديو يجب ألا يتجاوز 50 ميجابايت.'); return; }
    if (!rightsConfirmed) { setError('أكد أولاً أنك تملك حقوق الفيديو والصوت أو لديك ترخيص وموافقات لازمة.'); return; }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }

    setBusy(true);
    const { data: created, error: rowError } = await supabase.rpc('create_qamar_video_submission', {
      p_title: cleanTitle,
      p_description: description.trim(),
      p_file_name: file.name.slice(0, 255),
      p_mime_type: file.type,
      p_file_size_bytes: file.size,
      p_rights_confirmed: true,
    });
    const row = Array.isArray(created) ? created[0] : created;
    if (rowError || !row?.id || !row?.storage_path) {
      setBusy(false);
      setError(rowError?.message.includes('rights_declaration_required') ? 'إقرار حقوق المحتوى مطلوب قبل الرفع.' : 'تعذر إنشاء طلب الرفع. تحقق من تحديث قاعدة البيانات واتصالك.');
      return;
    }

    const { error: uploadError } = await supabase.storage.from('qamar-videos')
      .upload(row.storage_path as string, file, { contentType: file.type, upsert: false, cacheControl: '3600' });
    if (uploadError) {
      await supabase.storage.from('qamar-videos').remove([row.storage_path as string]);
      await supabase.from('video_submissions').delete().eq('id', row.id as string).eq('submitted_by', userId);
      setBusy(false);
      setError('فشل رفع الملف إلى التخزين الخاص. تحقق من الاتصال وحجم الملف ثم حاول مرة أخرى.');
      return;
    }

    setTitle(''); setDescription(''); setFile(null); setRightsConfirmed(false);
    if (inputRef.current) inputRef.current.value = '';
    setMessage('تم رفع الفيديو إلى مساحة خاصة وتسجيل إقرار الحقوق. لن يظهر للمشاهدين قبل مراجعة الأدمن واعتماده.');
    await refresh();
    setBusy(false);
  }

  return (
    <section className="video-workspace" aria-labelledby="video-upload-heading">
      <div className="workspace-heading">
        <div className="workspace-icon"><Upload size={21} /></div>
        <div><span className="eyebrow">رفع وتصوير للمراجعة</span><h2 id="video-upload-heading">إرسال فيديو جديد</h2><p>سجّل من الكاميرا داخل التطبيق أو اختر فيديو. الملف خاص ولا يُنشر تلقائياً.</p></div>
      </div>
      <div className="camera-tools">
        {!cameraOpen ? <button className="secondary-auth-button" type="button" onClick={() => void openCamera()} disabled={busy}><Camera size={17} />فتح الكاميرا والتصوير</button> : <div className="camera-recorder">
          <video ref={cameraPreviewRef} className="camera-preview" autoPlay muted playsInline aria-label="معاينة الكاميرا" />
          <div className="camera-recorder-actions"><span className={recording ? 'recording-indicator' : 'camera-ready-indicator'}>{recording ? 'جارٍ التسجيل — الحد 90 ثانية' : 'الكاميرا جاهزة'}</span>{recording ? <button className="reject-button" type="button" onClick={closeCamera}><Square size={15} />إيقاف التسجيل</button> : <button className="primary-button camera-record-button" type="button" onClick={beginRecording}><span className="record-dot" />ابدأ التسجيل</button>}<button className="text-button" type="button" onClick={closeCamera}>إغلاق الكاميرا</button></div>
        </div>}
        <p className="field-hint">التصوير المباشر يحتاج إذن الكاميرا والميكروفون. على الهاتف يمكنك أيضاً فتح الكاميرا من زر اختيار الفيديو.</p>
      </div>
      <form className="video-upload-form" onSubmit={(event) => void submit(event)}>
        <label className="field-label" htmlFor="video-title">عنوان الفيديو</label>
        <input id="video-title" className="onboarding-input" required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="اكتب عنواناً واضحاً" />
        <label className="field-label" htmlFor="video-description">وصف مختصر <span className="optional">اختياري</span></label>
        <textarea id="video-description" className="onboarding-input video-description-input" maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="معلومات تساعد الأدمن في المراجعة" />
        <label className="field-label" htmlFor="video-file">اختيار فيديو من الجهاز أو الكاميرا</label>
        <input ref={inputRef} id="video-file" className="file-input" type="file" accept="video/mp4,video/webm,.mp4,.webm" capture="environment" required onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)} />
        <p className="field-hint">MP4 أو WebM، بحد أقصى 50 ميجابايت. لا يوجد زر تنزيل للمشاهدين؛ وقد تظل لقطات الشاشة أو النسخ خارج سيطرة التطبيق.</p>
        {file && <div className="selected-file"><FileVideo2 size={17} /><span>{file.name}</span><small>{(file.size / (1024 * 1024)).toFixed(1)} MB</small></div>}
        {file && recordedPreviewUrl && <video className="upload-preview" src={recordedPreviewUrl} controls playsInline controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture />}
        <label className="rights-consent-row"><input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)} /><span><strong>إقرار حقوق النشر مطلوب:</strong> أؤكد أنني أملك حقوق الفيديو والصوت، أو لدي ترخيص وموافقات لازمة لاستخدامهما. أفهم أن الإقرار لا يعفي من المراجعة، ويمكن للأدمن رفض المحتوى أو إيقافه عند وجود شكوى أو مخالفة.</span></label>
        {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
        {message && <p className="form-success" role="status"><Check size={17} />{message}</p>}
        <button className="primary-button" type="submit" disabled={busy || !rightsConfirmed}>{busy ? 'جارٍ رفع الفيديو…' : 'رفع وإرسال للمراجعة'} <Upload size={17} /></button>
      </form>
      <div className="submission-list">
        <div className="submission-list-heading"><h3>طلبات الرفع السابقة</h3><button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث قائمة الفيديوهات"><RefreshCw size={16} /></button></div>
        {loading ? <p className="empty-state">جارٍ تحميل الطلبات…</p> : items.length === 0 ? <p className="empty-state">لا توجد فيديوهات مرفوعة حتى الآن.</p> : (
          <ul>{items.map((item) => <li className="submission-item" key={item.id}>
            {editingId === item.id ? <div className="submission-edit-form">
              <input className="onboarding-input" value={editTitle} maxLength={120} onChange={(event) => setEditTitle(event.target.value)} aria-label="عنوان الفيديو المعدل" />
              <textarea className="onboarding-input" value={editDescription} maxLength={1000} onChange={(event) => setEditDescription(event.target.value)} aria-label="وصف الفيديو المعدل" rows={2} />
              <div className="submission-actions"><button type="button" className="primary-button" disabled={actionBusyId === item.id} onClick={() => void saveEdit(item)}>حفظ التعديل</button><button type="button" className="secondary-auth-button" disabled={actionBusyId === item.id} onClick={() => setEditingId(null)}>إلغاء</button></div>
            </div> : <>
              <div className="submission-title"><FileVideo2 size={17} /><span>{item.title}</span></div>
              <div className="submission-meta"><span className={`review-status status-${item.status}`}><Clock3 size={14} />{statusLabel(item.status)}</span><div className="submission-actions"><button type="button" className="text-button" disabled={actionBusyId === item.id} onClick={() => beginEdit(item)}>تعديل</button><button type="button" className="reject-button" disabled={actionBusyId === item.id} onClick={() => void deleteSubmission(item)}>حذف</button></div></div>
              {item.status === 'approved' && <small className="field-hint">أي تعديل سيعيد الفيديو إلى مراجعة الأدمن.</small>}
              {item.status === 'rejected' && item.rejection_note && <p className="rejection-note">ملاحظة المراجعة: {item.rejection_note}</p>}
            </>}
          </li>)}</ul>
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
