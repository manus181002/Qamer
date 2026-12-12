import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock3, GraduationCap, RefreshCw, ShieldCheck, UserRound, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type TeacherApplication = {
  user_id: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
  subjects: string[];
  languages: string[];
  is_verified: boolean;
  is_available: boolean;
  created_at: string;
  updated_at: string;
};
type Filter = 'pending' | 'verified' | 'all';
type TeacherView = TeacherApplication & { avatarUrl: string | null };

export function AdminTeachers() {
  const [teachers, setTeachers] = useState<TeacherView[]>([]);
  const [filter, setFilter] = useState<Filter>('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!adminSupabase) { setError('إعداد قاعدة البيانات غير مكتمل.'); setLoading(false); return; }
    setLoading(true);
    setError('');
    const { data, error: loadError } = await adminSupabase
      .from('qamar_teacher_profiles')
      .select('user_id,display_name,bio,avatar_path,subjects,languages,is_verified,is_available,created_at,updated_at')
      .order('is_verified', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(100);
    if (loadError) {
      setError('تعذر تحميل طلبات المدرسين.');
      setLoading(false);
      return;
    }
    const client = adminSupabase;
    const rows = (data ?? []) as TeacherApplication[];
    const prepared = await Promise.all(rows.map(async (row) => {
      let avatarUrl: string | null = null;
      if (row.avatar_path && client) {
        const { data: signed } = await client.storage.from('qamar-creator-avatars').createSignedUrl(row.avatar_path, 1800);
        avatarUrl = signed?.signedUrl ?? null;
      }
      return { ...row, avatarUrl };
    }));
    setTeachers(prepared);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(teacher: TeacherApplication, approve: boolean) {
    if (!adminSupabase) return;
    setBusyId(teacher.user_id);
    setError('');
    setNotice('');
    const { error: rpcError } = await adminSupabase.rpc('review_qamar_teacher', { p_user_id: teacher.user_id, p_approve: approve });
    setBusyId(null);
    if (rpcError) {
      setError('تعذر تنفيذ القرار. تأكد من صلاحيات الأدمن وجرّب تاني.');
      return;
    }
    setNotice(approve ? `تم اعتماد ${teacher.display_name} وإتاحته في قسم تعليم.` : `تم إيقاف توثيق ${teacher.display_name}.`);
    await load();
  }

  const visible = teachers.filter((teacher) => filter === 'all' ? true : filter === 'verified' ? teacher.is_verified : !teacher.is_verified);
  const pendingCount = teachers.filter((teacher) => !teacher.is_verified).length;
  const verifiedCount = teachers.filter((teacher) => teacher.is_verified).length;

  return (
    <section className="admin-workspace" aria-labelledby="admin-teachers-heading">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><GraduationCap size={21} /></div>
        <div><span className="eyebrow">مساحة الأدمن</span><h2 id="admin-teachers-heading">مراجعة المدرسين</h2><p>لازم اعتماد الأدمن قبل ما المدرس يظهر للأطفال في قسم «تعليم».</p></div>
        <button className="refresh-button" type="button" onClick={() => void load()} disabled={loading} aria-label="تحديث طلبات المدرسين"><RefreshCw size={16} /></button>
      </div>

      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {notice && <p className="form-success" role="status"><BadgeCheck size={16} />{notice}</p>}

      <div className="chip-row admin-teacher-filters">
        <button type="button" className={`select-chip ${filter === 'pending' ? 'selected' : ''}`} onClick={() => setFilter('pending')}>طلبات جديدة ({pendingCount})</button>
        <button type="button" className={`select-chip ${filter === 'verified' ? 'selected' : ''}`} onClick={() => setFilter('verified')}>معتمدون ({verifiedCount})</button>
        <button type="button" className={`select-chip ${filter === 'all' ? 'selected' : ''}`} onClick={() => setFilter('all')}>الكل ({teachers.length})</button>
      </div>

      {loading ? <p className="empty-state">جارٍ تحميل طلبات المدرسين…</p> : visible.length === 0 ? (
        <p className="empty-state">{filter === 'pending' ? 'لا توجد طلبات مدرسين جديدة.' : filter === 'verified' ? 'لا يوجد مدرسون معتمدون بعد.' : 'لا توجد بيانات مدرسين.'}</p>
      ) : (
        <div className="admin-teacher-list">
          {visible.map((teacher) => (
            <article className="queue-item admin-teacher-card" key={teacher.user_id}>
              <div className="admin-teacher-main">
                <span className="admin-teacher-avatar">
                  {teacher.avatarUrl ? <img src={teacher.avatarUrl} alt={`صورة ${teacher.display_name}`} referrerPolicy="no-referrer" /> : <UserRound size={26} />}
                </span>
                <div className="admin-teacher-copy">
                  <h3>{teacher.display_name}</h3>
                  <p className="admin-teacher-meta">
                    {teacher.is_verified ? <span className="is-verified"><BadgeCheck size={13} /> موثق</span> : <span className="is-pending"><Clock3 size={13} /> قيد المراجعة</span>}
                    {teacher.is_verified && <span className={teacher.is_available ? 'is-available' : 'is-busy'}>{teacher.is_available ? 'متاح' : 'غير متاح'}</span>}
                  </p>
                  {teacher.subjects.length > 0 && <p className="admin-teacher-subjects">{teacher.subjects.join(' · ')}</p>}
                  {teacher.bio && <p className="admin-teacher-bio">{teacher.bio}</p>}
                  <small>تاريخ التقديم: {new Date(teacher.created_at).toLocaleString('ar-EG')} · اللغات: {teacher.languages.join('، ') || '—'}</small>
                </div>
              </div>
              <div className="admin-teacher-actions">
                {!teacher.is_verified ? (
                  <button className="approve-button" type="button" disabled={busyId === teacher.user_id} onClick={() => void review(teacher, true)}><ShieldCheck size={16} /> اعتماد المدرس</button>
                ) : (
                  <button className="reject-button" type="button" disabled={busyId === teacher.user_id} onClick={() => void review(teacher, false)}><X size={16} /> إيقاف التوثيق</button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
