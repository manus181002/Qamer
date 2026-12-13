import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Check, CircleAlert, Clock3, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type Course = {
  id: string; teacher_id: string; title: string; description: string | null; school_grade: string; subject: string;
  price_sar: number; duration_minutes: number; storage_path: string | null; status: string; created_at: string; rejection_reason: string | null;
};
const statusLabels: Record<string, string> = { pending_review: 'بانتظار المراجعة', approved: 'معتمدة', rejected: 'مرفوضة', suspended: 'موقوفة' };
const formatSar = (value: number) => Number(value || 0) === 0 ? 'مجانية' : `${Number(value).toLocaleString('ar-SA')} ر.س`;

export function AdminEducationReview() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [selected, setSelected] = useState<Course | null>(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    if (!adminSupabase) return;
    setLoading(true); setError('');
    const { data, error: queryError } = await adminSupabase.from('qamar_teacher_courses')
      .select('id,teacher_id,title,description,school_grade,subject,price_sar,duration_minutes,storage_path,status,created_at,rejection_reason')
      .eq('status', 'pending_review').order('created_at', { ascending: true }).limit(100);
    if (queryError) setError('تعذر تحميل حصص التعليم. تحقق من تطبيق ترحيل منظومة التعليم.');
    else setCourses((data ?? []) as Course[]);
    setLoading(false);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  function openCourse(course: Course) { setSelected(course); setReason(''); setError(''); setMessage(''); }

  async function decide(approve: boolean) {
    if (!adminSupabase || !selected) return;
    if (!approve && reason.trim().length < 4) { setError('اكتب سبباً واضحاً للرفض من 4 أحرف على الأقل.'); return; }
    setBusy(true); setError('');
    const { error: rpcError } = await adminSupabase.rpc('review_qamar_course', {
      p_course_id: selected.id, p_approve: approve, p_reason: reason.trim() || null,
    });
    setBusy(false);
    if (rpcError) { setError('لم يكتمل القرار. قد تكون الحصة عولجت من أدمن آخر أو أن صلاحية الأدمن غير متاحة.'); return; }
    setMessage(approve ? 'تم اعتماد الحصة، وستظهر في قسم التعليم.' : 'تم رفض الحصة وتسجيل سبب الرفض للمدرس.');
    setSelected(null); setReason(''); await refresh();
  }

  return <section className="admin-review admin-education-review" aria-labelledby="admin-education-heading">
    <div className="workspace-heading"><div className="workspace-icon admin-workspace-icon"><BookOpen size={21} /></div><div><span className="eyebrow">مراجعة المحتوى التعليمي</span><h2 id="admin-education-heading">مراجعة الحصص</h2><p>لا تظهر أي حصة للطلاب قبل قرار إداري صريح.</p></div><button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث حصص التعليم"><RefreshCw size={16} /></button></div>
    {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
    {message && <p className="form-success" role="status"><ShieldCheck size={16} />{message}</p>}
    {selected ? <div className="review-detail education-review-detail">
      <button type="button" className="text-button review-back" onClick={() => setSelected(null)}>رجوع لقائمة الحصص</button>
      <div className="review-video-heading"><BookOpen size={19} /><div><h3>{selected.title}</h3><p>{selected.subject} · {selected.school_grade} · {selected.duration_minutes} دقيقة</p></div></div>
      <div className="education-course-summary"><div><span>السعر</span><strong>{formatSar(selected.price_sar)}</strong></div><div><span>الحالة</span><strong>{statusLabels[selected.status] ?? selected.status}</strong></div><div><span>المعلم</span><strong dir="ltr">{selected.teacher_id.slice(0, 8)}…</strong></div></div>
      <div className="education-course-description"><h3>الوصف</h3><p>{selected.description || 'لم يضف المدرس وصفاً لهذه الحصة.'}</p>{selected.storage_path ? <p className="review-security-note"><ShieldCheck size={15} /> يوجد ملف فيديو خاص مرتبط بالحصة وسيظل غير متاح للطلاب حتى اعتمادها.</p> : <p className="rights-status rights-missing"><CircleAlert size={15} /> لم يرفق المدرس ملف فيديو بهذه الحصة بعد. يمكنك رفضها أو اعتماد بياناتها كحصة تعليمية قيد التجهيز.</p>}</div>
      <label className="field-label" htmlFor="course-review-reason">ملاحظة للمدرس أو سبب الرفض</label><textarea id="course-review-reason" className="onboarding-input video-description-input" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} placeholder="مطلوبة عند الرفض، واختيارية عند الاعتماد" />
      <div className="review-actions"><button className="approve-button" type="button" disabled={busy} onClick={() => void decide(true)}><Check size={17} />اعتماد الحصة</button><button className="reject-button" type="button" disabled={busy} onClick={() => void decide(false)}><X size={17} />رفض الحصة</button></div>
    </div> : <div className="review-queue">{loading ? <p className="empty-state">جارٍ تحميل حصص التعليم…</p> : courses.length === 0 ? <p className="empty-state"><Clock3 size={18} /> لا توجد حصص بانتظار المراجعة.</p> : courses.map(course => <article className="queue-item" key={course.id}><div><h3>{course.title}</h3><p>{course.subject} · {course.school_grade} · {course.duration_minutes} دقيقة · {formatSar(course.price_sar)}</p><small>{new Date(course.created_at).toLocaleString('ar-SA')}</small></div><button className="review-open-button" type="button" onClick={() => openCourse(course)}>مراجعة الحصة</button></article>)}</div>}
  </section>;
}
