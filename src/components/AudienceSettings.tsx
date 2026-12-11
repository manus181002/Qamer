import { useEffect, useState } from 'react';
import { Check, CircleAlert, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Profile = { id: string; display_name: string; profile_type: 'adult' | 'child'; age_band: string };
type Category = { id: string; label_ar: string; group_slug: string };
type ChoiceOption = { id: string; label: string };
type ChoiceGroup = { id: string; label_ar: string; input_type: 'single' | 'multiple'; is_required: boolean; options: ChoiceOption[]; sort_order: number };
type Preferences = {
  languages: string[];
  music_preference: string;
  content_source: string;
  viewing_goal: string;
  sensory_preferences: string[];
};

type Props = { profile: Profile; onSaved: () => void };

const ages = [
  { value: '3_5', label: '3–5 سنوات' }, { value: '6_8', label: '6–8 سنوات' },
  { value: '9_12', label: '9–12 سنة' }, { value: '13_15', label: '13–15 سنة' },
  { value: '16_17', label: '16–17 سنة' }, { value: '18_plus', label: '18 سنة أو أكثر' },
];
const languages = [{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }, { value: 'zh', label: '中文' }, { value: 'tr', label: 'Türkçe' }];
const sounds = [
  { value: 'any', label: 'كل الأصوات' }, { value: 'with_music', label: 'موسيقى مسموحة' },
  { value: 'no_music', label: 'بدون موسيقى' }, { value: 'sound_effects_only', label: 'مؤثرات فقط' },
  { value: 'quiet_sounds', label: 'أصوات هادئة' },
];
const sensoryOptions = [
  { value: 'reduce_flicker', label: 'تقليل الوميض' },
  { value: 'reduce_fast_transitions', label: 'تقليل الانتقالات السريعة' },
  { value: 'avoid_high_contrast', label: 'ألوان أهدأ' },
  { value: 'reduce_loud_sounds', label: 'تقليل الأصوات المرتفعة' },
  { value: 'calm_interface', label: 'واجهة هادئة' },
];

export function AudienceSettings({ profile, onSaved }: Props) {
  const [name, setName] = useState(profile.display_name);
  const [ageBand, setAgeBand] = useState(profile.age_band);
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(['ar']);
  const [music, setMusic] = useState('any');
  const [contentSource, setContentSource] = useState('both');
  const [viewingGoal, setViewingGoal] = useState('both');
  const [sensory, setSensory] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [groups, setGroups] = useState<ChoiceGroup[]>([]);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); setLoadFailed(true); setLoading(false); return; }
    let active = true;
    setLoading(true);
    setError('');
    setLoadFailed(false);
    Promise.all([
      supabase.from('audience_preferences').select('languages,music_preference,content_source,viewing_goal,sensory_preferences').eq('audience_profile_id', profile.id).maybeSingle(),
      supabase.from('audience_category_preferences').select('category_id').eq('audience_profile_id', profile.id).limit(100),
      supabase.from('content_categories').select('id,label_ar,group_slug').eq('is_active', true).order('sort_order').limit(100),
      supabase.from('onboarding_choice_groups').select('id,label_ar,input_type,is_required,options,sort_order').eq('is_active', true).order('sort_order').limit(100),
      supabase.from('audience_choice_answers').select('group_id,option_ids').eq('audience_profile_id', profile.id).limit(100),
    ]).then(([prefResult, categoryResult, allCategories, groupResult, answerResult]) => {
      if (!active) return;
      const failure = prefResult.error || categoryResult.error || allCategories.error || groupResult.error || answerResult.error;
      if (failure) {
        setError('تعذر تحميل إعدادات ملف المشاهدة بالكامل. لم نعرض نموذج الحفظ حتى لا تُستبدل اختياراتك.');
        setLoadFailed(true);
        setLoading(false);
        return;
      }
      const pref = prefResult.data as Preferences | null;
      if (pref) {
        setSelectedLanguages(pref.languages ?? ['ar']);
        setMusic(pref.music_preference ?? 'any');
        setContentSource(pref.content_source ?? 'both');
        setViewingGoal(pref.viewing_goal ?? 'both');
        setSensory(pref.sensory_preferences ?? []);
      }
      setSelectedCategories((categoryResult.data ?? []).map((row) => row.category_id as string));
      setCategories((allCategories.data ?? []) as Category[]);
      setGroups((groupResult.data ?? []) as ChoiceGroup[]);
      setAnswers(Object.fromEntries((answerResult.data ?? []).map((row) => [row.group_id as string, row.option_ids as string[]])));
      setLoading(false);
    }).catch(() => {
      if (active) { setError('تعذر تحميل إعدادات ملف المشاهدة بالكامل. لم نعرض نموذج الحفظ حتى لا تُستبدل اختياراتك.'); setLoadFailed(true); setLoading(false); }
    });
    return () => { active = false; };
  }, [profile.id, loadAttempt]);

  const validAges = profile.profile_type === 'adult' ? ages.filter((age) => age.value === '18_plus') : ages.filter((age) => age.value !== '18_plus');

  function toggle(value: string, values: string[], setter: (next: string[]) => void) {
    setter(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function toggleChoice(group: ChoiceGroup, optionId: string) {
    setAnswers((current) => {
      const selected = current[group.id] ?? [];
      const next = group.input_type === 'single'
        ? (selected.includes(optionId) ? [] : [optionId])
        : (selected.includes(optionId) ? selected.filter((item) => item !== optionId) : [...selected, optionId]);
      return { ...current, [group.id]: next };
    });
  }

  async function save() {
    if (!supabase) return;
    setError('');
    setNotice('');
    if (name.trim().length < 1 || name.trim().length > 80) { setError('اكتب اسماً من حرف إلى 80 حرفاً.'); return; }
    if (!selectedLanguages.length) { setError('اختار لغة واحدة على الأقل.'); return; }
    if (!validAges.some((age) => age.value === ageBand)) { setError('الفئة العمرية لا تتوافق مع نوع الملف.'); return; }
    setBusy(true);
    const { error: saveError } = await supabase.rpc('update_qamar_audience_profile', {
      p_profile_id: profile.id,
      p_display_name: name.trim(),
      p_age_band: ageBand,
      p_languages: selectedLanguages,
      p_music_preference: music,
      p_content_source: contentSource,
      p_viewing_goal: viewingGoal,
      p_sensory_preferences: sensory,
      p_category_ids: selectedCategories,
      p_choice_answers: answers,
    });
    setBusy(false);
    if (saveError) { setError('تعذر حفظ التفضيلات. قد توجد اختيارات إجبارية جديدة تحتاج إلى تحديدها.'); return; }
    setNotice('تم تحديث ملف المشاهدة والتفضيلات. سيُعاد ضبط موجز الفيديو وفق اختياراتك.');
    onSaved();
  }

  return (
    <section className="account-card audience-settings" aria-labelledby="audience-settings-title">
      <div className="account-card-heading"><span className="account-card-icon"><ShieldCheck size={20} /></span><div><h2 id="audience-settings-title">تعديل ملف المشاهدة</h2><p>تُستخدم هذه الاختيارات لمطابقة محتوى معتمد مناسب؛ لا نطلب تاريخ ميلاد كامل أو تشخيصات صحية.</p></div></div>
      {loading ? <p className="empty-state">جارٍ تحميل إعدادات الملف…</p> : loadFailed ? <><p className="form-error" role="alert"><CircleAlert size={16} />{error}</p><button className="secondary-auth-button account-save-button" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}><RefreshCw size={16} />إعادة تحميل الإعدادات</button></> : <>
        <label className="field-label" htmlFor="audience-display-name">اسم العرض</label>
        <input id="audience-display-name" className="onboarding-input" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        <div className="preference-block"><span className="field-label">الفئة العمرية</span><div className="chip-row">{validAges.map((age) => <button key={age.value} type="button" className={`select-chip ${ageBand === age.value ? 'selected' : ''}`} aria-pressed={ageBand === age.value} onClick={() => setAgeBand(age.value)}>{age.label}</button>)}</div></div>
        <div className="preference-block"><span className="field-label">اللغة — اختر واحدة أو أكثر</span><div className="chip-row">{languages.map((item) => <button key={item.value} type="button" className={`select-chip ${selectedLanguages.includes(item.value) ? 'selected' : ''}`} aria-pressed={selectedLanguages.includes(item.value)} onClick={() => toggle(item.value, selectedLanguages, setSelectedLanguages)}>{item.label}</button>)}</div></div>
        <div className="preference-block"><span className="field-label">الموسيقى والصوت</span><div className="chip-row">{sounds.map((item) => <button key={item.value} type="button" className={`select-chip ${music === item.value ? 'selected' : ''}`} aria-pressed={music === item.value} onClick={() => setMusic(item.value)}>{item.label}</button>)}</div></div>
        <div className="preference-block"><span className="field-label">الفئات المفضلة — اختيارية</span><div className="chip-row">{categories.map((item) => <button key={item.id} type="button" className={`select-chip ${selectedCategories.includes(item.id) ? 'selected' : ''}`} aria-pressed={selectedCategories.includes(item.id)} onClick={() => toggle(item.id, selectedCategories, setSelectedCategories)}>{item.label_ar}</button>)}</div></div>
        <div className="preference-block"><span className="field-label">مصدر المحتوى</span><div className="chip-row">{[{ value: 'both', label: 'كلاهما' }, { value: 'human', label: 'بشري' }, { value: 'ai', label: 'مولّد بالذكاء الاصطناعي' }].map((item) => <button key={item.value} type="button" className={`select-chip ${contentSource === item.value ? 'selected' : ''}`} onClick={() => setContentSource(item.value)}>{item.label}</button>)}</div></div>
        <div className="preference-block"><span className="field-label">هدف المشاهدة</span><div className="chip-row">{[{ value: 'both', label: 'تعلم وترفيه' }, { value: 'learning', label: 'تعلم' }, { value: 'entertainment', label: 'ترفيه' }].map((item) => <button key={item.value} type="button" className={`select-chip ${viewingGoal === item.value ? 'selected' : ''}`} onClick={() => setViewingGoal(item.value)}>{item.label}</button>)}</div></div>
        <div className="preference-block"><span className="field-label">تفضيلات عرض وصوت اختيارية</span><div className="chip-row">{sensoryOptions.map((item) => <button key={item.value} type="button" className={`select-chip ${sensory.includes(item.value) ? 'selected' : ''}`} aria-pressed={sensory.includes(item.value)} onClick={() => toggle(item.value, sensory, setSensory)}>{item.label}</button>)}</div><p className="field-hint">هذه تفضيلات تجربة وليست معلومات تشخيصية أو ضماناً طبياً.</p></div>
        {groups.map((group) => <div className="preference-block" key={group.id}><span className="field-label">{group.label_ar} {group.is_required && <span className="required-tag">مطلوب</span>}</span><div className="chip-row">{group.options.map((option) => <button key={option.id} type="button" className={`select-chip ${(answers[group.id] ?? []).includes(option.id) ? 'selected' : ''}`} aria-pressed={(answers[group.id] ?? []).includes(option.id)} onClick={() => toggleChoice(group, option.id)}>{option.label}</button>)}</div></div>)}
        {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
        {notice && <p className="form-success" role="status"><Check size={16} />{notice}</p>}
        <button className="secondary-auth-button account-save-button" type="button" onClick={() => void save()} disabled={busy}><Save size={16} />{busy ? 'جارٍ الحفظ…' : 'حفظ إعدادات ملف المشاهدة'}</button>
      </>}
    </section>
  );
}
