import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Check, ChevronLeft, Ear, Eye, MoonStar, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Category = { id: string; slug: string; label_ar: string; group_slug: string };
type ViewerType = 'adult' | 'child';
type MusicPreference = 'any' | 'with_music' | 'no_music' | 'sound_effects_only' | 'quiet_sounds';

const options = {
  ages: [
    { value: '3_5', label: '3–5 سنوات', hint: 'بدايات الاكتشاف' },
    { value: '6_8', label: '6–8 سنوات', hint: 'تعلم ولعب' },
    { value: '9_12', label: '9–12 سنة', hint: 'فضول ومهارات' },
    { value: '13_15', label: '13–15 سنة', hint: 'اهتمامات أوسع' },
    { value: '16_17', label: '16–17 سنة', hint: 'مرحلة المراهقة' },
    { value: '18_plus', label: '18 سنة أو أكثر', hint: 'ملف بالغ' },
  ],
  languages: [
    { value: 'ar', label: 'العربية' },
    { value: 'en', label: 'English' },
    { value: 'zh', label: '中文' },
    { value: 'tr', label: 'Türkçe' },
  ],
  music: [
    { value: 'any', label: 'كل الأصوات' },
    { value: 'with_music', label: 'موسيقى مسموحة' },
    { value: 'no_music', label: 'بدون موسيقى' },
    { value: 'sound_effects_only', label: 'مؤثرات فقط' },
    { value: 'quiet_sounds', label: 'أصوات هادئة' },
  ],
  sensory: [
    { value: 'reduce_flicker', label: 'تقليل الوميض' },
    { value: 'reduce_fast_transitions', label: 'تقليل الانتقالات السريعة' },
    { value: 'avoid_high_contrast', label: 'تفضيل ألوان أهدأ' },
    { value: 'reduce_loud_sounds', label: 'تقليل الأصوات المفاجئة أو المرتفعة' },
    { value: 'calm_interface', label: 'واجهة هادئة' },
  ],
};

const onboardingSchema = z.object({
  displayName: z.string().trim().min(1, 'اكتب الاسم أو الاسم المستعار.').max(80),
  viewerType: z.enum(['adult', 'child']),
  ageBand: z.string().min(1, 'اختار الفئة العمرية.'),
  languages: z.array(z.string()).min(1, 'اختار لغة واحدة على الأقل.'),
  musicPreference: z.enum(['any', 'with_music', 'no_music', 'sound_effects_only', 'quiet_sounds']),
});

type Props = { onCompleted: () => void; suggestedName?: string };

export function OnboardingPage({ onCompleted, suggestedName = '' }: Props) {
  const [displayName, setDisplayName] = useState(suggestedName);
  const [viewerType, setViewerType] = useState<ViewerType>('child');
  const [ageBand, setAgeBand] = useState('');
  const [languages, setLanguages] = useState<string[]>(['ar']);
  const [musicPreference, setMusicPreference] = useState<MusicPreference | ''>('');
  const [contentSource, setContentSource] = useState<'both' | 'human' | 'ai'>('both');
  const [goal, setGoal] = useState<'both' | 'learning' | 'entertainment'>('both');
  const [sensoryPreferences, setSensoryPreferences] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.from('content_categories').select('id,slug,label_ar,group_slug').eq('is_active', true).order('sort_order')
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) setError('تعذر تحميل التصنيفات حالياً. حاول تحديث الصفحة.');
        else setCategories((data ?? []) as Category[]);
      });
    return () => { active = false; };
  }, []);

  const validAges = viewerType === 'adult' ? options.ages.filter((age) => age.value === '18_plus') : options.ages.filter((age) => age.value !== '18_plus');

  function toggleValue(value: string, list: string[], setter: (next: string[]) => void) {
    setter(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const parsed = onboardingSchema.safeParse({ displayName, viewerType, ageBand, languages, musicPreference });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'راجع الاختيارات المطلوبة.'); return; }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    if (viewerType === 'child' && !guardianConsent) { setError('لازم ولي الأمر يؤكد إشرافه على ملف الطفل.'); return; }
    if (viewerType === 'adult' && ageBand !== '18_plus') { setError('اختار فئة 18 سنة أو أكثر للملف البالغ.'); return; }
    if (viewerType === 'child' && ageBand === '18_plus') { setError('اختار فئة عمرية من 3 إلى 17 سنة للملف الطفل.'); return; }
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError('انتهت الجلسة. سجّل الدخول من جديد.'); return; }

    setBusy(true);
    const accountKind = viewerType === 'child' ? 'parent' : 'adult';
    const { error: accountError } = await supabase.from('profiles')
      .update({ display_name: parsed.data.displayName, account_kind: accountKind })
      .eq('id', user.id);
    if (accountError) {
      setBusy(false);
      setError('تعذر حفظ بيانات الحساب. تأكد من تطبيق تحديث قاعدة البيانات ثم حاول مرة أخرى.');
      return;
    }

    const { data: viewer, error: viewerError } = await supabase.from('audience_profiles').insert({
      owner_id: user.id,
      profile_type: viewerType,
      display_name: parsed.data.displayName,
      age_band: parsed.data.ageBand,
      guardian_consent_at: viewerType === 'child' ? new Date().toISOString() : null,
    }).select('id').single();
    if (viewerError || !viewer) {
      setBusy(false);
      setError('تعذر إنشاء ملف المشاهدة. راجع الاختيارات وحاول مرة أخرى.');
      return;
    }

    const { error: preferenceError } = await supabase.from('audience_preferences').insert({
      audience_profile_id: viewer.id,
      languages,
      music_preference: parsed.data.musicPreference,
      content_source: contentSource,
      viewing_goal: goal,
      sensory_preferences: sensoryPreferences,
    });
    if (preferenceError) {
      await supabase.from('audience_profiles').delete().eq('id', viewer.id);
      setBusy(false);
      setError('تعذر حفظ تفضيلات المحتوى. حاول مرة أخرى.');
      return;
    }

    if (selectedCategories.length) {
      const rows = selectedCategories.map((categoryId) => ({ audience_profile_id: viewer.id, category_id: categoryId }));
      const { error: categoryError } = await supabase.from('audience_category_preferences').insert(rows);
      if (categoryError) {
        await supabase.from('audience_profiles').delete().eq('id', viewer.id);
        setBusy(false);
        setError('تعذر حفظ الفئات المختارة. حاول مرة أخرى.');
        return;
      }
    }
    setBusy(false);
    onCompleted();
  }

  return (
    <main className="onboarding-shell">
      <header className="onboarding-topbar">
        <a className="brand" href="#setup"><span className="brand-mark"><MoonStar size={25} /></span><span><strong>قمر</strong><small>Qamar</small></span></a>
        <span className="onboarding-progress">الخطوة 1 من 1 · تخصيص الملف</span>
      </header>
      <form className="onboarding-content" onSubmit={submit}>
        <div className="onboarding-heading">
          <span className="eyebrow"><Sparkles size={15} /> تجربة على مقاسك</span>
          <h1>خلّينا نختار المحتوى المناسب</h1>
          <p>الاختيارات الأساسية مطلوبة عشان نطابق الفيديوهات. التفضيلات الحسية اختيارية وتقدر تغيّرها لاحقاً.</p>
        </div>

        <section className="onboarding-section">
          <div className="section-title"><span className="section-step">١</span><div><h2>مين هيستخدم الملف؟</h2><p>اختر ملف بالغ، أو طفل تحت إشراف ولي الأمر.</p></div></div>
          <div className="choice-grid two-col">
            <button className={`choice-card ${viewerType === 'child' ? 'selected' : ''}`} type="button" onClick={() => { setViewerType('child'); setAgeBand(''); }}><span className="choice-emoji">🌙</span><strong>ملف طفل</strong><small>ينشئه أو يديره ولي الأمر</small>{viewerType === 'child' && <Check className="choice-check" size={17} />}</button>
            <button className={`choice-card ${viewerType === 'adult' ? 'selected' : ''}`} type="button" onClick={() => { setViewerType('adult'); setAgeBand('18_plus'); }}><span className="choice-emoji">✨</span><strong>ملفي الشخصي</strong><small>للبالغين 18 سنة أو أكثر</small>{viewerType === 'adult' && <Check className="choice-check" size={17} />}</button>
          </div>
          {viewerType === 'child' && <label className="consent-row"><input type="checkbox" checked={guardianConsent} onChange={(event) => setGuardianConsent(event.target.checked)} /><span>أنا ولي الأمر أو الوصي، وأوافق على إنشاء وإدارة ملف المشاهدة لهذا الطفل.</span></label>}
        </section>

        <section className="onboarding-section">
          <div className="section-title"><span className="section-step">٢</span><div><h2>الاسم والفئة العمرية <span className="required-tag">مطلوب</span></h2><p>نستخدم الفئة العمرية للمطابقة، من غير طلب تاريخ ميلاد كامل.</p></div></div>
          <label className="field-label" htmlFor="viewer-name">{viewerType === 'child' ? 'اسم الطفل أو اسم مستعار' : 'اسم العرض'}</label>
          <input id="viewer-name" className="onboarding-input" maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder={viewerType === 'child' ? 'مثلاً: قمر' : 'الاسم اللي تحب يظهر'} />
          <div className="choice-grid age-grid">
            {validAges.map((age) => <button key={age.value} className={`age-card ${ageBand === age.value ? 'selected' : ''}`} type="button" onClick={() => setAgeBand(age.value)}><strong>{age.label}</strong><small>{age.hint}</small></button>)}
          </div>
        </section>

        <section className="onboarding-section">
          <div className="section-title"><span className="section-step">٣</span><div><h2>اللغة والصوت <span className="required-tag">مطلوب</span></h2><p>اختيار اللغة والصوت يحدد ما يظهر في تجربة المشاهدة.</p></div></div>
          <div className="preference-block"><span className="field-label">اللغة المفضلة — اختار واحدة أو أكتر</span><div className="chip-row">{options.languages.map((language) => <button key={language.value} type="button" className={`select-chip ${languages.includes(language.value) ? 'selected' : ''}`} onClick={() => toggleValue(language.value, languages, setLanguages)}>{language.label}</button>)}</div></div>
          <div className="preference-block"><span className="field-label">الموسيقى والصوت — اختار سياسة واحدة</span><div className="choice-grid sound-grid">{options.music.map((option) => <button key={option.value} type="button" className={`sound-card ${musicPreference === option.value ? 'selected' : ''}`} onClick={() => setMusicPreference(option.value as MusicPreference)}>{option.label}{musicPreference === option.value && <Check size={15} />}</button>)}</div></div>
        </section>

        <section className="onboarding-section">
          <div className="section-title"><span className="section-step">٤</span><div><h2>الفئات والاهتمامات <span className="optional-tag">اختياري</span></h2><p>اختار أي موضوع يهمك؛ الاختيار هنا للتفضيل وليس لحجب محتوى آمن تلقائياً.</p></div></div>
          {categories.length ? <div className="chip-row">{categories.map((category) => <button key={category.id} type="button" className={`select-chip ${selectedCategories.includes(category.id) ? 'selected' : ''}`} onClick={() => toggleValue(category.id, selectedCategories, setSelectedCategories)}>{category.label_ar}</button>)}</div> : <p className="field-hint">التصنيفات هتظهر بعد تجهيز قائمة الفئات في قاعدة البيانات.</p>}
          <div className="preference-block"><span className="field-label">مصدر المحتوى</span><div className="chip-row">{([{ value: 'both', label: 'كلاهما' }, { value: 'human', label: 'محتوى بشري' }, { value: 'ai', label: 'محتوى مولّد بالذكاء الاصطناعي' }] as const).map((item) => <button type="button" key={item.value} className={`select-chip ${contentSource === item.value ? 'selected' : ''}`} onClick={() => setContentSource(item.value)}>{item.label}</button>)}</div></div>
          <div className="preference-block"><span className="field-label">هدف المشاهدة</span><div className="chip-row">{([{ value: 'both', label: 'تعلم وترفيه' }, { value: 'learning', label: 'التعلم' }, { value: 'entertainment', label: 'الترفيه' }] as const).map((item) => <button type="button" key={item.value} className={`select-chip ${goal === item.value ? 'selected' : ''}`} onClick={() => setGoal(item.value)}>{item.label}</button>)}</div></div>
        </section>

        <section className="onboarding-section sensory-section">
          <div className="section-title"><span className="section-step"><Eye size={17} /></span><div><h2>تفضيلات حسية <span className="optional-tag">اختياري</span></h2><p>اختيارات للمشاهدة المريحة، وليست تشخيصاً طبياً أو ضماناً للحماية.</p></div><Ear className="section-side-icon" size={21} /></div>
          <div className="sensory-list">{options.sensory.map((item) => <label key={item.value} className="sensory-row"><input type="checkbox" checked={sensoryPreferences.includes(item.value)} onChange={() => toggleValue(item.value, sensoryPreferences, setSensoryPreferences)} /><span>{item.label}</span></label>)}</div>
          <p className="medical-note">مش محتاجين نعرف تشخيصات زي التوحد أو الصداع النصفي. اختار تفضيلات العرض والصوت مباشرة، وتقدر تغيّرها أو تمسحها في أي وقت.</p>
        </section>

        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="onboarding-submit"><div className="privacy-note"><ShieldCheck size={17} /><span>هنستخدم الاختيارات لمطابقة المحتوى فقط، ومش هنستخدمها للإعلانات أو استنتاج حالة صحية.</span></div><button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ حفظ اختياراتك…' : 'حفظ ومتابعة'} <ChevronLeft size={18} /></button></div>
      </form>
    </main>
  );
}
