import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CircleAlert, KeyRound, RefreshCw, Save, ShieldCheck, UserPlus, UsersRound, UserX } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type Permission = 'wallet' | 'comments';
type Staff = { user_id: string; display_name: string; phone: string | null; permissions: Permission[]; is_active: boolean; granted_at: string; updated_at: string };
type StaffDraft = Pick<Staff, 'user_id' | 'display_name' | 'permissions' | 'is_active'>;
const permissionLabels: Record<Permission, string> = { wallet: 'المحافظ وطلبات الشحن', comments: 'مراجعة التعليقات وحذفها' };

export function AdminStaffManager() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [editing, setEditing] = useState<StaffDraft | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [permissions, setPermissions] = useState<Permission[]>(['comments']);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!adminSupabase) return;
    setLoading(true); setError('');
    const { data, error: rpcError } = await adminSupabase.rpc('get_qamar_admin_staff');
    if (rpcError) { setStaff([]); setError('تعذر تحميل فريق الإدارة. تحقق من تطبيق migration وصلاحية الأدمن الكامل.'); }
    else setStaff((data ?? []) as Staff[]);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  function togglePermission(value: Permission) {
    setPermissions((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  }
  function toggleDraftPermission(value: Permission) {
    if (!editing) return;
    setEditing((current) => current ? { ...current, permissions: current.permissions.includes(value) ? current.permissions.filter((item) => item !== value) : [...current.permissions, value] } : current);
  }

  async function addStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminSupabase) return;
    const cleanPhone = phone.trim();
    if (!/^\+[1-9]\d{7,14}$/.test(cleanPhone)) { setError('اكتب رقم الهاتف بصيغة دولية، مثل +2010…'); return; }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,72}$/.test(password)) { setError('استخدم كلمة مرور من 12 حرفًا على الأقل، فيها حرف كبير وصغير ورقم.'); return; }
    if (name.trim().length < 2 || permissions.length === 0) { setError('أدخل اسم الموظف واختر صلاحية واحدة على الأقل.'); return; }
    setBusy(true); setError(''); setNotice('');
    const { data, error: functionError } = await adminSupabase.functions.invoke('create-qamar-staff', {
      body: { phone: cleanPhone, password, displayName: name.trim(), permissions },
    });
    setBusy(false);
    if (functionError || data?.success !== true) {
      const code = data?.error;
      setError(code === 'account_creation_failed' ? 'تعذر إنشاء الحساب؛ قد يكون رقم الهاتف مستخدمًا بالفعل.' : code === 'invalid_staff_details' ? 'راجع الاسم والهاتف وكلمة المرور والصلاحيات.' : 'تعذر إنشاء الموظف. تحقق من نشر وظيفة الإدارة وصلاحية الأدمن.');
      return;
    }
    setName(''); setPhone(''); setPassword(''); setPermissions(['comments']);
    setNotice('تم إنشاء حساب الموظف وربطه بالصلاحيات المحددة. شارك رقم الهاتف وكلمة المرور معه عبر قناة آمنة خارج التطبيق.');
    await load();
  }

  async function saveStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminSupabase || !editing) return;
    if (editing.display_name.trim().length < 2 || (editing.is_active && editing.permissions.length === 0)) { setError('الموظف النشط يجب أن يملك صلاحية واحدة على الأقل.'); return; }
    setBusy(true); setError(''); setNotice('');
    const { error: rpcError } = await adminSupabase.rpc('admin_update_qamar_staff', {
      p_user_id: editing.user_id, p_display_name: editing.display_name.trim(), p_permissions: editing.permissions, p_is_active: editing.is_active,
    });
    setBusy(false);
    if (rpcError) { setError('تعذر حفظ التغييرات. تأكد من اختيار صلاحية قبل إبقاء الموظف نشطًا.'); return; }
    setNotice(editing.is_active ? 'تم تحديث اسم الموظف وصلاحياته.' : 'تم تعطيل الموظف وإيقاف صلاحياته فورًا.');
    setEditing(null); await load();
  }

  return <section className="admin-staff-workspace" dir="rtl" aria-labelledby="admin-staff-heading">
    <div className="workspace-heading"><div className="workspace-icon admin-workspace-icon"><UsersRound size={21} /></div><div><span className="eyebrow">صلاحيات مستقلة عن الأدمن الكامل</span><h2 id="admin-staff-heading">فريق الإدارة والموظفون</h2><p>الموظف حساب منفصل، ويصل فقط للأقسام التي يحددها الأدمن الكامل.</p></div><button className="refresh-button" type="button" onClick={() => void load()} disabled={loading} aria-label="تحديث فريق الإدارة"><RefreshCw size={16} /></button></div>
    {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
    {notice && <p className="form-success" role="status"><ShieldCheck size={16} />{notice}</p>}

    <details className="admin-staff-create-card">
      <summary><span className="admin-staff-create-icon"><UserPlus size={18} /></span><span><strong>إضافة موظف للإدارة</strong><small>إنشاء حساب دخول مستقل واختيار صلاحياته المحددة</small></span><span className="admin-staff-summary-action">إضافة موظف</span></summary>
      <form className="admin-staff-form" onSubmit={(event) => void addStaff(event)}>
        <label className="field-label" htmlFor="staff-display-name">اسم الموظف</label><input id="staff-display-name" className="onboarding-input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoComplete="name" required />
        <label className="field-label" htmlFor="staff-phone">رقم الهاتف الدولي لتسجيل الدخول</label><input id="staff-phone" className="onboarding-input" type="tel" inputMode="tel" dir="ltr" placeholder="+20…" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" required />
        <label className="field-label" htmlFor="staff-password">كلمة مرور مؤقتة قوية</label><input id="staff-password" className="onboarding-input" type="password" autoComplete="new-password" minLength={12} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} required /><small className="field-hint">12 حرفًا على الأقل، مع حرف كبير وصغير ورقم. لا تشاركها داخل المنصة.</small>
        <fieldset className="admin-permission-fieldset"><legend>صلاحيات الموظف — لا تمنحه الأدمن الكامل</legend>{(Object.keys(permissionLabels) as Permission[]).map((permission) => <label className="admin-permission-option" key={permission}><input type="checkbox" checked={permissions.includes(permission)} onChange={() => togglePermission(permission)} /><span>{permissionLabels[permission]}</span></label>)}</fieldset>
        <p className="admin-staff-security-note"><KeyRound size={15} />تُحفظ الصلاحيات في قاعدة البيانات ويُتحقق منها في كل إجراء خادمي. لا يمكن للموظف إنشاء موظفين أو تغيير صلاحياته.</p>
        <button className="primary-button" type="submit" disabled={busy}><UserPlus size={16} />{busy ? 'جارٍ إنشاء الحساب…' : 'إنشاء حساب الموظف'}</button>
      </form>
    </details>

    <section className="admin-staff-list-card" aria-labelledby="admin-staff-list-heading"><div className="admin-staff-list-heading"><div><h3 id="admin-staff-list-heading">الموظفون المضافون</h3><p>يمكن تحديث الصلاحيات أو تعطيل الحساب؛ يسجل النظام كل تغيير.</p></div><span>{staff.length} موظف</span></div>
      {loading ? <p className="empty-state">جارٍ تحميل الموظفين…</p> : staff.length === 0 ? <p className="empty-state">لم تتم إضافة موظفين بعد.</p> : <div className="admin-staff-list">{staff.map((person) => <article className={`admin-staff-card ${person.is_active ? '' : 'is-disabled'}`} key={person.user_id}>
        <div className="admin-staff-avatar"><UsersRound size={19} /></div><div className="admin-staff-person"><strong>{person.display_name}</strong><span dir="ltr">{person.phone || 'لا يوجد رقم هاتف'}</span><small>أُضيف {new Date(person.granted_at).toLocaleDateString('ar-EG')}</small><div className="admin-staff-tags">{person.permissions.map((permission) => <span key={permission}>{permissionLabels[permission]}</span>)}</div></div>
        <div className="admin-staff-actions"><span className={`admin-status-pill ${person.is_active ? 'is-active' : 'is-suspended'}`}>{person.is_active ? 'نشط' : 'معطّل'}</span><button className="review-open-button" type="button" onClick={() => setEditing({ user_id: person.user_id, display_name: person.display_name, permissions: [...person.permissions], is_active: person.is_active })}>إدارة الصلاحيات</button></div>
      </article>)}</div>}
    </section>

    {editing && <div className="qedu-modal-backdrop" role="presentation"><form className="qedu-modal admin-staff-edit-modal" onSubmit={(event) => void saveStaff(event)}><span className="qedu-modal-icon"><UsersRound size={22} /></span><h2>إدارة صلاحيات الموظف</h2><label className="field-label" htmlFor="edit-staff-name">اسم الموظف</label><input id="edit-staff-name" className="onboarding-input" value={editing.display_name} maxLength={80} onChange={(event) => setEditing({ ...editing, display_name: event.target.value })} /><fieldset className="admin-permission-fieldset"><legend>الصلاحيات المتاحة</legend>{(Object.keys(permissionLabels) as Permission[]).map((permission) => <label className="admin-permission-option" key={permission}><input type="checkbox" checked={editing.permissions.includes(permission)} onChange={() => toggleDraftPermission(permission)} /><span>{permissionLabels[permission]}</span></label>)}</fieldset><label className="admin-staff-active-toggle"><input type="checkbox" checked={editing.is_active} onChange={(event) => setEditing({ ...editing, is_active: event.target.checked })} /><span><strong>الحساب نشط</strong><small>إلغاء التحديد يعطل الدخول والصلاحيات فور الحفظ.</small></span>{!editing.is_active && <UserX size={17} />}</label><div className="qedu-modal-actions"><button className="primary-button" type="submit" disabled={busy}><Save size={16} />{busy ? 'جارٍ الحفظ…' : 'حفظ التغييرات'}</button><button className="secondary-auth-button" type="button" disabled={busy} onClick={() => setEditing(null)}>إلغاء</button></div></form></div>}
  </section>;
}
