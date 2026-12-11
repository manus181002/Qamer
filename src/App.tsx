import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Bookmark, CircleUserRound, Home, LogOut, MoonStar, Settings2, ShieldCheck,
  Upload, UsersRound,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { ParentAuth } from './components/ParentAuth';
import { OnboardingPage } from './components/OnboardingPage';
import { VideoUpload } from './components/VideoUpload';
import { VideoFeed } from './components/VideoFeed';
import { PhoneActivationPage } from './components/PhoneActivationPage';
import { AudienceSettings } from './components/AudienceSettings';
import { MyVideoLibrary } from './components/MyVideoLibrary';

type AudienceProfile = { id: string; display_name: string; profile_type: 'adult' | 'child'; age_band: string };
type AppTab = 'home' | 'following' | 'upload' | 'account';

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
    <main className="qamar-app-shell" dir="rtl">
      <header className="app-topbar">
        <button className="brand app-brand-button" type="button" onClick={() => setTab('home')} aria-label="قمر - الرئيسية">
          <span className="brand-mark"><MoonStar size={23} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </button>
        <div className="app-topbar-actions">
          <span className="secure-label"><ShieldCheck size={15} /> {audienceProfile.profile_type === 'child' ? 'بإشراف ولي الأمر' : 'ملف بالغ'}</span>
          <button className="icon-button app-settings-shortcut" type="button" onClick={() => setTab('account')} aria-label="الحساب والإعدادات" title="الحساب والإعدادات"><Settings2 size={18} /></button>
        </div>
      </header>
      {loadError && <p className="form-error app-load-error" role="alert">{loadError}</p>}
      <div className={`app-page${tab === 'home' || tab === 'following' ? ' app-page-feed' : ''}`}>
        {(tab === 'home' || tab === 'following') && <VideoFeed profileId={audienceProfile.id} followingOnly={tab === 'following'} onEditPreferences={() => setTab('account')} />}
        {tab === 'upload' && <section className="app-subpage"><div className="subpage-heading"><span className="eyebrow"><Upload size={15} /> مشاركة آمنة</span><h1>ارفع فيديو للمراجعة</h1><p>كل فيديو يظل خاصاً ولا يظهر في الموجز قبل موافقة الأدمن.</p></div><VideoUpload userId={session.user.id} /></section>}
        {tab === 'account' && <AccountPage
          userId={session.user.id}
          accountName={accountName}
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
        <NavButton active={tab === 'account'} label="حسابي" icon={<CircleUserRound size={20} />} onClick={() => setTab('account')} />
      </nav>
    </main>
  );
}

function NavButton({ active, label, icon, onClick }: { active: boolean; label: string; icon: React.ReactNode; onClick: () => void }) {
  return <button type="button" className={`app-nav-button${active ? ' active' : ''}`} onClick={onClick} aria-current={active ? 'page' : undefined}>{icon}<span>{label}</span></button>;
}

function AccountPage({
  userId,
  accountName,
  profile,
  onSaveName,
  onProfileSaved,
  onSignOut,
}: {
  userId: string;
  accountName: string;
  profile: AudienceProfile;
  onSaveName: (name: string) => Promise<{ error: string }>;
  onProfileSaved: () => void;
  onSignOut: () => void;
}) {
  const [name, setName] = useState(accountName);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setName(accountName), [accountName]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setError('');
    const result = await onSaveName(name);
    if (result.error) setError(result.error);
    else setNotice('تم حفظ اسم الحساب.');
    setBusy(false);
  }

  return (
    <section className="app-subpage account-page" aria-labelledby="account-page-title">
      <div className="subpage-heading"><span className="eyebrow"><CircleUserRound size={15} /> مساحة خاصة</span><h1 id="account-page-title">الحساب والإعدادات</h1><p>إدارة حساب وليّ الأمر وملف المشاهدة المرتبط به.</p></div>
      <section className="account-card">
        <div className="account-card-heading"><span className="account-card-icon"><Settings2 size={20} /></span><div><h2>حساب وليّ الأمر</h2><p>اسم الحساب خاص بك ولا يظهر في موجز المشاهدين.</p></div></div>
        <form className="account-name-form" onSubmit={(event) => void save(event)}>
          <label className="field-label" htmlFor="account-display-name">اسم العرض الخاص بالحساب</label>
          <input id="account-display-name" className="onboarding-input" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          {error && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="form-success" role="status">{notice}</p>}
          <button className="secondary-auth-button account-save-button" type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ الاسم'}</button>
        </form>
      </section>
      <section className="account-card">
        <div className="account-card-heading"><span className="account-card-icon"><ShieldCheck size={20} /></span><div><h2>ملف المشاهدة الحالي</h2><p>يُستخدم لتخصيص الفيديوهات المعتمدة لهذا الحساب فقط.</p></div></div>
        <dl className="profile-summary">
          <div><dt>الاسم داخل التطبيق</dt><dd>{profile.display_name}</dd></div>
          <div><dt>نوع الملف</dt><dd>{profile.profile_type === 'child' ? 'طفل تحت إشراف ولي الأمر' : 'بالغ'}</dd></div>
          <div><dt>الفئة العمرية</dt><dd>{ageBandLabel(profile.age_band)}</dd></div>
        </dl>
        <p className="account-private-note"><ShieldCheck size={16} /> هذه التفاصيل خاصة بحسابك ولا تُعرض للمتابعين أو أصحاب الفيديوهات.</p>
      </section>
      <AudienceSettings profile={profile} onSaved={onProfileSaved} />
      <MyVideoLibrary userId={userId} />
      <section className="account-card vip-coming-soon">
        <div className="account-card-heading"><span className="account-card-icon"><Bookmark size={20} /></span><div><h2>عضوية VIP</h2><p>الاشتراك والشراء داخل التطبيق غير مفعّلين حالياً.</p></div></div>
        <p>سيظل هذا الخيار مغلقاً إلى أن نجهز الشروط ووسيلة الدفع وسياسات حماية الأطفال. لا توجد عملية شراء أو تحصيل أموال في هذه النسخة.</p>
        <button className="secondary-auth-button" type="button" disabled>قريباً — غير متاح للشراء</button>
      </section>
      <section className="account-card app-data-card">
        <div className="account-card-heading"><span className="account-card-icon"><Bookmark size={20} /></span><div><h2>بيانات قمر والخصوصية</h2><p>نبذة عن طريقة استخدام بيانات التطبيق.</p></div></div>
        <ul><li>الموجز يعرض الفيديوهات التي اعتمدها الأدمن فقط.</li><li>اختيارات العمر واللغة تُستخدم لمطابقة المحتوى ولا تُنشر للآخرين.</li><li>لا نطلب تشخيصات طبية حساسة.</li><li>الفيديوهات المرفوعة تظل قيد المراجعة ولا يمكن للمشاهد تنزيلها من التطبيق.</li></ul>
      </section>
      <button className="signout-button" type="button" onClick={onSignOut}><LogOut size={17} /> تسجيل الخروج</button>
    </section>
  );
}

function ageBandLabel(value: string) {
  const labels: Record<string, string> = { '3_5': '3–5 سنوات', '6_8': '6–8 سنوات', '9_12': '9–12 سنة', '13_15': '13–15 سنة', '16_17': '16–17 سنة', '18_plus': '18 سنة فأكثر' };
  return labels[value] ?? 'غير محدد';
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
