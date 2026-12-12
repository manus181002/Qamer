import { useEffect, useRef, useState } from 'react';
import {
  Bell, Bookmark, Check, ChevronLeft, CircleUserRound, Crown, Film, LogOut,
  ShieldCheck, SlidersHorizontal, Upload, UserPlus, UserRound, UsersRound,
} from 'lucide-react';
import { AudienceSettings } from './AudienceSettings';
import { MyVideoLibrary } from './MyVideoLibrary';
import { CreatorPublicSettings } from './CreatorPublicSettings';

type AudienceProfile = { id: string; display_name: string; profile_type: 'adult' | 'child'; age_band: string };
type AccountSection = 'menu' | 'details' | 'creator' | 'audience' | 'profiles' | 'videos' | 'notifications' | 'privacy' | 'vip';
type NoticePreferences = { videoUpdates: boolean; productUpdates: boolean };

type Props = {
  userId: string;
  accountName: string;
  email: string | undefined;
  phone: string | undefined;
  profile: AudienceProfile;
  profiles: AudienceProfile[];
  activeProfileId: string;
  profilesRequest: number;
  onSelectProfile: (id: string) => void;
  onAddChild: () => void;
  onUpload: () => void;
  onSaveName: (name: string) => Promise<{ error: string }>;
  onProfileSaved: () => void;
  onSignOut: () => void;
};

export function AccountSettings({
  userId, accountName, email, phone, profile, profiles, activeProfileId, profilesRequest,
  onSelectProfile, onAddChild, onUpload, onSaveName, onProfileSaved, onSignOut,
}: Props) {
  const [section, setSection] = useState<AccountSection>('menu');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [name, setName] = useState(accountName);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [notifications, setNotifications] = useState<NoticePreferences>(() => readNoticePreferences(userId));
  const handledProfilesRequest = useRef(profilesRequest);
  useEffect(() => {
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [section]);
  useEffect(() => setName(accountName), [accountName]);
  useEffect(() => setNotifications(readNoticePreferences(userId)), [userId]);
  useEffect(() => {
    if (profilesRequest !== handledProfilesRequest.current) {
      handledProfilesRequest.current = profilesRequest;
      setSection('profiles');
    }
  }, [profilesRequest]);

  function updateNotifications(next: NoticePreferences) {
    setNotifications(next);
    try {
      localStorage.setItem(`qamar-notifications:${userId}`, JSON.stringify(next));
    } catch {
      setError('تعذر حفظ تفضيلات التنبيهات على هذا الجهاز.');
    }
  }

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

  const sectionTitles: Record<AccountSection, string> = {
    menu: 'حسابي', details: 'بيانات الحساب', creator: 'ملفي العام', audience: 'ملف المشاهدة',
    profiles: 'ملفات المشاهدة', videos: 'فيديوهاتي', notifications: 'التنبيهات',
    privacy: 'الخصوصية والأمان', vip: 'عضوية VIP',
  };

  return (
    <section className="app-subpage account-page" aria-labelledby="account-page-title">
      {section === 'menu' ? (
        <>
          <div className="subpage-heading account-home-heading">
            <span className="eyebrow"><CircleUserRound size={15} /> مساحة خاصة</span>
            <h1 id="account-page-title" ref={headingRef} tabIndex={-1}>حسابي</h1>
            <p>كل إعداداتك في مكان واحد. اختر قسماً لفتحه وتعديله.</p>
          </div>
          <section className="account-identity-card">
            <span className="account-avatar"><CircleUserRound size={27} /></span>
            <span className="account-identity-copy">
              <strong>{accountName || 'حساب قمر'}</strong>
              <small>
                {profile.profile_type === 'child' ? 'ملف طفل بإشراف ولي الأمر' : 'ملف مشاهدة بالغ'}
                {' · '}{profile.display_name} · {ageBandLabel(profile.age_band)}
              </small>
            </span>
            <ShieldCheck size={19} className="account-identity-shield" aria-label="ملف خاص وآمن" />
          </section>
          <div className="account-menu-group" aria-label="إعدادات الحساب">
            <h2>إعدادات الحساب</h2>
            <AccountMenuItem
              icon={<UsersRound size={19} />}
              title="ملفات المشاهدة"
              detail={`${profiles.length === 1 ? 'ملف واحد' : `${profiles.length} ملفات`} · التبديل وإضافة طفل`}
              onClick={() => setSection('profiles')}
            />
            <AccountMenuItem icon={<UserRound size={19} />} title="بيانات الحساب" detail="اسم الحساب ومعلومات الدخول" onClick={() => setSection('details')} />
            <AccountMenuItem icon={<CircleUserRound size={19} />} title="الاسم والصورة العامة" detail="ما يظهر بجانب الفيديوهات المعتمدة" onClick={() => setSection('creator')} />
            <AccountMenuItem icon={<SlidersHorizontal size={19} />} title="ملف المشاهدة والفئات" detail={`${profile.display_name} · ${ageBandLabel(profile.age_band)}`} onClick={() => setSection('audience')} />
            {profile.profile_type === 'child' && (
              <AccountMenuItem icon={<Upload size={19} />} title="رفع فيديو (لولي الأمر)" detail="أضف فيديو لملف الطفل للمراجعة" onClick={onUpload} />
            )}
            <AccountMenuItem icon={<Film size={19} />} title="فيديوهاتي" detail="الفيديوهات المنشورة وطلبات المراجعة" onClick={() => setSection('videos')} />
          </div>
          <div className="account-menu-group" aria-label="الإشعارات والخصوصية">
            <h2>التفضيلات والخصوصية</h2>
            <AccountMenuItem icon={<Bell size={19} />} title="التنبيهات" detail="تفضيلات التنبيه على هذا الجهاز" onClick={() => setSection('notifications')} />
            <AccountMenuItem icon={<Bookmark size={19} />} title="الخصوصية والأمان" detail="كيف يحمي قمر بياناتك" onClick={() => setSection('privacy')} />
            <AccountMenuItem icon={<Crown size={19} />} title="عضوية VIP" detail="الشراء غير متاح حالياً" onClick={() => setSection('vip')} />
          </div>
          <button className="signout-button" type="button" onClick={onSignOut}><LogOut size={17} /> تسجيل الخروج</button>
        </>
      ) : (
        <>
          <div className="account-section-topbar">
            <button className="account-back-button" type="button" onClick={() => { setSection('menu'); setError(''); setNotice(''); }} aria-label="العودة لقائمة الحساب"><ChevronLeft size={19} /> حسابي</button>
            <span className="account-section-caption">{sectionTitles[section]}</span>
          </div>
          <div className="subpage-heading account-section-heading">
            <span className="eyebrow"><CircleUserRound size={15} /> إعدادات قمر</span>
            <h1 id="account-page-title" ref={headingRef} tabIndex={-1}>{sectionTitles[section]}</h1>
          </div>

          {section === 'profiles' && (
            <>
              <section className="account-card">
                <div className="account-card-heading">
                  <span className="account-card-icon"><UsersRound size={20} /></span>
                  <div><h2>ملفات المشاهدة</h2><p>لكل ملف عمره وتفضيلاته وحد مشاهدة خاص. الملف النشط هو اللي بيتعرض دلوقتي.</p></div>
                </div>
                <div className="qprofiles-list">
                  {profiles.map((item) => (
                    <div className={`qprofile-row${item.id === activeProfileId ? ' is-active' : ''}`} key={item.id}>
                      <span className="qprofile-row-avatar">{item.display_name.trim().charAt(0) || 'ق'}</span>
                      <span className="qprofile-row-copy">
                        <strong>{item.display_name}</strong>
                        <small>{item.profile_type === 'child' ? 'طفل بإشراف ولي الأمر' : 'بالغ'} · {ageBandLabel(item.age_band)}</small>
                      </span>
                      {item.id === activeProfileId ? (
                        <span className="qprofile-row-active"><Check size={12} /> نشط</span>
                      ) : (
                        <button className="qprofile-row-action" type="button" onClick={() => onSelectProfile(item.id)}>تبديل</button>
                      )}
                      <button
                        className="qprofile-row-action primary"
                        type="button"
                        onClick={() => { onSelectProfile(item.id); setSection('audience'); }}
                      >
                        تعديل
                      </button>
                    </div>
                  ))}
                </div>
                <button className="qprofile-add-button" type="button" onClick={onAddChild}>
                  <UserPlus size={16} /> إضافة ملف طفل جديد
                </button>
                <p className="account-private-note"><ShieldCheck size={16} /> ملفات الأطفال تُدار من حساب ولي الأمر فقط، ومحتواها بيتصفّى حسب العمر والتفضيلات.</p>
              </section>

              {profile.profile_type === 'child' && (
                <section className="account-card">
                  <div className="account-card-heading">
                    <span className="account-card-icon"><Film size={20} /></span>
                    <div><h2>رفع فيديو لولي الأمر</h2><p>أضف فيديو لملف الطفل من مساحة ولي الأمر. الفيديو يظل خاصاً لحين مراجعة الأدمن.</p></div>
                  </div>
                  <button className="secondary-auth-button account-save-button" type="button" onClick={onUpload}>
                    <Film size={16} /> فتح صفحة الرفع
                  </button>
                </section>
              )}
            </>
          )}

          {section === 'details' && (
            <>
              <section className="account-card">
                <div className="account-card-heading"><span className="account-card-icon"><UserRound size={20} /></span><div><h2>اسم الحساب</h2><p>اسم خاص بك ولا يظهر في موجز المشاهدين.</p></div></div>
                <form className="account-name-form" onSubmit={(event) => void save(event)}>
                  <label className="field-label" htmlFor="account-display-name">اسم العرض</label>
                  <input id="account-display-name" className="onboarding-input" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
                  {error && <p className="form-error" role="alert">{error}</p>}
                  {notice && <p className="form-success" role="status">{notice}</p>}
                  <button className="secondary-auth-button account-save-button" type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ الاسم'}</button>
                </form>
              </section>
              <section className="account-card account-login-details">
                <div className="account-card-heading"><span className="account-card-icon"><ShieldCheck size={20} /></span><div><h2>طريقة تسجيل الدخول</h2><p>هذه المعلومات خاصة بحسابك.</p></div></div>
                <dl className="account-detail-list">
                  {email && <div><dt>بريد Google</dt><dd dir="ltr">{email}</dd></div>}
                  {phone && <div><dt>رقم الهاتف</dt><dd dir="ltr">{phone}</dd></div>}
                  {!email && !phone && <div><dt>الحساب</dt><dd>بيانات الدخول محفوظة لدى مزود المصادقة.</dd></div>}
                </dl>
                <p className="account-private-note"><ShieldCheck size={16} /> لا نعرض بيانات الدخول أو تفاصيل ملف المشاهدة للآخرين.</p>
              </section>
            </>
          )}

          {section === 'creator' && <CreatorPublicSettings userId={userId} />}

          {section === 'audience' && (
            <>
              <section className="account-card account-current-profile">
                <div className="account-card-heading"><span className="account-card-icon"><ShieldCheck size={20} /></span><div><h2>الملف الحالي</h2><p>مطابقة الفيديوهات المعتمدة تتم وفق هذه الاختيارات.</p></div></div>
                <dl className="profile-summary">
                  <div><dt>الاسم داخل التطبيق</dt><dd>{profile.display_name}</dd></div>
                  <div><dt>نوع الملف</dt><dd>{profile.profile_type === 'child' ? 'طفل تحت إشراف ولي الأمر' : 'بالغ'}</dd></div>
                  <div><dt>الفئة العمرية</dt><dd>{ageBandLabel(profile.age_band)}</dd></div>
                </dl>
                <p className="account-private-note"><ShieldCheck size={16} /> لا نطلب تاريخ ميلاد كامل أو تشخيصات صحية.</p>
              </section>
              <AudienceSettings profile={profile} onSaved={onProfileSaved} />
            </>
          )}

          {section === 'videos' && <MyVideoLibrary userId={userId} />}

          {section === 'notifications' && (
            <section className="account-card notification-settings">
              <div className="account-card-heading"><span className="account-card-icon"><Bell size={20} /></span><div><h2>تفضيلات التنبيه</h2><p>اختيارات محلية فقط؛ لا ترسل تنبيهات حالياً.</p></div></div>
              <label className="notification-option"><span><strong>تحديثات فيديوهاتي</strong><small>حفظ تفضيل محلي فقط؛ تنبيهات الحالة غير مفعّلة.</small></span><input type="checkbox" checked={notifications.videoUpdates} onChange={(event) => updateNotifications({ ...notifications, videoUpdates: event.target.checked })} /></label>
              <label className="notification-option"><span><strong>أخبار وميزات قمر</strong><small>حفظ تفضيل محلي فقط؛ لا يُرسل إشعار عند إضافة ميزة.</small></span><input type="checkbox" checked={notifications.productUpdates} onChange={(event) => updateNotifications({ ...notifications, productUpdates: event.target.checked })} /></label>
              {error && <p className="form-error" role="alert">{error}</p>}
              <p className="account-private-note"><ShieldCheck size={16} /> تُحفظ هذه التفضيلات على هذا الجهاز فقط. إرسال إشعارات فعلية أو إشعارات Push غير مفعّل بعد.</p>
            </section>
          )}

          {section === 'privacy' && (
            <section className="account-card app-data-card">
              <div className="account-card-heading"><span className="account-card-icon"><ShieldCheck size={20} /></span><div><h2>بيانات قمر والخصوصية</h2><p>ملخص لكيفية استخدام بيانات التطبيق.</p></div></div>
              <ul><li>الموجز يعرض الفيديوهات التي اعتمدها الأدمن فقط.</li><li>اختيارات العمر واللغة تُستخدم لمطابقة المحتوى ولا تُنشر للآخرين.</li><li>لا نطلب تشخيصات طبية حساسة.</li><li>الفيديوهات المرفوعة تظل قيد المراجعة ولا يمكن للمشاهد تنزيلها من التطبيق.</li><li>حد المشاهدة اليومي يُحسب من الخادم ولا يمكن تجاوزه بإعادة تحميل الصفحة.</li></ul>
              <p className="account-private-note"><ShieldCheck size={16} /> بيانات الطفل وملف المشاهدة خاصة بحساب ولي الأمر.</p>
            </section>
          )}

          {section === 'vip' && (
            <section className="account-card vip-coming-soon">
              <div className="account-card-heading"><span className="account-card-icon"><Crown size={20} /></span><div><h2>عضوية VIP</h2><p>الاشتراك والشراء داخل التطبيق غير مفعّلين حالياً.</p></div></div>
              <p>سيظل هذا الخيار مغلقاً إلى أن نجهز الشروط ووسيلة الدفع وسياسات حماية الأطفال. لا توجد عملية شراء أو تحصيل أموال في هذه النسخة.</p>
              <button className="secondary-auth-button" type="button" disabled>قريباً — غير متاح للشراء</button>
            </section>
          )}
        </>
      )}
    </section>
  );
}

function AccountMenuItem({ icon, title, detail, onClick }: { icon: React.ReactNode; title: string; detail: string; onClick: () => void }) {
  return (
    <button className="account-menu-item" type="button" onClick={onClick}>
      <span className="account-menu-icon">{icon}</span>
      <span className="account-menu-copy"><strong>{title}</strong><small>{detail}</small></span>
      <ChevronLeft size={17} className="account-menu-chevron" />
    </button>
  );
}

function readNoticePreferences(userId: string): NoticePreferences {
  try {
    const saved = localStorage.getItem(`qamar-notifications:${userId}`);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<NoticePreferences>;
      return { videoUpdates: parsed.videoUpdates !== false, productUpdates: parsed.productUpdates === true };
    }
  } catch {
    // Use sensible defaults if storage is unavailable or malformed.
  }
  return { videoUpdates: true, productUpdates: false };
}

function ageBandLabel(value: string) {
  const labels: Record<string, string> = { '3_5': '3–5 سنوات', '6_8': '6–8 سنوات', '9_12': '9–12 سنة', '13_15': '13–15 سنة', '16_17': '16–17 سنة', '18_plus': '18 سنة فأكثر' };
  return labels[value] ?? 'غير محدد';
}
