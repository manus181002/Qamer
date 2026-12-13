import { useCallback, useEffect, useState } from 'react';
import { BookOpenCheck, CalendarClock, Check, CircleAlert, GraduationCap, LockKeyhole, Radio, RefreshCw, ShieldCheck, Sparkles, UserRound, Video } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { LiveLessonRoom, type LiveSessionInfo } from './LiveLessonRoom';

type TeacherRow = {
  user_id: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
  subjects: string[];
  languages: string[];
  is_available: boolean;
  live_price_sar: number;
  live_duration_minutes: number;
  live_pricing_status: string;
};
type Teacher = TeacherRow & { avatarUrl: string | null };
type LiveSessionRow = {
  id: string;
  teacher_id: string;
  teacher_name: string;
  teacher_avatar_path: string | null;
  student_profile_id: string;
  student_name: string;
  subject: string | null;
  status: 'requested' | 'accepted' | 'live' | 'ended' | 'cancelled' | 'declined';
  room_code: string;
  requested_at: string;
  accepted_at: string | null;
  parent_consent_at: string | null;
};
type Props = { profileId: string; profileName: string };
const POLL_MS = 8000;

const STATUS_LABEL: Record<LiveSessionRow['status'], string> = {
  requested: 'بانتظار موافقة المدرس',
  accepted: 'المدرس وافق — ادخل الجلسة',
  live: 'الجلسة جارية',
  ended: 'انتهت الجلسة',
  cancelled: 'اتلغت',
  declined: 'المدرس اعتذر عن الجلسة',
};

function requestError(code: string | undefined, message: string) {
  if (message.includes('account_suspended')) return 'هذا الحساب موقوف مؤقتًا، لذلك تعذر حجز الدرس. تواصل مع إدارة قمر.';
  if (code === 'P0001' && message.includes('parent_pin_not_set')) return 'مفيش رمز ولي أمر متسجل لملف الطفل ده. اطلب من ولي الأمر يفتح حسابه ويضبط رمز PIN من إعدادات الملف.';
  if (message.includes('parent_pin_locked')) return 'تم إيقاف محاولات رمز ولي الأمر مؤقتًا بعد عدة محاولات غير صحيحة. انتظر 15 دقيقة ثم حاول مرة أخرى.';
  if (code === '42501' && message.includes('parent_pin_invalid')) return 'رمز ولي الأمر غلط. جرّب تاني.';
  if (message.includes('parent_pin_not_set')) return 'مفيش رمز ولي أمر متسجل لملف الطفل ده. اطلب من ولي الأمر يضبط رمز PIN من إعدادات الملف.';
  if (message.includes('parent_pin_invalid')) return 'رمز ولي الأمر غلط. جرّب تاني.';
  if (message.includes('teacher_not_verified')) return 'المدرس ده لسه مش موثق من إدارة قمر.';
  if (message.includes('teacher_not_available')) return 'المدرس مش متاح حالياً. اختار مدرساً آخر أو جرّب مرة ثانية لاحقاً.';
  if (message.includes('teacher_pricing_not_approved')) return 'سعر المدرس قيد مراجعة الإدارة حالياً.';
  if (message.includes('outside_teacher_availability')) return 'الموعد خارج جدول توفر المدرس. اختار موعداً آخر.';
  if (message.includes('lesson_slot_taken')) return 'الموعد ده محجوز بالفعل. اختار موعداً آخر.';
  if (message.includes('duration_not_allowed')) return 'مدة الجلسة غير متاحة لهذا المدرس.';
  if (message.includes('audience_profile_not_owned')) return 'الملف النشط مش ملف طفل تابع للحساب ده.';
  return 'تعذر إرسال طلب الجلسة. حاول مرة أخرى.';
}

export function EducationSection({ profileId, profileName }: Props) {
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [sessions, setSessions] = useState<LiveSessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [requestFor, setRequestFor] = useState<Teacher | null>(null);
  const [subject, setSubject] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [parentPin, setParentPin] = useState('');
  const [consent, setConsent] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestErrorText, setRequestErrorText] = useState('');
  const [activeRoom, setActiveRoom] = useState<LiveSessionInfo | null>(null);

  const signAvatar = useCallback(async (path: string | null) => {
    if (!path || !supabase) return null;
    const { data } = await supabase.storage.from('qamar-creator-avatars').createSignedUrl(path, 3600);
    return data?.signedUrl ?? null;
  }, []);

  const loadSessions = useCallback(async () => {
    if (!supabase) return;
    const { data, error: rpcError } = await supabase.rpc('get_qamar_live_sessions', { p_profile_id: profileId });
    if (rpcError) return;
    setSessions((data ?? []) as LiveSessionRow[]);
  }, [profileId]);

  const load = useCallback(async (silent = false) => {
    const client = supabase;
    if (!client) { setError('إعداد Supabase غير مكتمل.'); setLoading(false); return; }
    if (!silent) { setLoading(true); setError(''); }
    const [teacherResult, sessionResult] = await Promise.all([
      client.from('qamar_teacher_profiles')
        .select('user_id,display_name,bio,avatar_path,subjects,languages,is_available,live_price_sar,live_duration_minutes,live_pricing_status')
        .eq('is_verified', true)
        .eq('live_pricing_status', 'approved')
        .order('is_available', { ascending: false })
        .order('display_name')
        .limit(60),
      client.rpc('get_qamar_live_sessions', { p_profile_id: profileId }),
    ]);
    if (teacherResult.error) {
      if (!silent) setError('تعذر تحميل قائمة المدرسين. حاول مرة أخرى.');
      if (!silent) setLoading(false);
      return;
    }
    const rows = (teacherResult.data ?? []) as TeacherRow[];
    const prepared = await Promise.all(rows.map(async (row) => ({ ...row, avatarUrl: await signAvatar(row.avatar_path) })));
    setTeachers(prepared);
    if (!sessionResult.error) setSessions((sessionResult.data ?? []) as LiveSessionRow[]);
    if (!silent) setLoading(false);
  }, [profileId, signAvatar]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadSessions();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadSessions]);

  function openRequest(teacher: Teacher) {
    setRequestFor(teacher);
    setSubject('');
    setParentPin('');
    setScheduledAt('');
    setDurationMinutes(String(teacher.live_duration_minutes || 30));
    setConsent(false);
    setRequestErrorText('');
    setNotice('');
  }

  async function submitRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestFor || !supabase) return;
    if (!requestFor.is_available) { setRequestErrorText('المدرس مش متاح حالياً. اختار مدرساً آخر أو جرّب مرة ثانية لاحقاً.'); return; }
    if (!/^[0-9]{4,6}$/.test(parentPin)) { setRequestErrorText('اكتب رمز ولي الأمر من 4 إلى 6 أرقام.'); return; }
    if (!consent) { setRequestErrorText('لازم تأكيد موافقة ولي الأمر على الجلسة.'); return; }
    if (!scheduledAt) { setRequestErrorText('اختار موعد الجلسة أولاً.'); return; }
    setRequestBusy(true);
    setRequestErrorText('');
    const { error: rpcError } = await supabase.rpc('request_qamar_scheduled_live_session', {
      p_teacher_id: requestFor.user_id,
      p_student_profile_id: profileId,
      p_subject: subject.trim(),
      p_parent_pin: parentPin,
      p_scheduled_at: new Date(scheduledAt).toISOString(),
      p_duration_minutes: Number(durationMinutes),
    });
    if (rpcError) {
      setRequestErrorText(requestError(rpcError.code, rpcError.message));
      setRequestBusy(false);
      return;
    }
    setRequestBusy(false);
    setRequestFor(null);
    setNotice('تم إرسال طلب الدرس. المدرس هيرد قريباً وهتلاقي الجلسة هنا.');
    await loadSessions();
  }

  function joinSession(session: LiveSessionRow) {
    setActiveRoom({
      id: session.id,
      room_code: session.room_code,
      teacher_name: session.teacher_name,
      student_name: session.student_name || profileName,
      subject: session.subject,
    });
  }

  const activeSessions = sessions.filter((session) => session.status === 'accepted' || session.status === 'live');
  const waitingSessions = sessions.filter((session) => session.status === 'requested');

  return (
    <section className="qedu" aria-label="قسم تعليم">
      <header className="qedu-head">
        <span className="qedu-head-icon"><GraduationCap size={24} /></span>
        <div>
          <span className="eyebrow"><Sparkles size={14} /> تعلّم مباشر وآمن</span>
          <h1>تعليم</h1>
          <p>دروس مباشرة بين {profileName || 'طفلك'} ومدرسين موثقين، بموافقة ولي الأمر ورمز PIN.</p>
        </div>
      </header>

      <div className="qedu-safety">
        <ShieldCheck size={18} />
        <p>كل جلسة محتاجة موافقة ولي الأمر برمز PIN. الكاميرا والميكروفون بيشتغلوا بس وقت الجلسة، والجلسة خاصة بين الطالب والمدرس.</p>
      </div>

      {notice && <p className="qedu-notice" role="status"><Check size={16} />{notice}</p>}
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}

      {(activeSessions.length > 0 || waitingSessions.length > 0) && (
        <section className="qedu-block">
          <div className="qedu-block-title">
            <h2><Radio size={18} /> جلساتي</h2>
            <button type="button" className="qedu-refresh" onClick={() => void loadSessions()} aria-label="تحديث الجلسات"><RefreshCw size={15} /></button>
          </div>
          <div className="qedu-sessions">
            {[...activeSessions, ...waitingSessions].map((session) => (
              <article className={`qedu-session is-${session.status}`} key={session.id}>
                <span className="qedu-session-icon">{session.status === 'requested' ? <CalendarClock size={20} /> : <Video size={20} />}</span>
                <div className="qedu-session-copy">
                  <strong>{session.subject || 'درس مباشر'}</strong>
                  <small>{session.teacher_name} · {STATUS_LABEL[session.status]}</small>
                  <small>{new Date(session.requested_at).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</small>
                </div>
                {(session.status === 'accepted' || session.status === 'live') && (
                  <button type="button" className="qedu-join" onClick={() => joinSession(session)}><Video size={16} /> ادخل الجلسة</button>
                )}
                {session.status === 'requested' && <span className="qedu-waiting-pill">بننتظر المدرس…</span>}
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="qedu-block">
        <div className="qedu-block-title">
          <h2><BookOpenCheck size={18} /> مدرسون موثقون</h2>
          <span className="qedu-count">{teachers.length}</span>
        </div>
        {loading ? <p className="qf-loading">جارٍ تحميل المدرسين…</p> : teachers.length === 0 ? (
          <div className="qedu-empty">
            <span className="qedu-empty-icon"><UserRound size={28} /></span>
            <h3>لسه مفيش مدرسين موثقين</h3>
            <p>لما الإدارة تعتمد مدرس، هيظهر هنا وتقدر تطلب درس مباشر.</p>
          </div>
        ) : (
          <div className="qedu-teachers">
            {teachers.map((teacher) => (
              <article className="qedu-teacher" key={teacher.user_id}>
                <div className="qedu-teacher-top">
                  <span className="qedu-teacher-avatar">
                    {teacher.avatarUrl ? <img src={teacher.avatarUrl} alt={`صورة ${teacher.display_name}`} referrerPolicy="no-referrer" /> : <GraduationCap size={24} />}
                  </span>
                  <div className="qedu-teacher-copy">
                    <strong>{teacher.display_name}</strong>
                    <small className={teacher.is_available ? 'is-available' : 'is-busy'}>
                      <span className="qedu-dot" /> {teacher.is_available ? 'متاح للدروس' : 'مشغول حالياً'}
                    </small>
                  </div>
                  <span className="qedu-verified"><ShieldCheck size={13} /> موثق</span>
                </div>
                <div className="qedu-chips"><span>{teacher.live_price_sar ? `${teacher.live_price_sar} ر.س` : 'مجانية'}</span><span>{teacher.live_duration_minutes} دقيقة</span>{teacher.subjects.slice(0, 4).map((item) => <span key={item}>{item}</span>)}</div>
                {teacher.bio && <p className="qedu-teacher-bio">{teacher.bio}</p>}
                <button type="button" className="qedu-request" onClick={() => openRequest(teacher)} disabled={!teacher.is_available} title={!teacher.is_available ? 'المدرس مش متاح حالياً' : undefined}>
                  <LockKeyhole size={16} /> {teacher.is_available ? 'اطلب درس مباشر بموافقة ولي الأمر' : 'المدرس غير متاح حالياً'}
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      {requestFor && (
        <div className="qedu-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !requestBusy) setRequestFor(null); }}>
          <form className="qedu-modal" role="dialog" aria-modal="true" aria-labelledby="qedu-modal-title" onSubmit={(event) => void submitRequest(event)} dir="rtl">
            <span className="qedu-modal-icon"><LockKeyhole size={24} /></span>
            <h2 id="qedu-modal-title">طلب درس مع {requestFor.display_name}</h2>
            <p>الجلسة هتتعمل بعد ما ولي الأمر يدخل رمز PIN ويوافق. المدرس لازم يكون موثق من إدارة قمر.</p>
            <label className="field-label" htmlFor="qedu-subject">الموضوع أو المادة <span className="optional-tag">اختياري</span></label>
            <input id="qedu-subject" className="onboarding-input" maxLength={80} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="مثلاً: مراجعة رياضيات" />
            <label className="field-label" htmlFor="qedu-schedule">موعد الجلسة بتوقيت الرياض <span className="required-tag">مطلوب</span></label>
            <input id="qedu-schedule" className="onboarding-input" type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />
            <p className="field-hint">لازم الموعد يكون داخل جدول توفر المدرس وألا يتعارض مع حجز آخر.</p>
            <label className="field-label" htmlFor="qedu-duration">المدة</label>
            <select id="qedu-duration" className="onboarding-input" value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)}><option value={String(requestFor.live_duration_minutes || 30)}>{requestFor.live_duration_minutes || 30} دقيقة</option></select>
            <label className="field-label" htmlFor="qedu-pin">رمز ولي الأمر <span className="required-tag">مطلوب</span></label>
            <input
              id="qedu-pin"
              className="onboarding-input qedu-pin-input"
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoComplete="off"
              value={parentPin}
              onChange={(event) => setParentPin(event.target.value.replace(/[^0-9]/g, ''))}
              placeholder="••••"
              dir="ltr"
            />
            <label className="consent-row qedu-consent">
              <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
              <span>أنا ولي الأمر، وأوافق على جلسة مباشرة بين {profileName} والمدرس بكاميرا وميكروفون.</span>
            </label>
            {requestErrorText && <p className="form-error" role="alert">{requestErrorText}</p>}
            <div className="qedu-modal-actions">
              <button className="primary-button" type="submit" disabled={requestBusy}>{requestBusy ? 'بنرسل الطلب…' : 'إرسال طلب الجلسة'}</button>
              <button className="secondary-auth-button" type="button" disabled={requestBusy} onClick={() => setRequestFor(null)}>إلغاء</button>
            </div>
          </form>
        </div>
      )}

      {activeRoom && <LiveLessonRoom session={activeRoom} role="student" onClose={() => { setActiveRoom(null); void loadSessions(); }} />}
    </section>
  );
}
