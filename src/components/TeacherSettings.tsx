import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, BookOpen, Camera, Check, CircleAlert, Clock3, GraduationCap, ImagePlus, Radio, RefreshCw, Save, ShieldCheck, Video, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { LiveLessonRoom, type LiveSessionInfo } from './LiveLessonRoom';

type TeacherRow = {
  user_id: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
  subjects: string[];
  languages: string[];
  experience_years: number;
  teaching_method: string | null;
  certifications: string | null;
  is_verified: boolean;
  is_available: boolean;
  live_price_sar: number;
  live_duration_minutes: number;
  live_pricing_status: string;
};
type Availability = { id: string; weekday: number; starts_at: string; ends_at: string; timezone: string };
type TeacherSession = {
  id: string;
  teacher_id: string;
  teacher_name: string;
  teacher_avatar_path: string | null;
  student_profile_id: string;
  student_name: string;
  student_age_band: string;
  subject: string | null;
  status: 'requested' | 'accepted' | 'live' | 'ended' | 'cancelled' | 'declined';
  room_code: string;
  requested_at: string;
  accepted_at: string | null;
  parent_consent_at: string | null;
  score_percent: number | null;
  teacher_feedback: string | null;
};
type Props = { userId: string; defaultName: string };
const POLL_MS = 8000;
const AGE_LABEL: Record<string, string> = {
  '3_5': '3–5 سنوات', '6_8': '6–8 سنوات', '9_12': '9–12 سنة',
  '13_15': '13–15 سنة', '16_17': '16–17 سنة', '18_plus': '18+',
};

const STATUS_LABEL: Record<TeacherSession['status'], string> = {
  requested: 'طلب جديد',
  accepted: 'قبلت الجلسة',
  live: 'جارية',
  ended: 'منتهية',
  cancelled: 'ملغية',
  declined: 'معتذر عنها',
};

export function TeacherSettings({ userId, defaultName }: Props) {
  const [profile, setProfile] = useState<TeacherRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [displayName, setDisplayName] = useState(defaultName);
  const [bio, setBio] = useState('');
  const [subjects, setSubjects] = useState('');
  const [languages, setLanguages] = useState<string[]>(['ar']);
  const [experienceYears, setExperienceYears] = useState('0');
  const [teachingMethod, setTeachingMethod] = useState('');
  const [certifications, setCertifications] = useState('');
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [sessions, setSessions] = useState<TeacherSession[]>([]);
  const [sessionsError, setSessionsError] = useState('');
  const [sessionBusyId, setSessionBusyId] = useState<string | null>(null);
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { score: string; feedback: string }>>({});
  const [activeRoom, setActiveRoom] = useState<LiveSessionInfo | null>(null);
  const [livePrice, setLivePrice] = useState('0');
  const [liveDuration, setLiveDuration] = useState('30');
  const [availability, setAvailability] = useState<Availability[]>([]);
  const [slot, setSlot] = useState({ weekday: '0', starts_at: '16:00', ends_at: '18:00' });
  const [pricingBusy, setPricingBusy] = useState(false);

  const signAvatar = useCallback(async (path: string | null) => {
    if (!path || !supabase) return null;
    const { data } = await supabase.storage.from('qamar-creator-avatars').createSignedUrl(path, 3600);
    return data?.signedUrl ?? null;
  }, []);

  const loadSessions = useCallback(async (verified: boolean) => {
    if (!supabase || !verified) { setSessions([]); return; }
    const { data, error: rpcError } = await supabase.rpc('get_qamar_teacher_live_sessions');
    if (rpcError) {
      setSessionsError('تعذر تحميل طلبات الجلسات. حاول مرة أخرى.');
      return;
    }
    setSessionsError('');
    setSessions((data ?? []) as TeacherSession[]);
  }, []);

  const loadAvailability = useCallback(async () => {
    if (!supabase || !userId) return;
    const { data } = await supabase.rpc('get_qamar_teacher_availability', { p_teacher_id: userId });
    setAvailability((data ?? []) as Availability[]);
  }, [userId]);

  const load = useCallback(async () => {
    const client = supabase;
    if (!client) { setError('إعداد Supabase غير مكتمل.'); setLoading(false); return; }
    setLoading(true);
    setError('');
    const { data, error: loadError } = await client.from('qamar_teacher_profiles')
      .select('user_id,display_name,bio,avatar_path,subjects,languages,experience_years,teaching_method,certifications,is_verified,is_available,live_price_sar,live_duration_minutes,live_pricing_status')
      .eq('user_id', userId)
      .maybeSingle();
    if (loadError) {
      setError('تعذر تحميل بيانات المدرس. حاول مرة أخرى.');
      setLoading(false);
      return;
    }
    const row = (data as TeacherRow | null) ?? null;
    setProfile(row);
    if (row) {
      setDisplayName(row.display_name);
      setBio(row.bio ?? '');
      setSubjects((row.subjects ?? []).join('، '));
      setLanguages(row.languages?.length ? row.languages : ['ar']);
      setExperienceYears(String(row.experience_years ?? 0));
      setTeachingMethod(row.teaching_method ?? '');
      setCertifications(row.certifications ?? '');
      setAvatarPath(row.avatar_path);
      setAvatarUrl(await signAvatar(row.avatar_path));
      setLivePrice(String(row.live_price_sar ?? 0));
      setLiveDuration(String(row.live_duration_minutes ?? 30));
      await loadSessions(row.is_verified);
      await loadAvailability();
    }
    setLoading(false);
  }, [userId, signAvatar, loadSessions, loadAvailability]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!profile?.is_verified) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadSessions(true);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [profile?.is_verified, loadSessions]);

  useEffect(() => {
    if (!localPreview) return;
    return () => URL.revokeObjectURL(localPreview);
  }, [localPreview]);

  async function uploadAvatar(file: File) {
    const client = supabase;
    if (!client) return;
    if (file.size > 5 * 1024 * 1024) { setError('حجم الصورة يجب ألا يتجاوز 5 ميغابايت.'); return; }
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : file.type === 'image/jpeg' ? 'jpg' : '';
    if (!extension) { setError('اختار صورة JPG أو PNG أو WebP.'); return; }
    setUploading(true);
    setError('');
    const path = `${userId}/teacher-${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await client.storage.from('qamar-creator-avatars').upload(path, file, { contentType: file.type, cacheControl: '3600', upsert: false });
    if (uploadError) {
      setError('تعذر رفع الصورة. حاول مرة أخرى.');
      setUploading(false);
      return;
    }
    setAvatarPath(path);
    setAvatarUrl(await signAvatar(path));
    setLocalPreview(URL.createObjectURL(file));
    setUploading(false);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = supabase;
    if (!client) return;
    const cleanName = displayName.trim();
    if (cleanName.length < 2 || cleanName.length > 60) { setError('اكتب اسم المدرس من حرفين إلى 60 حرفاً.'); return; }
    const subjectList = subjects.split(/[،,\n]/).map((item) => item.trim()).filter(Boolean).slice(0, 10);
    const years = Number(experienceYears);
    if (!Number.isInteger(years) || years < 0 || years > 60) { setError('سنوات الخبرة يجب أن تكون بين 0 و60 سنة.'); return; }
    setSaving(true);
    setError('');
    setNotice('');
    const payload = { display_name: cleanName, bio: bio.trim() || null, subjects: subjectList, languages, avatar_path: avatarPath, experience_years: years, teaching_method: teachingMethod.trim() || null, certifications: certifications.trim() || null };
    if (profile) {
      const { error: updateError } = await client.from('qamar_teacher_profiles').update(payload).eq('user_id', userId);
      if (updateError) {
        setError(`تعذر حفظ بيانات المدرس: ${updateError.message}`);
        setSaving(false);
        return;
      }
    } else {
      const { error: insertError } = await client.from('qamar_teacher_profiles').insert({ user_id: userId, ...payload });
      if (insertError) {
        setError(`تعذر إرسال طلب المدرس: ${insertError.message}`);
        setSaving(false);
        return;
      }
    }
    setNotice(profile ? 'تم حفظ بيانات مساحة المدرس.' : 'تم إرسال طلبك. الإدارة هتراجع الطلب وتفعّل ظهورك للطلاب.');
    setSaving(false);
    await load();
  }

  async function toggleAvailability() {
    const client = supabase;
    if (!client || !profile) return;
    const next = !profile.is_available;
    const { error: updateError } = await client.from('qamar_teacher_profiles').update({ is_available: next }).eq('user_id', userId);
    if (updateError) { setError('تعذر تحديث حالة التوفّر.'); return; }
    setProfile((current) => current ? { ...current, is_available: next } : current);
    setNotice(next ? 'ظهرت للطلاب كمتاح للدروس.' : 'تم إخفاء توفّرك مؤقتاً.');
  }

  async function submitPricing(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setPricingBusy(true); setError(''); setNotice('');
    const { error: rpcError } = await supabase.rpc('submit_qamar_live_pricing', { p_price_sar: Number(livePrice), p_duration_minutes: Number(liveDuration) });
    setPricingBusy(false);
    if (rpcError) { setError('تعذر إرسال السعر للمراجعة. السعر من 0 إلى 2000 ر.س والمدة من الخيارات المتاحة.'); return; }
    setNotice('تم إرسال السعر للمراجعة. لن يظهر للطلاب قبل اعتماد الإدارة.');
    await load();
  }

  async function addSlot(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase) return;
    const { error: rpcError } = await supabase.rpc('add_qamar_teacher_availability', { p_weekday: Number(slot.weekday), p_starts_at: slot.starts_at, p_ends_at: slot.ends_at, p_timezone: 'Asia/Riyadh' });
    if (rpcError) { setError(rpcError.message.includes('overlaps') ? 'الفترة تتداخل مع فترة أخرى.' : 'تعذر إضافة فترة التوفر.'); return; }
    setNotice('تمت إضافة فترة التوفر.'); await loadAvailability();
  }

  async function removeSlot(id: string) {
    if (!supabase) return;
    const { error: rpcError } = await supabase.rpc('remove_qamar_teacher_availability', { p_id: id });
    if (rpcError) { setError('تعذر حذف فترة التوفر.'); return; }
    await loadAvailability();
  }

  async function respond(session: TeacherSession, accept: boolean) {
    const client = supabase;
    if (!client) return;
    setSessionBusyId(session.id);
    const { error: rpcError } = await client.rpc('respond_qamar_live_session', { p_session_id: session.id, p_accept: accept });
    if (rpcError) {
      setSessionsError('تعذر الرد على الطلب. حدّث القائمة وجرّب تاني.');
      setSessionBusyId(null);
      return;
    }
    setSessionBusyId(null);
    await loadSessions(true);
  }

  async function saveLessonGrade(session: TeacherSession) {
    const client = supabase;
    if (!client) return;
    const draft = gradeDrafts[session.id] ?? { score: session.score_percent == null ? '' : String(session.score_percent), feedback: session.teacher_feedback ?? '' };
    const score = Number(draft.score);
    if (draft.score.trim() === '' || !Number.isFinite(score) || score < 0 || score > 100) {
      setSessionsError('اكتب درجة مئوية بين 0 و100.');
      return;
    }
    setSessionBusyId(session.id); setSessionsError(''); setNotice('');
    const { error: gradeError } = await client.rpc('set_qamar_live_session_grade', {
      p_session_id: session.id, p_score_percent: score, p_teacher_feedback: draft.feedback.trim() || null,
    });
    setSessionBusyId(null);
    if (gradeError) { setSessionsError('تعذر حفظ تقييم الدرس. تأكد من نشر تحديث قاعدة البيانات وأن الحصة انتهت.'); return; }
    setNotice('تم حفظ تقييم الحصة وسيظهر لولي الأمر في لوحة العائلة.');
    await loadSessions(true);
  }

  function join(session: TeacherSession) {
    setActiveRoom({
      id: session.id,
      room_code: session.room_code,
      teacher_name: session.teacher_name,
      student_name: session.student_name,
      subject: session.subject,
    });
  }

  const pending = sessions.filter((session) => session.status === 'requested');
  const accepted = sessions.filter((session) => session.status === 'accepted' || session.status === 'live');
  const ended = sessions.filter((session) => session.status === 'ended').slice(0, 20);

  return (
    <div className="qteacher" dir="rtl">
      <header className="qteacher-head">
        <span className="qteacher-head-icon"><GraduationCap size={24} /></span>
        <div>
          <span className="eyebrow"><BookOpen size={14} /> مساحة المدرس</span>
          <h2>علّم على قمر</h2>
          <p>قدّم طلبك، وبعد توثيق الإدارة هيظهر ملفك في قسم «تعليم» لكل الأطفال.</p>
        </div>
      </header>

      {loading ? <p className="qf-loading">جارٍ تحميل مساحة المدرس…</p> : (
        <>
          {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
          {notice && <p className="form-success" role="status"><Check size={16} />{notice}</p>}

          {profile && (
            <section className={`qteacher-status${profile.is_verified ? ' is-verified' : ''}`}>
              <div className="qteacher-status-copy">
                <span className="qteacher-status-icon">{profile.is_verified ? <BadgeCheck size={22} /> : <Clock3 size={22} />}</span>
                <div>
                  <strong>{profile.is_verified ? 'حساب مدرس موثق' : 'طلبك قيد مراجعة الإدارة'}</strong>
                  <small>{profile.is_verified ? 'ملفك ظاهر في قسم تعليم حسب حالة التوفّر.' : 'هيظهر اسمك للطلاب بعد اعتماد الإدارة فقط.'}</small>
                </div>
              </div>
              {profile.is_verified && (
                <button type="button" className={`qteacher-availability${profile.is_available ? ' is-on' : ''}`} onClick={() => void toggleAvailability()}>
                  <span className="qedu-dot" /> {profile.is_available ? 'متاح الآن' : 'غير متاح'}
                </button>
              )}
            </section>
          )}

          {profile?.is_verified && <>
            <form className="dashboard-panel course-form" onSubmit={(event) => void submitPricing(event)}>
              <h3>سعر الجلسة المباشرة</h3>
              <p className="field-hint">الحساب بالريال السعودي. أي تعديل يعود للمراجعة، ولا يظهر للطلاب إلا بعد الاعتماد.</p>
              <div className="form-two"><label>السعر (ر.س)<input type="number" min="0" max="2000" step="0.01" value={livePrice} onChange={(event) => setLivePrice(event.target.value)} /></label><label>المدة<select value={liveDuration} onChange={(event) => setLiveDuration(event.target.value)}><option value="15">15 دقيقة</option><option value="30">30 دقيقة</option><option value="45">45 دقيقة</option><option value="60">60 دقيقة</option><option value="90">90 دقيقة</option><option value="120">120 دقيقة</option></select></label></div>
              <small>الحالة الحالية: {profile.live_pricing_status === 'approved' ? 'معتمد' : profile.live_pricing_status === 'pending_review' ? 'قيد المراجعة' : 'غير معتمد'}</small>
              <button className="primary-button" disabled={pricingBusy}>{pricingBusy ? 'بنرسل للمراجعة…' : 'إرسال السعر للمراجعة'}</button>
            </form>
            <section className="dashboard-panel course-form">
              <h3>جدول التوفر الأسبوعي — توقيت الرياض</h3>
              <form className="form-two" onSubmit={(event) => void addSlot(event)}><label>اليوم<select value={slot.weekday} onChange={(event) => setSlot({ ...slot, weekday: event.target.value })}>{['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'].map((day, index) => <option value={index} key={day}>{day}</option>)}</select></label><label>من<input type="time" value={slot.starts_at} onChange={(event) => setSlot({ ...slot, starts_at: event.target.value })} /></label><label>إلى<input type="time" value={slot.ends_at} onChange={(event) => setSlot({ ...slot, ends_at: event.target.value })} /></label><button className="primary-button">إضافة فترة</button></form>
              {availability.length > 0 && <div className="course-list">{availability.map(item => <div className="course-row" key={item.id}><span>{['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'][item.weekday]} · {item.starts_at.slice(0, 5)} – {item.ends_at.slice(0, 5)}</span><button type="button" className="qteacher-decline" onClick={() => void removeSlot(item.id)}>حذف</button></div>)}</div>}
              {availability.length === 0 && <p className="field-hint">أضف الفترات التي يمكن للطلاب الحجز داخلها.</p>}
            </section>
          </>}

          <form className="qteacher-form" onSubmit={(event) => void save(event)}>
            <div className="qteacher-avatar-row">
              <span className="qteacher-avatar">
                {localPreview || avatarUrl ? <img src={localPreview ?? avatarUrl ?? undefined} alt="صورة المدرس" referrerPolicy="no-referrer" /> : <GraduationCap size={34} />}
              </span>
              <div>
                <label className="creator-avatar-picker" htmlFor="teacher-avatar-file"><ImagePlus size={17} /> {uploading ? 'بنرفع الصورة…' : 'اختيار صورة المدرس'}</label>
                <input id="teacher-avatar-file" className="qf-sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadAvatar(file); }} />
                <p className="field-hint">صورة واضحة ومحترمة، بدون بيانات شخصية حساسة.</p>
              </div>
            </div>
            <label className="field-label" htmlFor="teacher-name">اسم المدرس <span className="required-tag">مطلوب</span></label>
            <input id="teacher-name" className="onboarding-input" maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="مثلاً: أ. سارة" />
            <label className="field-label" htmlFor="teacher-subjects">المواد أو المجالات</label>
            <input id="teacher-subjects" className="onboarding-input" value={subjects} onChange={(event) => setSubjects(event.target.value)} placeholder="رياضيات، علوم، قرآن — افصل بينهم بفاصلة" />
            <label className="field-label" htmlFor="teacher-bio">نبذة للطلاب</label>
            <textarea id="teacher-bio" className="onboarding-input creator-bio-input" maxLength={500} value={bio} onChange={(event) => setBio(event.target.value)} placeholder="خبرتك، طريقة الشرح، والفئة العمرية اللي بتحب تدرّسها." />
            <div className="form-two">
              <label className="field-label" htmlFor="teacher-experience">سنوات الخبرة
                <input id="teacher-experience" className="onboarding-input" type="number" min="0" max="60" value={experienceYears} onChange={(event) => setExperienceYears(event.target.value)} />
              </label>
              <label className="field-label" htmlFor="teacher-certifications">المؤهلات والشهادات
                <input id="teacher-certifications" className="onboarding-input" maxLength={500} value={certifications} onChange={(event) => setCertifications(event.target.value)} placeholder="مثلاً: بكالوريوس تربية" />
              </label>
            </div>
            <label className="field-label" htmlFor="teacher-method">طريقة التدريس
              <textarea id="teacher-method" className="onboarding-input creator-bio-input" maxLength={500} value={teachingMethod} onChange={(event) => setTeachingMethod(event.target.value)} placeholder="كيف تشرح للطلاب وما الذي يميز حصصك؟" />
            </label>
            <span className="field-label">لغات الشرح</span>
            <div className="chip-row">
              {([['ar', 'العربية'], ['en', 'English'], ['zh', '中文'], ['tr', 'Türkçe']] as const).map(([value, label]) => (
                <button key={value} type="button" className={`select-chip ${languages.includes(value) ? 'selected' : ''}`} onClick={() => setLanguages((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value])}>{label}</button>
              ))}
            </div>
            <p className="qteacher-consent-note"><ShieldCheck size={15} /> بتقديمك الطلب بتقر إن بياناتك صحيحة وإنك هتلتزم بخصوصية الأطفال وحدود الجلسة الآمنة.</p>
            <button className="primary-button" type="submit" disabled={saving || uploading}>{saving ? 'بنحفظ…' : profile ? 'حفظ بيانات المدرس' : 'إرسال طلب مدرس'}</button>
          </form>

          {profile?.is_verified && (
            <section className="qteacher-sessions">
              <div className="qedu-block-title">
                <h3><Radio size={18} /> طلبات الجلسات</h3>
                <button type="button" className="qedu-refresh" onClick={() => void loadSessions(true)} aria-label="تحديث الطلبات"><RefreshCw size={15} /></button>
              </div>
              {sessionsError && <p className="form-error" role="alert">{sessionsError}</p>}
              {sessions.length === 0 ? (
                <p className="qteacher-empty"><Clock3 size={20} /> لسه مفيش طلبات جلسات.</p>
              ) : (
                <div className="qteacher-session-list">
                  {[...pending, ...accepted, ...ended].map((session) => (
                    <article className={`qteacher-session is-${session.status}`} key={session.id}>
                      <div className="qteacher-session-top">
                        <strong>{session.student_name}</strong>
                        <span>{AGE_LABEL[session.student_age_band] ?? 'طفل'} · {STATUS_LABEL[session.status]}</span>
                      </div>
                      <p>{session.subject || 'درس مباشر'} · {new Date(session.requested_at).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
                      <div className="qteacher-session-actions">
                        {session.status === 'requested' && (
                          <>
                            <button type="button" className="qedu-join" disabled={sessionBusyId === session.id} onClick={() => void respond(session, true)}><Check size={16} /> قبول الجلسة</button>
                            <button type="button" className="qteacher-decline" disabled={sessionBusyId === session.id} onClick={() => void respond(session, false)}><X size={16} /> اعتذار</button>
                          </>
                        )}
                        {(session.status === 'accepted' || session.status === 'live') && (
                          <button type="button" className="qedu-join" onClick={() => join(session)}><Video size={16} /> ادخل الجلسة</button>
                        )}
                      </div>
                      {session.status === 'ended' && <div className="qteacher-grade-form">
                        <label>تقييم الدرس (%)<input type="number" min="0" max="100" step="0.1" value={gradeDrafts[session.id]?.score ?? (session.score_percent == null ? '' : String(session.score_percent))} onChange={(event) => setGradeDrafts((current) => ({ ...current, [session.id]: { score: event.target.value, feedback: current[session.id]?.feedback ?? session.teacher_feedback ?? '' } }))} placeholder="مثال: 85" /></label>
                        <label>ملاحظة لوليّ الأمر<textarea maxLength={500} value={gradeDrafts[session.id]?.feedback ?? session.teacher_feedback ?? ''} onChange={(event) => setGradeDrafts((current) => ({ ...current, [session.id]: { score: current[session.id]?.score ?? (session.score_percent == null ? '' : String(session.score_percent)), feedback: event.target.value } }))} placeholder="نقطة قوة أو جانب يحتاج مراجعة (اختياري)" /></label>
                        <button type="button" className="qedu-join" disabled={sessionBusyId === session.id} onClick={() => void saveLessonGrade(session)}><Save size={15} />{sessionBusyId === session.id ? 'جارٍ الحفظ…' : session.score_percent == null ? 'حفظ التقييم' : 'تحديث التقييم'}</button>
                      </div>}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {activeRoom && <LiveLessonRoom session={activeRoom} role="teacher" onClose={() => { setActiveRoom(null); void loadSessions(true); }} />}
      {!profile && !loading && <p className="qteacher-foot"><Camera size={15} /> بعد قبول الطلب، هتقدر تدخل جلسات مباشرة بكاميرا أمامية أو خلفية.</p>}
    </div>
  );
}
