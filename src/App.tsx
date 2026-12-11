import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { MoonStar, ShieldCheck, Sparkles, Settings2, LogOut, LockKeyhole, CircleAlert } from 'lucide-react';
import { supabase } from './lib/supabase';
import { ParentAuth } from './components/ParentAuth';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [parentName, setParentName] = useState('');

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
      if (!nextSession) setParentName('');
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
    supabase.from('profiles').select('display_name').eq('id', session.user.id).maybeSingle()
      .then(({ data }) => {
        if (active) setParentName(data?.display_name ?? '');
      });
    return () => { active = false; };
  }, [session?.user.id]);

  if (!supabase) return <SetupRequired />;
  if (loading) return <main className="loading-screen"><div className="brand-mark"><MoonStar size={26} /></div><p>بنجهّز مساحتك الآمنة…</p></main>;
  if (!session) return <ParentAuth />;

  return (
    <main className="parent-shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="قمر - الرئيسية">
          <span className="brand-mark"><MoonStar size={25} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </a>
        <div className="account-actions">
          <span className="secure-label"><ShieldCheck size={16} /> حساب ولي الأمر</span>
          <button className="icon-button" onClick={() => { if (supabase) void supabase.auth.signOut(); }} aria-label="تسجيل الخروج" title="تسجيل الخروج"><LogOut size={18} /></button>
        </div>
      </header>
      <section className="welcome-panel" id="home">
        <div className="welcome-copy">
          <span className="eyebrow"><Sparkles size={15} /> مساحة عائلتكم</span>
          <h1>أهلاً بيك{parentName ? `، ${parentName}` : ''} في قمر</h1>
          <p>مكان هادئ وآمن لمشاهدة محتوى يناسب أطفالك، بإعدادات يختارها ولي الأمر.</p>
          <div className="phase-note"><LockKeyhole size={17} /><span>تأسيس الحساب الآمن اكتمل. إعداد ملفات الأطفال والتحكم الأبوي هو الخطوة التالية.</span></div>
        </div>
        <div className="moon-art" aria-hidden="true"><span className="moon-orbit orbit-one" /><span className="moon-orbit orbit-two" /><MoonStar size={86} strokeWidth={1.1} /></div>
      </section>
      <section className="next-step-card">
        <div className="card-icon"><Settings2 size={22} /></div>
        <div><span className="eyebrow">المرحلة الأولى</span><h2>حساب ولي الأمر</h2><p>تم تسجيل الدخول بهاتفك. هنضيف ملفات الأطفال وتفضيلات المحتوى في المرحلة التالية.</p></div>
        <span className="status-pill">الأساس جاهز</span>
      </section>
      <footer className="footer-note"><ShieldCheck size={16} /><span>بيانات الحساب محمية بسياسات قاعدة البيانات. لا يتم إنشاء حسابات إدارة من التسجيل العام.</span></footer>
    </main>
  );
}

function SetupRequired() {
  return (
    <main className="setup-screen">
      <div className="setup-card">
        <div className="brand-mark"><MoonStar size={26} /></div>
        <h1>قمر يبدأ من إعداد آمن</h1>
        <p>أضف رابط Supabase ومفتاح الواجهة العامة في متغيرات البيئة حتى نتمكن من تفعيل تسجيل ولي الأمر.</p>
        <code>VITE_SUPABASE_URL<br />VITE_SUPABASE_ANON_KEY</code>
        <div className="setup-warning"><CircleAlert size={17} /><span>لا تضع مفتاح Service Role في الواجهة الأمامية.</span></div>
      </div>
    </main>
  );
}
