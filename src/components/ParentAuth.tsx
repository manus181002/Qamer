import { useState, type FormEvent } from 'react';
import { ArrowLeft, GraduationCap, LockKeyhole, MoonStar, ShieldCheck, Sparkles, UserRound, UsersRound } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { LimitedPreview } from './LimitedPreview';

type AuthPanel = 'home' | 'signIn' | 'request' | 'preview';
type AccountRole = 'parent' | 'regular' | 'teacher';

const ROLE_COPY: Record<AccountRole, { title: string; detail: string; signedIn: string }> = {
  parent: {
    title: 'ولي أمر',
    detail: 'أنشئ ملفات أطفال، حدد وقت المشاهدة، واستخدم رمز PIN لحماية الإعدادات.',
    signedIn: 'سجّل دخولك كولي أمر، وبعدها هتضيف ملف طفل وتختار رمز PIN خاص بيك.',
  },
  regular: {
    title: 'مستخدم عادي',
    detail: 'شاهد الفيديوهات المعتمدة، وتابع منشئيك المفضلين.',
    signedIn: 'سجّل دخولك لمشاهدة المحتوى المعتمد، وتقدر تضيف ملف طفل من الإعدادات في أي وقت.',
  },
  teacher: {
    title: 'مدرس',
    detail: 'قدّم طلبك في مساحة المدرس، وبعد توثيق الإدارة تستقبل جلسات تعليم مباشرة.',
    signedIn: 'سجّل دخولك، وبعدها افتح «مساحة المدرس» من حسابي وقدّم طلب التوثيق.',
  },
};

export function ParentAuth() {
  const [panel, setPanel] = useState<AuthPanel>('home');
  const [role, setRole] = useState<AccountRole>('parent');
  const [googleBusy, setGoogleBusy] = useState(false);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function signInWithGoogle() {
    setError('');
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    setGoogleBusy(true);
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/`,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (authError) {
      setGoogleBusy(false);
      setError(toArabicError(authError.message));
    }
  }

  async function signInWithPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    const phoneE164 = normalizePhone(phone);
    if (!phoneE164) { setError('اكتب رقم الهاتف بصيغته الدولية، مثال: +201012345678.'); return; }
    if (!/^[A-Za-z0-9]{6}$/.test(password)) { setError('كلمة المرور يجب أن تكون 6 أحرف أو أرقام إنجليزية بالضبط.'); return; }
    setPhoneBusy(true);
    const { error: authError } = await supabase.auth.signInWithPassword({ phone: phoneE164, password });
    setPhoneBusy(false);
    if (authError) {
      setError('رقم الهاتف أو كلمة المرور غير صحيحين. إذا لم يُعتمد طلبك بعد، انتظر رسالة الأدمن على WhatsApp.');
    }
  }

  async function submitPhoneRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    const cleanName = displayName.trim();
    const phoneE164 = normalizePhone(phone);
    if (cleanName.length < 1 || cleanName.length > 80) { setError('اكتب الاسم في حدود 80 حرفاً.'); return; }
    if (!phoneE164) { setError('اكتب رقم الهاتف بصيغته الدولية، مثال: +201012345678.'); return; }
    setPhoneBusy(true);
    const { data, error: requestError } = await supabase.functions.invoke('request-phone-access', {
      body: { displayName: cleanName, phoneE164 },
    });
    setPhoneBusy(false);
    if (requestError) {
      setError('تعذر إرسال الطلب الآن. تأكد من اتصال الإنترنت ثم حاول مرة أخرى.');
      return;
    }
    setNotice(typeof data?.message === 'string' ? data.message : 'تم استلام طلبك للمراجعة.');
    setPanel('request');
    setDisplayName(cleanName);
    setPhone(phoneE164);
  }

  if (panel === 'preview') {
    return <LimitedPreview onBack={() => { setPanel('home'); setError(''); }} />;
  }

  return (
    <main className="auth-layout">
      <section className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark"><MoonStar size={28} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </div>
        <div className="auth-intro">
          <span className="eyebrow"><Sparkles size={15} /> مساحة تناسب العائلة</span>
          <h1>أهلاً بيك في قمر</h1>
          <p>{ROLE_COPY[role].signedIn}</p>
        </div>

        {panel === 'home' && (
          <div className="auth-options">
            <div className="auth-role-grid" role="radiogroup" aria-label="نوع الحساب">
              <button type="button" role="radio" aria-checked={role === 'parent'} className={`auth-role-card${role === 'parent' ? ' selected' : ''}`} onClick={() => setRole('parent')}>
                <span className="auth-role-icon"><UsersRound size={20} /></span>
                <strong>{ROLE_COPY.parent.title}</strong>
                <small>{ROLE_COPY.parent.detail}</small>
              </button>
              <button type="button" role="radio" aria-checked={role === 'regular'} className={`auth-role-card${role === 'regular' ? ' selected' : ''}`} onClick={() => setRole('regular')}>
                <span className="auth-role-icon"><UserRound size={20} /></span>
                <strong>{ROLE_COPY.regular.title}</strong>
                <small>{ROLE_COPY.regular.detail}</small>
              </button>
              <button type="button" role="radio" aria-checked={role === 'teacher'} className={`auth-role-card${role === 'teacher' ? ' selected' : ''}`} onClick={() => setRole('teacher')}>
                <span className="auth-role-icon"><GraduationCap size={20} /></span>
                <strong>{ROLE_COPY.teacher.title}</strong>
                <small>{ROLE_COPY.teacher.detail}</small>
              </button>
            </div>
            {role === 'teacher' && <p className="auth-role-note"><GraduationCap size={15} /> مسار المدرس للبالغين فقط: حساب عادي ثم طلب توثيق من «حسابي ← مساحة المدرس». الإدارة هي اللي تعتمد ظهورك.</p>}
            <button className="google-button" type="button" onClick={() => void signInWithGoogle()} disabled={googleBusy}>
              <GoogleMark />
              <span>{googleBusy ? 'جارٍ فتح Google…' : 'المتابعة باستخدام Google'}</span>
            </button>
            <div className="auth-divider"><span>أو برقم الهاتف</span></div>
            <button className="primary-button auth-option-button" type="button" onClick={() => { setPanel('signIn'); setError(''); setNotice(''); }}>
              <LockKeyhole size={17} /> لدي حساب هاتف مفعّل
            </button>
            <button className="secondary-auth-button" type="button" onClick={() => { setPanel('request'); setError(''); setNotice(''); }}>
              أطلب حساباً جديداً بموافقة الأدمن
            </button>
            <button className="text-button preview-link" type="button" onClick={() => setPanel('preview')}>جرّب المعاينة المحدودة بدون حساب</button>
          </div>
        )}

        {panel === 'signIn' && (
          <form className="auth-form" onSubmit={(event) => void signInWithPhone(event)}>
            <button className="text-button auth-back" type="button" onClick={() => { setPanel('home'); setError(''); }}><ArrowLeft size={15} /> رجوع لخيارات الدخول</button>
            <h2 className="auth-panel-title">تسجيل الدخول برقم الهاتف</h2>
            <label htmlFor="phone-sign-in">رقم الهاتف</label>
            <input id="phone-sign-in" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+201012345678" dir="ltr" required />
            <p className="field-hint">استخدم الصيغة الدولية التي تبدأ بعلامة +.</p>
            <label htmlFor="phone-password">كلمة المرور</label>
            <input id="phone-password" type="password" autoComplete="current-password" minLength={6} maxLength={6} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="6 أحرف أو أرقام" dir="ltr" required />
            <button className="primary-button" type="submit" disabled={phoneBusy}>{phoneBusy ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}</button>
            <button className="text-button" type="button" onClick={() => { setPanel('request'); setError(''); setPassword(''); }}>ليس لديك حساب؟ اطلب موافقة الأدمن</button>
          </form>
        )}

        {panel === 'request' && !notice && (
          <form className="auth-form" onSubmit={(event) => void submitPhoneRequest(event)}>
            <button className="text-button auth-back" type="button" onClick={() => { setPanel('home'); setError(''); }}><ArrowLeft size={15} /> رجوع لخيارات الدخول</button>
            <h2 className="auth-panel-title">طلب حساب برقم الهاتف</h2>
            <label htmlFor="request-display-name">الاسم</label>
            <input id="request-display-name" type="text" autoComplete="name" maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="اسم ولي الأمر" required />
            <label htmlFor="request-phone">رقم الهاتف المسجل على WhatsApp</label>
            <input id="request-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+201012345678" dir="ltr" required />
            <p className="field-hint">اكتب الرقم بصيغته الدولية؛ لن نرسل SMS. سيبقى الطلب معلقاً لحين مراجعة الأدمن.</p>
            <button className="primary-button" type="submit" disabled={phoneBusy}>{phoneBusy ? 'جارٍ إرسال الطلب…' : 'إرسال طلب المراجعة'}</button>
          </form>
        )}

        {panel === 'request' && notice && (
          <div className="request-pending-panel">
            <p className="sent-message"><ShieldCheck size={17} />{notice}</p>
            <div className="pending-status"><span className="status-dot" /> الطلب قيد مراجعة الأدمن</div>
            <p>بعد الموافقة سيجهّز الأدمن رسالة ورابط تفعيل ويرسلهما يدوياً إلى رقمك على WhatsApp. لن يُنشأ الحساب قبل فتح الرابط واختيار كلمة المرور.</p>
            <button className="primary-button" type="button" onClick={() => setPanel('preview')}>ابدأ المعاينة المحدودة</button>
            <button className="text-button" type="button" onClick={() => { setPanel('home'); setNotice(''); }}>العودة إلى تسجيل الدخول</button>
          </div>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="privacy-note"><ShieldCheck size={17} /><span>التسجيل مخصص للبالغين (ولي أمر أو مستخدم عادي أو مدرس). لا يمكن إنشاء حساب أدمن من هذه الصفحة، ولا تتاح بيانات الأطفال قبل تسجيل الدخول. تقدر تغيّر نوع استخدامك من حسابك في أي وقت.</span></div>
      </section>
      <aside className="auth-aside">
        <div className="starfield starfield-a" /><div className="starfield starfield-b" />
        <div className="aside-moon"><MoonStar size={92} strokeWidth={1.1} /></div>
        <div className="aside-copy"><span className="eyebrow">قمر معاكم</span><h2>محتوى يليق<br />بكل مرحلة عمرية.</h2><p>اختيارات واضحة، ومشاهدة تحت تحكم الأسرة.</p></div>
        <div className="trust-chip"><ShieldCheck size={17} /> خصوصية العائلة أولويتنا</div>
      </aside>
    </main>
  );
}

export function normalizePhone(value: string): string | null {
  const compact = value.trim().replace(/[\s().-]/g, '');
  return /^\+[1-9][0-9]{7,14}$/.test(compact) ? compact : null;
}

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.24 5.48-4.7 7.18l7.19 5.59c4.2-3.88 6.55-9.58 6.55-17.24Z"/><path fill="#FBBC05" d="M10.54 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.96 23.96 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.98-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.79l-7.19-5.59c-2 1.34-4.55 2.13-8.71 2.13-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/></svg>;
}

function toArabicError(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) return 'تسجيل Google غير مفعّل في إعدادات Supabase Auth بعد.';
  if (lower.includes('redirect') || lower.includes('url not allowed')) return 'رابط العودة للتطبيق غير مسموح بعد. راجع إعدادات Redirect URLs في Supabase.';
  if (lower.includes('rate') || lower.includes('too many')) return 'حصلت محاولات كتير في وقت قصير. انتظر شوية وجرب تاني.';
  return 'تعذر إكمال تسجيل الدخول. راجع إعدادات Google وجرّب مرة أخرى.';
}
