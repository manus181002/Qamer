import { useEffect, useState } from 'react';
import {
  Bookmark,
  CircleUserRound,
  Grid3X3,
  Heart,
  Home,
  LockKeyhole,
  Menu,
  Pencil,
  Play,
  Plus,
  Repeat2,
  Settings2,
  Share2,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

type CreatorSummary = {
  creator_id: string;
  display_name: string;
  avatar_path: string | null;
  video_count: number;
  like_count: number;
  follower_count: number;
  following_count: number;
  viewer_follows_creator: boolean;
};
type CreatorVideoRow = { id: string; title: string; description: string | null; storage_path: string; submitted_at: string };
type CreatorVideo = CreatorVideoRow & { videoUrl: string | null };
type AppTab = 'home' | 'following' | 'upload' | 'account';
type Props = {
  creatorId: string;
  profileId: string;
  onClose: () => void;
  onOpenVideo: (videoId: string) => void;
  onNavigate: (tab: AppTab) => void;
};

export function CreatorProfile({ creatorId, profileId, onClose, onOpenVideo, onNavigate }: Props) {
  const [creator, setCreator] = useState<CreatorSummary | null>(null);
  const [viewerUserId, setViewerUserId] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [videos, setVideos] = useState<CreatorVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [followingBusy, setFollowingBusy] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setNotice('');
    setCreator(null);
    setAvatarUrl(null);
    setVideos([]);
    setHasMore(false);
    setLoadMoreError('');
    void (async () => {
      const client = supabase;
      if (!client) { setError('تعذر تحميل ملف المنشئ.'); setLoading(false); return; }
      const [summaryResult, videosResult, userResult] = await Promise.all([
        client.rpc('get_qamar_creator_profile_v2', { p_creator_id: creatorId, p_profile_id: profileId }),
        client.rpc('get_qamar_creator_videos_v1', { p_creator_id: creatorId, p_profile_id: profileId, p_limit: 24, p_offset: 0 }),
        client.auth.getUser(),
      ]);
      if (!active) return;
      if (summaryResult.error || videosResult.error) {
        setError('تعذر فتح ملف المنشئ الآن. حاول مرة أخرى.');
        setLoading(false);
        return;
      }
      const summary = ((summaryResult.data ?? []) as CreatorSummary[])[0];
      if (!summary) {
        setError('هذا الملف غير متاح لهذا المشاهد أو لا يحتوي على فيديوهات معتمدة.');
        setLoading(false);
        return;
      }
      setCreator(summary);
      setViewerUserId(userResult.data.user?.id ?? null);
      if (summary.avatar_path) {
        const { data } = await client.storage.from('qamar-creator-avatars').createSignedUrl(summary.avatar_path, 600);
        if (active) setAvatarUrl(data?.signedUrl ?? null);
      }
      const rows = (videosResult.data ?? []) as CreatorVideoRow[];
      const prepared = await Promise.all(rows.map(async (row) => {
        const { data } = await client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600);
        return { ...row, videoUrl: data?.signedUrl ?? null };
      }));
      if (!active) return;
      setVideos(prepared);
      setHasMore(rows.length === 24);
      setLoading(false);
    })().catch(() => {
      if (active) { setError('حدث خطأ أثناء تحميل ملف المنشئ.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [creatorId, profileId]);

  async function loadMore() {
    if (!supabase || loadingMore || !hasMore) return;
    setLoadingMore(true);
    setLoadMoreError('');
    const client = supabase;
    try {
      const { data, error: rpcError } = await client.rpc('get_qamar_creator_videos_v1', {
        p_creator_id: creatorId,
        p_profile_id: profileId,
        p_limit: 24,
        p_offset: videos.length,
      });
      if (rpcError) throw rpcError;
      const rows = (data ?? []) as CreatorVideoRow[];
      const prepared = await Promise.all(rows.map(async (row) => {
        const { data: signed } = await client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600);
        return { ...row, videoUrl: signed?.signedUrl ?? null };
      }));
      setVideos((current) => [...current, ...prepared]);
      setHasMore(rows.length === 24);
    } catch {
      setLoadMoreError('تعذر تحميل بقية الفيديوهات. حاول مرة أخرى.');
    } finally {
      setLoadingMore(false);
    }
  }

  async function toggleFollow() {
    if (!supabase || !creator || !videos[0] || creator.creator_id === viewerUserId || followingBusy) return;
    setFollowingBusy(true);
    setNotice('');
    const { error: followError } = await supabase.rpc('toggle_qamar_creator_follow', {
      p_video_id: videos[0].id,
      p_profile_id: profileId,
    });
    if (followError) {
      setNotice('تعذر تحديث المتابعة. حاول مرة أخرى.');
      setFollowingBusy(false);
      return;
    }
    setCreator((current) => {
      if (!current) return current;
      const nextFollowed = !current.viewer_follows_creator;
      return {
        ...current,
        viewer_follows_creator: nextFollowed,
        follower_count: Math.max(0, current.follower_count + (nextFollowed ? 1 : -1)),
      };
    });
    setFollowingBusy(false);
  }

  async function shareProfile() {
    if (!creator) return;
    const url = new URL(window.location.href);
    url.searchParams.set('creator', creator.creator_id);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: creator.display_name, url: url.toString() });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url.toString());
        setNotice('تم نسخ رابط الملف العام.');
      } else {
        setNotice('المشاركة غير متاحة في هذا المتصفح.');
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setNotice('تعذرت مشاركة الملف. حاول مرة أخرى.');
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const ownProfile = Boolean(creator && viewerUserId && creator.creator_id === viewerUserId);
  const handle = creator ? `@qamar_${creator.creator_id.replace(/-/g, '').slice(0, 6)}` : '';

  return (
    <div className="qf-creator-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="qf-creator-page qf-profile-page" role="dialog" aria-modal="true" aria-labelledby="qf-creator-title" dir="rtl">
        <header className="qf-profile-topbar" dir="ltr">
          <div className="qf-profile-top-actions">
            <button className="qf-profile-icon-button" type="button" onClick={onClose} aria-label="العودة إلى الفيديوهات"><Menu size={23} /></button>
            <button className="qf-profile-icon-button" type="button" onClick={() => void shareProfile()} aria-label="مشاركة الملف العام"><Share2 size={24} /></button>
          </div>
          <div className="qf-profile-public-chip" dir="rtl">
            <span className="qf-profile-chip-mark"><ShieldCheck size={17} /></span>
            <span>{creator ? `${formatCount(creator.video_count)} فيديو متاح` : 'الملف العام'}</span>
          </div>
          {creator && !ownProfile && <button className="qf-profile-icon-button qf-profile-follow-icon" type="button" onClick={() => void toggleFollow()} disabled={followingBusy || loading || videos.length === 0} aria-label={creator.viewer_follows_creator ? 'إلغاء متابعة المنشئ' : 'متابعة المنشئ'} title={creator.viewer_follows_creator ? 'تتابع هذا المنشئ' : 'متابعة المنشئ'}>{creator.viewer_follows_creator ? <UserCheck size={25} /> : <UserPlus size={25} />}</button>}
          {creator && ownProfile && <button className="qf-profile-icon-button qf-profile-follow-icon" type="button" onClick={() => onNavigate('account')} aria-label="تعديل الملف العام"><Settings2 size={24} /></button>}
        </header>

        {loading && <p className="qf-profile-loading" role="status">جارٍ تحميل الملف…</p>}
        {error && <p className="qf-profile-error" role="alert">{error}</p>}
        {creator && !loading && (
          <>
            <main className="qf-profile-main">
              <section className="qf-profile-identity">
                <div className="qf-profile-avatar-wrap">
                  <span className="qf-profile-avatar">
                    {avatarUrl ? <img src={avatarUrl} alt="" referrerPolicy="no-referrer" /> : <CircleUserRound size={72} strokeWidth={1.4} aria-hidden="true" />}
                  </span>
                  <span className="qf-profile-avatar-badge" aria-hidden="true"><Plus size={23} strokeWidth={3} /></span>
                </div>
                <div className="qf-profile-name-row">
                  <h1 id="qf-creator-title">{creator.display_name}</h1>
                  {ownProfile && <button className="qf-profile-edit" type="button" onClick={() => onNavigate('account')} aria-label="تعديل الاسم والصورة العامة"><Pencil size={19} /></button>}
                </div>
                <p className="qf-profile-handle">{handle}</p>
              </section>

              <section className="qf-profile-stats" aria-label="إحصاءات المنشئ">
                <div><strong>{formatCount(creator.following_count)}</strong><span>يتابع</span></div>
                <div><strong>{formatCount(creator.follower_count)}</strong><span>متابعون</span></div>
                <div><strong>{formatCount(creator.like_count)}</strong><span>تسجيلات الإعجاب</span></div>
              </section>

              <p className="qf-profile-bio">مقاطع عامة اجتازت مراجعة قمر<br /><span>تُعرض حسب العمر وتفضيلات ملف المشاهدة</span></p>
              {notice && <p className="qf-profile-notice" role="status">{notice}</p>}

              <nav className="qf-profile-tabs" aria-label="تبويبات الملف العام">
                <button className="active" type="button" aria-current="page" aria-label="الفيديوهات"><Grid3X3 size={25} /></button>
                <button type="button" disabled aria-label="الفيديوهات الخاصة غير متاحة للزوار"><LockKeyhole size={24} /></button>
                <button type="button" disabled aria-label="إعادة النشر غير متاحة"><Repeat2 size={25} /></button>
                <button type="button" disabled aria-label="المحفوظات خاصة"><Bookmark size={24} /></button>
                <button type="button" disabled aria-label="الإعجابات خاصة"><Heart size={25} /></button>
              </nav>

              <div className="qf-profile-grid-intro"><ShieldCheck size={16} /><span>الفيديوهات المعتمدة والمتاحة لهذا الملف</span></div>
              {videos.length === 0 ? <p className="qf-profile-empty">لا توجد فيديوهات معتمدة مناسبة حالياً.</p> : (
                <div className="qf-profile-grid">
                  {videos.map((video) => (
                    <button className="qf-profile-tile" key={video.id} type="button" onClick={() => onOpenVideo(video.id)} aria-label={`فتح فيديو ${video.title}`}>
                      {video.videoUrl ? <video src={video.videoUrl} muted playsInline preload="metadata" controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture aria-hidden="true" /> : <span className="qf-profile-tile-fallback"><Play size={27} /></span>}
                      <span className="qf-profile-tile-title">{video.title}</span>
                      <span className="qf-profile-tile-play"><Play size={15} fill="currentColor" /></span>
                    </button>
                  ))}
                </div>
              )}
              {loadMoreError && <p className="qf-profile-error" role="alert">{loadMoreError}</p>}
              {hasMore && <button className="qf-profile-load-more" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'جارٍ تحميل المزيد…' : 'عرض فيديوهات أقدم'}</button>}
            </main>

            <nav className="qf-profile-bottom-nav" aria-label="التنقل الرئيسي">
              <span className="qf-profile-bottom-item active" aria-current="page"><CircleUserRound size={23} /><span>الملف العام</span></span>
              <button className="qf-profile-bottom-item" type="button" onClick={() => onNavigate('account')}><CircleUserRound size={23} /><span>حسابي</span></button>
              <button className="qf-profile-bottom-item qf-profile-create" type="button" onClick={() => onNavigate('upload')} aria-label="رفع فيديو"><span><Plus size={27} strokeWidth={2.5} /></span></button>
              <button className="qf-profile-bottom-item" type="button" onClick={() => onNavigate('following')}><UsersRound size={23} /><span>المتابَعون</span></button>
              <button className="qf-profile-bottom-item" type="button" onClick={() => onNavigate('home')}><Home size={23} /><span>الرئيسية</span></button>
            </nav>
          </>
        )}
      </section>
    </div>
  );
}

function formatCount(value: number) {
  return new Intl.NumberFormat('ar', { maximumFractionDigits: 1, notation: value >= 10000 ? 'compact' : 'standard' }).format(value ?? 0);
}
