import { useEffect, useState } from 'react';
import { ArrowRight, CircleUserRound, Play } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PersonalProfile } from './PersonalProfile';

type CreatorVideoRow = { id: string; title: string; description: string | null; storage_path: string; submitted_at: string };
type CreatorVideo = CreatorVideoRow & { videoUrl: string | null };
type AppTab = 'home' | 'following' | 'upload' | 'profile' | 'account';
type Props = {
  creatorId: string;
  profileId: string;
  onClose: () => void;
  onOpenVideo: (videoId: string) => void;
  onNavigate: (tab: AppTab) => void;
};
const PAGE_SIZE = 24;

export function CreatorProfile({ creatorId, profileId, onClose, onOpenVideo, onNavigate }: Props) {
  const [videos, setVideos] = useState<CreatorVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [isOwnProfile, setIsOwnProfile] = useState(false);
  const [viewerReady, setViewerReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setVideos([]);
    void (async () => {
      const client = supabase;
      if (!client) throw new Error('supabase_unavailable');
      const { data: userResult } = await client.auth.getUser();
      if (!active) return;
      if (userResult.user?.id === creatorId) {
        setIsOwnProfile(true);
        setViewerReady(true);
        setLoading(false);
        return;
      }
      setIsOwnProfile(false);
      setViewerReady(true);
      const { data, error: rpcError } = await client.rpc('get_qamar_creator_videos_v1', {
        p_creator_id: creatorId,
        p_profile_id: profileId,
        p_limit: PAGE_SIZE,
        p_offset: 0,
      });
      if (rpcError) throw rpcError;
      const rows = (data ?? []) as CreatorVideoRow[];
      const prepared = await Promise.all(rows.map(async (row) => {
        const { data: signed } = await client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600);
        return { ...row, videoUrl: signed?.signedUrl ?? null };
      }));
      if (!active) return;
      setVideos(prepared);
      setHasMore(rows.length === PAGE_SIZE);
      setLoading(false);
    })().catch(() => {
      if (active) {
        setError('تعذر تحميل المنشورات المعتمدة المناسبة لهذا الملف. حاول مرة أخرى.');
        setViewerReady(true);
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [creatorId, profileId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function loadMore() {
    const client = supabase;
    if (!client || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const { data, error: rpcError } = await client.rpc('get_qamar_creator_videos_v1', {
      p_creator_id: creatorId,
      p_profile_id: profileId,
      p_limit: PAGE_SIZE,
      p_offset: videos.length,
    });
    if (rpcError) {
      setError('تعذر تحميل بقية المنشورات. حاول مرة أخرى.');
      setLoadingMore(false);
      return;
    }
    const rows = (data ?? []) as CreatorVideoRow[];
    const prepared = await Promise.all(rows.map(async (row) => {
      const { data: signed } = await client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600);
      return { ...row, videoUrl: signed?.signedUrl ?? null };
    }));
    setVideos((current) => [...current, ...prepared]);
    setHasMore(rows.length === PAGE_SIZE);
    setLoadingMore(false);
  }

  return (
    <div className="qf-creator-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={`qf-creator-page qf-visited-profile${isOwnProfile ? ' qf-visited-self' : ''}`} role="dialog" aria-modal="true" aria-label={isOwnProfile ? 'ملفي الشخصي' : 'فيديوهات المنشئ'} dir="rtl">
        {isOwnProfile && viewerReady ? (
          <PersonalProfile userId={creatorId} profileId={profileId} onNavigate={(tab) => { onClose(); onNavigate(tab); }} onOpenVideo={onOpenVideo} />
        ) : (
          <>
            <header className="qf-visited-topbar" dir="ltr">
              <span aria-hidden="true" />
              <span dir="rtl">المنشورات</span>
              <button className="qf-profile-icon-button" type="button" onClick={onClose} aria-label="العودة"><ArrowRight size={25} /></button>
            </header>
            {loading && <p className="qf-profile-loading" role="status">جارٍ تحميل المنشورات…</p>}
            {error && <p className="qf-profile-error" role="alert">{error}</p>}
            {!loading && !error && videos.length === 0 && <p className="qf-profile-empty">لا توجد منشورات معتمدة ومناسبة لملف المشاهدة هذا.</p>}
            <div className="qf-profile-grid qf-visited-grid">
              {videos.map((video) => <button className="qf-profile-tile" key={video.id} type="button" onClick={() => onOpenVideo(video.id)} aria-label={`فتح فيديو ${video.title}`}>
                {video.videoUrl ? <video src={video.videoUrl} muted playsInline preload="metadata" controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture aria-hidden="true" /> : <span className="qf-profile-tile-fallback"><CircleUserRound size={28} /></span>}
                <span className="qf-profile-tile-title">{video.title}</span>
                <span className="qf-profile-tile-play"><Play size={15} fill="currentColor" /></span>
              </button>)}
            </div>
            {hasMore && <button className="qf-profile-load-more" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'جارٍ التحميل…' : 'عرض المزيد'}</button>}
          </>
        )}
      </section>
    </div>
  );
}
