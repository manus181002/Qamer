import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { LogOut, MoonStar, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from './lib/supabase';
import { ParentAuth } from './components/ParentAuth';
import { OnboardingPage } from './components/OnboardingPage';
import { VideoUpload } from './components/VideoUpload';
import { AdminReview } from './components/AdminReview';
import { PhoneAccessAdmin } from './components/PhoneAccessAdmin';
import { PhoneActivationPage } from './components/PhoneActivationPage';

type AudienceProfile = { id: string; display_name: string; profile_type: 'adult' | 'child'; age_band: string };

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [onboarding, setOnboarding] = useState(false);
  const [audienceProfile, setAudienceProfile] = useState<AudienceProfile | null>(null);
  const [accountName, setAccountName] = useState('');
  const [loadError, setLoadError] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session);
        setLoading(false);
      }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession) {
        setAccountName('');
        setAudienceProfile(null);
        setOnboarding(false);
      }
      setLoading(false);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !session?.user.id) return;
    let active = true;
    setLoading(true);
    Promise.all([
      supabase.from('profiles').select('display_name').eq('id', session.user.id).maybeSingle(),
      supabase.from('audience_profiles').select('id,display_name,profile_type,age_band').eq('owner_id', session.user.id).order('created_at').limit(1).maybeSingle(),
    ]).then(([accountResult, audienceResult]) => {
      if (!active) return;
      if (accountResult.error || audienceResult.error) {
        setLoadError('تعذر تحميل ملفك. تأكد من تطبيق تحديث قاعدة البيانات ثم أعد المحاولة.');
        setLoading(false);
        return;
      }
      setAccountName(accountResult.data?.display_name ?? session.user.user_metadata?.full_name ?? '');
      setAudienceProfile((audienceResult.data as AudienceProfile | null) ?? null);
      setOnboarding(!audienceResult.data);
      setLoadError('');
      setLoading(false);
    });
    return () => { active = false; };
  }, [session?.user.id]);

  useEffect(() => {
    if (!supabase || !session?.user.id) { setIsAdmin(false); return; }
    let active = true;
    supabase.rpc('is_qamar_admin').then(({ data, error }) => {
      if (active) setIsAdmin(!error && data === true);
    });
    return () => { active = false; };
  }, [session?.user.id]);

  async function refreshAudience() {
    if (!supabase || !session?.user.id) return;
    const { data, error } = await supabase.from('audience_profiles')
      .select('id,display_name,profile_type,age_band')
      .eq('owner_id', session.user.id).order('created_at').limit(1).maybeSingle();
    if (error) { setLoadError('اتحفظت اختياراتك، لكن تعذر تحميل الملف. أعد تحديث الصفحة.'); return; }
    setAudienceProfile((data as AudienceProfile | null) ?? null);
    setOnboarding(!data);
  }

  if (window.location.pathname === '/activate') return <PhoneActivationPage />;
  if (!supabase) return <SetupRequired />;
  if (loading) return <main className="loading-screen"><div className="brand-mark"><MoonStar size={26} /></div><p>بنجهّز مساحتك الآمنة…</p></main>;
  if (!session) return <ParentAuth />;
  if (onboarding || !audienceProfile) {
    if (isAdmin) {
      return (
        <main className="parent-shell">
          <header className="topbar">
            <a className="brand" href="#admin" aria-label="قمر - لوحة الإدارة">
              <span className="brand-mark"><MoonStar size={25} strokeWidth={1.8} /></span>
              <span><strong>قمر</strong><small>Qamar</small></span>
            </a>
            <div className="account-actions">
              <span className="secure-label"><ShieldCheck size={16} /> لوحة الإدارة</span>
              <button className="icon-button" onClick={() => { if (supabase) void supabase.auth.signOut(); }} aria-label="تسجيل الخروج" title="تسجيل الخروج"><LogOut size={18} /></button>
            </div>
          </header>
          <PhoneAccessAdmin />
          <AdminReview />
        </main>
      );
    }
    return <OnboardingPage onCompleted={() => void refreshAudience()} suggestedName={accountName} />;
  }

  return (
    <main className="parent-shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="قمر - الرئيسية">
          <span className="brand-mark"><MoonStar size={25} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </a>
        <div className="account-actions">
          <span className="secure-label"><ShieldCheck size={16} /> ملف {audienceProfile.profile_type === 'child' ? 'طفل بإشراف ولي الأمر' : 'بالغ'}</span>
          <button className="icon-button" onClick={() => { if (supabase) void supabase.auth.signOut(); }} aria-label="تسجيل الخروج" title="تسجيل الخروج"><LogOut size={18} /></button>
        </div>
      </header>
      <section className="welcome-panel" id="home">
        <div className="welcome-copy">
          <span className="eyebrow"><Sparkles size={15} /> مساحة مشاهدة مخصصة</span>
          <h1>أهلاً {audienceProfile.display_name || accountName}</h1>
          <p>تم حفظ الفئة العمرية وتفضيلات اللغة والصوت والفئات التي اخترتها.</p>
          <div className="phase-note"><ShieldCheck size={17} /><span>الفيديوهات ستُعرض بعد مراجعة الأدمن ومطابقتها مع هذا الملف. لا يوجد تنزيل فيديو داخل التطبيق.</span></div>
        </div>
        <div className="moon-art" aria-hidden="true"><span className="moon-orbit orbit-one" /><span className="moon-orbit orbit-two" /><MoonStar size={86} strokeWidth={1.1} /></div>
      </section>
      {loadError && <p className="form-error" role="alert">{loadError}</p>}
      <section className="next-step-card">
        <div className="card-icon"><ShieldCheck size={22} /></div>
        <div><span className="eyebrow">الأساس محفوظ</span><h2>تجربة تناسب {audienceProfile.profile_type === 'child' ? 'الطفل' : 'البالغ'}</h2><p>اختيارات المشاهدة محفوظة بحسابك. المرحلة التالية هي عرض الفيديوهات المعتمدة فقط، وإتاحة الرفع للمراجعة الإدارية.</p></div>
        <span className="status-pill">تم حفظ الملف</span>
      </section>
      <VideoUpload userId={session.user.id} />
      {isAdmin && <PhoneAccessAdmin />}
      {isAdmin && <AdminReview />}
      <footer className="footer-note"><ShieldCheck size={16} /><span>يمكن تعديل التفضيلات أو حذف ملف المشاهدة لاحقاً. لا نسجل تشخيصات طبية.</span></footer>
    </main>
  );
}

function SetupRequired() {
  return (
    <main className="setup-screen">
      <div className="setup-card">
        <div className="brand-mark"><MoonStar size={26} /></div>
        <h1>قمر يبدأ من إعداد آمن</h1>
        <p>تأكد من توصيل متغيرات Supabase العامة في إعدادات البناء.</p>
        <code>SUPABASE_URL<br />SUPABASE_PUBLISHABLE_KEY<br />SUPABASE_ANON_KEY</code>
        <div className="setup-warning"><ShieldCheck size={17} /><span>لا تضع مفاتيح Service Role أو PostgreSQL في الواجهة الأمامية.</span></div>
      </div>
    </main>
  );
}
