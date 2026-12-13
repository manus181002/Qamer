import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Activity, BookOpen, CircleAlert, DollarSign, Film, GraduationCap, KeyRound, ListChecks, LogOut, MessageCircle, MoonStar, ShieldCheck, UsersRound, Video } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';
import { AdminActivity } from './AdminActivity';
import { AdminVideoReports } from './AdminVideoReports';
import { AdminCommentReview } from './AdminCommentReview';
import { AdminChoiceManager } from './AdminChoiceManager';
import { AdminReview } from './AdminReview';
import { AdminVideoLibrary } from './AdminVideoLibrary';
import { PhoneAccessAdmin } from './PhoneAccessAdmin';
import { AdminTeachers } from './AdminTeachers';
import { AdminEducationReview } from './AdminEducationReview';
import { AdminLivePricingReview } from './AdminLivePricingReview';
import { AdminNotificationComposer } from './AdminNotificationComposer';
import { AdminOverview } from './AdminOverview';
import { AdminAccounts } from './AdminAccounts';

type Panel = 'overview' | 'accounts' | 'activity' | 'videos' | 'library' | 'video-reports' | 'teachers' | 'education' | 'live-pricing' | 'notifications' | 'phones' | 'choices' | 'comments';

type AccountFormProps = {
  bootstrap: boolean;
  onCompleted: (phone: string, password: string, setupCode: string) => Promise<boolean>;
};

export function AdminPortal() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(adminSupabase));
  const [authorized, setAuthorized] = useState(false);
  const [authorizationChecked, setAuthorizationChecked] = useState(false);
  const [panel, setPanel] = useState<Panel>('overview');
  const [focusVideoId, setFocusVideoId] = useState<string | null>(null);
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [error, setError] = useState('');
  const path = window.location.pathname.replace(/\/+$/, '') || '/admin';
  const isBootstrap = path === '/admin/setup';
  const isAccountCreation = path === '/admin/create-account';
  const openReportedVideo = useCallback((videoId: string) => { setFocusVideoId(videoId); setPanel('library'); }, []);
  const clearFocusedVideo = useCallback(() => setFocusVideoId(null), []);

  useEffect(() => {
    if (!adminSupabase) {
      setLoading(false);
      return;
    }
    let active = true;
    void adminSupabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data: listener } = adminSupabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession) {
        setAuthorized(false);
        setAuthorizationChecked(false);
      }
      setLoading(false);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!adminSupabase || !session?.user.id) {
      setAuthorized(false);
      setAuthorizationChecked(false);
      return;
    }
    let active = true;
    setAuthorizationChecked(false);
    void adminSupabase.rpc('is_qamar_admin').then(({ data, error: roleError }) => {
      if (!active) return;
      setAuthorized(!roleError && data === true);
      setAuthorizationChecked(true);
      if (roleError || data !== true) setError('هذا الحساب لا يملك صلاحية لوحة قمر. استخدم حساباً مضافاً لقائمة الأدمن.');
      else setError('');
    });
    return () => { active = false; };
  }, [session?.user.id]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminSupabase) return;
    setError('');
    setLoginBusy(true);
    const { error: loginError } = await adminSupabase.auth.signInWithPassword({
      phone: loginPhone.trim(),
      password: loginPassword,
    });
    setLoginBusy(false);
    if (loginError) setError('تعذر الدخول. إذا لم يُنشأ حساب الأدمن بعد، ابدأ من «إعداد أول حساب أدمن»؛ كلمة مرور الدخول هي كلمة المرور القوية التي اخترتها عند الإنشاء، وليست رمز الإعداد.');
  }

  async function signOut() {
    if (!adminSupabase) return;
    await adminSupabase.auth.signOut();
    setSession(null);
    setAuthorized(false);
    setAuthorizationChecked(false);
  }

  async function completeAdminSetup(phone: string, password: string, setupCode: string): Promise<boolean> {
    if (!adminSupabase) return false;
    setError('');
    const { data, error: functionError } = await adminSupabase.functions.invoke('bootstrap-qamar-admin', {
      body: { phone: phone.trim(), password, setupCode },
    });
    if (functionError || data?.success !== true) {
      const code = await readFunctionErrorCode(functionError, data);
      setError(adminFunctionErrorText(code, true));
      return false;
    }
    const { error: signInError } = await adminSupabase.auth.signInWithPassword({ phone: phone.trim(), password });
    if (signInError) {
      setError('تم إنشاء الحساب، لكن تعذر تسجيل الدخول تلقائياً. ارجع إلى /admin واستخدم بيانات الحساب.');
      return false;
    }
    window.location.replace('/admin');
    return true;
  }

  async function createAdminAccount(phone: string, password: string, setupCode: string): Promise<boolean> {
    if (!adminSupabase) return false;
    setError('');
    const { data, error: functionError } = await adminSupabase.functions.invoke('create-qamar-admin', {
      body: { phone: phone.trim(), password, setupCode },
    });
    if (functionError || data?.success !== true) {
      const code = await readFunctionErrorCode(functionError, data);
      setError(adminFunctionErrorText(code, false));
      return false;
    }
    return true;
  }

  if (!adminSupabase) return <AdminSetupRequired />;
  if (loading) return <main className="loading-screen"><div className="brand-mark"><MoonStar size={26} /></div><p>جارٍ التحقق من جلسة الأدمن المنفصلة…</p></main>;

  if (isBootstrap) {
    return (
      <AdminAccessShell title="إعداد أول أدمن" subtitle="بوابة تأسيس لمرة واحدة؛ لا تتصل بجلسة المستخدمين العامة.">
        <AccountForm bootstrap onCompleted={completeAdminSetup} />
        {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
        <a className="text-button admin-access-link" href="/admin">العودة لدخول الأدمن</a>
      </AdminAccessShell>
    );
  }

  if (!session) {
    return (
      <AdminAccessShell title="دخول الإدارة" subtitle="هذه لوحة مستقلة ولا تستخدم جلسة تسجيل دخول المشاهدين.">
        <form className="auth-form admin-login-form" onSubmit={(event) => void login(event)}>
          <label htmlFor="admin-phone">رقم الهاتف</label>
          <input id="admin-phone" type="tel" autoComplete="username" inputMode="tel" dir="ltr" value={loginPhone} onChange={(event) => setLoginPhone(event.target.value)} placeholder="+20…" required />
          <label htmlFor="admin-password">كلمة مرور الأدمن</label>
          <input id="admin-password" type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required />
          {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
          <button className="primary-button" type="submit" disabled={loginBusy}>{loginBusy ? 'جارٍ التحقق…' : 'دخول لوحة الإدارة'}</button>
        </form>
        <a className="text-button admin-access-link" href="/admin/setup">إعداد أول حساب أدمن</a>
        <a className="secondary-auth-button admin-access-link" href="/">العودة إلى قمر</a>
      </AdminAccessShell>
    );
  }

  if (!authorizationChecked) return <main className="loading-screen"><div className="brand-mark"><MoonStar size={26} /></div><p>جارٍ التحقق من صلاحية الأدمن…</p></main>;
  if (!authorized) {
    return (
      <AdminAccessShell title="صلاحية غير متاحة" subtitle="تسجيل الدخول وحده لا يمنح صلاحية إدارة قمر.">
        <p className="form-error" role="alert"><CircleAlert size={16} />{error || 'هذا الحساب غير موجود في قائمة qamar_admins.'}</p>
        <button className="secondary-auth-button" type="button" onClick={() => void signOut()}><LogOut size={16} />تسجيل الخروج</button>
      </AdminAccessShell>
    );
  }

  if (isAccountCreation) {
    return (
      <main className="parent-shell admin-portal-shell">
        <AdminHeader onSignOut={() => void signOut()} />
        <div className="admin-portal-heading"><span className="eyebrow"><KeyRound size={15} /> إعداد حسابات الإدارة</span><h1>إنشاء حساب أدمن</h1><p>هذه العملية تتطلب جلسة أدمن صالحة، ورمز الإعداد يتحقق منه الخادم فقط.</p></div>
        <AccountForm bootstrap={false} onCompleted={createAdminAccount} />
        {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
        <a className="text-button admin-access-link" href="/admin">العودة إلى لوحة الإدارة</a>
      </main>
    );
  }

  return (
    <main className="parent-shell admin-portal-shell">
      <AdminHeader onSignOut={() => void signOut()} />
      <section className="admin-portal-intro">
        <span className="eyebrow"><ShieldCheck size={15} /> جلسة أدمن معزولة</span>
        <h1>إدارة قمر</h1>
        <p>تعمل صلاحيات هذه اللوحة من قاعدة البيانات، وتبقى جلسة المستخدمين منفصلة عنها.</p>
        <a className="secondary-auth-button admin-create-link" href="/admin/create-account"><UsersRound size={16} />إنشاء حساب أدمن</a>
      </section>
      <nav className="admin-portal-tabs" aria-label="أقسام لوحة الإدارة">
        <button className={panel === 'overview' ? 'active' : ''} type="button" onClick={() => setPanel('overview')}><ShieldCheck size={16} />نظرة عامة</button>
        <button className={panel === 'accounts' ? 'active' : ''} type="button" onClick={() => setPanel('accounts')}><UsersRound size={16} />الحسابات</button>
        <button className={panel === 'activity' ? 'active' : ''} type="button" onClick={() => setPanel('activity')}><Activity size={16} />نشاط المستخدمين</button>
        <button className={panel === 'videos' ? 'active' : ''} type="button" onClick={() => setPanel('videos')}><Film size={16} />مراجعة الفيديوهات</button>
        <button className={panel === 'library' ? 'active' : ''} type="button" onClick={() => setPanel('library')}><Video size={16} />كل الفيديوهات</button>
        <button className={panel === 'video-reports' ? 'active' : ''} type="button" onClick={() => setPanel('video-reports')}><CircleAlert size={16} />بلاغات الفيديو</button>
        <button className={panel === 'comments' ? 'active' : ''} type="button" onClick={() => setPanel('comments')}><MessageCircle size={16} />التعليقات</button>
        <button className={panel === 'teachers' ? 'active' : ''} type="button" onClick={() => setPanel('teachers')}><GraduationCap size={16} />المدرسون</button>
        <button className={panel === 'education' ? 'active' : ''} type="button" onClick={() => setPanel('education')}><BookOpen size={16} />مراجعة الحصص</button>
        <button className={panel === 'live-pricing' ? 'active' : ''} type="button" onClick={() => setPanel('live-pricing')}><DollarSign size={16} />أسعار الجلسات</button>
        <button className={panel === 'notifications' ? 'active' : ''} type="button" onClick={() => setPanel('notifications')}><MessageCircle size={16} />إشعارات المستخدمين</button>
        <button className={panel === 'phones' ? 'active' : ''} type="button" onClick={() => setPanel('phones')}><MessageCircle size={16} />طلبات الهاتف</button>
        <button className={panel === 'choices' ? 'active' : ''} type="button" onClick={() => setPanel('choices')}><ListChecks size={16} />اختيارات التسجيل</button>
      </nav>
      {panel === 'overview' && <AdminOverview onOpenPanel={(next) => setPanel(next as Panel)} />}
      {panel === 'accounts' && <AdminAccounts />}
      {panel === 'activity' && <AdminActivity />}
      {panel === 'videos' && <AdminReview />}
      {panel === 'library' && <AdminVideoLibrary focusVideoId={focusVideoId} onFocusConsumed={clearFocusedVideo} />}
      {panel === 'video-reports' && <AdminVideoReports onOpenVideoLibrary={openReportedVideo} />}
      {panel === 'comments' && <AdminCommentReview />}
      {panel === 'teachers' && <AdminTeachers />}
      {panel === 'education' && <AdminEducationReview />}
      {panel === 'live-pricing' && <AdminLivePricingReview />}
      {panel === 'notifications' && <AdminNotificationComposer />}
      {panel === 'phones' && <PhoneAccessAdmin />}
      {panel === 'choices' && <AdminChoiceManager />}
      <footer className="footer-note"><ShieldCheck size={16} /><span>لا تُمنح الصلاحيات من المتصفح. كل إجراء إداري يتحقق من عضوية الأدمن في Supabase.</span></footer>
    </main>
  );
}

function AdminHeader({ onSignOut }: { onSignOut: () => void }) {
  return (
    <header className="topbar admin-topbar">
      <a className="brand" href="/admin" aria-label="قمر - لوحة الإدارة">
        <span className="brand-mark"><MoonStar size={25} strokeWidth={1.8} /></span>
        <span><strong>قمر</strong><small>الإدارة</small></span>
      </a>
      <div className="account-actions"><span className="secure-label"><ShieldCheck size={16} />جلسة أدمن</span><button className="icon-button" onClick={onSignOut} aria-label="تسجيل الخروج" title="تسجيل الخروج"><LogOut size={18} /></button></div>
    </header>
  );
}

function AdminAccessShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="admin-access-shell" dir="rtl">
      <section className="admin-access-card">
        <a className="brand admin-access-brand" href="/admin"><span className="brand-mark"><MoonStar size={25} /></span><span><strong>قمر</strong><small>إدارة مستقلة</small></span></a>
        <span className="eyebrow"><ShieldCheck size={15} />مسار منفصل</span>
        <h1>{title}</h1><p>{subtitle}</p>
        {children}
        <p className="admin-access-security"><ShieldCheck size={15} />هذه الصفحة لا تشارك جلسة دخول المستخدمين ولا تمنح الصلاحيات من الواجهة.</p>
      </section>
    </main>
  );
}

async function readFunctionErrorCode(error: unknown, data: unknown): Promise<string | null> {
  if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') return data.error;
  if (error && typeof error === 'object' && 'context' in error && error.context instanceof Response) {
    try {
      const body: unknown = await error.context.clone().json();
      if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
    } catch { /* لا نعرض تفاصيل الاستجابة الخام. */ }
  }
  return null;
}

function adminFunctionErrorText(code: string | null, bootstrap: boolean) {
  const messages: Record<string, string> = {
    admin_setup_not_configured: 'إعداد الخادم غير مكتمل. تحقق من وجود سر رمز الإعداد ورقم الهاتف المسموح في Supabase Functions Secrets.',
    invalid_setup_code_or_phone: 'رقم الهاتف أو رمز الإعداد لا يطابق القيمة المحفوظة في Supabase. أدخل رقم الهاتف الدولي نفسه.',
    invalid_setup_code: 'رمز الإعداد غير صحيح.',
    admin_setup_already_used: 'تم إنشاء أدمن بالفعل أو أن هناك محاولة إعداد أخرى قيد التنفيذ.',
    rate_limited: 'تم تجاوز عدد المحاولات المسموح. انتظر قبل المحاولة مجدداً.',
    invalid_account_details: 'بيانات الحساب غير مطابقة للشروط. استخدم كلمة مرور من 12 حرفاً على الأقل تشمل حرفاً كبيراً وصغيراً ورقماً.',
    account_creation_failed: 'رفضت خدمة المصادقة إنشاء الحساب. تأكد من أن رقم الهاتف غير مستخدم وأن تحديث حماية الهاتف مطبق.',
    admin_role_grant_failed: 'أُنشئ حساب المصادقة لكن تعذر منحه صلاحية الأدمن. تواصل مع مالك المشروع قبل إعادة المحاولة.',
    admin_setup_unavailable: 'تعذر الوصول إلى قاعدة إعداد الأدمن. تحقق من تطبيق تحديثات قاعدة البيانات وإعداد أسرار Supabase.',
    admin_required: 'يلزم تسجيل الدخول بحساب أدمن معتمد لإنشاء حساب إضافي.',
    admin_account_creation_unavailable: 'تعذر تشغيل إنشاء حساب الأدمن. تحقق من تحديث قاعدة البيانات ودالة Supabase.',
  };
  return (code && messages[code]) || (bootstrap
    ? 'تعذر إعداد أول حساب أدمن. تحقق من إعداد أسرار Supabase ثم حاول مجدداً.'
    : 'تعذر إنشاء حساب الأدمن. تحقق من صلاحيتك وإعداد Supabase ثم حاول مجدداً.');
}

function AccountForm({ bootstrap, onCompleted }: AccountFormProps) {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (!/^\+[1-9]\d{7,14}$/.test(phone.trim())) { setFormError('اكتب رقم الهاتف بصيغة دولية، مثل +2010…'); return; }
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,72}$/.test(password)) { setFormError('كلمة مرور الأدمن يجب أن تكون 12 حرفاً على الأقل وتضم حرفاً كبيراً وصغيراً ورقماً.'); return; }
    if (password !== confirmation) { setFormError('تأكيد كلمة المرور غير مطابق.'); return; }
    if (!/^\d{6}$/.test(setupCode)) { setFormError('أدخل رمز البوابة المكوّن من 6 أرقام.'); return; }

    setBusy(true);
    try {
      const succeeded = await onCompleted(phone.trim(), password, setupCode);
      if (succeeded) {
        setDone(true);
        setPassword('');
        setConfirmation('');
        setSetupCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form admin-account-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="admin-new-phone">رقم هاتف الأدمن</label>
      <input id="admin-new-phone" type="tel" autoComplete="tel" inputMode="tel" dir="ltr" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+20…" required />
      <label htmlFor="admin-new-password">كلمة مرور مستقلة وقوية</label>
      <input id="admin-new-password" type="password" autoComplete="new-password" minLength={12} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} required />
      <label htmlFor="admin-confirm-password">تأكيد كلمة المرور</label>
      <input id="admin-confirm-password" type="password" autoComplete="new-password" minLength={12} maxLength={72} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
      <label htmlFor="admin-setup-code">رمز إنشاء حساب الإدارة</label>
      <input id="admin-setup-code" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" minLength={6} maxLength={6} value={setupCode} onChange={(event) => setSetupCode(event.target.value)} required />
      <p className="field-hint">الرمز يُرسل للتحقق الخادمي فقط؛ لا يُحفظ في الصفحة أو قاعدة البيانات كنص صريح.</p>
      {formError && <p className="form-error" role="alert"><CircleAlert size={16} />{formError}</p>}
      {done && <p className="form-success" role="status"><ShieldCheck size={16} />{bootstrap ? 'تم إعداد أول حساب أدمن.' : 'تم إنشاء الحساب. شارك بيانات الدخول عبر قناة آمنة خارج التطبيق.'}</p>}
      <button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ إنشاء الحساب…' : bootstrap ? 'إعداد أول أدمن' : 'إنشاء حساب أدمن'}</button>
    </form>
  );
}

function AdminSetupRequired() {
  return (
    <main className="admin-access-shell" dir="rtl"><section className="admin-access-card">
      <div className="brand-mark"><MoonStar size={25} /></div><h1>إعداد Supabase مطلوب</h1>
      <p>تعذر تحميل إعداد الاتصال العام. أضف متغيرات Supabase العامة لإتاحة لوحة الأدمن.</p>
      <code>VITE_SUPABASE_URL<br />VITE_SUPABASE_ANON_KEY</code>
      <a className="secondary-auth-button admin-access-link" href="/">العودة إلى قمر</a>
    </section></main>
  );
}
