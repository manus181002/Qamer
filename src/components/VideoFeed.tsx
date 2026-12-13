import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertTriangle, Bookmark, Check, ChevronUp, Clock3, Flag, Heart, MessageCircle, MoonStar, Play,
  Plus, RefreshCw, Search, Share2, ShieldCheck, Sparkles, UserCheck, UserPlus,
  UsersRound, Volume2, VolumeX, X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { CreatorProfile } from './CreatorProfile';
import { NotificationCenter } from './NotificationCenter';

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
  category_labels: string[] | null;
  target_age_bands: string[] | null;
  content_source: string | null;
  audio_policy: string | null;
};

type FeedVideo = FeedRow & {
  videoUrl: string | null;
  signedAt: number;
  creatorAvatarUrl: string | null;
  mediaError?: string;
};

type CommentRow = { id: string; body: string; created_at: string };
type WatchStatus = {
  daily_limit_minutes: number | null;
  bonus_minutes: number;
  seconds_watched: number;
  remaining_seconds: number | null;
};
type WatchRow = WatchStatus;
type AppTab = 'home' | 'following' | 'education' | 'upload' | 'profile' | 'account';
type Mode = 'adult' | 'child';
type Props = {
  userId: string;
  profileId: string;
  profileName: string;
  mode: Mode;
  followingOnly?: boolean;
  onSwitchFeed?: (following: boolean) => void;
  onEditPreferences?: () => void;
  onNavigate: (tab: AppTab) => void;
};

const PAGE_SIZE = 20;
const SOUND_KEY = 'qamar-sound-preference';
const HINT_KEY = 'qamar-feed-hint-seen';
const SIGNED_URL_TTL_SECONDS = 900;

export function VideoFeed({
  userId,
  profileId,
  profileName,
  mode,
  followingOnly = false,
  onSwitchFeed,
  onEditPreferences,
  onNavigate,
}: Props) {
  const [search, setSearch] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [videos, setVideos] = useState<FeedVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [emptyReason, setEmptyReason] = useState<string | null>(null);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() => readSoundPreference());
  const [manuallyPausedVideoId, setManuallyPausedVideoId] = useState<string | null>(null);
  const [followBusyCreator, setFollowBusyCreator] = useState<string | null>(null);
  const [feedVersion, setFeedVersion] = useState(0);
  const [toast, setToast] = useState('');
  const [commentVideoId, setCommentVideoId] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentNotice, setCommentNotice] = useState('');
  const [shareVideoId, setShareVideoId] = useState<string | null>(null);
  const [reportVideoId, setReportVideoId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('inappropriate_for_age');
  const [reportDetails, setReportDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState('');
  const [creatorProfileId, setCreatorProfileId] = useState<string | null>(() => getRouteCreatorId());
  const [routeVideoId, setRouteVideoId] = useState<string | null>(() => getRouteVideoId());
  const [activeProgress, setActiveProgress] = useState(0);
  const [burst, setBurst] = useState<{ id: string; x: number; y: number; key: number } | null>(null);
  const [watchStatus, setWatchStatus] = useState<WatchStatus | null>(null);
  const [watchBlocked, setWatchBlocked] = useState(false);
  const [extraRequest, setExtraRequest] = useState<{ status: string; minutes: number } | null>(null);
  const [extraBusy, setExtraBusy] = useState(false);
  const [extraError, setExtraError] = useState('');
  const [showHint, setShowHint] = useState(() => !readHintSeen());

  const generationRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const normalOffsetRef = useRef(0);
  const videosRef = useRef<FeedVideo[]>([]);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeVideoIdRef = useRef<string | null>(null);
  const watchBlockedRef = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  const profileIdRef = useRef(profileId);
  const sessionStartInFlightRef = useRef(new Set<string>());
  const heartbeatInFlightRef = useRef(new Set<string>());
  const refreshingUrlsRef = useRef<Set<string>>(new Set());
  const viewTimersRef = useRef<Record<string, number>>({});
  const viewRecordedRef = useRef<Set<string>>(new Set());
  const tapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ id: string; time: number } | null>(null);
  const tapStartRef = useRef<{ x: number; y: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => { videosRef.current = videos; }, [videos]);
  useEffect(() => { activeVideoIdRef.current = activeVideoId; }, [activeVideoId]);
  useEffect(() => { watchBlockedRef.current = watchBlocked; }, [watchBlocked]);
  profileIdRef.current = profileId;

  useEffect(() => () => {
    Object.values(viewTimersRef.current).forEach((timer) => window.clearTimeout(timer));
    viewTimersRef.current = {};
  }, []);

  const scheduleViewRecord = useCallback((videoId: string) => {
    const client = supabase;
    if (!client || viewRecordedRef.current.has(videoId) || viewTimersRef.current[videoId]) return;
    viewTimersRef.current[videoId] = window.setTimeout(() => {
      delete viewTimersRef.current[videoId];
      if (activeVideoIdRef.current !== videoId || watchBlockedRef.current || viewRecordedRef.current.has(videoId)) return;
      viewRecordedRef.current.add(videoId);
      void client.rpc('record_qamar_video_view', { p_video_id: videoId, p_profile_id: profileId }).then(({ error }) => {
        if (error) {
          viewRecordedRef.current.delete(videoId);
          console.warn('تعذر تسجيل المشاهدة:', error.message);
        }
      });
    }, 3000);
  }, [profileId]);

  const cancelViewRecord = useCallback((videoId: string) => {
    const timer = viewTimersRef.current[videoId];
    if (timer) {
      window.clearTimeout(timer);
      delete viewTimersRef.current[videoId];
    }
  }, []);

  useEffect(() => {
    if (!activeVideoId || watchBlocked) return;
    const element = videoRefs.current[activeVideoId];
    if (element && !element.paused) scheduleViewRecord(activeVideoId);
  }, [activeVideoId, videos, watchBlocked, scheduleViewRecord]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3800);
  }, []);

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
    window.history.pushState({}, '', `/watch/${encodeURIComponent(videoId)}`);
    setRouteVideoId(videoId);
    setFeedVersion((current) => current + 1);
  }, []);

  useEffect(() => {
    const syncRoute = () => {
      setCreatorProfileId(getRouteCreatorId());
      setRouteVideoId(getRouteVideoId());
    };
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  useEffect(() => {
    if (!toastTimerRef.current) return;
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  const signedRows = useCallback(async (rows: FeedRow[]): Promise<FeedVideo[]> => {
    const client = supabase;
    if (!client) {
      return rows.map((row) => ({
        ...row,
        videoUrl: null,
        signedAt: Date.now(),
        creatorAvatarUrl: null,
        mediaError: 'إعداد خدمة الفيديو غير مكتمل.',
      }));
    }
    return Promise.all(rows.map(async (row) => {
      const [videoResult, avatarResult] = await Promise.all([
        client.storage.from('qamar-videos').createSignedUrl(row.storage_path, SIGNED_URL_TTL_SECONDS),
        row.creator_avatar_path
          ? client.storage.from('qamar-creator-avatars').createSignedUrl(row.creator_avatar_path, SIGNED_URL_TTL_SECONDS)
          : Promise.resolve({ data: null, error: null }),
      ]);
      return {
        ...row,
        videoUrl: videoResult.data?.signedUrl ?? null,
        signedAt: Date.now(),
        creatorAvatarUrl: avatarResult.data?.signedUrl ?? null,
        mediaError: videoResult.error ? 'تعذر تجهيز تشغيل الفيديو. حاول تحديث الموجز.' : undefined,
      };
    }));
  }, []);

  const fetchFeedPage = useCallback(async (
    offset: number,
    searchTerm: string,
    videoId: string | null,
  ): Promise<FeedRow[]> => {
    if (!supabase) throw new Error('إعداد Supabase غير مكتمل.');
    const args = {
      p_profile_id: profileId,
      p_search: searchTerm.trim() || null,
      p_limit: PAGE_SIZE,
      p_offset: offset,
      p_video_id: videoId,
      p_following_only: followingOnly,
    };
    const { data, error: rpcError } = await supabase.rpc('get_qamar_feed_v3', args);
    if (!rpcError) return (data ?? []) as FeedRow[];
    if (rpcError.code === 'PGRST202' || rpcError.message.includes('get_qamar_feed_v3')) {
      const legacy = await supabase.rpc('get_qamar_feed_v2', {
        p_profile_id: profileId,
        p_search: args.p_search,
        p_limit: PAGE_SIZE,
        p_offset: offset,
        p_video_id: videoId,
        p_following_only: followingOnly,
      });
      if (legacy.error) throw legacy.error;
      return ((legacy.data ?? []) as FeedRow[]).map((row) => ({
        ...row,
        category_labels: [],
        target_age_bands: [],
        content_source: null,
        audio_policy: null,
      }));
    }
    throw rpcError;
  }, [profileId, followingOnly]);

  useEffect(() => {
    const generation = ++generationRef.current;
    loadingMoreRef.current = false;
    normalOffsetRef.current = 0;
    setVideos([]);
    setHasMore(false);
    setError('');
    setEmptyReason(null);
    setActiveVideoId(null);
    setManuallyPausedVideoId(null);
    setActiveProgress(0);
    setLoading(true);

    void (async () => {
      try {
        const focusVideoId = activeSearch.trim() ? null : routeVideoId;
        const targetRows = focusVideoId
          ? await fetchFeedPage(0, activeSearch, focusVideoId)
          : [];
        if (generation !== generationRef.current) return;
        const rows = await fetchFeedPage(0, activeSearch, null);
        if (generation !== generationRef.current) return;
        normalOffsetRef.current = rows.length;
        const merged = targetRows.length
          ? [targetRows[0], ...rows.filter((row) => row.id !== targetRows[0].id)]
          : rows;
        if (merged.length === 0 && !followingOnly && !activeSearch.trim() && !focusVideoId) {
          const { data: reason, error: reasonError } = await supabase?.rpc('get_qamar_feed_empty_reason', { p_profile_id: profileId }) ?? { data: null, error: null };
          if (generation === generationRef.current && !reasonError) {
            setEmptyReason(typeof reason === 'string' ? reason : null);
          }
        }
        const prepared = await signedRows(merged);
        if (generation !== generationRef.current) return;
        setVideos(prepared);
        setHasMore(rows.length === PAGE_SIZE);
        setLoading(false);
      } catch (cause) {
        if (generation !== generationRef.current) return;
        setError(`تعذر تحميل الموجز: ${errorMessage(cause)}`);
        setLoading(false);
      }
    })();

    return () => { generationRef.current += 1; };
  }, [profileId, activeSearch, routeVideoId, followingOnly, feedVersion, fetchFeedPage, signedRows]);

  const loadMore = useCallback(async () => {
    if (!supabase || loadingMoreRef.current || !hasMore) return;
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const rows = await fetchFeedPage(normalOffsetRef.current, activeSearch, null);
      if (generation !== generationRef.current) return;
      normalOffsetRef.current += rows.length;
      const prepared = await signedRows(rows);
      if (generation !== generationRef.current) return;
      setVideos((current) => {
        const known = new Set(current.map((video) => video.id));
        return [...current, ...prepared.filter((video) => !known.has(video.id))];
      });
      setHasMore(rows.length === PAGE_SIZE);
    } catch (cause) {
      if (generation === generationRef.current) showToast(`تعذر تحميل المزيد: ${errorMessage(cause)}`);
    } finally {
      loadingMoreRef.current = false;
      if (generation === generationRef.current) setLoadingMore(false);
    }
  }, [activeSearch, fetchFeedPage, hasMore, showToast, signedRows]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onScrollEnd = () => {
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - list.clientHeight * 1.2) void loadMore();
    };
    list.addEventListener('scroll', onScrollEnd, { passive: true });
    return () => list.removeEventListener('scroll', onScrollEnd);
  }, [loadMore]);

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
      list.querySelectorAll<HTMLElement>('.qcard[data-video-id]').forEach((card) => {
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
      threshold: [0, 0.25, 0.5, 0.75, 1],
    });
    list.querySelectorAll<HTMLElement>('.qcard[data-video-id]').forEach((card) => observer?.observe(card));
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
      const id = video.dataset.videoId ?? null;
      if (id === activeVideoId && manuallyPausedVideoId !== id && !watchBlocked) {
        video.muted = !soundEnabled;
        if (video.paused) {
          void video.play().catch(() => {
            if (!video.muted) {
              video.muted = true;
              setSoundEnabled(false);
              writeSoundPreference(false);
              void video.play().catch(() => setManuallyPausedVideoId(id));
            } else {
              setManuallyPausedVideoId(id);
            }
          });
        }
      } else if (!video.paused) {
        video.pause();
      }
    }
  }, [activeVideoId, manuallyPausedVideoId, soundEnabled, videos, watchBlocked]);

  useEffect(() => {
    setManuallyPausedVideoId(null);
    setActiveProgress(0);
  }, [activeVideoId]);

  useEffect(() => {
    if (!routeVideoId || loading) return;
    const timer = window.setTimeout(() => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.qcard[data-video-id]'));
      cards.find((card) => card.dataset.videoId === routeVideoId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [routeVideoId, loading, videos.length]);

  useEffect(() => {
    if (!showHint) return;
    const timer = window.setTimeout(() => markHintSeen(), 6500);
    return () => window.clearTimeout(timer);
  }, [showHint]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !showHint) return;
    const onScroll = () => {
      if (list.scrollTop > 24) {
        markHintSeen();
        setShowHint(false);
      }
    };
    list.addEventListener('scroll', onScroll, { passive: true });
    return () => list.removeEventListener('scroll', onScroll);
  }, [showHint]);

  const applyWatchRow = useCallback((row: WatchRow | null | undefined) => {
    if (!row) return;
    setWatchStatus({
      daily_limit_minutes: row.daily_limit_minutes,
      bonus_minutes: row.bonus_minutes ?? 0,
      seconds_watched: row.seconds_watched,
      remaining_seconds: row.remaining_seconds,
    });
    const blocked = row.remaining_seconds !== null && row.remaining_seconds <= 0;
    setWatchBlocked(blocked);
    if (!blocked) setExtraRequest(null);
  }, []);

  const checkWatchStatus = useCallback(async () => {
    if (!supabase) return;
    const { data, error: statusError } = await supabase.rpc('get_qamar_watch_status', { p_profile_id: profileId });
    if (statusError) return;
    const row = (Array.isArray(data) ? data[0] : data) as WatchRow | null;
    applyWatchRow(row);
  }, [applyWatchRow, profileId]);

  useEffect(() => {
    sessionIdRef.current = null;
    setWatchStatus(null);
    setWatchBlocked(false);
    setExtraRequest(null);
    setExtraError('');
    void checkWatchStatus();
  }, [checkWatchStatus]);

  useEffect(() => {
    if (!watchBlocked) return;
    const timer = window.setInterval(() => { void checkWatchStatus(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [watchBlocked, checkWatchStatus]);

  useEffect(() => {
    if (!watchBlocked || !supabase) return;
    let active = true;
    void supabase.rpc('get_qamar_watch_time_requests', { p_profile_id: profileId }).then(({ data }) => {
      if (!active || !Array.isArray(data)) return;
      const pending = data.find((row) => row.status === 'pending') as { requested_minutes: number } | undefined;
      if (pending) setExtraRequest({ status: 'pending', minutes: pending.requested_minutes });
    });
    return () => { active = false; };
  }, [watchBlocked, profileId]);

  const ensureSession = useCallback(async () => {
    const requestedProfileId = profileId;
    if (!supabase || sessionIdRef.current || watchBlockedRef.current || sessionStartInFlightRef.current.has(requestedProfileId)) return;
    sessionStartInFlightRef.current.add(requestedProfileId);
    try {
      const { data, error: sessionError } = await supabase.rpc('start_qamar_watch_session', { p_profile_id: requestedProfileId });
      if (profileIdRef.current !== requestedProfileId) return;
      if (sessionError) {
        if (sessionError.message.includes('account_suspended')) window.dispatchEvent(new Event('qamar-account-suspended'));
        return;
      }
      const row = (Array.isArray(data) ? data[0] : data) as {
        session_id: string | null;
        allowed: boolean;
        remaining_seconds: number | null;
        daily_limit_minutes: number | null;
        bonus_minutes: number | null;
        seconds_watched: number;
      } | null;
      if (!row) return;
      applyWatchRow({
        daily_limit_minutes: row.daily_limit_minutes,
        bonus_minutes: row.bonus_minutes ?? 0,
        seconds_watched: row.seconds_watched,
        remaining_seconds: row.remaining_seconds,
      });
      if (!row.allowed) {
        setWatchBlocked(true);
        return;
      }
      sessionIdRef.current = row.session_id;
    } finally {
      sessionStartInFlightRef.current.delete(requestedProfileId);
    }
  }, [applyWatchRow, profileId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const sessionId = sessionIdRef.current;
      const activeId = activeVideoIdRef.current;
      const player = activeId ? videoRefs.current[activeId] : null;
      if (!sessionId || !player || player.paused || document.visibilityState !== 'visible' || !supabase || heartbeatInFlightRef.current.has(sessionId)) return;
      heartbeatInFlightRef.current.add(sessionId);
      void (async () => {
        try {
          const { data, error: beatError } = await supabase.rpc('heartbeat_qamar_watch_session', { p_session_id: sessionId, p_seconds: 10 });
          if (beatError) {
            if (beatError.message.includes('account_suspended')) {
              window.dispatchEvent(new Event('qamar-account-suspended'));
            } else if (beatError.message.includes('watch_session_ended') || beatError.message.includes('watch_session_expired')) {
              if (sessionIdRef.current === sessionId) {
                sessionIdRef.current = null;
                void ensureSession();
              }
            }
            return;
          }
          const row = (Array.isArray(data) ? data[0] : data) as {
            remaining_seconds: number | null;
            daily_limit_minutes: number | null;
            seconds_watched: number;
          } | null;
          if (!row) return;
          setWatchStatus((current) => ({
            daily_limit_minutes: row.daily_limit_minutes,
            bonus_minutes: current?.bonus_minutes ?? 0,
            seconds_watched: row.seconds_watched,
            remaining_seconds: row.remaining_seconds,
          }));
          if (row.remaining_seconds !== null && row.remaining_seconds <= 0) setWatchBlocked(true);
        } catch {
          // Network failures are retried by the next interval tick.
        } finally {
          heartbeatInFlightRef.current.delete(sessionId);
        }
      })();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [ensureSession]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      const sessionId = sessionIdRef.current;
      if (sessionId && supabase) {
        void supabase.rpc('heartbeat_qamar_watch_session', { p_session_id: sessionId, p_seconds: 0 });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    if (!watchBlocked) return;
    const sessionId = sessionIdRef.current;
    sessionIdRef.current = null;
    if (sessionId && supabase) void supabase.rpc('end_qamar_watch_session', { p_session_id: sessionId });
    Object.values(videoRefs.current).forEach((player) => player?.pause());
  }, [watchBlocked]);

  useEffect(() => () => {
    const sessionId = sessionIdRef.current;
    if (sessionId && supabase) void supabase.rpc('end_qamar_watch_session', { p_session_id: sessionId });
  }, []);

  const askForExtraTime = async () => {
    if (!supabase) return;
    setExtraBusy(true);
    setExtraError('');
    const { data, error: requestError } = await supabase.rpc('request_qamar_extra_time', {
      p_profile_id: profileId,
      p_minutes: 10,
    });
    setExtraBusy(false);
    if (requestError) {
      setExtraError('تعذر إرسال الطلب الآن. تأكد من الاتصال وحاول مرة أخرى.');
      return;
    }
    const row = (Array.isArray(data) ? data[0] : data) as { status: string; requested_minutes: number } | null;
    if (row) setExtraRequest({ status: row.status, minutes: row.requested_minutes });
  };

  const refreshVideoUrl = useCallback(async (videoId: string) => {
    if (!supabase || refreshingUrlsRef.current.has(videoId)) return false;
    const video = videosRef.current.find((item) => item.id === videoId);
    if (!video) return false;
    refreshingUrlsRef.current.add(videoId);
    const { data, error: urlError } = await supabase.storage
      .from('qamar-videos')
      .createSignedUrl(video.storage_path, SIGNED_URL_TTL_SECONDS);
    refreshingUrlsRef.current.delete(videoId);
    if (urlError || !data?.signedUrl) return false;
    setVideos((current) => current.map((item) => item.id === videoId
      ? { ...item, videoUrl: data.signedUrl, signedAt: Date.now(), mediaError: undefined }
      : item));
    return true;
  }, []);

  useEffect(() => {
    if (!activeVideoId) return;
    const timer = window.setInterval(() => {
      const video = videosRef.current.find((item) => item.id === activeVideoId);
      if (video && Date.now() - video.signedAt > 8 * 60 * 1000) void refreshVideoUrl(activeVideoId);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [activeVideoId, refreshVideoUrl]);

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
      const { data, error: commentsRpcError } = await supabase.rpc('get_video_comments', {
        p_video_id: commentVideoId,
        p_limit: 50,
      });
      if (cancelled) return;
      if (commentsRpcError) setCommentsError('تعذر تحميل التعليقات الآن. حاول مرة أخرى.');
      else setComments((data ?? []) as CommentRow[]);
      setCommentsLoading(false);
    })();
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.qcard[data-video-id]'));
      const index = cards.findIndex((card) => card.dataset.videoId === activeVideoId);
      if (index < 0) return;
      const next = event.key === 'ArrowDown' ? cards[index + 1] : cards[index - 1];
      if (next) {
        event.preventDefault();
        next.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeVideoId]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActiveSearch(search.trim());
    setSearchOpen(false);
  };

  const clearSearch = () => {
    setSearch('');
    setActiveSearch('');
  };

  const refreshFeed = () => {
    setFeedVersion((current) => current + 1);
  };

  const toggleReaction = async (video: FeedVideo, kind: 'like' | 'save') => {
    if (!supabase) {
      showToast('إعداد Supabase غير مكتمل.');
      return;
    }
    const next = kind === 'like' ? !video.viewer_liked : !video.viewer_saved;
    setVideos((current) => current.map((item) => {
      if (item.id !== video.id) return item;
      if (kind === 'like') return { ...item, viewer_liked: next, like_count: Math.max(0, item.like_count + (next ? 1 : -1)) };
      return { ...item, viewer_saved: next };
    }));
    const procedure = kind === 'like' ? 'toggle_qamar_like' : 'toggle_qamar_save';
    const { data, error: actionError } = await supabase.rpc(procedure, {
      p_video_id: video.id,
      p_profile_id: profileId,
    });
    if (actionError) {
      setVideos((current) => current.map((item) => {
        if (item.id !== video.id) return item;
        if (kind === 'like') return { ...item, viewer_liked: !next, like_count: Math.max(0, item.like_count + (next ? -1 : 1)) };
        return { ...item, viewer_saved: !next };
      }));
      showToast(`تعذر تحديث ${kind === 'like' ? 'الإعجاب' : 'الحفظ'}. حاول مرة أخرى.`);
      return;
    }
    const enabled = Boolean(data);
    if (enabled !== next) {
      setVideos((current) => current.map((item) => {
        if (item.id !== video.id) return item;
        if (kind === 'like') return { ...item, viewer_liked: enabled, like_count: Math.max(0, item.like_count + (enabled ? 1 : -1)) };
        return { ...item, viewer_saved: enabled };
      }));
    }
    if (kind === 'save' && enabled) showToast('تم حفظ الفيديو في مساحتك الخاصة.');
  };

  const toggleCreatorFollow = async (video: FeedVideo) => {
    if (!supabase || !video.can_follow_creator || followBusyCreator === video.creator_id) return;
    const next = !video.viewer_follows_creator;
    setFollowBusyCreator(video.creator_id);
    setVideos((current) => current.map((item) => item.creator_id === video.creator_id
      ? { ...item, viewer_follows_creator: next }
      : item));
    const { error: followError } = await supabase.rpc('toggle_qamar_creator_follow', {
      p_video_id: video.id,
      p_profile_id: profileId,
    });
    setFollowBusyCreator(null);
    if (followError) {
      setVideos((current) => current.map((item) => item.creator_id === video.creator_id
        ? { ...item, viewer_follows_creator: !next }
        : item));
      showToast('تعذر تحديث المتابعة. حاول مرة أخرى.');
      return;
    }
    if (followingOnly && !next) setFeedVersion((current) => current + 1);
  };

  const sendComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = commentBody.trim();
    if (!body) { setCommentsError('اكتب تعليقاً قبل الإرسال.'); return; }
    if (body.length > 1000) { setCommentsError('التعليق أطول من الحد المسموح (1000 حرف).'); return; }
    if (!supabase || !commentVideoId) { setCommentsError('تعذر إرسال التعليق الآن.'); return; }
    setCommentBusy(true);
    setCommentsError('');
    setCommentNotice('');
    const { error: commentError } = await supabase.rpc('submit_video_comment', {
      p_video_id: commentVideoId,
      p_profile_id: profileId,
      p_body: body,
    });
    if (commentError) setCommentsError('تعذر إرسال التعليق. حاول مرة أخرى.');
    else {
      setCommentBody('');
      setCommentNotice('تم إرسال تعليقك، وسيظهر بعد مراجعة الأدمن.');
    }
    setCommentBusy(false);
  };

  const shareVideo = async (video: FeedVideo) => {
    const url = `${window.location.origin}/watch/${encodeURIComponent(video.id)}`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: video.title, url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        showToast('تم نسخ رابط المشاهدة.');
      } else {
        showToast('تعذر نسخ الرابط في هذا المتصفح.');
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      showToast('تعذرت مشاركة الرابط. حاول مرة أخرى.');
    }
  };

  const submitVideoReport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !reportVideoId) { setReportError('تعذر إرسال البلاغ الآن.'); return; }
    setReportBusy(true); setReportError('');
    const { error: reportSubmitError } = await supabase.rpc('submit_qamar_video_report', {
      p_video_id: reportVideoId,
      p_profile_id: profileId,
      p_reason: reportReason,
      p_details: mode === 'adult' ? reportDetails.trim() || null : null,
    });
    setReportBusy(false);
    if (reportSubmitError) {
      setReportError(reportSubmitError.message.includes('audience_profile_not_owned')
        ? 'تعذر التحقق من ملف المشاهدة. حدّث الصفحة وحاول مرة أخرى.'
        : 'لم نتمكن من إرسال البلاغ. تأكد من تحديث قاعدة البيانات ثم حاول مرة أخرى.');
      return;
    }
    setReportVideoId(null); setReportDetails(''); setReportReason('inappropriate_for_age');
    showToast('تم إرسال البلاغ لفريق المراجعة. شكراً لمساعدتنا في الحفاظ على أمان قمر.');
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    writeSoundPreference(next);
    Object.values(videoRefs.current).forEach((player) => { if (player) player.muted = !next; });
    if (next) {
      const activeId = activeVideoIdRef.current;
      const player = activeId ? videoRefs.current[activeId] : null;
      if (player) {
        void player.play().catch(() => {
          setSoundEnabled(false);
          writeSoundPreference(false);
        });
      }
    }
  };

  const handleTap = (video: FeedVideo, event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = tapStartRef.current;
    tapStartRef.current = null;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 14) return;
    const now = Date.now();
    const last = lastTapRef.current;
    if (last && last.id === video.id && now - last.time < 320) {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      lastTapRef.current = null;
      const rect = event.currentTarget.getBoundingClientRect();
      setBurst({ id: video.id, x: event.clientX - rect.left, y: event.clientY - rect.top, key: now });
      window.setTimeout(() => setBurst((current) => current?.key === now ? null : current), 780);
      if (!video.viewer_liked) void toggleReaction(video, 'like');
      return;
    }
    lastTapRef.current = { id: video.id, time: now };
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      setManuallyPausedVideoId((current) => current === video.id ? null : video.id);
    }, 280);
  };

  const commentVideo = videos.find((video) => video.id === commentVideoId);
  const shareVideoTarget = videos.find((video) => video.id === shareVideoId);
  const activeIndex = videos.findIndex((video) => video.id === activeVideoId);
  const remainingMinutes = watchStatus?.remaining_seconds != null ? Math.ceil(watchStatus.remaining_seconds / 60) : null;
  const watchedMinutes = watchStatus ? Math.floor(watchStatus.seconds_watched / 60) : 0;
  const limitMinutes = watchStatus?.daily_limit_minutes ?? null;
  const showWatchChip = limitMinutes !== null && !watchBlocked;
  const nearlyDone = watchStatus?.remaining_seconds != null && watchStatus.remaining_seconds > 0 && watchStatus.remaining_seconds <= 60;

  return (
    <section className="qfeed" data-mode={mode} dir="rtl" aria-label="موجز الفيديوهات القصيرة">
      <div className="qfeed-glow" aria-hidden="true" />
      <div className="qfeed-stage">
        <header className="qfeed-top">
          <div className="qfeed-top-start">
            <span className="qfeed-logo"><MoonStar size={20} strokeWidth={2} /></span>
            <span className="qfeed-brand-copy">
              <strong>قمر</strong>
              {mode === 'child' && <small>وضع الأطفال</small>}
            </span>
          </div>

          {mode === 'adult' ? (
            <div className="qfeed-tabs" role="tablist" aria-label="نوع الموجز">
              <button type="button" role="tab" aria-selected={!followingOnly} className={!followingOnly ? 'active' : ''} onClick={() => onSwitchFeed?.(false)}>لك</button>
              <button type="button" role="tab" aria-selected={followingOnly} className={followingOnly ? 'active' : ''} onClick={() => onSwitchFeed?.(true)}>متابَعون</button>
            </div>
          ) : (
            <span className="qfeed-section-title">{followingOnly ? 'المتابَعون' : 'الرئيسية'}</span>
          )}

          <div className="qfeed-top-actions">
            <NotificationCenter userId={userId} />
            <button type="button" className="qfeed-icon-button" aria-label="ابحث في الفيديوهات" onClick={() => setSearchOpen((current) => !current)}><Search size={20} /></button>
            <button type="button" className="qfeed-icon-button" aria-label="تحديث الموجز" onClick={refreshFeed} disabled={loading}><RefreshCw size={19} className={loading ? 'qfeed-spin' : undefined} /></button>
          </div>
        </header>

        {showWatchChip && !searchOpen && !activeSearch && (
          <span className={`qfeed-time-chip qfeed-time-chip-float${nearlyDone ? ' is-low' : ''}`} title="الوقت المتبقي اليوم">
            <Clock3 size={13} /> {remainingMinutes} د
          </span>
        )}

        {searchOpen && (
          <form className="qfeed-search" role="search" onSubmit={submitSearch}>
            <Search size={18} aria-hidden="true" />
            <label className="qfeed-sr-only" htmlFor="qfeed-search-input">ابحث في الفيديوهات</label>
            <input
              id="qfeed-search-input"
              type="search"
              value={search}
              autoFocus
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ابحث عن موضوع أو عنوان"
            />
            <button type="submit">بحث</button>
            <button type="button" className="qfeed-search-close" onClick={() => setSearchOpen(false)} aria-label="إغلاق البحث"><X size={17} /></button>
          </form>
        )}

        {activeSearch && (
          <div className="qfeed-active-search">
            <span>نتائج البحث: {activeSearch}</span>
            <button type="button" onClick={clearSearch}><X size={14} /> مسح</button>
          </div>
        )}

        {nearlyDone && !watchBlocked && (
          <div className="qfeed-watch-note" role="status"><Clock3 size={15} /> باقي دقيقة واحدة على انتهاء وقت المشاهدة اليوم.</div>
        )}

        {loading && (
          <div className="qfeed-loading" role="status">
            <div className="qfeed-skeleton">
              <span className="qfeed-skeleton-moon"><MoonStar size={34} /></span>
              <span className="qfeed-skeleton-line wide" />
              <span className="qfeed-skeleton-line" />
              <span className="qfeed-skeleton-caption" />
            </div>
            <p>بنجهّز لك فيديوهات النهاردة…</p>
          </div>
        )}

        {!loading && error && (
          <div className="qfeed-state-card" role="alert">
            <span className="qfeed-state-icon is-error"><RefreshCw size={26} /></span>
            <h3>الموجز مش راضي يفتح</h3>
            <p>{error}</p>
            <button type="button" className="qfeed-state-button" onClick={refreshFeed}>حاول مرة أخرى</button>
          </div>
        )}

        {!loading && !error && videos.length === 0 && (
          <div className="qfeed-state-card">
            <span className="qfeed-state-icon"><MoonStar size={30} /></span>
            <h3>{activeSearch ? 'ملقيناش نتائج للبحث ده' : followingOnly ? 'لسه مفيش حاجات من المتابَعين' : `يلا نلاقي حاجات حلوة يا ${profileName || 'صاحبي'}`}</h3>
            <p>{activeSearch ? 'جرّب كلمة تانية أو ارجع للموجز كله.' : followingOnly ? 'تابع منشئ من الرئيسية عشان فيديوهاته المعتمدة تظهر هنا.' : emptyReason ? emptyReasonMessage(emptyReason) : 'مفيش فيديوهات جديدة مناسبة لملفك دلوقتي. جرّب تحدّث أو عدّل تفضيلاتك.'}</p>
            <div className="qfeed-state-actions">
              {activeSearch ? (
                <button type="button" className="qfeed-state-button" onClick={clearSearch}>رجوع للموجز</button>
              ) : (
                <button type="button" className="qfeed-state-button" onClick={refreshFeed}>تحديث</button>
              )}
              {!activeSearch && onEditPreferences && (
                <button type="button" className="qfeed-state-button ghost" onClick={onEditPreferences}>تعديل تفضيلاتي</button>
              )}
            </div>
          </div>
        )}

        {!loading && !error && videos.length > 0 && (
          <div className="qfeed-viewport" ref={listRef}>
            {videos.map((video, index) => {
              const isActive = video.id === activeVideoId;
              const isNext = index === activeIndex + 1;
              const categories = (video.category_labels ?? []).slice(0, 2);
              const hiddenCategories = Math.max(0, (video.category_labels ?? []).length - categories.length);
              return (
                <article className={`qcard${isActive ? ' is-active' : ''}`} data-video-id={video.id} key={video.id}>
                  {video.videoUrl ? (
                    <video
                      ref={(element) => { videoRefs.current[video.id] = element; }}
                      className="qcard-video"
                      data-video-id={video.id}
                      src={video.videoUrl}
                      muted={!soundEnabled}
                      loop
                      playsInline
                      preload={isActive || isNext ? 'auto' : 'metadata'}
                      controlsList="nodownload noplaybackrate noremoteplayback"
                      disablePictureInPicture
                      aria-label={video.title}
                      onPlaying={() => {
                        if (video.id !== activeVideoId) return;
                        void ensureSession();
                        scheduleViewRecord(video.id);
                      }}
                      onPause={() => cancelViewRecord(video.id)}
                      onTimeUpdate={(event) => {
                        if (video.id !== activeVideoId) return;
                        const duration = event.currentTarget.duration;
                        if (duration > 0) setActiveProgress(event.currentTarget.currentTime / duration);
                      }}
                      onError={() => {
                        const age = Date.now() - video.signedAt;
                        void (async () => {
                          if (age > 60_000 && await refreshVideoUrl(video.id)) return;
                          showToast('تعذر تشغيل الفيديو. جرّب تحديث الموجز.');
                        })();
                      }}
                    />
                  ) : (
                    <div className="qcard-media-fallback" role="status">
                      <MoonStar size={30} />
                      <p>{video.mediaError ?? 'الفيديو غير متاح حالياً.'}</p>
                      <button type="button" onClick={refreshFeed}>تحديث الموجز</button>
                    </div>
                  )}

                  <button
                    type="button"
                    className="qcard-tap"
                    aria-label={manuallyPausedVideoId === video.id ? 'استئناف الفيديو' : 'إيقاف الفيديو مؤقتاً أو النقر مرتين للإعجاب'}
                    onPointerDown={(event) => { tapStartRef.current = { x: event.clientX, y: event.clientY }; }}
                    onPointerUp={(event) => handleTap(video, event)}
                    onKeyDown={(event) => {
                      if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        setManuallyPausedVideoId((current) => current === video.id ? null : video.id);
                      }
                    }}
                  />

                  <div className="qcard-scrim" aria-hidden="true" />

                  {manuallyPausedVideoId === video.id && (
                    <span className="qcard-paused" aria-hidden="true"><Play size={34} fill="currentColor" /></span>
                  )}

                  {burst?.id === video.id && (
                    <span className="qcard-burst" style={{ left: burst.x, top: burst.y }} aria-hidden="true">
                      <Heart size={92} fill="currentColor" />
                    </span>
                  )}

                  <div className="qcard-actions" aria-label="تفاعلات الفيديو">
                    <div className="qcard-avatar-wrap">
                      <button type="button" className="qcard-avatar" onClick={() => openCreatorProfile(video.creator_id)} aria-label={`فتح ملف ${video.creator_display_name}`}>
                        {video.creatorAvatarUrl
                          ? <img src={video.creatorAvatarUrl} alt="" referrerPolicy="no-referrer" />
                          : <span>{creatorInitial(video.creator_display_name)}</span>}
                      </button>
                      {video.can_follow_creator && !video.viewer_follows_creator && (
                        <button
                          type="button"
                          className="qcard-follow-badge"
                          onClick={() => void toggleCreatorFollow(video)}
                          disabled={followBusyCreator === video.creator_id}
                          aria-label={`متابعة ${video.creator_display_name}`}
                        >
                          <Plus size={13} strokeWidth={3} />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      className={`qaction${video.viewer_liked ? ' is-liked' : ''}`}
                      onClick={() => void toggleReaction(video, 'like')}
                      aria-pressed={video.viewer_liked}
                      aria-label={video.viewer_liked ? 'إلغاء الإعجاب' : 'أعجبني'}
                    >
                      <Heart size={31} fill={video.viewer_liked ? 'currentColor' : 'none'} />
                      <span>{compactCount(video.like_count)}</span>
                    </button>

                    {mode === 'adult' && (
                      <button type="button" className="qaction" onClick={() => setCommentVideoId(video.id)} aria-label={`التعليقات، ${video.comment_count}`}>
                        <MessageCircle size={30} />
                        <span>{compactCount(video.comment_count)}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className={`qaction${video.viewer_saved ? ' is-saved' : ''}`}
                      onClick={() => void toggleReaction(video, 'save')}
                      aria-pressed={video.viewer_saved}
                      aria-label={video.viewer_saved ? 'إزالة من المحفوظات' : 'حفظ الفيديو'}
                    >
                      <Bookmark size={29} fill={video.viewer_saved ? 'currentColor' : 'none'} />
                      <span>{video.viewer_saved ? 'محفوظ' : 'حفظ'}</span>
                    </button>

                    <button type="button" className="qaction" onClick={() => setShareVideoId(video.id)} aria-label="مشاركة الفيديو أو الإبلاغ عنه">
                      <Share2 size={29} />
                      <span>مشاركة</span>
                    </button>

                    <button type="button" className="qaction" onClick={toggleSound} aria-pressed={soundEnabled} aria-label={soundEnabled ? 'كتم الصوت' : 'تشغيل الصوت'}>
                      <span className={`qaction-disc${soundEnabled ? ' is-spinning' : ''}`}>
                        {soundEnabled ? <Volume2 size={24} /> : <VolumeX size={24} />}
                      </span>
                      <span>{soundEnabled ? 'الصوت' : 'مكتوم'}</span>
                    </button>
                  </div>

                  <div className="qcard-caption">
                    <div className="qcard-creator-row">
                      <button type="button" className="qcard-creator" onClick={() => openCreatorProfile(video.creator_id)}>
                        {video.creator_display_name}
                      </button>
                      {video.can_follow_creator && (
                        <button
                          type="button"
                          className={`qcard-follow-text${video.viewer_follows_creator ? ' is-following' : ''}`}
                          onClick={() => void toggleCreatorFollow(video)}
                          disabled={followBusyCreator === video.creator_id}
                        >
                          {video.viewer_follows_creator ? <><UserCheck size={13} /> تتابع</> : <><UserPlus size={13} /> متابعة</>}
                        </button>
                      )}
                    </div>
                    <h3 className="qcard-title">{video.title}</h3>
                    {video.description && <p className="qcard-description">{video.description}</p>}
                    <div className="qcard-meta">
                      {ageBadge(video.target_age_bands) && <span className="qchip qchip-age">{ageBadge(video.target_age_bands)}</span>}
                      {categories.map((label) => <span className="qchip" key={label}>{label}</span>)}
                      {hiddenCategories > 0 && <span className="qchip qchip-more">+{hiddenCategories}</span>}
                      <span className="qchip qchip-safe"><ShieldCheck size={12} /> معتمد</span>
                    </div>
                    <div className="qcard-foot">
                      <time dateTime={video.submitted_at}>{formatDate(video.submitted_at)}</time>
                      {video.content_source === 'ai' && <span className="qcard-source">محتوى بالذكاء الاصطناعي</span>}
                    </div>
                  </div>

                  <div className="qcard-progress" aria-hidden="true">
                    <span style={{ width: `${isActive ? Math.round(activeProgress * 100) : 0}%` }} />
                  </div>
                </article>
              );
            })}

            {hasMore && (
              <div className="qfeed-load-more">
                <button type="button" onClick={() => void loadMore()} disabled={loadingMore}>
                  {loadingMore ? 'بنجيب المزيد…' : 'حمّل المزيد'}
                </button>
              </div>
            )}
          </div>
        )}

        {showHint && !loading && videos.length > 0 && (
          <button type="button" className="qfeed-hint" onClick={() => { markHintSeen(); setShowHint(false); }}>
            <ChevronUp size={18} className="qfeed-hint-arrow" />
            <span>اسحب لأعلى للمقطع التالي</span>
          </button>
        )}

        {!soundEnabled && !loading && videos.length > 0 && !watchBlocked && !searchOpen && !activeSearch && (
          <button type="button" className="qfeed-sound-pill" onClick={toggleSound}>
            <VolumeX size={15} /> الصوت مكتوم — اضغط للتشغيل
          </button>
        )}

        {toast && <div className="qfeed-toast" role="status">{toast}</div>}

        {watchBlocked && (
          <div className="qfeed-blocked" role="dialog" aria-modal="true" aria-labelledby="qfeed-blocked-title">
            <div className="qfeed-blocked-card">
              <span className="qfeed-blocked-moon"><MoonStar size={44} /></span>
              <span className="qfeed-blocked-eyebrow"><Sparkles size={14} /> وقت الراحة</span>
              <h3 id="qfeed-blocked-title">{mode === 'child' ? 'خلص وقت المشاهدة النهاردة' : 'وصلت لحد المشاهدة اليومي'}</h3>
              <p>
                {limitMinutes !== null
                  ? `شاهدت ${watchedMinutes} دقيقة من أصل ${limitMinutes} دقيقة${watchStatus?.bonus_minutes ? ` و${watchStatus.bonus_minutes} دقيقة إضافية` : ''}.`
                  : 'تم الوصول إلى حد المشاهدة اليومي.'}
                {' '}خلّي عينيك ترتاح شوية، ونكمل بكرة إن شاء الله.
              </p>
              {extraRequest ? (
                <p className="qfeed-blocked-pending"><Clock3 size={16} /> طلبك لـ{extraRequest.minutes} دقائق إضافية اتبعت لولي الأمر، ومستنيين موافقته.</p>
              ) : (
                <button type="button" className="qfeed-blocked-button" onClick={() => void askForExtraTime()} disabled={extraBusy}>
                  {extraBusy ? 'بنجهّز الطلب…' : mode === 'child' ? 'اطلب 10 دقائق إضافية من ولي أمرك' : 'اطلب 10 دقائق إضافية'}
                </button>
              )}
              {extraError && <p className="qfeed-blocked-error" role="alert">{extraError}</p>}
              <button type="button" className="qfeed-blocked-link" onClick={() => onNavigate('account')}>العودة لحسابي</button>
            </div>
          </div>
        )}
      </div>

      {creatorProfileId && (
        <CreatorProfile
          creatorId={creatorProfileId}
          profileId={profileId}
          onClose={closeCreatorProfile}
          onOpenVideo={openVideoFromCreatorProfile}
          onNavigate={navigateFromCreatorProfile}
        />
      )}

      {commentVideoId && (
        <div className="qsheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommentVideoId(null); }}>
          <section className="qsheet" role="dialog" aria-modal="true" aria-labelledby="qsheet-title" dir="rtl">
            <span className="qsheet-handle" aria-hidden="true" />
            <header className="qsheet-header">
              <div><h2 id="qsheet-title">التعليقات <small>{commentVideo?.comment_count ?? 0}</small></h2><p>{commentVideo?.title ?? 'الفيديو المحدد'}</p></div>
              <button className="qsheet-close" type="button" onClick={() => setCommentVideoId(null)} aria-label="إغلاق التعليقات"><X size={20} /></button>
            </header>
            <p className="qsheet-note"><ShieldCheck size={13} /> كل تعليق جديد يظهر بعد مراجعة الأدمن. متكتبش معلومات شخصية.</p>
            {commentsLoading && <p className="qsheet-loading" role="status">بنجيب التعليقات…</p>}
            {commentsError && <p className="qsheet-error" role="alert">{commentsError}</p>}
            {!commentsLoading && !commentsError && comments.length === 0 && (
              <div className="qsheet-empty"><MessageCircle size={26} /><p>لسه مفيش تعليقات معتمدة. كن أول واحد يعلّق.</p></div>
            )}
            <ul className="qsheet-list">
              {comments.map((comment) => (
                <li className="qsheet-comment" key={comment.id}>
                  <span className="qsheet-comment-avatar"><UsersRound size={15} /></span>
                  <div><p>{comment.body}</p><time dateTime={comment.created_at}>{formatDate(comment.created_at)}</time></div>
                </li>
              ))}
            </ul>
            <form className="qsheet-form" onSubmit={(event) => void sendComment(event)}>
              <label className="qfeed-sr-only" htmlFor="qsheet-comment-body">اكتب تعليقاً</label>
              <textarea id="qsheet-comment-body" value={commentBody} onChange={(event) => setCommentBody(event.target.value)} maxLength={1000} rows={2} placeholder="شارك رأيك اللطيف…" />
              <button type="submit" disabled={commentBusy}>{commentBusy ? 'بنجهّز…' : <><Check size={16} /> إرسال</>}</button>
            </form>
            {commentNotice && <p className="qsheet-success" role="status">{commentNotice}</p>}
          </section>
        </div>
      )}

      {shareVideoId && (
        <div className="qsheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShareVideoId(null); }}>
          <section className="qsheet qshare-sheet" role="dialog" aria-modal="true" aria-labelledby="qshare-title" dir="rtl">
            <span className="qsheet-handle" aria-hidden="true" />
            <header className="qsheet-header">
              <div><h2 id="qshare-title">مشاركة الفيديو</h2><p>{shareVideoTarget?.title ?? 'الفيديو المحدد'}</p></div>
              <button className="qsheet-close" type="button" onClick={() => setShareVideoId(null)} aria-label="إغلاق خيارات المشاركة"><X size={20} /></button>
            </header>
            <div className="qshare-actions">
              <button type="button" className="qshare-action" onClick={() => { if (shareVideoTarget) void shareVideo(shareVideoTarget); }}>
                <Share2 size={19} /><span><strong>مشاركة الرابط</strong><small>إرسال الفيديو أو نسخ رابطه</small></span>
              </button>
              <button type="button" className="qshare-action is-report" onClick={() => { setReportVideoId(shareVideoId); setShareVideoId(null); setReportError(''); }}>
                <Flag size={19} /><span><strong>الإبلاغ عن الفيديو</strong><small>اختيار سبب لمراجعته من فريق قمر</small></span>
              </button>
            </div>
          </section>
        </div>
      )}

      {reportVideoId && (
        <div className="qsheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !reportBusy) setReportVideoId(null); }}>
          <section className="qsheet qreport-sheet" role="dialog" aria-modal="true" aria-labelledby="qreport-title" dir="rtl">
            <span className="qsheet-handle" aria-hidden="true" />
            <header className="qsheet-header">
              <div><h2 id="qreport-title"><Flag size={19} /> الإبلاغ عن فيديو</h2><p>{videos.find((video) => video.id === reportVideoId)?.title ?? 'الفيديو المحدد'}</p></div>
              <button className="qsheet-close" type="button" onClick={() => { if (!reportBusy) setReportVideoId(null); }} aria-label="إغلاق نموذج البلاغ"><X size={20} /></button>
            </header>
            <p className="qsheet-note"><ShieldCheck size={14} /> يراجع فريق قمر البلاغات بسرية. اختَر السبب الأقرب للمشكلة.</p>
            <form className="qreport-form" onSubmit={(event) => void submitVideoReport(event)}>
              <label htmlFor="qreport-reason">ما المشكلة في هذا الفيديو؟</label>
              <select id="qreport-reason" value={reportReason} onChange={(event) => setReportReason(event.target.value)} required>
                <option value="inappropriate_for_age">محتوى غير مناسب لعمر الطفل</option>
                <option value="violence_or_harm">عنف أو إيذاء</option>
                <option value="bullying_or_harassment">تنمر أو مضايقة</option>
                <option value="personal_information">معلومات شخصية أو خصوصية</option>
                <option value="dangerous_behavior">سلوك أو تحدٍ خطير</option>
                <option value="copyright">حقوق ملكية أو استخدام غير مصرح</option>
                <option value="other">مشكلة أخرى</option>
              </select>
              {mode === 'adult' && (
                <>
                  <label htmlFor="qreport-details">تفاصيل إضافية <small>(اختياري)</small></label>
                  <textarea id="qreport-details" value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={500} rows={3} placeholder="أضف توضيحاً يساعد فريق المراجعة…" />
                  <small className="qreport-privacy">لا تكتب أسماء الأطفال أو أرقام الهاتف أو أي معلومات شخصية.</small>
                </>
              )}
              {reportError && <p className="qsheet-error" role="alert"><AlertTriangle size={15} /> {reportError}</p>}
              <button className="qreport-submit" type="submit" disabled={reportBusy}>
                {reportBusy ? 'جارٍ إرسال البلاغ…' : <><Flag size={16} /> إرسال البلاغ للمراجعة</>}
              </button>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}

function readSoundPreference() {
  try { return localStorage.getItem(SOUND_KEY) === 'on'; } catch { return false; }
}

function writeSoundPreference(enabled: boolean) {
  try { localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off'); } catch { /* storage may be unavailable */ }
}

function readHintSeen() {
  try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return true; }
}

function markHintSeen() {
  try { localStorage.setItem(HINT_KEY, '1'); } catch { /* storage may be unavailable */ }
}

function creatorInitial(name: string) {
  return name.trim().charAt(0) || 'ق';
}

function compactCount(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace('.0', '')}م`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace('.0', '')}ألف`;
  return String(value);
}

function ageBadge(bands: string[] | null) {
  if (!bands?.length) return '';
  if (bands.includes('3_5') && bands.includes('18_plus')) return 'لكل الأعمار';
  const order = ['3_5', '6_8', '9_12', '13_15', '16_17', '18_plus'];
  const labels: Record<string, string> = { '3_5': '3+', '6_8': '6+', '9_12': '9+', '13_15': '13+', '16_17': '16+', '18_plus': '18+' };
  const first = order.find((band) => bands.includes(band));
  return first ? labels[first] : '';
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
    no_approved_videos: 'لسه مفيش فيديوهات عدّت مراجعة الأدمن. مش هنعرض أي فيديو غير معتمد.',
    no_age_safe_match: 'مفيش فيديوهات معتمدة مناسبة للفئة العمرية دي دلوقتي.',
    no_language_match: 'مفيش فيديوهات معتمدة باللغات اللي اخترتها دلوقتي.',
    no_audio_match: 'مفيش فيديوهات معتمدة تطابق إعدادات الصوت والموسيقى بتاعتك.',
    no_source_match: 'مفيش فيديوهات معتمدة تطابق مصدر المحتوى اللي اخترته.',
    preferences_or_categories: 'مفيش فيديوهات معتمدة تطابق كل تفضيلات ملف المشاهدة بتاعك دلوقتي.',
  };
  return messages[reason] ?? 'مفيش فيديوهات معتمدة تطابق ملف المشاهدة بتاعك دلوقتي.';
}

function getRouteCreatorId(): string | null {
  const raw = new URLSearchParams(window.location.search).get('creator');
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw);
    return isUuid(value) ? value : null;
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
    return isUuid(value) ? value : null;
  } catch {
    return null;
  }
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
