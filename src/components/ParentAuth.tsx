import { useState } from 'react';
import { z } from 'zod';
import { ArrowLeft, Check, MoonStar, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '../lib/supabase';

const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/, 'اكتب رقم الهاتف مع مفتاح الدولة، مثل ‎+2010xxxxxxx.');
const codeSchema = z.string().regex(/^\d{6}$/, 'رمز التحقق يجب أن يتكون من 6 أرقام.');

export function ParentAuth() {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function signInWithGoogle() {
    setError('');
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    setGoogleBusy(true);
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (authError) {
      setGoogleBusy(false);
      setError(toArabicError(authError.message));
    }
  }

  async function requestCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const normalizedPhone = phone.replace(/[\s()-]/g, '');
    const parsed = phoneSchema.safeParse(normalizedPhone);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'تحقق من رقم الهاتف.'); return; }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    setBusy(true);
    const { error: authError } = await supabase.auth.signInWithOtp({
      phone: parsed.data,
      options: { data: { display_name: name.trim() } },
    });
    setBusy(false);
    if (authError) { setError(toArabicError(authError.message)); return; }
    setStep('otp');
    setMessage(`أرسلنا رمز تحقق إلى ${parsed.data}.`);
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const parsed = codeSchema.safeParse(code.trim());
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'تحقق من الرمز.'); return; }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    setBusy(true);
    const normalizedPhone = phone.replace(/[\s()-]/g, '');
    const { data, error: authError } = await supabase.auth.verifyOtp({ phone: normalizedPhone, token: parsed.data, type: 'sms' });
    if (authError) {
      setBusy(false);
      setError(toArabicError(authError.message));
      return;
    }
    if (data.user && name.trim()) {
      const { error: profileError } = await supabase.from('profiles').update({ display_name: name.trim() }).eq('id', data.user.id);
      if (profileError) {
        setBusy(false);
        setError('تم التحقق من الهاتف، لكن تعذر حفظ الاسم. أعد تحميل الصفحة أو حاول لاحقاً.');
        return;
      }
    }
    setBusy(false);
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
          <h1>{step === 'phone' ? 'أهلاً بيك في قمر' : 'تأكيد رقم الهاتف'}</h1>
          <p>{step === 'phone' ? 'سجّل الدخول بحساب Google أو رقم هاتفك، وبعدها خصّص تجربة المشاهدة.' : 'اكتب رمز التحقق المكوّن من 6 أرقام اللي وصلك برسالة SMS.'}</p>
        </div>
        {step === 'phone' && (
          <>
            <button className="google-button" type="button" onClick={() => void signInWithGoogle()} disabled={googleBusy || busy}>
              <GoogleMark />
              <span>{googleBusy ? 'جارٍ فتح Google…' : 'المتابعة باستخدام Google'}</span>
            </button>
            <div className="auth-divider"><span>أو استخدم رقم الهاتف</span></div>
          </>
        )}
        {step === 'phone' ? (
          <form className="auth-form" onSubmit={requestCode}>
            <label htmlFor="parent-name">الاسم <span className="optional">اختياري</span></label>
            <input id="parent-name" autoComplete="name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="اسمك أو اسم ولي الأمر" />
            <label htmlFor="parent-phone">رقم الهاتف</label>
            <input id="parent-phone" dir="ltr" inputMode="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+2010xxxxxxx" />
            <p className="field-hint">اكتب الرقم بصيغة دولية، مع مفتاح الدولة.</p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={busy || googleBusy}>{busy ? 'جارٍ إرسال الرمز…' : 'إرسال رمز التحقق'} <ArrowLeft size={18} /></button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={verifyCode}>
            <div className="sent-message"><Check size={17} />{message}</div>
            <label htmlFor="otp-code">رمز التحقق</label>
            <input id="otp-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ التحقق…' : 'تأكيد ومتابعة'} <ArrowLeft size={18} /></button>
            <button className="text-button" type="button" onClick={() => { setStep('phone'); setCode(''); setError(''); setMessage(''); }}>تغيير رقم الهاتف</button>
          </form>
        )}
        <div className="privacy-note"><ShieldCheck size={17} /><span>التسجيل مخصص للبالغ أو ولي الأمر. لا يمكن إنشاء حساب أدمن من هذه الصفحة.</span></div>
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

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" width="20" height="20"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.24 5.48-4.7 7.18l7.19 5.59c4.2-3.88 6.55-9.58 6.55-17.24Z"/><path fill="#FBBC05" d="M10.54 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.96 23.96 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.98-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.79l-7.19-5.59c-2 1.34-4.55 2.13-8.71 2.13-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/></svg>;
}

function toArabicError(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) return 'تسجيل Google غير مفعّل في إعدادات Supabase Auth بعد.';
  if (lower.includes('rate') || lower.includes('too many')) return 'حصلت محاولات كتير في وقت قصير. انتظر شوية وجرب تاني.';
  if (lower.includes('invalid') || lower.includes('expired')) return 'الرمز غير صحيح أو انتهت صلاحيته. تأكد منه وحاول تاني.';
  if (lower.includes('phone') && lower.includes('disabled')) return 'تسجيل الدخول برقم الهاتف غير مفعّل في Supabase حالياً.';
  return 'تعذر إكمال الطلب. راجع إعدادات الدخول وحاول مرة أخرى.';
}
