import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { CircleUserRound, Home, MoonStar, Settings2, ShieldCheck, Upload, UsersRound } from 'lucide-react';
import { supabase } from './lib/supabase';
import { ParentAuth } from './components/ParentAuth';
import { OnboardingPage } from './components/OnboardingPage';
import { VideoUpload } from './components/VideoUpload';
import { VideoFeed } from './components/VideoFeed';
import { PhoneActivationPage } from './components/PhoneActivationPage';
import { AccountSettings } from './components/AccountSettings';
import { PersonalProfile } from './components/PersonalProfile';

type AudienceProfile = { id: string; display_name: string; profile_type: 'adult' | 'child'; age_band: string };
type AppTab = 'home' | 'following' | 'upload' | 'profile' | 'account';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [onboarding, setOnboarding] = useState(false);
  const [audienceProfile, setAudienceProfile] = useState<AudienceProfile | null>(null);
  const [accountName, setAccountName] = useState('');
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<AppTab>('home');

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
        setTab('home');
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

  async function refreshAudience() {
    if (!supabase || !session?.user.id) return;
    const { data, error } = await supabase.from('audience_profiles')
      .select('id,display_name,profile_type,age_band')
      .eq('owner_id', session.user.id).order('created_at').limit(1).maybeSingle();
    if (error) { setLoadError('اتحفظت اختياراتك، لكن تعذر تحميل الملف. أعد تحديث الصفحة.'); return; }
    setAudienceProfile((data as AudienceProfile | null) ?? null);
    setOnboarding(!data);
  }

  function openVideoFromProfile(videoId: string) {
    const url = new URL(window.location.href);
    url.searchParams.delete('creator');
    url.pathname = `/watch/${encodeURIComponent(videoId)}`;
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setTab('home');
  }

  async function saveAccountName(name: string) {
    const cleanName = name.trim();
    if (!supabase || !session?.user.id || !cleanName || cleanName.length > 80) {
      return { error: 'اكتب اسماً من حرف إلى 80 حرفاً.' };
    }
    const { error } = await supabase.from('profiles').update({ display_name: cleanName }).eq('id', session.user.id);
    if (!error) setAccountName(cleanName);
    return { error: error ? 'تعذر حفظ الاسم. حاول مرة أخرى.' : '' };
  }

  if (window.location.pathname === '/activate') return <PhoneActivationPage />;
  if (!supabase) return <SetupRequired />;
  if (loading) return <main className="loading-screen"><div className="brand-mark"><MoonStar size={26} /></div><p>بنجهّز مساحتك الآمنة…</p></main>;
  if (!session) return <ParentAuth />;
  if (onboarding || !audienceProfile) {
    return <OnboardingPage onCompleted={() => void refreshAudience()} suggestedName={accountName} />;
  }

  return (
    <main className={`qamar-app-shell${tab === 'profile' ? ' qamar-profile-mode' : ''}`} dir="rtl">
      {tab !== 'profile' && <header className="app-topbar">
        <button className="brand app-brand-button" type="button" onClick={() => setTab('home')} aria-label="قمر - الرئيسية">
          <span className="brand-mark"><MoonStar size={23} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </button>
        <div className="app-topbar-actions">
          <span className="secure-label"><ShieldCheck size={15} /> {audienceProfile.profile_type === 'child' ? 'بإشراف ولي الأمر' : 'ملف بالغ'}</span>
          <button className="icon-button app-settings-shortcut" type="button" onClick={() => setTab('account')} aria-label="الحساب والإعدادات" title="الحساب والإعدادات"><Settings2 size={18} /></button>
        </div>
      </header>}
      {loadError && <p className="form-error app-load-error" role="alert">{loadError}</p>}
      <div className={`app-page${tab === 'home' || tab === 'following' ? ' app-page-feed' : ''}${tab === 'profile' ? ' app-page-profile' : ''}`}>
        {(tab === 'home' || tab === 'following') && <VideoFeed profileId={audienceProfile.id} followingOnly={tab === 'following'} onEditPreferences={() => setTab('account')} onNavigate={(nextTab) => setTab(nextTab)} />}
        {tab === 'upload' && <section className="app-subpage"><div className="subpage-heading"><span className="eyebrow"><Upload size={15} /> مشاركة آمنة</span><h1>ارفع فيديو للمراجعة</h1><p>كل فيديو يظل خاصاً ولا يظهر في الموجز قبل موافقة الأدمن.</p></div><VideoUpload userId={session.user.id} /></section>}
        {tab === 'profile' && <PersonalProfile userId={session.user.id} profileId={audienceProfile.id} onNavigate={(nextTab) => setTab(nextTab)} onOpenVideo={openVideoFromProfile} />}
        {tab === 'account' && <AccountSettings
          userId={session.user.id}
          accountName={accountName}
          email={session.user.email}
          phone={session.user.phone}
          profile={audienceProfile}
          onSaveName={saveAccountName}
          onProfileSaved={() => void refreshAudience()}
          onSignOut={() => { if (supabase) void supabase.auth.signOut(); }}
        />}
      </div>
      <nav className="app-bottom-nav" aria-label="التنقل الرئيسي">
        <NavButton active={tab === 'home'} label="الرئيسية" icon={<Home size={20} />} onClick={() => setTab('home')} />
        <NavButton active={tab === 'following'} label="المتابَعون" icon={<UsersRound size={20} />} onClick={() => setTab('following')} />
        <NavButton active={tab === 'upload'} label="رفع فيديو" icon={<Upload size={19} />} onClick={() => setTab('upload')} />
        <NavButton active={tab === 'profile'} label="ملفي" icon={<CircleUserRound size={20} />} onClick={() => setTab('profile')} />
        <NavButton active={tab === 'account'} label="حسابي" icon={<CircleUserRound size={20} />} onClick={() => setTab('account')} />
      </nav>
    </main>
  );
}

function NavButton({ active, label, icon, onClick }: { active: boolean; label: string; icon: React.ReactNode; onClick: () => void }) {
  return <button type="button" className={`app-nav-button${active ? ' active' : ''}`} onClick={onClick} aria-current={active ? 'page' : undefined}>{icon}<span>{label}</span></button>;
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
