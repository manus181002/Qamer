import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Ban, CircleAlert, Edit3, LockKeyhole, RefreshCw, Save, ShieldCheck, UnlockKeyhole, UserRound, UsersRound } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type Account = {
  owner_id: string;
  display_name: string;
  account_kind: 'parent' | 'adult';
  created_at: string;
  child_count: number;
  has_teacher_profile: boolean;
  teacher_verified: boolean;
  video_count: number;
  wallet_balance_sar: number;
  is_suspended: boolean;
  suspension_reason: string | null;
  suspension_expires_at: string | null;
};
type StatusFilter = 'all' | 'active' | 'suspended';
const PAGE_SIZE = 30;
const statusFilters: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'كل الحسابات' },
  { value: 'active', label: 'النشطة' },
  { value: 'suspended', label: 'الموقوفة' },
];

export function AdminAccounts() {
  const [items, setItems] = useState<Account[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [restrictionTarget, setRestrictionTarget] = useState<Account | null>(null);
  const [restrictionReason, setRestrictionReason] = useState('');
  const [restrictionDuration, setRestrictionDuration] = useState('168');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!adminSupabase) { setLoading(false); setError('إعداد Supabase الخاص بلوحة الإدارة غير مكتمل.'); return; }
    setLoading(true);
    setError('');
    const { data, error: rpcError } = await adminSupabase.rpc('get_qamar_admin_accounts', {
      p_search: search.trim() || null,
      p_limit: PAGE_SIZE + 1,
      p_offset: page * PAGE_SIZE,
      p_status: statusFilter,
    });
    if (rpcError) {
      setError('تعذر تحميل دليل الحسابات. تحقق من صلاحية الأدمن وتطبيق تحديث قاعدة البيانات.');
      setItems([]);
      setHasNext(false);
    } else {
      const rows = (data ?? []) as Account[];
      setItems(rows.slice(0, PAGE_SIZE));
      setHasNext(rows.length > PAGE_SIZE);
    }
    setLoading(false);
  }, [search, statusFilter, page]);

  useEffect(() => { const timer = window.setTimeout(() => void load(), 250); return () => window.clearTimeout(timer); }, [load]);

  function changeSearch(value: string) { setSearch(value); setPage(0); }
  function changeStatus(value: StatusFilter) { setStatusFilter(value); setPage(0); }

  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminSupabase || !editing) return;
    setBusy(true); setError(''); setNotice('');
    const { error: rpcError } = await adminSupabase.rpc('admin_update_qamar_account', {
      p_owner_id: editing.owner_id,
      p_display_name: editing.display_name.trim(),
      p_account_kind: editing.account_kind,
    });
    setBusy(false);
    if (rpcError) { setError('تعذر حفظ بيانات الحساب.'); return; }
    setNotice('تم تحديث بيانات الحساب.');
    setEditing(null);
    await load();
  }

  async function updateRestriction(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!adminSupabase || !restrictionTarget) return;
    const isRestore = restrictionTarget.is_suspended;
    if (!isRestore && restrictionReason.trim().length < 4) { setError('اكتب سببًا واضحًا للحظر (4 أحرف على الأقل).'); return; }
    setBusy(true); setError(''); setNotice('');
    const durationHours = restrictionDuration === 'permanent' ? null : Number(restrictionDuration);
    const { data, error: functionError } = await adminSupabase.functions.invoke('admin-account-restriction', {
      body: isRestore
        ? { action: 'unban', ownerId: restrictionTarget.owner_id }
        : { action: 'ban', ownerId: restrictionTarget.owner_id, reason: restrictionReason.trim(), durationHours },
    });
    setBusy(false);
    if (functionError || data?.ok !== true) {
      const code = data?.error;
      setError(data?.recoveryRequired === true
        ? 'توقفت العملية بعد تغيير جزئي محتمل. لا تكررها؛ تحقق يدويًا من حالة الحساب وسجل الإدارة قبل أي إجراء جديد.'
        : code === 'cannot_restrict_admin'
        ? 'لا يمكن حظر حساب عضو في فريق الإدارة.'
        : code === 'account_restriction_in_progress'
          ? 'هناك إجراء آخر على هذا الحساب قيد التنفيذ. انتظر قليلًا ثم حدّث الحالة قبل المحاولة مجددًا.'
          : code === 'restriction_lock_lost' || code === 'restriction_lock_unavailable'
            ? 'فُقد قفل الأمان قبل تغيير الحساب. لم يبدأ تحديث الحساب؛ حاول لاحقًا.'
          : code === 'audit_write_failed'
          ? 'فشل تسجيل الإجراء، وتم التراجع عن الحظر أو رفعه تلقائيًا. لم تُعتمد العملية.'
          : code === 'partial_state_audit_rollback_failed' || code === 'partial_state_auth_rollback_failed' || code === 'partial_state_audit_outcome_unknown'
            ? 'تعذر تسجيل الإجراء أو التراجع عنه بالكامل. لا تكرر المحاولة الآن؛ تحقّق من حالة الحساب وسجل الإدارة يدويًا.'
            : code === 'restriction_save_failed'
              ? 'تعذر حفظ قيد الحساب؛ أعاد الخادم حالة تسجيل الدخول السابقة.'
              : 'تعذر تطبيق الإجراء. تحقق من وظيفة admin-account-restriction وتحديث قاعدة البيانات؛ لم يُعرض الإجراء كنجاح.');
      return;
    }
    const successText = isRestore ? 'تم رفع الحظر عن الحساب.' : 'تم حظر الحساب وتسجيل السبب في سجل الإدارة.';
    const notices = [successText];
    if (!isRestore && data.accessTokenMayRemainValid === true) notices.push('قد يبقى رمز الوصول الحالي صالحًا لفترة قصيرة؛ تُمنع كتابات الحساب والوصول إلى موجز الفيديو عبر الخادم.');
    if (data.auditRecorded === false) notices.push('تنبيه: تعذر تسجيل هذا الإجراء في سجل التدقيق.');
    setNotice(notices.join(' '));
    setRestrictionTarget(null);
    setRestrictionReason('');
    await load();
  }

  return <section className="admin-workspace admin-accounts" dir="rtl">
    <div className="workspace-heading">
      <div className="workspace-icon admin-workspace-icon"><UsersRound size={21} /></div>
      <div><span className="eyebrow">إدارة المستخدمين</span><h2>دليل الحسابات</h2><p>معلومات تشغيلية محدودة؛ لا تعرض أرقام الهاتف أو أسماء ملفات الأطفال.</p></div>
      <button className="refresh-button" type="button" onClick={() => void load()} disabled={loading} aria-label="تحديث الحسابات"><RefreshCw size={16} /></button>
    </div>
    <div className="admin-account-search"><input className="onboarding-input" value={search} onChange={(event) => changeSearch(event.target.value)} placeholder="ابحث باسم الحساب…" aria-label="البحث في الحسابات" /></div>
    <div className="admin-filter-row" role="group" aria-label="تصفية الحسابات حسب الحالة">
      {statusFilters.map((item) => <button key={item.value} className={`select-chip ${statusFilter === item.value ? 'selected' : ''}`} type="button" aria-pressed={statusFilter === item.value} onClick={() => changeStatus(item.value)}>{item.label}</button>)}
    </div>
    {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
    {notice && <p className="form-success" role="status"><ShieldCheck size={16} />{notice}</p>}
    {loading ? <p className="empty-state">جارٍ تحميل الحسابات…</p> : items.length === 0 ? <p className="empty-state">لا توجد حسابات مطابقة.</p> : <div className="admin-account-list">{items.map((item) => <article className={`queue-item admin-account-card ${item.is_suspended ? 'is-suspended' : ''}`} key={item.owner_id}>
      <div className="admin-account-main"><span className="admin-teacher-avatar"><UserRound size={22} /></span><div>
        <h3>{item.display_name || 'حساب بلا اسم'} <span className={`admin-status-pill ${item.is_suspended ? 'is-suspended' : 'is-active'}`}>{item.is_suspended ? 'محظور' : 'نشط'}</span></h3>
        <p>{item.account_kind === 'parent' ? 'ولي أمر' : 'مستخدم بالغ'} · انضم {new Date(item.created_at).toLocaleDateString('ar-EG')}</p>
        <small>{item.child_count} ملفات أطفال · {item.video_count} فيديوهات · {Number(item.wallet_balance_sar).toLocaleString('ar-SA')} ر.س {item.has_teacher_profile ? `· مدرس ${item.teacher_verified ? 'موثق' : 'قيد المراجعة'}` : ''}</small>
        {item.is_suspended && <small className="admin-suspension-note">{item.suspension_reason || 'سبب الحظر غير متوفر'}{item.suspension_expires_at ? ` · حتى ${new Date(item.suspension_expires_at).toLocaleString('ar-EG')}` : ' · حظر دائم'}</small>}
      </div></div>
      <div className="admin-account-actions">
        <button className="review-open-button" type="button" onClick={() => setEditing(item)}><Edit3 size={15} /> تعديل</button>
        <button className={item.is_suspended ? 'admin-restore-button' : 'admin-restrict-button'} type="button" onClick={() => { setRestrictionTarget(item); setRestrictionReason(''); setRestrictionDuration('168'); setError(''); }}>
          {item.is_suspended ? <><UnlockKeyhole size={15} /> رفع الحظر</> : <><LockKeyhole size={15} /> حظر الحساب</>}
        </button>
      </div>
    </article>)}</div>}
    <div className="admin-pagination"><button className="secondary-auth-button" type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || loading}>السابق</button><span>صفحة {page + 1} · {items.length} حسابًا</span><button className="secondary-auth-button" type="button" onClick={() => setPage((current) => current + 1)} disabled={!hasNext || loading}>التالي</button></div>

    {editing && <div className="qedu-modal-backdrop" role="presentation"><form className="qedu-modal" onSubmit={(event) => void saveAccount(event)}><h2>تعديل الحساب</h2><label className="field-label">اسم الحساب<input className="onboarding-input" value={editing.display_name} maxLength={80} onChange={(event) => setEditing({ ...editing, display_name: event.target.value })} /></label><label className="field-label">نوع الحساب<select className="onboarding-input" value={editing.account_kind} onChange={(event) => setEditing({ ...editing, account_kind: event.target.value as Account['account_kind'] })}><option value="parent">ولي أمر</option><option value="adult">مستخدم بالغ</option></select></label><div className="qedu-modal-actions"><button className="primary-button" type="submit" disabled={busy}><Save size={16} />{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button><button className="secondary-auth-button" type="button" disabled={busy} onClick={() => setEditing(null)}>إلغاء</button></div></form></div>}

    {restrictionTarget && <div className="qedu-modal-backdrop" role="presentation"><form className="qedu-modal admin-restriction-modal" onSubmit={(event) => void updateRestriction(event)}>
      <span className="qedu-modal-icon">{restrictionTarget.is_suspended ? <UnlockKeyhole size={22} /> : <Ban size={22} />}</span>
      <h2>{restrictionTarget.is_suspended ? 'رفع الحظر عن الحساب' : 'حظر حساب'}</h2>
      <p>{restrictionTarget.display_name || 'حساب بلا اسم'} · {restrictionTarget.account_kind === 'parent' ? 'ولي أمر' : 'مستخدم بالغ'}</p>
      {restrictionTarget.is_suspended ? <>
        <div className="admin-restriction-current"><strong>سبب الحظر المسجل</strong><span>{restrictionTarget.suspension_reason || 'غير متوفر'}</span><small>{restrictionTarget.suspension_expires_at ? `ينتهي ${new Date(restrictionTarget.suspension_expires_at).toLocaleString('ar-EG')}` : 'حظر دائم'}</small></div>
        <p>سيُعاد تفعيل تسجيل الدخول بعد رفع الحظر. يسجل النظام هذا الإجراء في سجل الإدارة.</p>
        <div className="qedu-modal-actions"><button className="admin-restore-button" type="button" disabled={busy} onClick={() => void updateRestriction()}><UnlockKeyhole size={16} />{busy ? 'جارٍ التنفيذ…' : 'تأكيد رفع الحظر'}</button><button className="secondary-auth-button" type="button" disabled={busy} onClick={() => setRestrictionTarget(null)}>إلغاء</button></div>
      </> : <>
        <label className="field-label" htmlFor="restriction-reason">سبب الإجراء</label><textarea id="restriction-reason" className="onboarding-input video-description-input" value={restrictionReason} onChange={(event) => setRestrictionReason(event.target.value)} minLength={4} maxLength={500} required placeholder="اذكر سببًا واضحًا؛ سيُحفظ في سجل التدقيق." />
        <label className="field-label" htmlFor="restriction-duration">مدة الحظر</label><select id="restriction-duration" className="onboarding-input" value={restrictionDuration} onChange={(event) => setRestrictionDuration(event.target.value)}><option value="24">24 ساعة</option><option value="168">7 أيام</option><option value="720">30 يومًا</option><option value="2160">90 يومًا</option><option value="permanent">دائم حتى رفعه يدويًا</option></select>
        <p>سيُمنع الحساب من تسجيل الدخول وتجديد الجلسة. قد يبقى رمز الوصول الحالي صالحًا لفترة قصيرة، لكن الخادم يرفض كتابات الحساب والوصول إلى موجز الفيديو.</p>
        <div className="qedu-modal-actions"><button className="admin-restrict-button" type="submit" disabled={busy}><Ban size={16} />{busy ? 'جارٍ الحظر…' : 'تأكيد الحظر'}</button><button className="secondary-auth-button" type="button" disabled={busy} onClick={() => setRestrictionTarget(null)}>إلغاء</button></div>
      </>}
    </form></div>}
  </section>;
}
