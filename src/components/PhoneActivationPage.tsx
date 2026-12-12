import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, MoonStar, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function PhoneActivationPage() {
  const [token, setToken] = useState('');
  const [tokenReady, setTokenReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [completedPhone, setCompletedPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const queryToken = new URLSearchParams(window.location.search).get('token') ?? '';
    const fragment = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
    const fragmentToken = new URLSearchParams(fragment).get('token') ?? '';
    const value = fragmentToken || queryToken;
    if (value) setToken(value);
    else setError('لم نعثر على رمز التفعيل في الرابط. افتح أحدث رابط أرسله الأدمن أو اطلب إعادة إصداره.');
    setTokenReady(true);
    // Remove the secret from browser history/address bar immediately after capture.
    window.history.replaceState({}, document.title, '/activate');
    document.documentElement.setAttribute('referrerpolicy', 'no-referrer');
  }, []);

  async function readServerError(activationError: unknown, data: unknown): Promise<string> {
    if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') return data.error;
    if (activationError && typeof activationError === 'object' && 'context' in activationError) {
      const context = activationError.context;
      if (context && typeof context === 'object' && 'json' in context && typeof context.json === 'function') {
        try {
          const body = await (context as Response).clone().json() as { error?: unknown };
          if (typeof body?.error === 'string') return body.error;
        } catch {
          // Use the safe fallback below if the response body is not JSON.
        }
      }
    }
    return 'تعذر إكمال التفعيل الآن. جرّب مرة أخرى، أو اطلب من الأدمن إعادة إصدار الرابط.';
  }

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!supabase) { setError('تعذر الاتصال بخدمة الحسابات.'); return; }
    if (!token) { setError('رمز التفعيل غير موجود. اطلب من الأدمن رابطاً جديداً.'); return; }
    if (!/^[A-Za-z0-9]{6}$/.test(password)) { setError('كلمة المرور يجب أن تتكوّن من 6 أحرف أو أرقام إنجليزية بالضبط.'); return; }
    if (password !== confirmation) { setError('تأكيد كلمة المرور غير مطابق.'); return; }

    setBusy(true);
    const { data, error: activationError } = await supabase.functions.invoke('complete-phone-activation', {
      body: { token, password },
    });
    if (activationError || typeof data?.phoneE164 !== 'string') {
      const serverMessage = await readServerError(activationError, data);
      setBusy(false);
      setError(serverMessage);
      return;
    }

    setToken('');
    setCompletedPhone(data.phoneE164);
    const { error: signInError } = await supabase.auth.signInWithPassword({ phone: data.phoneE164, password });
    setBusy(false);
    if (signInError) {
      setMessage('تم إنشاء الحساب، لكن تعذر تسجيل الدخول تلقائياً. استخدم رقم الهاتف وكلمة المرور من صفحة الدخول.');
      setPassword('');
      setConfirmation('');
      return;
    }
    setMessage('تم تفعيل الحساب وتسجيل الدخول بنجاح.');
    window.location.replace('/');
  }

  return (
    <main className="activation-shell">
      <section className="activation-card">
        <div className="auth-brand">
          <span className="brand-mark"><MoonStar size={28} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </div>
        <span className="eyebrow activation-eyebrow"><ShieldCheck size={15} /> تفعيل حساب معتمد</span>
        <h1>{completedPhone ? 'اكتمل إنشاء حسابك' : 'اختار كلمة المرور'}</h1>
        <p>اكتب كلمة مرور من 6 أحرف أو أرقام إنجليزية. الرابط للاستخدام مرة واحدة وصلاحيته 72 ساعة.</p>
        {completedPhone && <p className="activation-phone" dir="ltr">{completedPhone}</p>}
        {!completedPhone && tokenReady && token && (
          <form className="auth-form" onSubmit={(event) => void activate(event)}>
            <label htmlFor="activation-password">كلمة المرور</label>
            <input id="activation-password" type="password" autoComplete="new-password" inputMode="text" minLength={6} maxLength={6} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="6 أحرف أو أرقام" dir="ltr" required />
            <label htmlFor="activation-confirmation">تأكيد كلمة المرور</label>
            <input id="activation-confirmation" type="password" autoComplete="new-password" inputMode="text" minLength={6} maxLength={6} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="أعد كتابة كلمة المرور" dir="ltr" required />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ تفعيل الحساب…' : 'إنشاء الحساب وتسجيل الدخول'}</button>
          </form>
        )}
        {!completedPhone && !tokenReady && <p className="empty-state">جارٍ التحقق من الرابط…</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="sent-message" role="status"><ShieldCheck size={17} />{message}</p>}
        {completedPhone && <a className="secondary-auth-button activation-login-link" href="/"><ArrowLeft size={16} />الانتقال إلى صفحة تسجيل الدخول</a>}
        <p className="activation-security-note">لا تشارك رابط التفعيل أو كلمة المرور مع أحد. لن يطلب قمر أي معلومات صحية حساسة.</p>
      </section>
    </main>
  );
}
