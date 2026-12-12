import { useEffect, useState } from 'react';
import { Check, CircleAlert, Clock3, LockKeyhole, RefreshCw, Save, ShieldCheck } from 'lucide-react';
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
type WatchStatus = {
  daily_limit_minutes: number | null;
  bonus_minutes: number;
  seconds_watched: number;
  remaining_seconds: number | null;
};
type WatchRequest = {
  id: string;
  requested_minutes: number;
  status: string;
  created_at: string;
  resolved_at: string | null;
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
const watchLimits = [15, 30, 45, 60];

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
  const [watch, setWatch] = useState<WatchStatus | null>(null);
  const [watchLoading, setWatchLoading] = useState(true);
  const [watchError, setWatchError] = useState('');
  const [watchNotice, setWatchNotice] = useState('');
  const [watchReload, setWatchReload] = useState(0);
  const [limitSaving, setLimitSaving] = useState(false);
  const [customLimit, setCustomLimit] = useState('');
  const [requests, setRequests] = useState<WatchRequest[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [requestBusy, setRequestBusy] = useState('');
  const [pinExists, setPinExists] = useState<boolean | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinNotice, setPinNotice] = useState('');
  const [pinEditing, setPinEditing] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setWatchLoading(false);
      setRequestsLoading(false);
      return;
    }
    let active = true;
    setWatchLoading(true);
    setRequestsLoading(true);
    setWatchError('');
    void Promise.all([
      supabase.rpc('get_qamar_watch_status', { p_profile_id: profile.id }),
      supabase.rpc('get_qamar_watch_time_requests', { p_profile_id: profile.id }),
      profile.profile_type === 'child' ? supabase.rpc('has_qamar_parent_pin', { p_profile_id: profile.id }) : Promise.resolve({ data: null, error: null }),
    ]).then(([statusResult, requestResult, pinResult]) => {
      if (!active) return;
      if (statusResult.error) {
        setWatchError('تعذر تحميل إعدادات وقت المشاهدة لهذا الملف.');
      } else {
        const row = (Array.isArray(statusResult.data) ? statusResult.data[0] : statusResult.data) as WatchStatus | null;
        setWatch(row ? {
          daily_limit_minutes: row.daily_limit_minutes ?? null,
          bonus_minutes: row.bonus_minutes ?? 0,
          seconds_watched: row.seconds_watched ?? 0,
          remaining_seconds: row.remaining_seconds ?? null,
        } : null);
      }
      if (!requestResult.error) setRequests((requestResult.data ?? []) as WatchRequest[]);
      if (!pinResult.error) {
        const hasPin = Boolean(pinResult.data);
        setPinExists(hasPin);
        setPinEditing(!hasPin);
      }
      setWatchLoading(false);
      setRequestsLoading(false);
    }).catch(() => {
      if (!active) return;
      setWatchError('تعذر تحميل إعدادات وقت المشاهدة لهذا الملف.');
      setWatchLoading(false);
      setRequestsLoading(false);
    });
    return () => { active = false; };
  }, [profile.id, watchReload]);

  async function setLimit(minutes: number | null) {
    if (!supabase) return;
    setLimitSaving(true);
    setWatchError('');
    setWatchNotice('');
    const { error: limitError } = await supabase.rpc('set_qamar_watch_limit', {
      p_profile_id: profile.id,
      p_daily_limit_minutes: minutes,
    });
    setLimitSaving(false);
    if (limitError) {
      setWatchError('تعذر حفظ حد المشاهدة. جرّب مرة أخرى.');
      return;
    }
    setWatchNotice(minutes === null ? 'تم إيقاف الحد اليومي لهذا الملف.' : `تم تحديد ${minutes} دقيقة مشاهدة يومياً.`);
    setWatchReload((current) => current + 1);
  }

  function applyCustomLimit() {
    const value = Number.parseInt(customLimit, 10);
    if (!Number.isFinite(value) || value < 5 || value > 720) {
      setWatchError('اكتب حداً بين 5 و720 دقيقة.');
      return;
    }
    setCustomLimit('');
    void setLimit(value);
  }

  async function saveParentPin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    if (!/^[0-9]{4,6}$/.test(pinValue)) { setPinError('اختار رمز من 4 إلى 6 أرقام.'); return; }
    if (pinValue !== pinConfirm) { setPinError('الرمز وتأكيده مش متطابقين.'); return; }
    setPinBusy(true);
    setPinError('');
    setPinNotice('');
    const { error: pinSaveError } = await supabase.rpc('set_qamar_parent_pin', { p_profile_id: profile.id, p_pin: pinValue });
    setPinBusy(false);
    if (pinSaveError) {
      setPinError('تعذر حفظ رمز ولي الأمر. جرّب مرة أخرى.');
      return;
    }
    setPinExists(true);
    setPinEditing(false);
    setPinValue('');
    setPinConfirm('');
    setPinNotice('تم حفظ رمز ولي الأمر. استخدمه للخروج من وضع الطفل وتعديل الإعدادات.');
  }

  async function resolveRequest(requestId: string, approve: boolean) {
    if (!supabase) return;
    setRequestBusy(requestId);
    setWatchError('');
    setWatchNotice('');
    const { error: resolveError } = await supabase.rpc('resolve_qamar_watch_time_request', {
      p_request_id: requestId,
      p_approve: approve,
    });
    setRequestBusy('');
    if (resolveError) {
      setWatchError('تعذر تحديث الطلب. جرّب مرة أخرى.');
      return;
    }
    setWatchNotice(approve ? 'تمت الموافقة على الوقت الإضافي.' : 'تم رفض طلب الوقت الإضافي.');
    setWatchReload((current) => current + 1);
  }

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

        <div className="qwatch-card">
          <div className="qwatch-head">
            <div>
              <h3><Clock3 size={15} /> وقت المشاهدة اليومي</h3>
              <p>{profile.profile_type === 'child' ? 'حد يومي محسوب على الخادم. لما الوقت يخلص، الموجز يتقفل، وطفلك يقدر يطلب وقت إضافي منك.' : 'حد يومي محسوب على الخادم. لما الوقت يخلص، الموجز يتقفل، وتقدر تطلب وقت إضافي من هنا.'}</p>
            </div>
          </div>
          {watchLoading ? (
            <p className="qwatch-empty">بنجيب إعدادات الوقت…</p>
          ) : (
            <>
              <div className="qwatch-usage">
                <span>{watch?.daily_limit_minutes == null ? 'بدون حد يومي' : `الحد: ${watch.daily_limit_minutes} دقيقة`}</span>
                <span>{watch ? `شاهد اليوم: ${Math.floor(watch.seconds_watched / 60)} د` : 'شاهد اليوم: —'}</span>
                {watch?.remaining_seconds != null && (
                  <span className={watch.remaining_seconds <= 300 ? 'is-low' : 'is-good'}>
                    باقي: {Math.ceil(watch.remaining_seconds / 60)} د
                  </span>
                )}
                {Boolean(watch?.bonus_minutes) && <span className="is-good">وقت إضافي: {watch?.bonus_minutes} د</span>}
              </div>
              <div className="chip-row">
                <button
                  type="button"
                  className={`select-chip ${watch?.daily_limit_minutes == null ? 'selected' : ''}`}
                  disabled={limitSaving}
                  onClick={() => void setLimit(null)}
                >
                  بدون حد
                </button>
                {watchLimits.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`select-chip ${watch?.daily_limit_minutes === minutes ? 'selected' : ''}`}
                    disabled={limitSaving}
                    onClick={() => void setLimit(minutes)}
                  >
                    {minutes} دقيقة
                  </button>
                ))}
              </div>
              <div className="qwatch-custom">
                <input
                  type="number"
                  min={5}
                  max={720}
                  inputMode="numeric"
                  value={customLimit}
                  onChange={(event) => setCustomLimit(event.target.value)}
                  placeholder="مخصص (5–720)"
                  aria-label="حد مشاهدة مخصص بالدقائق"
                />
                <button type="button" disabled={limitSaving} onClick={applyCustomLimit}>تطبيق</button>
              </div>
              {watchError && <p className="form-error" role="alert">{watchError}</p>}
              {watchNotice && <p className="form-success" role="status">{watchNotice}</p>}
              <div className="qwatch-requests">
                <h4>طلبات وقت إضافي</h4>
                {requestsLoading ? (
                  <p className="qwatch-empty">بنجيب الطلبات…</p>
                ) : requests.length === 0 ? (
                  <p className="qwatch-empty">مفيش طلبات وقت إضافي لحد دلوقتي.</p>
                ) : (
                  requests.map((request) => (
                    <div className={`qwatch-request-row${request.status === 'pending' ? ' is-pending' : ''}`} key={request.id}>
                      <span className="qwatch-request-copy">
                        <strong>{request.requested_minutes} دقائق إضافية</strong>
                        <small>{formatWatchDate(request.created_at)} · {requestStatusLabel(request.status)}</small>
                      </span>
                      {request.status === 'pending' && (
                        <span className="qwatch-request-actions">
                          <button className="qwatch-approve" type="button" disabled={requestBusy === request.id} onClick={() => void resolveRequest(request.id, true)}>موافقة</button>
                          <button className="qwatch-reject" type="button" disabled={requestBusy === request.id} onClick={() => void resolveRequest(request.id, false)}>رفض</button>
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {profile.profile_type === 'child' && (
          <div className="qwatch-card qparent-pin-card">
            <div className="qwatch-head">
              <div>
                <h3><LockKeyhole size={15} /> رمز ولي الأمر (PIN)</h3>
                <p>الرمز ده بيحمي إعدادات الطفل، وهو المطلوب للخروج من وضع الطفل أو طلب درس مباشر. من 4 إلى 6 أرقام ومتعلمهوش للطفل.</p>
              </div>
            </div>
            {pinExists === null ? (
              <p className="qwatch-empty">بنجيب حالة الرمز…</p>
            ) : (
              <>
                <div className="qwatch-usage">
                  <span className={pinExists ? 'is-good' : 'is-low'}>{pinExists ? 'رمز ولي الأمر متسجل لهذا الملف' : 'لسه مفيش رمز ولي أمر لهذا الملف'}</span>
                </div>
                {!pinEditing && (
                  <button className="secondary-auth-button account-save-button" type="button" onClick={() => { setPinEditing(true); setPinError(''); setPinNotice(''); }}>
                    <LockKeyhole size={16} /> تغيير رمز ولي الأمر
                  </button>
                )}
                {pinEditing && (
                  <form className="qparent-pin-form" onSubmit={(event) => void saveParentPin(event)}>
                    <div className="parent-pin-row">
                      <input
                        className="onboarding-input"
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        autoComplete="new-password"
                        value={pinValue}
                        onChange={(event) => setPinValue(event.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="الرمز الجديد"
                        aria-label="رمز ولي الأمر الجديد"
                        dir="ltr"
                      />
                      <input
                        className="onboarding-input"
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        autoComplete="new-password"
                        value={pinConfirm}
                        onChange={(event) => setPinConfirm(event.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="تأكيد الرمز"
                        aria-label="تأكيد رمز ولي الأمر"
                        dir="ltr"
                      />
                    </div>
                    {pinError && <p className="form-error" role="alert">{pinError}</p>}
                    <div className="qparent-pin-actions">
                      <button className="secondary-auth-button account-save-button" type="submit" disabled={pinBusy}>{pinBusy ? 'بنحفظ…' : 'حفظ رمز ولي الأمر'}</button>
                      {pinExists && <button className="text-button" type="button" disabled={pinBusy} onClick={() => { setPinEditing(false); setPinValue(''); setPinConfirm(''); setPinError(''); }}>إلغاء</button>}
                    </div>
                  </form>
                )}
                {pinNotice && <p className="form-success" role="status">{pinNotice}</p>}
                {pinError && !pinEditing && <p className="form-error" role="alert">{pinError}</p>}
              </>
            )}
          </div>
        )}
      </>}
    </section>
  );
}

function requestStatusLabel(status: string) {
  if (status === 'approved') return 'تمت الموافقة';
  if (status === 'rejected') return 'مرفوض';
  return 'قيد المراجعة';
}

function formatWatchDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ar', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}
