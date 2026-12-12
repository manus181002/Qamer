import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Bookmark, CircleUserRound, Heart, MessageCircle, Play, Search, Share2, UserCheck, UserPlus, Volume2, VolumeX, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { CreatorProfile } from './CreatorProfile';

type FeedRow = {
  id: string;
  title: string;
  description: string | null;
  storage_path: string;
  submitted_at: string;
  creator_id: string;
  creator_display_name: string;
  creator_avatar_path: string | null;
  like_count: number;
  comment_count: number;
  viewer_liked: boolean;
  viewer_saved: boolean;
  viewer_follows_creator: boolean;
  can_follow_creator: boolean;
};

type FeedVideo = FeedRow & { videoUrl: string | null; creatorAvatarUrl: string | null; mediaError?: string };
type CommentRow = { id: string; body: string; created_at: string };
type AppTab = 'home' | 'following' | 'upload' | 'profile' | 'account';
type Props = { profileId: string; followingOnly?: boolean; onEditPreferences?: () => void; onNavigate: (tab: AppTab) => void };
const PAGE_SIZE = 20;

export function VideoFeed({ profileId, followingOnly = false, onEditPreferences, onNavigate }: Props) {
  const [search, setSearch] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [videos, setVideos] = useState<FeedVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [emptyReason, setEmptyReason] = useState<string | null>(null);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundAutoplayBlocked, setSoundAutoplayBlocked] = useState(false);
  const [manuallyPausedVideoId, setManuallyPausedVideoId] = useState<string | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [followBusyIds, setFollowBusyIds] = useState<Record<string, boolean>>({});
  const [feedVersion, setFeedVersion] = useState(0);
  const [commentVideoId, setCommentVideoId] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentNotice, setCommentNotice] = useState('');
  const [creatorProfileId, setCreatorProfileId] = useState<string | null>(() => getRouteCreatorId());
  const generationRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const paginationRef = useRef<HTMLButtonElement | null>(null);
  const routeVideoId = getRouteVideoId();

  const openCreatorProfile = useCallback((creatorId: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('creator', creatorId);
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setCreatorProfileId(creatorId);
  }, []);
  const closeCreatorProfile = useCallback(() => {
    setCreatorProfileId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('creator');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  const navigateFromCreatorProfile = useCallback((nextTab: AppTab) => {
    closeCreatorProfile();
    onNavigate(nextTab);
  }, [closeCreatorProfile, onNavigate]);
  const openVideoFromCreatorProfile = useCallback((videoId: string) => {
    setCreatorProfileId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('creator');
    url.pathname = `/watch/${encodeURIComponent(videoId)}`;
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setFeedVersion((current) => current + 1);
  }, []);

  useEffect(() => {
    const syncCreatorRoute = () => setCreatorProfileId(getRouteCreatorId());
    window.addEventListener('popstate', syncCreatorRoute);
    return () => window.removeEventListener('popstate', syncCreatorRoute);
  }, []);

  const signedRows = useCallback(async (rows: FeedRow[]): Promise<FeedVideo[]> => {
    const client = supabase;
    if (!client) return rows.map((row) => ({ ...row, videoUrl: null, creatorAvatarUrl: null, mediaError: 'إعداد خدمة الفيديو غير مكتمل.' }));
    return Promise.all(rows.map(async (row) => {
      const [videoResult, avatarResult] = await Promise.all([
        client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600),
        row.creator_avatar_path
          ? client.storage.from('qamar-creator-avatars').createSignedUrl(row.creator_avatar_path, 600)
          : Promise.resolve({ data: null, error: null }),
      ]);
      return {
        ...row,
        videoUrl: videoResult.data?.signedUrl ?? null,
        creatorAvatarUrl: avatarResult.data?.signedUrl ?? null,
        mediaError: videoResult.error ? `تعذر تجهيز تشغيل الفيديو: ${videoResult.error.message}` : undefined,
      };
    }));
  }, []);

  useEffect(() => {
    const generation = ++generationRef.current;
    loadingMoreRef.current = false;
    setVideos([]);
    setHasMore(false);
    setError('');
    setEmptyReason(null);
    setActionErrors({});
    setActiveVideoId(null);
    setManuallyPausedVideoId(null);
    setLoading(true);

    void (async () => {
      if (!supabase) {
        if (generation === generationRef.current) {
          setError('تعذر تحميل الموجز: إعداد Supabase غير مكتمل.');
          setLoading(false);
        }
        return;
      }
      const { data, error: rpcError } = await supabase.rpc('get_qamar_feed_v2', {
        p_profile_id: profileId,
        p_search: activeSearch.trim() || null,
        p_limit: PAGE_SIZE,
        p_offset: 0,
        p_video_id: routeVideoId,
        p_following_only: followingOnly,
      });
      if (rpcError) {
        if (generation === generationRef.current) {
          setError(`تعذر تحميل الموجز من قاعدة البيانات: ${rpcError.message}`);
          setLoading(false);
        }
        return;
      }
      const rows = (data ?? []) as FeedRow[];
      if (rows.length === 0 && !followingOnly && !activeSearch.trim() && !routeVideoId) {
        const { data: reason, error: reasonError } = await supabase.rpc('get_qamar_feed_empty_reason', { p_profile_id: profileId });
        if (generation === generationRef.current && !reasonError) setEmptyReason(typeof reason === 'string' ? reason : null);
      }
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
  }, [profileId, activeSearch, routeVideoId, followingOnly, feedVersion, signedRows]);

  const loadMore = useCallback(async () => {
    if (!supabase || loadingMoreRef.current || !hasMore) return;
    const generation = generationRef.current;
    const offset = videos.length;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError('');
    try {
      const { data, error: rpcError } = await supabase.rpc('get_qamar_feed_v2', {
        p_profile_id: profileId,
        p_search: activeSearch.trim() || null,
        p_limit: PAGE_SIZE,
        p_offset: offset,
        p_video_id: routeVideoId,
        p_following_only: followingOnly,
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
  }, [activeSearch, followingOnly, hasMore, profileId, routeVideoId, signedRows, videos.length]);

  useEffect(() => {
    const list = listRef.current;
    const sentinel = paginationRef.current;
    if (!list || !sentinel || !hasMore || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { root: list, rootMargin: '0px 0px 100% 0px', threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadMore, loading, videos.length]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let frame = 0;
    const updateActiveCard = () => {
      frame = 0;
      const listRect = list.getBoundingClientRect();
      const listCenter = listRect.top + listRect.height / 2;
      let nearestId: string | null = null;
      let nearestDistance = Number.POSITIVE_INFINITY;
      list.querySelectorAll<HTMLElement>('.qf-card[data-video-id]').forEach((card) => {
        const rect = card.getBoundingClientRect();
        const center = rect.top + rect.height / 2;
        const distance = Math.abs(center - listCenter);
        if (rect.bottom > listRect.top && rect.top < listRect.bottom && distance < nearestDistance) {
          nearestId = card.dataset.videoId ?? null;
          nearestDistance = distance;
        }
      });
      setActiveVideoId(nearestId);
    };
    const scheduleUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(updateActiveCard);
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(scheduleUpdate, {
      root: list,
      threshold: [0, 0.25, 0.5, 0.6, 0.75, 1],
    });
    list.querySelectorAll<HTMLElement>('.qf-card[data-video-id]').forEach((card) => observer?.observe(card));
    list.addEventListener('scroll', scheduleUpdate, { passive: true });
    scheduleUpdate();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      list.removeEventListener('scroll', scheduleUpdate);
      observer?.disconnect();
    };
  }, [videos]);

  useEffect(() => {
    for (const video of Object.values(videoRefs.current)) {
      if (!video) continue;
      if (video.dataset.videoId === activeVideoId && manuallyPausedVideoId !== activeVideoId) {
        video.muted = !soundEnabled;
        void video.play().catch(() => {
          if (soundEnabled) {
            video.muted = true;
            setSoundEnabled(false);
            setSoundAutoplayBlocked(true);
            void video.play().catch(() => setManuallyPausedVideoId(video.dataset.videoId ?? null));
          } else {
            setManuallyPausedVideoId(video.dataset.videoId ?? null);
          }
        });
      } else {
        video.pause();
      }
    }
  }, [activeVideoId, manuallyPausedVideoId, soundEnabled, videos]);

  useEffect(() => {
    setManuallyPausedVideoId(null);
    setSoundAutoplayBlocked(false);
  }, [activeVideoId]);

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

  const toggleCreatorFollow = async (video: FeedVideo) => {
    if (!supabase || !video.can_follow_creator) return;
    setActionErrors((current) => ({ ...current, [video.id]: '' }));
    setFollowBusyIds((current) => ({ ...current, [video.id]: true }));
    const { error: followError } = await supabase.rpc('toggle_qamar_creator_follow', {
      p_video_id: video.id,
      p_profile_id: profileId,
    });
    if (followError) {
      setActionErrors((current) => ({ ...current, [video.id]: `تعذر تحديث المتابعة: ${followError.message}` }));
      setFollowBusyIds((current) => ({ ...current, [video.id]: false }));
      return;
    }
    setFeedVersion((current) => current + 1);
    setFollowBusyIds((current) => ({ ...current, [video.id]: false }));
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
          <span className="qf-eyebrow">{followingOnly ? 'مساحة المتابعة' : 'مساحة قمر'}</span>
          <h2 className="qf-heading">{followingOnly ? 'المتابَعون' : 'لقطات ومقاطع'}</h2>
          <p className="qf-subheading">{followingOnly ? 'فيديوهات معتمدة من الحسابات التي تتابعها.' : 'شاهد، تفاعل، وشارك ما يلهمك.'}</p>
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
      {!loading && videos.length === 0 && !error && <div className="qf-empty"><h3>{followingOnly ? 'لا توجد فيديوهات من الحسابات التي تتابعها بعد' : 'لا توجد فيديوهات هنا بعد'}</h3><p>{activeSearch ? 'جرّب عبارة بحث أخرى.' : followingOnly ? 'تابع منشئاً من الصفحة الرئيسية لتظهر مقاطعه المعتمدة هنا.' : emptyReason ? emptyReasonMessage(emptyReason) : 'عد لاحقاً لاكتشاف مقاطع جديدة.'}</p>{!followingOnly && !activeSearch && onEditPreferences && <button type="button" className="qf-empty-action" onClick={onEditPreferences}>مراجعة تفضيلات المشاهدة</button>}</div>}

      <div className="qf-list" ref={listRef}>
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
                  onClick={() => {
                    if (activeVideoId !== video.id) return;
                    setManuallyPausedVideoId((current) => current === video.id ? null : video.id);
                  }}
                  onError={() => setActionErrors((current) => ({ ...current, [video.id]: 'تعذر تشغيل الفيديو. قد تكون صلاحية رابط المشاهدة انتهت؛ أعد تحميل الموجز.' }))}
                />
              ) : <div className="qf-media-error" role="status">{video.mediaError ?? 'الفيديو غير متاح حالياً.'}</div>}
              {video.videoUrl && manuallyPausedVideoId === video.id && <button className="qf-play-toggle" type="button" onClick={() => setManuallyPausedVideoId(null)} aria-label="استئناف تشغيل الفيديو"><Play size={28} fill="currentColor" aria-hidden="true" /></button>}
              <div className="qf-video-caption">
                <button className="qf-creator-link" type="button" onClick={() => openCreatorProfile(video.creator_id)} aria-label={`فتح ملف المنشئ ${video.creator_display_name}`}>
                  <span className="qf-creator-link-avatar">{video.creatorAvatarUrl ? <img src={video.creatorAvatarUrl} alt="" referrerPolicy="no-referrer" /> : <CircleUserRound size={20} aria-hidden="true" />}</span>
                  <span>{video.creator_display_name}</span>
                </button>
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
                {video.can_follow_creator && <button className={`qf-action${video.viewer_follows_creator ? ' qf-is-active' : ''}`} type="button" onClick={() => void toggleCreatorFollow(video)} disabled={followBusyIds[video.id]} aria-pressed={video.viewer_follows_creator} aria-label={video.viewer_follows_creator ? 'إلغاء متابعة المنشئ' : 'متابعة المنشئ'}>
                  {video.viewer_follows_creator ? <UserCheck size={21} aria-hidden="true" /> : <UserPlus size={21} aria-hidden="true" />}<span>{followBusyIds[video.id] ? 'جارٍ التحديث' : video.viewer_follows_creator ? 'تتابع' : 'متابعة'}</span>
                </button>}
                <button className="qf-action" type="button" onClick={() => {
                  const player = videoRefs.current[video.id];
                  if (soundEnabled) {
                    if (player) player.muted = true;
                    setSoundEnabled(false);
                    setSoundAutoplayBlocked(false);
                  } else {
                    setSoundAutoplayBlocked(false);
                    if (player) {
                      player.muted = false;
                      void player.play().then(() => setSoundEnabled(true)).catch(() => {
                        player.muted = true;
                        setSoundEnabled(false);
                        setSoundAutoplayBlocked(true);
                      });
                    } else setSoundEnabled(true);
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
        {hasMore && <button ref={paginationRef} className="qf-load-more qf-feed-pagination" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'جارٍ تحميل المزيد…' : 'تحميل المزيد'}</button>}
      </div>

      {soundAutoplayBlocked && activeVideoId && <button className="qf-audio-blocked-hint" type="button" onClick={() => {
        const player = videoRefs.current[activeVideoId];
        if (!player) return;
        player.muted = false;
        void player.play().then(() => { setSoundEnabled(true); setSoundAutoplayBlocked(false); }).catch(() => {
          player.muted = true;
          setActionErrors((current) => ({ ...current, [activeVideoId]: 'منع المتصفح التشغيل المسموع التلقائي. استخدم زر الصوت للمحاولة مرة أخرى.' }));
        });
      }}><Volume2 size={16} /> اضغط لتشغيل الصوت</button>}

      {creatorProfileId && <CreatorProfile
        creatorId={creatorProfileId}
        profileId={profileId}
        onClose={closeCreatorProfile}
        onOpenVideo={openVideoFromCreatorProfile}
        onNavigate={navigateFromCreatorProfile}
      />}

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

function emptyReasonMessage(reason: string) {
  const messages: Record<string, string> = {
    no_approved_videos: 'لا توجد فيديوهات اجتازت مراجعة الأدمن بعد. لن نعرض فيديو غير معتمد.',
    no_age_safe_match: 'لا توجد فيديوهات معتمدة مناسبة للفئة العمرية المحددة حالياً.',
    no_language_match: 'لا توجد فيديوهات معتمدة تطابق اللغات المختارة حالياً.',
    no_audio_match: 'لا توجد فيديوهات معتمدة تطابق إعدادات الصوت والموسيقى المختارة حالياً.',
    no_source_match: 'لا توجد فيديوهات معتمدة تطابق مصدر المحتوى المختار حالياً.',
    preferences_or_categories: 'لا توجد فيديوهات معتمدة تطابق كل تفضيلات وفئات ملف المشاهدة حالياً.',
  };
  return messages[reason] ?? 'لا توجد فيديوهات معتمدة تطابق ملف المشاهدة حالياً.';
}

function getRouteCreatorId(): string | null {
  const raw = new URLSearchParams(window.location.search).get('creator');
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw);
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value : null;
  } catch {
    return null;
  }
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
