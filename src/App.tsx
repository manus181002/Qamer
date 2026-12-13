import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowRight, Check, ChevronDown, CircleUserRound, GraduationCap, Home, LockKeyhole, MoonStar, PlusSquare,
  Settings2, ShieldCheck, Upload, UsersRound,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { ParentAuth } from './components/ParentAuth';
import { OnboardingPage } from './components/OnboardingPage';
import { VideoUpload } from './components/VideoUpload';
import { VideoFeed } from './components/VideoFeed';
import { PhoneActivationPage } from './components/PhoneActivationPage';
import { AccountSettings } from './components/AccountSettings';
import { PersonalProfile } from './components/PersonalProfile';
import { EducationSection } from './components/EducationSection';
import { ParentDashboard } from './components/ParentDashboard';
import { TeacherDashboard } from './components/TeacherDashboard';
import { NotificationCenter } from './components/NotificationCenter';

type AudienceProfile = { id: string; display_name: string; profile_type: 'adult' | 'child'; age_band: string };
type AppTab = 'home' | 'following' | 'education' | 'upload' | 'profile' | 'account' | 'parent-dashboard' | 'teacher-dashboard';
type Mode = 'adult' | 'child';

const ACTIVE_PROFILE_KEY = 'qamar-active-profile';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [accountAccessChecked, setAccountAccessChecked] = useState(false);
  const [accountSuspended, setAccountSuspended] = useState(false);
  const [accountAccessError, setAccountAccessError] = useState(false);
  const [accountAccessRetry, setAccountAccessRetry] = useState(0);
  const [profiles, setProfiles] = useState<AudienceProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [accountName, setAccountName] = useState('');
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<AppTab>('home');
  const [addingChild, setAddingChild] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profilesRequest, setProfilesRequest] = useState(0);
  const [parentDashboardManageProfileId, setParentDashboardManageProfileId] = useState<string | null>(null);
  const [parentGateOpen, setParentGateOpen] = useState(false);
  const [parentGateTarget, setParentGateTarget] = useState<string | null>(null);
  const [parentGateMode, setParentGateMode] = useState<'pin' | 'password' | 'set-pin'>('pin');
  const [parentPin, setParentPin] = useState('');
  const [parentPinConfirm, setParentPinConfirm] = useState('');
  const [parentPassword, setParentPassword] = useState('');
  const [parentGateError, setParentGateError] = useState('');
  const [parentGateBusy, setParentGateBusy] = useState(false);
  const [teacherProfile, setTeacherProfile] = useState<{ is_verified: boolean } | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const tabHistoryRef = useRef<AppTab[]>(['home']);
  const skipTabHistoryRef = useRef(false);
  const exitArmedRef = useRef(false);
  const allowBrowserExitRef = useRef(false);
  const [exitHint, setExitHint] = useState('');

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const resolveTheme = () => {
      const saved = localStorage.getItem('qamar-theme');
      if (saved === 'light' || saved === 'dark') return saved;
      if (saved === 'system') return media.matches ? 'dark' : 'light';
      return 'dark';
    };
    document.documentElement.dataset.theme = resolveTheme();
    const onThemeChange = (event: Event) => { const value = (event as CustomEvent<'light' | 'dark'>).detail; document.documentElement.dataset.theme = value; };
    const onSystemThemeChange = () => { if (localStorage.getItem('qamar-theme') === 'system') document.documentElement.dataset.theme = media.matches ? 'dark' : 'light'; };
    window.addEventListener('qamar-theme-change', onThemeChange);
    media.addEventListener('change', onSystemThemeChange);
    return () => {
      window.removeEventListener('qamar-theme-change', onThemeChange);
      media.removeEventListener('change', onSystemThemeChange);
    };
  }, []);

  useEffect(() => {
    if (skipTabHistoryRef.current) { skipTabHistoryRef.current = false; return; }
    const stack = tabHistoryRef.current;
    if (stack[stack.length - 1] !== tab) { stack.push(tab); window.history.pushState({ qamarTab: tab }, '', window.location.href); }
  }, [tab]);

  useEffect(() => {
    const onBack = () => {
      if (allowBrowserExitRef.current) return;
      const stack = tabHistoryRef.current;
      if (stack.length > 1) {
        stack.pop();
        skipTabHistoryRef.current = true;
        setTab(stack[stack.length - 1]);
        return;
      }
      const now = Date.now();
      if (exitArmedRef.current && now - Number(sessionStorage.getItem('qamar-back-at') ?? 0) < 2200) {
        exitArmedRef.current = false;
        allowBrowserExitRef.current = true;
        window.history.go(-1);
        return;
      }
      exitArmedRef.current = true;
      sessionStorage.setItem('qamar-back-at', String(now));
      setExitHint('اضغط رجوع مرة ثانية للخروج من قمر');
      window.history.pushState({ qamarHome: true }, '', window.location.href);
      window.setTimeout(() => { exitArmedRef.current = false; setExitHint(''); }, 2200);
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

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
        setAccountSuspended(false);
        setAccountAccessError(false);
        setAccountAccessChecked(false);
        setProfiles([]);
        setActiveProfileId(null);
        setAddingChild(false);
        setProfileMenuOpen(false);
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
    if (!supabase || !session?.user.id) {
      setAccountSuspended(false);
      setAccountAccessError(false);
      setAccountAccessChecked(false);
      return;
    }
    const client = supabase;
    let active = true;
    setAccountAccessChecked(false);
    void (async () => {
      try {
        const { data, error } = await client.rpc('qamar_current_account_is_suspended');
        if (!active) return;
        if (error || typeof data !== 'boolean') {
          setAccountSuspended(false);
          setAccountAccessError(true);
        } else {
          setAccountSuspended(data);
          setAccountAccessError(false);
        }
      } catch {
        if (!active) return;
        setAccountSuspended(false);
        setAccountAccessError(true);
      }
      if (active) setAccountAccessChecked(true);
    })();
    return () => { active = false; };
  }, [session?.user.id, accountAccessRetry]);

  useEffect(() => {
    const onAccountSuspended = () => {
      setAccountAccessError(false);
      setAccountSuspended(true);
      setAccountAccessChecked(true);
    };
    window.addEventListener('qamar-account-suspended', onAccountSuspended);
    return () => window.removeEventListener('qamar-account-suspended', onAccountSuspended);
  }, []);

  const loadProfiles = useCallback(async (selectId?: string | null) => {
    if (!supabase || !session?.user.id) return false;
    const [accountResult, audienceResult] = await Promise.all([
      supabase.from('profiles').select('display_name').eq('id', session.user.id).maybeSingle(),
      supabase.from('audience_profiles')
        .select('id,display_name,profile_type,age_band')
        .eq('owner_id', session.user.id)
        .order('created_at'),
    ]);
    if (accountResult.error || audienceResult.error) {
      setLoadError('تعذر تحميل ملفات المشاهدة. تأكد من تطبيق تحديث قاعدة البيانات ثم أعد المحاولة.');
      return false;
    }
    const list = (audienceResult.data ?? []) as AudienceProfile[];
    setProfiles(list);
    setAccountName(accountResult.data?.display_name ?? session.user.user_metadata?.full_name ?? '');
    setLoadError('');
    setActiveProfileId((current) => {
      const preferred = selectId ?? current ?? readStoredProfileId(session.user.id);
      return list.find((profile) => profile.id === preferred)?.id ?? list[0]?.id ?? null;
    });
    return true;
  }, [session?.user.id, session?.user.user_metadata?.full_name]);

  useEffect(() => {
    if (!supabase || !session?.user.id) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void loadProfiles().finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loadProfiles, session?.user.id]);

  useEffect(() => {
    if (!supabase || !session?.user.id) return;
    void supabase.from('qamar_teacher_profiles').select('is_verified').eq('user_id', session.user.id).maybeSingle()
      .then(({ data }) => setTeacherProfile(data ? { is_verified: Boolean(data.is_verified) } : null));
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user.id || !activeProfileId) return;
    writeStoredProfileId(session.user.id, activeProfileId);
  }, [activeProfileId, session?.user.id]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [profileMenuOpen]);

  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) ?? profiles[0] ?? null;
  const mode: Mode = activeProfile?.profile_type === 'child' ? 'child' : 'adult';

  const applyProfileSelection = useCallback((next: AudienceProfile) => {
    setActiveProfileId(next.id);
    setProfileMenuOpen(false);
    if (next.profile_type === 'child' && (tab === 'profile' || tab === 'upload')) setTab('home');
    if (next.profile_type === 'adult' && tab === 'education') setTab('home');
  }, [tab]);

  function openParentGate(targetId: string | null) {
    setParentGateTarget(targetId);
    setParentGateMode('pin');
    setParentPin('');
    setParentPinConfirm('');
    setParentPassword('');
    setParentGateError('');
    setParentGateOpen(true);
  }

  const selectProfile = useCallback((id: string) => {
    const next = profiles.find((profile) => profile.id === id);
    if (!next) return;
    if (mode === 'child' && next.profile_type === 'adult') {
      openParentGate(id);
      return;
    }
    applyProfileSelection(next);
  }, [profiles, mode, applyProfileSelection]);

  function requestParentAccess() {
    openParentGate(profiles.find((profile) => profile.profile_type === 'adult')?.id ?? null);
  }

  async function completeParentAccess() {
    const target = profiles.find((profile) => profile.id === parentGateTarget)
      ?? profiles.find((profile) => profile.profile_type === 'adult');
    if (target) {
      setActiveProfileId(target.id);
      setProfileMenuOpen(false);
    }
    // Refresh profiles before switching screens because auth state updates asynchronously.
    await loadProfiles(target?.id ?? null);
    setTab('parent-dashboard');
    setParentGateOpen(false);
    setParentGateTarget(null);
    setParentGateMode('pin');
    setParentPin('');
    setParentPinConfirm('');
    setParentPassword('');
    setParentGateError('');
  }

  async function submitParentPin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !activeProfile) return;
    if (!/^[0-9]{4,6}$/.test(parentPin)) {
      setParentGateError('اكتب رمز ولي الأمر من 4 إلى 6 أرقام.');
      return;
    }
    setParentGateBusy(true);
    setParentGateError('');
    const { data, error } = await supabase.rpc('verify_qamar_parent_pin', {
      p_profile_id: activeProfile.id,
      p_pin: parentPin,
    });
    setParentGateBusy(false);
    if (error?.message.includes('account_suspended')) {
      setParentGateError('هذا الحساب موقوف مؤقتًا ولا يمكنه استخدام لوحة ولي الأمر. تواصل مع إدارة قمر.');
      window.dispatchEvent(new Event('qamar-account-suspended'));
      return;
    }
    if (error?.message.includes('parent_pin_locked')) {
      setParentGateError('تم إيقاف محاولات الرمز مؤقتًا بعد عدة محاولات غير صحيحة. انتظر 15 دقيقة ثم أعد المحاولة.');
      return;
    }
    if (error || !data) {
      setParentGateError('الرمز مش صح. جرّب تاني، أو اختار «أول مرة / نسيت الرمز».');
      return;
    }
    await completeParentAccess();
  }

  async function verifyParentPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !session?.user) return;
    if (parentPassword.trim().length < 6) {
      setParentGateError('اكتب كلمة مرور حساب ولي الأمر.');
      return;
    }
    setParentGateBusy(true);
    setParentGateError('');
    const credentials = session.user.email
      ? { email: session.user.email, password: parentPassword }
      : { phone: session.user.phone ?? '', password: parentPassword };
    const { error } = await supabase.auth.signInWithPassword(credentials);
    setParentGateBusy(false);
    if (error) {
      setParentGateError('كلمة المرور مش صح. جرّب تاني.');
      return;
    }
    // The account password is already a valid parent credential. Do not force
    // a new PIN and do not block access to the parent dashboard.
    await completeParentAccess();
  }

  async function saveParentPin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !activeProfile) return;
    if (!/^[0-9]{4,6}$/.test(parentPin)) {
      setParentGateError('اختار رمز من 4 إلى 6 أرقام.');
      return;
    }
    if (parentPin !== parentPinConfirm) {
      setParentGateError('الرمز وتأكيده مش متطابقين.');
      return;
    }
    setParentGateBusy(true);
    setParentGateError('');
    const { error } = await supabase.rpc('set_qamar_parent_pin', {
      p_profile_id: activeProfile.id,
      p_pin: parentPin,
    });
    setParentGateBusy(false);
    if (error) {
      if (error.message.includes('account_suspended')) {
        setParentGateError('هذا الحساب موقوف مؤقتًا ولا يمكنه تغيير رمز ولي الأمر. تواصل مع إدارة قمر.');
        window.dispatchEvent(new Event('qamar-account-suspended'));
        return;
      }
      setParentGateError('تعذر حفظ الرمز. حاول مرة أخرى.');
      return;
    }
    await completeParentAccess();
  }

  function openProfilesManager() {
    setProfileMenuOpen(false);
    setTab('account');
    setProfilesRequest((current) => current + 1);
  }

  function manageChildFromDashboard(profileId: string) {
    setParentDashboardManageProfileId(profileId);
    setTab('account');
  }

  function returnToParentDashboard() {
    setParentDashboardManageProfileId(null);
    setTab('parent-dashboard');
  }

  async function handleOnboardingCompleted(newProfileId?: string) {
    setAddingChild(false);
    await loadProfiles(newProfileId ?? null);
    setTab('home');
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
  if (loading) {
    return (
      <main className="loading-screen">
        <div className="brand-mark"><MoonStar size={26} /></div>
        <p>بنجهّز مساحتك الآمنة…</p>
      </main>
    );
  }
  if (!session) return <ParentAuth />;
  if (!accountAccessChecked) {
    return <main className="loading-screen"><div className="brand-mark"><MoonStar size={26} /></div><p>جارٍ التحقق من حالة الحساب…</p></main>;
  }
  if (accountAccessError) {
    return (
      <main className="loading-screen" dir="rtl">
        <section className="setup-card" role="alert">
          <div className="brand-mark"><ShieldCheck size={24} /></div>
          <h1>تعذر التحقق من حالة الحساب</h1>
          <p>لن نفتح الحساب قبل التأكد من أنه غير موقوف. تحقق من اتصالك ثم أعد المحاولة، أو سجّل الخروج.</p>
          <button className="primary-button" type="button" onClick={() => { setAccountAccessError(false); setAccountAccessChecked(false); setAccountAccessRetry((value) => value + 1); }}>إعادة المحاولة</button>
          <button className="secondary-auth-button" type="button" onClick={() => void supabase?.auth.signOut()}>تسجيل الخروج</button>
        </section>
      </main>
    );
  }
  if (accountSuspended) {
    return <main className="loading-screen" dir="rtl"><section className="setup-card"><div className="brand-mark"><LockKeyhole size={24} /></div><h1>الحساب موقوف</h1><p>تم تقييد الوصول إلى قمر. إذا كنت ترى أن هذا القرار غير صحيح، تواصل مع فريق الدعم. ينتهي الحظر المؤقت تلقائيًا عند حلول موعده؛ أما الحظر الدائم فيتطلب مراجعة فريق الإدارة.</p><button className="secondary-auth-button" type="button" onClick={() => void supabase?.auth.signOut()}>تسجيل الخروج</button></section></main>;
  }

  if (addingChild) {
    return (
      <OnboardingPage
        mode="add-child"
        suggestedName=""
        onCompleted={(newProfileId) => void handleOnboardingCompleted(newProfileId)}
        onCancel={() => { setAddingChild(false); setTab('account'); }}
      />
    );
  }

  if (!profiles.length) {
    if (loadError) {
      return (
        <main className="loading-screen">
          <div className="setup-card">
            <div className="brand-mark"><MoonStar size={26} /></div>
            <h1>مش قادرين نحمّل ملفاتك</h1>
            <p>{loadError}</p>
            <button className="primary-button" type="button" onClick={() => void loadProfiles()}>حاول مرة أخرى</button>
          </div>
        </main>
      );
    }
    return (
      <OnboardingPage
        suggestedName={accountName}
        onCompleted={(newProfileId) => void handleOnboardingCompleted(newProfileId)}
      />
    );
  }

  if (!activeProfile) return null;

  const isFeed = tab === 'home' || tab === 'following';
  const showTopbar = !isFeed && tab !== 'profile';

  return (
    <main className={`qapp${isFeed ? ' is-feed' : ''}`} dir="rtl" data-mode={mode}>
      {showTopbar && (
        <header className="qapp-topbar">
          <button className="qapp-brand" type="button" onClick={() => setTab('home')} aria-label="قمر - الرئيسية">
            <span className="qapp-brand-mark"><MoonStar size={21} strokeWidth={1.9} /></span>
            <span><strong>قمر</strong><small>QAMAR</small></span>
          </button>
          <div className="qapp-topbar-actions">
            <NotificationCenter userId={session.user.id} />
            {mode === 'child' ? (
              <button className="qparent-entry" type="button" onClick={requestParentAccess} aria-label="دخول ولي الأمر">
                <LockKeyhole size={16} />
                <span>ولي الأمر</span>
              </button>
            ) : (
              <ProfileSwitcher
                profiles={profiles}
                activeProfile={activeProfile}
                open={profileMenuOpen}
                menuRef={profileMenuRef}
                onToggle={() => setProfileMenuOpen((current) => !current)}
                onSelect={selectProfile}
                onManage={openProfilesManager}
              />
            )}
            <button className="qapp-icon-button" type="button" onClick={() => setTab('account')} aria-label="الحساب والإعدادات" title="الحساب والإعدادات"><Settings2 size={19} /></button>
          </div>
        </header>
      )}

      {loadError && profiles.length > 0 && <p className="form-error qapp-load-error" role="alert">{loadError}</p>}

      <div className={`qapp-page${isFeed ? '' : ' is-scroll'}${tab === 'profile' ? ' is-profile' : ''}`}>
        {isFeed && (
          <VideoFeed
            key={activeProfile.id}
            userId={session.user.id}
            profileId={activeProfile.id}
            profileName={activeProfile.display_name}
            mode={mode}
            followingOnly={tab === 'following'}
            onSwitchFeed={(following) => setTab(following ? 'following' : 'home')}
            onEditPreferences={mode === 'adult' ? () => setTab('account') : undefined}
            onNavigate={(nextTab) => setTab(nextTab)}
          />
        )}

        {tab === 'upload' && (
          <section className="app-subpage">
            <button className="qback-button" type="button" onClick={() => setTab(mode === 'child' ? 'account' : 'home')}>
              <ArrowRight size={16} /> رجوع
            </button>
            <div className="subpage-heading">
              <span className="eyebrow"><Upload size={15} /> {mode === 'child' ? 'مساحة ولي الأمر' : 'مشاركة آمنة'}</span>
              <h1>ارفع فيديو للمراجعة</h1>
              <p>كل فيديو يظل خاصاً ولا يظهر في الموجز قبل موافقة الأدمن.</p>
            </div>
            <VideoUpload userId={session.user.id} />
          </section>
        )}

        {tab === 'profile' && (
          <PersonalProfile
            userId={session.user.id}
            profileId={activeProfile.id}
            onNavigate={(nextTab) => setTab(nextTab)}
            onOpenVideo={openVideoFromProfile}
            onOpenSettings={() => mode === 'child' ? requestParentAccess() : setTab('account')}
            onOpenParentDashboard={() => mode === 'child' ? requestParentAccess() : setTab('parent-dashboard')}
            onOpenTeacherDashboard={teacherProfile ? () => setTab('teacher-dashboard') : undefined}
          />
        )}

        {tab === 'parent-dashboard' && <ParentDashboard onBack={() => setTab('profile')} onOpenVideo={(videoId, childProfileId) => { setActiveProfileId(childProfileId); openVideoFromProfile(videoId); }} onManageChildProfile={manageChildFromDashboard} />}
        {tab === 'teacher-dashboard' && <TeacherDashboard userId={session.user.id} onBack={() => setTab('profile')} />}

        {tab === 'education' && mode === 'child' && (
          <EducationSection profileId={activeProfile.id} profileName={activeProfile.display_name} />
        )}

        {tab === 'account' && (
          <AccountSettings
            userId={session.user.id}
            accountName={accountName}
            email={session.user.email}
            phone={session.user.phone}
            profile={activeProfile}
            profiles={profiles}
            activeProfileId={activeProfile.id}
            profilesRequest={profilesRequest}
            parentDashboardProfileId={parentDashboardManageProfileId ?? undefined}
            onReturnToParentDashboard={returnToParentDashboard}
            onSelectProfile={selectProfile}
            onRequestParentAccess={requestParentAccess}
            onAddChild={() => setAddingChild(true)}
            onUpload={() => setTab('upload')}
            onSaveName={saveAccountName}
            onProfileSaved={() => void loadProfiles(activeProfile.id)}
            onSignOut={() => { if (supabase) void supabase.auth.signOut(); }}
          />
        )}
      </div>

      <nav className="qapp-nav" aria-label="التنقل الرئيسي">
        <span className="qapp-nav-brand" aria-hidden="true"><MoonStar size={22} strokeWidth={1.9} /></span>
        <NavButton
          active={tab === 'home' || (mode === 'adult' && tab === 'following')}
          label="الرئيسية"
          icon={<Home size={23} />}
          onClick={() => setTab('home')}
        />
        {mode === 'child' ? (
          <>
            <NavButton active={tab === 'education'} label="تعليم" icon={<GraduationCap size={23} />} onClick={() => setTab('education')} />
            <NavButton active={tab === 'following'} label="المتابَعون" icon={<UsersRound size={23} />} onClick={() => setTab('following')} />
          </>
        ) : (
          <NavButton active={tab === 'upload'} label="رفع" icon={<PlusSquare size={23} />} onClick={() => setTab('upload')} />
        )}
        <NavButton active={tab === 'profile'} label="ملفي" icon={<CircleUserRound size={23} />} onClick={() => setTab('profile')} />
        <NavButton active={tab === 'account'} label="حسابي" icon={<Settings2 size={23} />} onClick={() => setTab('account')} />
      </nav>

      {exitHint && <div className="qapp-exit-hint" role="status">{exitHint}</div>}

      {parentGateOpen && (
        <div
          className="qparent-gate-backdrop"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget && !parentGateBusy) setParentGateOpen(false); }}
        >
          <form
            className="qparent-gate"
            role="dialog"
            aria-modal="true"
            aria-labelledby="qparent-gate-title"
            onSubmit={(event) => void (parentGateMode === 'pin' ? submitParentPin(event) : parentGateMode === 'password' ? verifyParentPassword(event) : saveParentPin(event))}
            dir="rtl"
          >
            <span className="qparent-gate-icon"><LockKeyhole size={26} /></span>
            <h2 id="qparent-gate-title">
              {parentGateMode === 'pin' ? 'دخول ولي الأمر' : parentGateMode === 'password' ? 'تأكيد حساب ولي الأمر' : 'أنشئ رمز ولي الأمر'}
            </h2>
            <p>
              {parentGateMode === 'pin'
                ? 'اكتب رمز ولي الأمر اللي أنشأته وقت إضافة ملف الطفل.'
                : parentGateMode === 'password'
                  ? 'اكتب كلمة مرور حسابك عشان تقدر تنشئ رمز ولي أمر جديد أو تغيّره.'
                  : 'اختار رمز من 4 إلى 6 أرقام تستخدمه بعد كده للخروج من وضع الطفل وتعديل إعداداته.'}
            </p>
            {parentGateMode === 'pin' && (
              <>
                <label htmlFor="qparent-gate-pin">رمز ولي الأمر</label>
                <input
                  id="qparent-gate-pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  autoFocus
                  value={parentPin}
                  onChange={(event) => setParentPin(event.target.value.replace(/[^0-9]/g, ''))}
                  disabled={parentGateBusy}
                  placeholder="••••"
                  dir="ltr"
                />
              </>
            )}
            {parentGateMode === 'password' && (
              <>
                <label htmlFor="qparent-gate-password">كلمة مرور الحساب</label>
                <input
                  id="qparent-gate-password"
                  type="password"
                  autoFocus
                  autoComplete="current-password"
                  value={parentPassword}
                  onChange={(event) => setParentPassword(event.target.value)}
                  disabled={parentGateBusy}
                />
              </>
            )}
            {parentGateMode === 'set-pin' && (
              <>
                <label htmlFor="qparent-gate-new-pin">رمز ولي الأمر الجديد</label>
                <div className="parent-pin-row">
                  <input
                    id="qparent-gate-new-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    autoFocus
                    value={parentPin}
                    onChange={(event) => setParentPin(event.target.value.replace(/[^0-9]/g, ''))}
                    disabled={parentGateBusy}
                    placeholder="4–6 أرقام"
                    dir="ltr"
                  />
                  <input
                    id="qparent-gate-confirm-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    value={parentPinConfirm}
                    onChange={(event) => setParentPinConfirm(event.target.value.replace(/[^0-9]/g, ''))}
                    disabled={parentGateBusy}
                    placeholder="تأكيد الرمز"
                    dir="ltr"
                    aria-label="تأكيد رمز ولي الأمر"
                  />
                </div>
              </>
            )}
            {parentGateError && <p className="form-error" role="alert">{parentGateError}</p>}
            <div className="qparent-gate-actions">
              <button type="submit" className="primary-button" disabled={parentGateBusy}>
                {parentGateBusy ? 'بنتحقق…' : parentGateMode === 'pin' ? 'دخول' : parentGateMode === 'password' ? 'تأكيد' : 'حفظ الرمز'}
              </button>
              <button type="button" className="secondary-auth-button" disabled={parentGateBusy} onClick={() => setParentGateOpen(false)}>إلغاء</button>
            </div>
            {parentGateMode === 'pin' ? (
              <button
                type="button"
                className="qparent-gate-link"
                onClick={() => { setParentGateMode('password'); setParentGateError(''); setParentPassword(''); }}
              >
                أول مرة أو نسيت الرمز؟
              </button>
            ) : (
              <button
                type="button"
                className="qparent-gate-link"
                onClick={() => { setParentGateMode('pin'); setParentGateError(''); setParentPin(''); setParentPinConfirm(''); }}
              >
                رجوع لإدخال الرمز
              </button>
            )}
            <button type="button" className="qparent-gate-link is-muted" onClick={() => { if (supabase) void supabase.auth.signOut(); }}>
              مش فاكر كلمة المرور؟ سجّل خروج
            </button>
          </form>
        </div>
      )}
    </main>
  );
}

function NavButton({ active, label, icon, onClick }: { active: boolean; label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={`qapp-nav-button${active ? ' active' : ''}`} onClick={onClick} aria-current={active ? 'page' : undefined}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function ProfileSwitcher({
  profiles, activeProfile, open, menuRef, onToggle, onSelect, onManage,
}: {
  profiles: AudienceProfile[];
  activeProfile: AudienceProfile;
  open: boolean;
  menuRef: React.MutableRefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onSelect: (id: string) => void;
  onManage: () => void;
}) {
  return (
    <div className="qprofile-switch" ref={menuRef}>
      <button
        className="qprofile-switch-button"
        type="button"
        onClick={onToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`ملف المشاهدة الحالي: ${activeProfile.display_name}`}
      >
        <span className="qprofile-switch-avatar">{initial(activeProfile.display_name)}</span>
        <span>{activeProfile.display_name}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="qprofile-switch-menu" role="menu">
          <h3>ملفات المشاهدة</h3>
          {profiles.map((profile) => (
            <button
              key={profile.id}
              type="button"
              role="menuitem"
              className={`qprofile-switch-item${profile.id === activeProfile.id ? ' is-active' : ''}`}
              onClick={() => onSelect(profile.id)}
            >
              <span className="qprofile-switch-avatar">{initial(profile.display_name)}</span>
              <span className="qprofile-switch-item-copy">
                <strong>{profile.display_name}</strong>
                <small>{profile.profile_type === 'child' ? 'طفل' : 'بالغ'} · {ageBandLabel(profile.age_band)}</small>
              </span>
              {profile.id === activeProfile.id && <Check size={15} />}
            </button>
          ))}
          <button type="button" className="qprofile-switch-manage" onClick={onManage}>
            <UsersRound size={13} /> إدارة الملفات
          </button>
        </div>
      )}
    </div>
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

function initial(name: string) {
  return name.trim().charAt(0) || 'ق';
}

function readStoredProfileId(userId: string): string | null {
  try {
    return localStorage.getItem(`${ACTIVE_PROFILE_KEY}:${userId}`);
  } catch {
    return null;
  }
}

function writeStoredProfileId(userId: string, profileId: string) {
  try {
    localStorage.setItem(`${ACTIVE_PROFILE_KEY}:${userId}`, profileId);
  } catch {
    // Storage can be unavailable in private modes; the app still works.
  }
}

function ageBandLabel(value: string) {
  const labels: Record<string, string> = {
    '3_5': '3–5 سنوات', '6_8': '6–8 سنوات', '9_12': '9–12 سنة',
    '13_15': '13–15 سنة', '16_17': '16–17 سنة', '18_plus': '18 سنة فأكثر',
  };
  return labels[value] ?? 'غير محدد';
}
