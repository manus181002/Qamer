import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Bookmark, Heart, MessageCircle, Search, Share2, Volume2, VolumeX, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

type FeedRow = {
  id: string;
  title: string;
  description: string | null;
  storage_path: string;
  submitted_at: string;
  like_count: number;
  comment_count: number;
  viewer_liked: boolean;
  viewer_saved: boolean;
};

type FeedVideo = FeedRow & { videoUrl: string | null; mediaError?: string };
type CommentRow = { id: string; body: string; created_at: string };
type Props = { profileId: string };
const PAGE_SIZE = 20;

export function VideoFeed({ profileId }: Props) {
  const [search, setSearch] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [videos, setVideos] = useState<FeedVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [commentVideoId, setCommentVideoId] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentNotice, setCommentNotice] = useState('');
  const generationRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const routeVideoId = getRouteVideoId();

  const signedRows = useCallback(async (rows: FeedRow[]): Promise<FeedVideo[]> => {
    const client = supabase;
    if (!client) return rows.map((row) => ({ ...row, videoUrl: null, mediaError: 'إعداد خدمة الفيديو غير مكتمل.' }));
    return Promise.all(rows.map(async (row) => {
      const { data, error: signedError } = await client.storage
        .from('qamar-videos')
        .createSignedUrl(row.storage_path, 600);
      return {
        ...row,
        videoUrl: data?.signedUrl ?? null,
        mediaError: signedError ? `تعذر تجهيز تشغيل الفيديو: ${signedError.message}` : undefined,
      };
    }));
  }, []);

  useEffect(() => {
    const generation = ++generationRef.current;
    loadingMoreRef.current = false;
    setVideos([]);
    setHasMore(false);
    setError('');
    setActionErrors({});
    setActiveVideoId(null);
    setLoading(true);

    void (async () => {
      if (!supabase) {
        if (generation === generationRef.current) {
          setError('تعذر تحميل الموجز: إعداد Supabase غير مكتمل.');
          setLoading(false);
        }
        return;
      }
      const { data, error: rpcError } = await supabase.rpc('get_qamar_feed', {
        p_profile_id: profileId,
        p_search: activeSearch.trim() || null,
        p_limit: PAGE_SIZE,
        p_offset: 0,
        p_video_id: routeVideoId,
      });
      if (rpcError) {
        if (generation === generationRef.current) {
          setError(`تعذر تحميل الموجز من قاعدة البيانات: ${rpcError.message}`);
          setLoading(false);
        }
        return;
      }
      const rows = (data ?? []) as FeedRow[];
      const prepared = await signedRows(rows);
      if (generation === generationRef.current) {
        setVideos(prepared);
        setHasMore(rows.length === PAGE_SIZE);
        setLoading(false);
      }
    })().catch((cause: unknown) => {
      if (generation === generationRef.current) {
        setError(`حدث خطأ أثناء تحميل الموجز: ${errorMessage(cause)}`);
        setLoading(false);
      }
    });

    return () => { generationRef.current += 1; };
  }, [profileId, activeSearch, routeVideoId, signedRows]);

  const loadMore = async () => {
    if (!supabase || loadingMoreRef.current || !hasMore) return;
    const generation = generationRef.current;
    const offset = videos.length;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError('');
    try {
      const { data, error: rpcError } = await supabase.rpc('get_qamar_feed', {
        p_profile_id: profileId,
        p_search: activeSearch.trim() || null,
        p_limit: PAGE_SIZE,
        p_offset: offset,
        p_video_id: routeVideoId,
      });
      if (generation !== generationRef.current) return;
      if (rpcError) {
        setError(`تعذر تحميل المزيد من قاعدة البيانات: ${rpcError.message}`);
        return;
      }
      const rows = (data ?? []) as FeedRow[];
      const prepared = await signedRows(rows);
      if (generation === generationRef.current) {
        setVideos((current) => [...current, ...prepared]);
        setHasMore(rows.length === PAGE_SIZE);
      }
    } catch (cause) {
      if (generation === generationRef.current) setError(`حدث خطأ أثناء تحميل المزيد: ${errorMessage(cause)}`);
    } finally {
      loadingMoreRef.current = false;
      if (generation === generationRef.current) setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const ratios = new Map<string, number>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.videoId;
        if (id) ratios.set(id, entry.isIntersecting ? entry.intersectionRatio : 0);
      }
      let bestId: string | null = null;
      let bestRatio = 0.59;
      for (const [id, ratio] of ratios) {
        if (ratio > bestRatio) { bestId = id; bestRatio = ratio; }
      }
      setActiveVideoId(bestId);
    }, { threshold: [0, 0.25, 0.5, 0.6, 0.75, 1] });
    document.querySelectorAll<HTMLElement>('.qf-card[data-video-id]').forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [videos]);

  useEffect(() => {
    for (const video of Object.values(videoRefs.current)) {
      if (!video) continue;
      if (video.dataset.videoId === activeVideoId) {
        void video.play().catch(() => { /* قد يمنع المتصفح التشغيل التلقائي. */ });
      } else {
        video.pause();
      }
    }
  }, [activeVideoId, soundEnabled, videos]);

  useEffect(() => {
    if (!routeVideoId || videos.length === 0) return;
    const timer = window.setTimeout(() => {
      const target = [...document.querySelectorAll<HTMLElement>('.qf-card[data-video-id]')]
        .find((card) => card.dataset.videoId === routeVideoId);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [routeVideoId, videos]);

  useEffect(() => {
    if (!commentVideoId) return;
    let cancelled = false;
    setComments([]);
    setCommentsError('');
    setCommentsLoading(true);
    setCommentNotice('');
    setCommentBody('');
    void (async () => {
      if (!supabase) {
        setCommentsError('تعذر تحميل التعليقات: إعداد Supabase غير مكتمل.');
        setCommentsLoading(false);
        return;
      }
      const { data, error: rpcError } = await supabase.rpc('get_video_comments', {
        p_video_id: commentVideoId,
        p_limit: 50,
      });
      if (cancelled) return;
      if (rpcError) setCommentsError(`تعذر تحميل التعليقات من قاعدة البيانات: ${rpcError.message}`);
      else setComments((data ?? []) as CommentRow[]);
      setCommentsLoading(false);
    })().catch((cause: unknown) => {
      if (!cancelled) {
        setCommentsError(`حدث خطأ أثناء تحميل التعليقات: ${errorMessage(cause)}`);
        setCommentsLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [commentVideoId]);

  useEffect(() => {
    if (!commentVideoId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCommentVideoId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commentVideoId]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActiveSearch(search.trim());
  };

  const toggleReaction = async (video: FeedVideo, kind: 'like' | 'save') => {
    if (!supabase) {
      setActionErrors((current) => ({ ...current, [video.id]: 'إعداد Supabase غير مكتمل.' }));
      return;
    }
    setActionErrors((current) => ({ ...current, [video.id]: '' }));
    const procedure = kind === 'like' ? 'toggle_qamar_like' : 'toggle_qamar_save';
    const { data, error: rpcError } = await supabase.rpc(procedure, {
      p_video_id: video.id,
      p_profile_id: profileId,
    });
    if (rpcError) {
      setActionErrors((current) => ({ ...current, [video.id]: `تعذر تحديث ${kind === 'like' ? 'الإعجاب' : 'الحفظ'}: ${rpcError.message}` }));
      return;
    }
    const enabled = Boolean(data);
    setVideos((current) => current.map((item) => item.id !== video.id ? item : {
      ...item,
      viewer_liked: kind === 'like' ? enabled : item.viewer_liked,
      viewer_saved: kind === 'save' ? enabled : item.viewer_saved,
      like_count: kind === 'like' ? Math.max(0, item.like_count + (enabled === item.viewer_liked ? 0 : enabled ? 1 : -1)) : item.like_count,
    }));
  };

  const openComments = (videoId: string) => setCommentVideoId(videoId);

  const sendComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = commentBody.trim();
    if (!body) { setCommentsError('اكتب تعليقاً قبل الإرسال.'); return; }
    if (body.length > 1000) { setCommentsError('التعليق أطول من الحد المسموح (1000 حرف).'); return; }
    if (!supabase || !commentVideoId) { setCommentsError('تعذر إرسال التعليق: إعداد Supabase غير مكتمل.'); return; }
    setCommentBusy(true);
    setCommentsError('');
    setCommentNotice('');
    const { error: rpcError } = await supabase.rpc('submit_video_comment', {
      p_video_id: commentVideoId,
      p_profile_id: profileId,
      p_body: body,
    });
    if (rpcError) setCommentsError(`تعذر إرسال التعليق إلى قاعدة البيانات: ${rpcError.message}`);
    else {
      setCommentBody('');
      setCommentNotice('تم إرسال تعليقك، وهو ينتظر موافقة الأدمن قبل ظهوره.');
    }
    setCommentBusy(false);
  };

  const shareVideo = async (video: FeedVideo) => {
    const url = `https://qamer.vercel.app/watch/${encodeURIComponent(video.id)}`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: video.title, url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setActionErrors((current) => ({ ...current, [video.id]: 'تم نسخ رابط المشاهدة.' }));
      } else {
        setActionErrors((current) => ({ ...current, [video.id]: 'تعذرت المشاركة أو نسخ الرابط في هذا المتصفح.' }));
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setActionErrors((current) => ({ ...current, [video.id]: `تعذرت مشاركة الرابط: ${errorMessage(cause)}` }));
    }
  };

  const commentVideo = videos.find((video) => video.id === commentVideoId);

  return (
    <section className="qf-feed" dir="rtl" aria-label="موجز الفيديوهات القصيرة">
      <header className="qf-header">
        <div className="qf-heading-copy">
          <span className="qf-eyebrow">مساحة قمر</span>
          <h2 className="qf-heading">لقطات ومقاطع</h2>
          <p className="qf-subheading">شاهد، تفاعل، وشارك ما يلهمك.</p>
        </div>
        <form className="qf-search" role="search" onSubmit={submitSearch}>
          <label className="qf-sr-only" htmlFor="qf-search-input">ابحث في الفيديوهات</label>
          <Search size={18} aria-hidden="true" />
          <input id="qf-search-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ابحث في الفيديوهات" />
          <button type="submit">بحث</button>
        </form>
      </header>

      {error && <p className="qf-error" role="alert">{error}</p>}
      {loading && <p className="qf-loading" role="status">جارٍ تحميل الفيديوهات…</p>}
      {!loading && videos.length === 0 && !error && <div className="qf-empty"><h3>لا توجد فيديوهات هنا بعد</h3><p>{activeSearch ? 'جرّب عبارة بحث أخرى.' : 'عد لاحقاً لاكتشاف مقاطع جديدة.'}</p></div>}

      <div className="qf-list">
        {videos.map((video) => (
          <article className="qf-card" data-video-id={video.id} key={video.id}>
            <div className="qf-stage">
              {video.videoUrl ? (
                <video
                  ref={(element) => { videoRefs.current[video.id] = element; }}
                  className="qf-video"
                  data-video-id={video.id}
                  src={video.videoUrl}
                  muted={!soundEnabled}
                  loop
                  playsInline
                  preload="metadata"
                  controlsList="nodownload noplaybackrate noremoteplayback"
                  disablePictureInPicture
                  aria-label={video.title}
                  onClick={(event) => {
                    const player = event.currentTarget;
                    if (player.paused) void player.play().catch(() => undefined);
                    else player.pause();
                  }}
                  onError={() => setActionErrors((current) => ({ ...current, [video.id]: 'تعذر تشغيل الفيديو. قد تكون صلاحية رابط المشاهدة انتهت؛ أعد تحميل الموجز.' }))}
                />
              ) : <div className="qf-media-error" role="status">{video.mediaError ?? 'الفيديو غير متاح حالياً.'}</div>}
              <div className="qf-video-caption">
                <h3 className="qf-video-title">{video.title}</h3>
                {video.description && <p className="qf-description">{video.description}</p>}
                <time className="qf-date" dateTime={video.submitted_at}>{formatDate(video.submitted_at)}</time>
              </div>
              <div className="qf-actions" aria-label="تفاعلات الفيديو">
                <button className={`qf-action${video.viewer_liked ? ' qf-is-active' : ''}`} type="button" onClick={() => void toggleReaction(video, 'like')} aria-pressed={video.viewer_liked} aria-label={video.viewer_liked ? 'إلغاء الإعجاب' : 'أعجبني'}>
                  <Heart size={22} aria-hidden="true" /><span>{video.like_count}</span>
                </button>
                <button className={`qf-action${video.viewer_saved ? ' qf-is-active' : ''}`} type="button" onClick={() => void toggleReaction(video, 'save')} aria-pressed={video.viewer_saved} aria-label={video.viewer_saved ? 'إزالة من المحفوظات' : 'حفظ الفيديو'}>
                  <Bookmark size={22} aria-hidden="true" /><span>{video.viewer_saved ? 'محفوظ' : 'حفظ'}</span>
                </button>
                <button className="qf-action" type="button" onClick={() => openComments(video.id)} aria-label={`التعليقات، ${video.comment_count}`}>
                  <MessageCircle size={22} aria-hidden="true" /><span>{video.comment_count}</span>
                </button>
                <button className="qf-action" type="button" onClick={() => void shareVideo(video)} aria-label="مشاركة رابط المشاهدة">
                  <Share2 size={22} aria-hidden="true" /><span>مشاركة</span>
                </button>
                <button className="qf-action" type="button" onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  const player = videoRefs.current[video.id];
                  if (player) {
                    player.muted = !next;
                    if (next) void player.play().catch(() => setSoundEnabled(false));
                  }
                }} aria-pressed={soundEnabled} aria-label={soundEnabled ? 'كتم الصوت' : 'تشغيل الصوت'}>
                  {soundEnabled ? <Volume2 size={22} aria-hidden="true" /> : <VolumeX size={22} aria-hidden="true" />}
                  <span>{soundEnabled ? 'الصوت يعمل' : 'الصوت مكتوم'}</span>
                </button>
              </div>
            </div>
            {actionErrors[video.id] && <p className="qf-inline-message" role="status">{actionErrors[video.id]}</p>}
          </article>
        ))}
      </div>

      {hasMore && !loading && <button className="qf-load-more" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'جارٍ تحميل المزيد…' : 'تحميل المزيد'}</button>}

      {commentVideoId && (
        <div className="qf-sheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommentVideoId(null); }}>
          <section className="qf-sheet" role="dialog" aria-modal="true" aria-labelledby="qf-comments-title" dir="rtl">
            <header className="qf-sheet-header">
              <div><h2 id="qf-comments-title">التعليقات</h2><p>{commentVideo?.title ?? 'الفيديو المحدد'}</p></div>
              <button className="qf-close" type="button" onClick={() => setCommentVideoId(null)} aria-label="إغلاق التعليقات"><X size={21} /></button>
            </header>
            <p className="qf-privacy-note">لا تكتب معلومات شخصية في التعليقات.</p>
            {commentsLoading && <p className="qf-loading" role="status">جارٍ تحميل التعليقات…</p>}
            {commentsError && <p className="qf-error" role="alert">{commentsError}</p>}
            {!commentsLoading && !commentsError && comments.length === 0 && <p className="qf-empty-comments">لا توجد تعليقات معتمدة حتى الآن.</p>}
            <ul className="qf-comments-list">
              {comments.map((comment) => <li className="qf-comment" key={comment.id}><p>{comment.body}</p><time dateTime={comment.created_at}>{formatDate(comment.created_at)}</time></li>)}
            </ul>
            <form className="qf-comment-form" onSubmit={(event) => void sendComment(event)}>
              <label className="qf-sr-only" htmlFor="qf-comment-body">اكتب تعليقاً</label>
              <textarea id="qf-comment-body" value={commentBody} onChange={(event) => setCommentBody(event.target.value)} maxLength={1000} rows={3} placeholder="اكتب تعليقاً…" />
              <button type="submit" disabled={commentBusy}>{commentBusy ? 'جارٍ الإرسال…' : 'إرسال للمراجعة'}</button>
            </form>
            {commentNotice && <p className="qf-success" role="status">{commentNotice}</p>}
          </section>
        </div>
      )}
    </section>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ar', { dateStyle: 'medium' }).format(date);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'يرجى المحاولة مرة أخرى.';
}

function getRouteVideoId(): string | null {
  const match = window.location.pathname.match(/^\/watch\/([^/]+)\/?$/);
  const raw = match?.[1] ?? new URLSearchParams(window.location.search).get('video');
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw);
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value : null;
  } catch {
    return null;
  }
}
