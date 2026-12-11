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
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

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
          <span className="eyebrow"><Sparkles size={15} /> مساحة آمنة للصغار</span>
          <h1>{step === 'phone' ? 'خلّينا نبدأ بحساب ولي الأمر' : 'تأكيد رقم الهاتف'}</h1>
          <p>{step === 'phone' ? 'سجّل دخولك برقم هاتفك عشان تتحكم في تجربة أطفالك.' : 'اكتب رمز التحقق المكوّن من 6 أرقام اللي وصلك برسالة SMS.'}</p>
        </div>
        {step === 'phone' ? (
          <form className="auth-form" onSubmit={requestCode}>
            <label htmlFor="parent-name">اسم ولي الأمر <span className="optional">اختياري</span></label>
            <input id="parent-name" autoComplete="name" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="الاسم اللي تحب يظهر" />
            <label htmlFor="parent-phone">رقم الهاتف</label>
            <input id="parent-phone" dir="ltr" inputMode="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+2010xxxxxxx" />
            <p className="field-hint">اكتب الرقم بصيغة دولية، مع مفتاح الدولة.</p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ إرسال الرمز…' : 'إرسال رمز التحقق'} <ArrowLeft size={18} /></button>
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
        <div className="privacy-note"><ShieldCheck size={17} /><span>التسجيل مخصص لولي الأمر. لا يمكن إنشاء حساب أدمن من هذه الصفحة.</span></div>
      </section>
      <aside className="auth-aside">
        <div className="starfield starfield-a" /><div className="starfield starfield-b" />
        <div className="aside-moon"><MoonStar size={92} strokeWidth={1.1} /></div>
        <div className="aside-copy"><span className="eyebrow">قمر معاكم</span><h2>وقت ممتع،<br />واختيارك دايماً في إيدك.</h2><p>تجربة مصممة للأطفال، وإعداداتها تحت إشرافك.</p></div>
        <div className="trust-chip"><ShieldCheck size={17} /> خصوصية العائلة أولويتنا</div>
      </aside>
    </main>
  );
}

function toArabicError(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes('rate') || lower.includes('too many')) return 'حصلت محاولات كتير في وقت قصير. انتظر شوية وجرب تاني.';
  if (lower.includes('invalid') || lower.includes('expired')) return 'الرمز غير صحيح أو انتهت صلاحيته. تأكد منه وحاول تاني.';
  if (lower.includes('phone') && lower.includes('disabled')) return 'تسجيل الدخول برقم الهاتف غير مفعّل في Supabase حالياً.';
  return 'تعذر إكمال الطلب. راجع الرقم أو الرمز، ثم حاول مرة أخرى.';
}
