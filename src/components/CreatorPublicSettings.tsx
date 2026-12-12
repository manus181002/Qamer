import { useEffect, useState } from 'react';
import { CircleUserRound, ImagePlus, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Props = { userId: string };
const DEFAULT_CREATOR_NAME = 'منشئ قمر';

export function CreatorPublicSettings({ userId }: Props) {
  const [displayName, setDisplayName] = useState(DEFAULT_CREATOR_NAME);
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!supabase) { setError('إعداد Supabase غير مكتمل.'); setLoading(false); return; }
      const { data, error: loadError } = await supabase
        .from('qamar_creator_profiles')
        .select('display_name,avatar_path,username,bio')
        .eq('user_id', userId)
        .maybeSingle();
      if (!active) return;
      if (loadError) setError('تعذر تحميل الملف العام. تأكد من تطبيق تحديث قاعدة البيانات ثم أعد المحاولة.');
      else {
        setDisplayName(data?.display_name ?? DEFAULT_CREATOR_NAME);
        setUsername(data?.username ?? '');
        setBio(data?.bio ?? '');
        setAvatarPath(data?.avatar_path ?? null);
        if (data?.avatar_path) {
          const { data: signed } = await supabase.storage.from('qamar-creator-avatars').createSignedUrl(data.avatar_path, 3600);
          if (active) setAvatarUrl(signed?.signedUrl ?? null);
        }
      }
      if (active) setLoading(false);
    })().catch(() => {
      if (active) { setError('تعذر تحميل إعدادات الملف العام.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!file) { setLocalPreview(null); return; }
    const url = URL.createObjectURL(file);
    setLocalPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = displayName.trim();
    if (cleanName.length < 2 || cleanName.length > 32) {
      setError('اكتب اسماً عاماً من حرفين إلى 32 حرفاً.');
      return;
    }
    const cleanUsername = username.trim().replace(/^@/, '').toLowerCase();
    if (cleanUsername && !/^[a-z0-9._]{3,24}$/.test(cleanUsername)) {
      setError('اسم المستخدم لازم يكون من 3 إلى 24 حرفاً إنجليزياً صغيراً أو أرقام أو . أو _.');
      return;
    }
    const cleanBio = bio.trim();
    if (cleanBio.length > 160) {
      setError('الوصف لازم يكون 160 حرفاً أو أقل.');
      return;
    }
    if (!supabase) { setError('إعداد Supabase غير مكتمل.'); return; }
    setBusy(true);
    setError('');
    setNotice('');
    let nextAvatarPath = avatarPath;
    let uploadedPath: string | null = null;
    try {
      if (file) {
        if (file.size > 5 * 1024 * 1024) throw new Error('حجم الصورة يجب ألا يتجاوز 5 ميغابايت.');
        const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : file.type === 'image/jpeg' ? 'jpg' : '';
        if (!extension) throw new Error('اختر صورة JPG أو PNG أو WebP.');
        uploadedPath = `${userId}/${crypto.randomUUID()}.${extension}`;
        const { error: uploadError } = await supabase.storage
          .from('qamar-creator-avatars')
          .upload(uploadedPath, file, { contentType: file.type, cacheControl: '3600', upsert: false });
        if (uploadError) throw new Error('تعذر رفع الصورة. حاول مرة أخرى.');
        nextAvatarPath = uploadedPath;
      }
      const payload = { display_name: cleanName, avatar_path: nextAvatarPath, username: cleanUsername || null, bio: cleanBio || null };
      const { data: updatedRow, error: updateError } = await supabase
        .from('qamar_creator_profiles')
        .update(payload)
        .eq('user_id', userId)
        .select('user_id')
        .maybeSingle();
      if (updateError) {
        if (uploadedPath) await supabase.storage.from('qamar-creator-avatars').remove([uploadedPath]);
        throw new Error(updateError.code === '23505' ? 'اسم المستخدم محجوز، جرّب اسم تاني.' : `تعذر حفظ الملف العام: ${updateError.message}`);
      }
      if (!updatedRow) {
        const { error: insertError } = await supabase
          .from('qamar_creator_profiles')
          .insert({ user_id: userId, ...payload });
        if (insertError) {
          if (uploadedPath) await supabase.storage.from('qamar-creator-avatars').remove([uploadedPath]);
          throw new Error(insertError.code === '23505' ? 'اسم المستخدم محجوز، جرّب اسم تاني.' : `تعذر حفظ الملف العام: ${insertError.message}`);
        }
      }
      if (avatarPath && avatarPath !== nextAvatarPath) {
        await supabase.storage.from('qamar-creator-avatars').remove([avatarPath]);
      }
      setAvatarPath(nextAvatarPath);
      if (nextAvatarPath) {
        const { data } = await supabase.storage.from('qamar-creator-avatars').createSignedUrl(nextAvatarPath, 3600);
        setAvatarUrl(data?.signedUrl ?? null);
      } else setAvatarUrl(null);
      setFile(null);
      setDisplayName(cleanName);
      setUsername(cleanUsername);
      setBio(cleanBio);
      setNotice('تم حفظ ملف المنشئ. سيظهر الاسم والصورة بجوار الفيديوهات المعتمدة فقط.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذر حفظ الملف العام.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-card creator-public-settings">
      <div className="account-card-heading"><span className="account-card-icon"><CircleUserRound size={20} /></span><div><h2>الاسم والصورة الظاهران للمشاهدين</h2><p>هوية عامة منفصلة عن بيانات حساب ولي الأمر.</p></div></div>
      {loading ? <p className="qf-loading">جارٍ تحميل الملف العام…</p> : (
        <form className="creator-public-form" onSubmit={(event) => void save(event)}>
          <div className="creator-avatar-preview" aria-label="معاينة صورة الملف العام">
            {localPreview || avatarUrl ? <img src={localPreview ?? avatarUrl ?? undefined} alt="معاينة صورة المنشئ" referrerPolicy="no-referrer" /> : <CircleUserRound size={38} aria-hidden="true" />}
          </div>
          <label className="field-label" htmlFor="creator-public-name">اسم المنشئ العام</label>
          <input id="creator-public-name" className="onboarding-input" value={displayName} maxLength={32} onChange={(event) => setDisplayName(event.target.value)} autoComplete="nickname" />
          <label className="field-label" htmlFor="creator-public-username">اسم المستخدم (@username)</label>
          <input
            id="creator-public-username"
            className="onboarding-input"
            value={username}
            maxLength={24}
            onChange={(event) => setUsername(event.target.value.toLowerCase().replace(/[^a-z0-9._]/g, ''))}
            autoComplete="off"
            dir="ltr"
            placeholder="qamar.star"
          />
          <p className="field-hint">حروف إنجليزية صغيرة وأرقام و. أو _ — من 3 إلى 24 حرفاً. لو سيبته فاضي هنستخدم اسم ملفك.</p>
          <label className="field-label" htmlFor="creator-public-bio">وصف مختصر</label>
          <textarea
            id="creator-public-bio"
            className="onboarding-input creator-bio-input"
            value={bio}
            maxLength={160}
            rows={3}
            onChange={(event) => setBio(event.target.value)}
            placeholder="عرّف المشاهدين بنفسك في سطرين…"
          />
          <p className="field-hint">{bio.length}/160 حرفاً</p>
          <label className="creator-avatar-picker" htmlFor="creator-avatar-file"><ImagePlus size={17} /> اختيار صورة حساب</label>
          <input id="creator-avatar-file" className="qf-sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          {file && <p className="field-hint">الصورة المختارة: {file.name}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="form-success" role="status">{notice}</p>}
          <button className="secondary-auth-button account-save-button" type="submit" disabled={busy || loading}>{busy ? 'جارٍ الحفظ…' : 'حفظ الملف العام'}</button>
        </form>
      )}
      <p className="account-private-note"><ShieldCheck size={16} /> لا نستخدم اسم الحساب الخاص أو اسم ملف الطفل هنا. يظهر هذا الاسم والصورة فقط بجوار فيديوهاتك المعتمدة، وننصح بعدم استخدام صورة أو اسم حقيقي لطفل.</p>
    </section>
  );
}
