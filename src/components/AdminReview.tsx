import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, Film, Info, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

const supabase = adminSupabase;

type PendingVideo = {
  id: string;
  title: string;
  description: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  submitted_at: string;
  rights_confirmed_at: string | null;
};
type Category = { id: string; label_ar: string; group_slug: string };

const ageOptions = [
  ['3_5', '3–5 سنوات'], ['6_8', '6–8 سنوات'], ['9_12', '9–12 سنة'],
  ['13_15', '13–15 سنة'], ['16_17', '16–17 سنة'], ['18_plus', '18 سنة أو أكثر'],
] as const;
const languageOptions = [['ar', 'العربية'], ['en', 'English'], ['zh', '中文'], ['tr', 'Türkçe']] as const;
const audioOptions = [
  ['any', 'كل الأصوات'], ['with_music', 'موسيقى'], ['no_music', 'بدون موسيقى'],
  ['sound_effects_only', 'مؤثرات فقط'], ['quiet_sounds', 'أصوات هادئة'],
] as const;
const sensoryOptions = [
  ['reduce_flicker', 'تقليل الوميض'], ['reduce_fast_transitions', 'تقليل الانتقالات السريعة'],
  ['avoid_high_contrast', 'ألوان أهدأ'], ['reduce_loud_sounds', 'تقليل الأصوات المرتفعة'],
  ['calm_interface', 'واجهة هادئة'],
] as const;

export function AdminReview() {
  const [pending, setPending] = useState<PendingVideo[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selected, setSelected] = useState<PendingVideo | null>(null);
  const [signedUrl, setSignedUrl] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [ageBands, setAgeBands] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [audioPolicy, setAudioPolicy] = useState('');
  const [contentSource, setContentSource] = useState<'human' | 'ai'>('human');
  const [sensoryFlags, setSensoryFlags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error: queryError } = await supabase.from('video_submissions')
      .select('id,title,description,storage_path,file_name,mime_type,file_size_bytes,submitted_at,rights_confirmed_at')
      .eq('status', 'pending_review').order('submitted_at', { ascending: true }).limit(50);
    if (queryError) setError('تعذر تحميل قائمة المراجعة. تحقق من صلاحية الأدمن وتحديث قاعدة البيانات.');
    else setPending((data ?? []) as PendingVideo[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    Promise.all([
      supabase.from('content_categories').select('id,label_ar,group_slug').eq('is_active', true).order('sort_order').limit(100),
      supabase.rpc('is_qamar_admin'),
    ]).then(([categoryResult, adminResult]) => {
      if (!active) return;
      if (categoryResult.error || adminResult.error || !adminResult.data) {
        setError('تعذر التحقق من صلاحية الأدمن أو تحميل التصنيفات.');
        setLoading(false);
        return;
      }
      setCategories((categoryResult.data ?? []) as Category[]);
      void refresh();
    });
    return () => { active = false; };
  }, [refresh]);

  async function openReview(item: PendingVideo) {
    if (!supabase) return;
    setSelected(item);
    setSignedUrl('');
    setSelectedCategories([]);
    setAgeBands([]);
    setLanguages([]);
    setAudioPolicy('');
    setContentSource('human');
    setSensoryFlags([]);
    setNote('');
    setError('');
    setMessage('');
    const { data, error: urlError } = await supabase.storage.from('qamar-videos').createSignedUrl(item.storage_path, 300);
    if (urlError || !data?.signedUrl) {
      setError('تعذر فتح نسخة المراجعة الخاصة. تحقق من صلاحيات الأدمن والتخزين.');
      return;
    }
    setSignedUrl(data.signedUrl);
  }

  function toggle(value: string, values: string[], setValues: (next: string[]) => void) {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  async function decide(decision: 'approved' | 'rejected') {
    if (!supabase || !selected) return;
    setError('');
    setMessage('');
    if (decision === 'approved' && (!selectedCategories.length || !ageBands.length || !languages.length || !audioPolicy)) {
      setError('قبل الاعتماد لازم تختار فئة واحدة على الأقل، والعمر واللغة وسياسة الصوت.');
      return;
    }
    if (decision === 'rejected' && note.trim().length < 4) {
      setError('اكتب سبباً واضحاً للرفض (4 أحرف على الأقل).');
      return;
    }
    setReviewBusy(true);
    const { error: rpcError } = await supabase.rpc('moderate_video_submission', {
      p_video_id: selected.id,
      p_decision: decision,
      p_note: note.trim() || null,
      p_category_ids: decision === 'approved' ? selectedCategories : [],
      p_age_bands: decision === 'approved' ? ageBands : [],
      p_languages: decision === 'approved' ? languages : [],
      p_audio_policy: decision === 'approved' ? audioPolicy : null,
      p_sensory_flags: decision === 'approved' ? sensoryFlags : [],
      p_content_source: decision === 'approved' ? contentSource : 'human',
    });
    setReviewBusy(false);
    if (rpcError) {
      setError('لم يكتمل قرار المراجعة. تأكد من صلاحية الأدمن وأن الفيديو ما زال في قائمة الانتظار.');
      return;
    }
    setMessage(decision === 'approved' ? 'تم اعتماد الفيديو وحفظ تصنيفاته.' : 'تم رفض الفيديو وتسجيل سبب المراجعة.');
    setSelected(null);
    setSignedUrl('');
    await refresh();
  }

  return (
    <section className="admin-review" aria-labelledby="admin-review-heading">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><ShieldCheck size={21} /></div>
        <div><span className="eyebrow">مساحة الأدمن</span><h2 id="admin-review-heading">مراجعة الفيديوهات</h2><p>لا ينتقل أي فيديو إلى المحتوى المتاح قبل قرار مراجعة صريح.</p></div>
        <button className="refresh-button" type="button" onClick={() => void refresh()} disabled={loading} aria-label="تحديث قائمة المراجعة"><RefreshCw size={16} /></button>
      </div>
      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {message && <p className="form-success" role="status"><ShieldCheck size={16} />{message}</p>}
      {selected ? (
        <div className="review-detail">
          <button type="button" className="text-button review-back" onClick={() => { setSelected(null); setSignedUrl(''); }}>رجوع لقائمة المراجعة</button>
          <div className="review-video-heading"><Film size={19} /><div><h3>{selected.title}</h3><p>{selected.description || 'لا يوجد وصف'} · {selected.file_name}</p></div></div>
          {signedUrl ? <video className="review-player" src={signedUrl} controls controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture preload="metadata">المتصفح لا يدعم تشغيل الفيديو.</video> : <div className="review-player-placeholder">جارٍ تجهيز رابط مراجعة خاص مؤقت…</div>}
          <p className="review-security-note"><ShieldCheck size={15} />رابط المراجعة خاص ومؤقت لمدة 5 دقائق. هذه الشاشة لا تعرض زر تنزيل للمشاهدين.</p>
          <p className={`rights-status ${selected.rights_confirmed_at ? 'rights-confirmed' : 'rights-missing'}`}><ShieldCheck size={16} />{selected.rights_confirmed_at ? `أقرّ الرافع بامتلاك الحقوق أو الترخيص بتاريخ ${new Date(selected.rights_confirmed_at).toLocaleDateString('ar-EG')}. تحقّق من ذلك قبل الاعتماد.` : 'تنبيه حقوق: هذا الفيديو مرفوع قبل تفعيل إقرار الحقوق. تحقّق من ملكية المحتوى والصوت والموافقات قبل الاعتماد.'}</p>
          <div className="review-classification">
            <h3>تصنيف الأدمن قبل الاعتماد</h3>
            <fieldset><legend>الفئات <span className="required-tag">مطلوب</span></legend><div className="chip-row">{categories.map((category) => <button key={category.id} className={`select-chip ${selectedCategories.includes(category.id) ? 'selected' : ''}`} type="button" onClick={() => toggle(category.id, selectedCategories, setSelectedCategories)}>{category.label_ar}</button>)}</div></fieldset>
            <fieldset><legend>الفئات العمرية المناسبة <span className="required-tag">مطلوب</span></legend><div className="chip-row">{ageOptions.map(([value, label]) => <button key={value} className={`select-chip ${ageBands.includes(value) ? 'selected' : ''}`} type="button" onClick={() => toggle(value, ageBands, setAgeBands)}>{label}</button>)}</div></fieldset>
            <p className="review-age-hint"><Info size={15} /> الفئات المختارة هنا هي الوحيدة اللي هتشوف الفيديو بعد الاعتماد. طفل مسجّل في «9–12 سنة» مش هيظهرله الفيديو إلا لو اخترت «9–12 سنة»، والفيديوهات المخصصة 18+ لا تظهر لملفات الأطفال.</p>
            {ageBands.length > 0 && (
              <p className="review-age-summary"><strong>هيشاهد الفيديو:</strong> {ageBands.map((value) => ageOptions.find(([option]) => option === value)?.[1]).filter(Boolean).join('، ')}</p>
            )}
            <fieldset><legend>اللغات <span className="required-tag">مطلوب</span></legend><div className="chip-row">{languageOptions.map(([value, label]) => <button key={value} className={`select-chip ${languages.includes(value) ? 'selected' : ''}`} type="button" onClick={() => toggle(value, languages, setLanguages)}>{label}</button>)}</div></fieldset>
            <label className="field-label" htmlFor="review-audio">سياسة الموسيقى والصوت <span className="required-tag">مطلوب</span></label>
            <select id="review-audio" className="onboarding-input" value={audioPolicy} onChange={(event) => setAudioPolicy(event.target.value)}><option value="">اختر التصنيف</option>{audioOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <label className="field-label" htmlFor="review-source">مصدر المحتوى</label>
            <select id="review-source" className="onboarding-input" value={contentSource} onChange={(event) => setContentSource(event.target.value as 'human' | 'ai')}><option value="human">محتوى بشري</option><option value="ai">محتوى مولّد بالذكاء الاصطناعي</option></select>
            <fieldset><legend>خصائص العرض الحسي <span className="optional-tag">اختياري</span></legend><div className="chip-row">{sensoryOptions.map(([value, label]) => <button key={value} className={`select-chip ${sensoryFlags.includes(value) ? 'selected' : ''}`} type="button" onClick={() => toggle(value, sensoryFlags, setSensoryFlags)}>{label}</button>)}</div></fieldset>
            <label className="field-label" htmlFor="review-note">ملاحظة أو سبب الرفض</label>
            <textarea id="review-note" className="onboarding-input video-description-input" maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="مطلوبة عند الرفض، واختيارية عند الاعتماد" />
            <div className="review-actions"><button className="approve-button" type="button" disabled={reviewBusy} onClick={() => void decide('approved')}><Check size={17} />اعتماد وتصنيف</button><button className="reject-button" type="button" disabled={reviewBusy} onClick={() => void decide('rejected')}><X size={17} />رفض</button></div>
          </div>
        </div>
      ) : (
        <div className="review-queue">
          {loading ? <p className="empty-state">جارٍ تحميل قائمة المراجعة…</p> : pending.length === 0 ? <p className="empty-state">لا توجد فيديوهات تنتظر المراجعة.</p> : pending.map((item) => <article className="queue-item" key={item.id}><div><h3>{item.title}</h3><p>{item.description || 'لا يوجد وصف'} · {(item.file_size_bytes / (1024 * 1024)).toFixed(1)} MB</p><small>{new Date(item.submitted_at).toLocaleString('ar-EG')}</small></div><button className="review-open-button" type="button" onClick={() => void openReview(item)}>مراجعة الفيديو</button></article>)}
        </div>
      )}
    </section>
  );
}
