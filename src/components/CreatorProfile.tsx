import { useEffect, useState } from 'react';
import { CircleUserRound, ChevronLeft, Film, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

type CreatorSummary = {
  creator_id: string;
  display_name: string;
  avatar_path: string | null;
  video_count: number;
  follower_count: number;
  viewer_follows_creator: boolean;
};
type CreatorVideoRow = { id: string; title: string; description: string | null; storage_path: string; submitted_at: string };
type CreatorVideo = CreatorVideoRow & { videoUrl: string | null };
type Props = { creatorId: string; profileId: string; onClose: () => void; onOpenVideo: (videoId: string) => void };

export function CreatorProfile({ creatorId, profileId, onClose, onOpenVideo }: Props) {
  const [creator, setCreator] = useState<CreatorSummary | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [videos, setVideos] = useState<CreatorVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setCreator(null);
    setVideos([]);
    setHasMore(false);
    setLoadMoreError('');
    void (async () => {
      const client = supabase;
      if (!client) { setError('تعذر تحميل ملف المنشئ.'); setLoading(false); return; }
      const [summaryResult, videosResult] = await Promise.all([
        client.rpc('get_qamar_creator_profile_v1', { p_creator_id: creatorId, p_profile_id: profileId }),
        client.rpc('get_qamar_creator_videos_v1', { p_creator_id: creatorId, p_profile_id: profileId, p_limit: 24, p_offset: 0 }),
      ]);
      if (!active) return;
      if (summaryResult.error || videosResult.error) {
        setError('تعذر فتح ملف المنشئ الآن. حاول مرة أخرى.');
        setLoading(false);
        return;
      }
      const summaryRows = (summaryResult.data ?? []) as CreatorSummary[];
      const summary = summaryRows[0];
      if (!summary) {
        setError('هذا الملف غير متاح لهذا المشاهد أو لا يحتوي على فيديوهات معتمدة.');
        setLoading(false);
        return;
      }
      setCreator(summary);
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="qf-creator-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="qf-creator-page" role="dialog" aria-modal="true" aria-labelledby="qf-creator-title" dir="rtl">
        <header className="qf-creator-toolbar">
          <button className="qf-creator-back" type="button" onClick={onClose}><ChevronLeft size={18} /> الموجز</button>
          <span>ملف المنشئ</span>
          <button className="qf-close" type="button" onClick={onClose} aria-label="إغلاق الملف"><X size={20} /></button>
        </header>
        {loading && <p className="qf-loading" role="status">جارٍ تحميل الملف…</p>}
        {error && <p className="qf-error" role="alert">{error}</p>}
        {creator && !loading && (
          <>
            <section className="qf-creator-identity">
              <span className="qf-creator-avatar">{avatarUrl ? <img src={avatarUrl} alt="" referrerPolicy="no-referrer" /> : <CircleUserRound size={42} aria-hidden="true" />}</span>
              <div><h1 id="qf-creator-title">{creator.display_name}</h1><p><Film size={14} /> {creator.video_count} فيديو معتمد <span aria-hidden="true">·</span> {creator.follower_count} متابع</p></div>
            </section>
            <h2 className="qf-creator-grid-heading">الفيديوهات المتاحة لهذا الملف</h2>
            {videos.length === 0 ? <p className="qf-empty-comments">لا توجد فيديوهات معتمدة مناسبة حالياً.</p> : (
              <div className="qf-creator-grid">
                {videos.map((video) => (
                  <button className="qf-creator-tile" key={video.id} type="button" onClick={() => onOpenVideo(video.id)} aria-label={`فتح فيديو ${video.title}`}>
                    {video.videoUrl ? <video src={video.videoUrl} muted playsInline preload="metadata" controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture aria-hidden="true" /> : <span className="qf-creator-tile-fallback"><Film size={26} /></span>}
                    <span className="qf-creator-tile-title">{video.title}</span>
                  </button>
                ))}
              </div>
            )}
            {loadMoreError && <p className="qf-error" role="alert">{loadMoreError}</p>}
            {hasMore && <button className="qf-creator-load-more" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'جارٍ تحميل المزيد…' : 'عرض فيديوهات أقدم'}</button>}
            <p className="qf-creator-privacy">تُعرض هنا الفيديوهات التي وافق عليها الأدمن فقط، وبعد مطابقتها مع العمر وتفضيلات ملف المشاهدة.</p>
          </>
        )}
      </section>
    </div>
  );
}
