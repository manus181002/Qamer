import { useEffect, useState } from 'react';
import { z } from 'zod';
import { ArrowRight, Check, ChevronLeft, Ear, Eye, MoonStar, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Category = { id: string; slug: string; label_ar: string; group_slug: string };
type ChoiceOption = { id: string; label: string };
type ChoiceGroup = { id: string; label_ar: string; input_type: 'single' | 'multiple'; is_required: boolean; options: ChoiceOption[]; sort_order: number };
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

type Props = {
  onCompleted: (newProfileId?: string) => void;
  suggestedName?: string;
  mode?: 'setup' | 'add-child';
  onCancel?: () => void;
};

export function OnboardingPage({ onCompleted, suggestedName = '', mode = 'setup', onCancel }: Props) {
  const isAddChild = mode === 'add-child';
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
  const [choiceGroups, setChoiceGroups] = useState<ChoiceGroup[]>([]);
  const [choiceSelections, setChoiceSelections] = useState<Record<string, string[]>>({});
  const [configurationLoading, setConfigurationLoading] = useState(true);
  const [configurationError, setConfigurationError] = useState('');
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [parentPin, setParentPin] = useState('');
  const [parentPinConfirm, setParentPinConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) { setConfigurationLoading(false); return; }
    let active = true;
    Promise.all([
      supabase.from('content_categories').select('id,slug,label_ar,group_slug').eq('is_active', true).order('sort_order'),
      supabase.from('onboarding_choice_groups').select('id,label_ar,input_type,is_required,options,sort_order').eq('is_active', true).order('sort_order'),
    ]).then(([categoryResult, choiceResult]) => {
      if (!active) return;
      if (categoryResult.error) setConfigurationError('تعذر تحميل إعدادات الاختيارات. حاول تحديث الصفحة.');
      else setCategories((categoryResult.data ?? []) as Category[]);
      if (choiceResult.error) setConfigurationError('تعذر تحميل أنواع الاختيارات الحالية. حاول تحديث الصفحة.');
      else setChoiceGroups((choiceResult.data ?? []) as ChoiceGroup[]);
      setConfigurationLoading(false);
    });
    return () => { active = false; };
  }, []);

  const validAges = viewerType === 'adult' ? options.ages.filter((age) => age.value === '18_plus') : options.ages.filter((age) => age.value !== '18_plus');

  function toggleValue(value: string, list: string[], setter: (next: string[]) => void) {
    setter(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  }

  function toggleCustomChoice(group: ChoiceGroup, optionId: string) {
    setChoiceSelections((current) => {
      const selected = current[group.id] ?? [];
      const next = group.input_type === 'single'
        ? (selected.includes(optionId) ? [] : [optionId])
        : (selected.includes(optionId) ? selected.filter((item) => item !== optionId) : [...selected, optionId]);
      return { ...current, [group.id]: next };
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (configurationLoading) { setError('جارٍ تحميل اختيارات الإعداد؛ انتظر لحظة ثم حاول مرة أخرى.'); return; }
    if (configurationError) { setError(configurationError); return; }
    const parsed = onboardingSchema.safeParse({ displayName, viewerType, ageBand, languages, musicPreference });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'راجع الاختيارات المطلوبة.'); return; }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    const missingChoice = choiceGroups.find((group) => group.is_required && !(choiceSelections[group.id]?.length));
    if (missingChoice) { setError(`اختار قيمة في «${missingChoice.label_ar}» لأنه اختيار إجباري.`); return; }
    if (viewerType === 'child' && !guardianConsent) { setError('لازم ولي الأمر يؤكد إشرافه على ملف الطفل.'); return; }
    if (viewerType === 'child' && !/^[0-9]{4,6}$/.test(parentPin)) { setError('اختار رمز ولي أمر من 4 إلى 6 أرقام.'); return; }
    if (viewerType === 'child' && parentPin !== parentPinConfirm) { setError('رمز ولي الأمر وتأكيده مش متطابقين.'); return; }
    if (viewerType === 'adult' && ageBand !== '18_plus') { setError('اختار فئة 18 سنة أو أكثر للملف البالغ.'); return; }
    if (viewerType === 'child' && ageBand === '18_plus') { setError('اختار فئة عمرية من 3 إلى 17 سنة للملف الطفل.'); return; }
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError('انتهت الجلسة. سجّل الدخول من جديد.'); return; }

    setBusy(true);
    if (!isAddChild) {
      const accountKind = viewerType === 'child' ? 'parent' : 'adult';
      const { data: accountProfile, error: accountError } = await supabase.from('profiles')
        .update({ display_name: parsed.data.displayName, account_kind: accountKind })
        .eq('id', user.id).select('id').maybeSingle();
      if (accountError || !accountProfile) {
        setBusy(false);
        console.error('Qamar profile setup failed', accountError?.code, accountError?.message);
        setError('تعذر تجهيز بيانات الحساب. سجّل الخروج ثم الدخول مرة أخرى، وإذا استمرت المشكلة تواصل مع الأدمن.');
        return;
      }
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
      console.error('Qamar audience profile insert failed', viewerError?.code, viewerError?.message);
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
    const { error: choicesError } = await supabase.rpc('save_audience_choice_answers', {
      p_audience_profile_id: viewer.id,
      p_answers: choiceSelections,
    });
    if (choicesError) {
      await supabase.from('audience_profiles').delete().eq('id', viewer.id);
      setBusy(false);
      console.error('Qamar custom choice save failed', choicesError.code, choicesError.message);
      setError('تعذر حفظ الاختيارات الإضافية. راجع الاختيارات وحاول مرة أخرى.');
      return;
    }
    if (viewerType === 'child') {
      const { error: pinError } = await supabase.rpc('set_qamar_parent_pin', {
        p_profile_id: viewer.id,
        p_pin: parentPin,
      });
      if (pinError) {
        await supabase.from('audience_profiles').delete().eq('id', viewer.id);
        setBusy(false);
        setError('تعذر حفظ رمز ولي الأمر. حاول مرة أخرى.');
        return;
      }
    }
    setBusy(false);
    onCompleted(viewer.id);
  }

  return (
    <main className="onboarding-shell">
      <header className="onboarding-topbar">
        {isAddChild ? (
          <button className="text-button auth-back onboarding-back" type="button" onClick={onCancel}>
            <ArrowRight size={15} /> رجوع للحساب
          </button>
        ) : (
          <a className="brand" href="#setup"><span className="brand-mark"><MoonStar size={25} /></span><span><strong>قمر</strong><small>Qamar</small></span></a>
        )}
        <span className="onboarding-progress">{isAddChild ? 'إضافة ملف طفل' : 'الخطوة 1 من 1 · تخصيص الملف'}</span>
      </header>
      <form className="onboarding-content" onSubmit={submit}>
        <div className="onboarding-heading">
          <span className="eyebrow"><Sparkles size={15} /> {isAddChild ? 'ملف جديد تحت إشرافك' : 'تجربة على مقاسك'}</span>
          <h1>{isAddChild ? 'خلّينا نجهّز ملف طفل جديد' : 'خلّينا نختار المحتوى المناسب'}</h1>
          <p>الاختيارات الأساسية مطلوبة عشان نطابق الفيديوهات. التفضيلات الحسية اختيارية وتقدر تغيّرها لاحقاً.</p>
        </div>

        <section className="onboarding-section">
          <div className="section-title"><span className="section-step">١</span><div><h2>{isAddChild ? 'ملف طفل بإشراف ولي الأمر' : 'مين هيستخدم الملف؟'}</h2><p>{isAddChild ? 'هيتضاف الملف لحسابك، وتقدر تخصص محتواه وتحدد وقت المشاهدة بعد ما نخلص.' : 'اختر ملف بالغ، أو طفل تحت إشراف ولي الأمر.'}</p></div></div>
          {!isAddChild && (
            <div className="choice-grid two-col">
              <button className={`choice-card ${viewerType === 'child' ? 'selected' : ''}`} type="button" onClick={() => { setViewerType('child'); setAgeBand(''); }}><span className="choice-emoji">🌙</span><strong>ملف طفل</strong><small>ينشئه أو يديره ولي الأمر</small>{viewerType === 'child' && <Check className="choice-check" size={17} />}</button>
              <button className={`choice-card ${viewerType === 'adult' ? 'selected' : ''}`} type="button" onClick={() => { setViewerType('adult'); setAgeBand('18_plus'); }}><span className="choice-emoji">✨</span><strong>ملفي الشخصي</strong><small>للبالغين 18 سنة أو أكثر</small>{viewerType === 'adult' && <Check className="choice-check" size={17} />}</button>
            </div>
          )}
          {viewerType === 'child' && <label className="consent-row"><input type="checkbox" checked={guardianConsent} onChange={(event) => setGuardianConsent(event.target.checked)} /><span>أنا ولي الأمر أو الوصي، وأوافق على إنشاء وإدارة ملف المشاهدة لهذا الطفل.</span></label>}
          {viewerType === 'child' && (
            <div className="parent-pin-setup">
              <label className="field-label" htmlFor="parent-pin">رمز ولي الأمر <span className="required-tag">مطلوب</span></label>
              <p className="field-hint">من 4 إلى 6 أرقام، تستخدمه للخروج من وضع الطفل أو تعديل إعداداته. متعلمهوش للطفل.</p>
              <div className="parent-pin-row">
                <input
                  id="parent-pin"
                  className="onboarding-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoComplete="new-password"
                  value={parentPin}
                  onChange={(event) => setParentPin(event.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="الرمز"
                  dir="ltr"
                />
                <input
                  id="parent-pin-confirm"
                  className="onboarding-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoComplete="new-password"
                  value={parentPinConfirm}
                  onChange={(event) => setParentPinConfirm(event.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="تأكيد الرمز"
                  dir="ltr"
                />
              </div>
            </div>
          )}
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

        {choiceGroups.length > 0 && <section className="onboarding-section dynamic-choice-section">
          <div className="section-title"><span className="section-step">٥</span><div><h2>اختيارات إضافية</h2><p>يحدد الأدمن الحقول والخيارات المتاحة، ويمكن تعديلها لاحقاً.</p></div></div>
          {choiceGroups.map((group) => <div className="preference-block dynamic-choice-group" key={group.id}>
            <span className="field-label">{group.label_ar} <span className={group.is_required ? 'required-tag' : 'optional-tag'}>{group.is_required ? 'مطلوب' : 'اختياري'}</span></span>
            <div className="chip-row">{group.options.map((option) => <button key={option.id} type="button" className={`select-chip ${(choiceSelections[group.id] ?? []).includes(option.id) ? 'selected' : ''}`} aria-pressed={(choiceSelections[group.id] ?? []).includes(option.id)} onClick={() => toggleCustomChoice(group, option.id)}>{option.label}</button>)}</div>
          </div>)}
        </section>}

        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="onboarding-submit"><div className="privacy-note"><ShieldCheck size={17} /><span>هنستخدم الاختيارات لمطابقة المحتوى فقط، ومش هنستخدمها للإعلانات أو استنتاج حالة صحية.</span></div><button className="primary-button" type="submit" disabled={busy || configurationLoading}>{busy ? 'جارٍ حفظ اختياراتك…' : configurationLoading ? 'جارٍ تحميل الاختيارات…' : isAddChild ? 'إضافة ملف الطفل' : 'حفظ ومتابعة'} <ChevronLeft size={18} /></button></div>
      </form>
    </main>
  );
}
