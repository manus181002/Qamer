import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  CircleUserRound,
  FolderPlus,
  Grid3X3,
  Heart,
  ListVideo,
  Play,
  Plus,
  Repeat2,
  Share2,
  Settings2,
  X,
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
};
type CreatorVideoRow = { id: string; title: string; description: string | null; storage_path: string; submitted_at: string };
type CreatorVideo = CreatorVideoRow & { videoUrl: string | null };
type CreatorPlaylist = { id: string; name: string; video_count: number; video_ids: string[] };
type AppTab = 'home' | 'following' | 'upload' | 'profile' | 'account';
type Props = { userId: string; profileId: string; onNavigate: (tab: AppTab) => void; onOpenVideo: (videoId: string) => void; onOpenSettings?: () => void; onOpenParentDashboard?: () => void; onOpenTeacherDashboard?: () => void };
const PAGE_SIZE = 24;

export function PersonalProfile({ userId, profileId, onNavigate, onOpenVideo, onOpenSettings, onOpenParentDashboard, onOpenTeacherDashboard }: Props) {
  const [creator, setCreator] = useState<CreatorSummary | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [videos, setVideos] = useState<CreatorVideo[]>([]);
  const [playlists, setPlaylists] = useState<CreatorPlaylist[]>([]);
  const [playlistVideos, setPlaylistVideos] = useState<CreatorVideo[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyVideoId, setBusyVideoId] = useState('');
  const [hasMoreVideos, setHasMoreVideos] = useState(false);
  const [hasMorePlaylistVideos, setHasMorePlaylistVideos] = useState(false);
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [managingPlaylist, setManagingPlaylist] = useState(false);
  const [playlistName, setPlaylistName] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedPlaylist = useMemo(
    () => playlists.find((playlist) => playlist.id === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId],
  );
  const visibleVideos = selectedPlaylistId && !managingPlaylist ? playlistVideos : videos;
  const canLoadMore = selectedPlaylistId && !managingPlaylist ? hasMorePlaylistVideos : hasMoreVideos;

  const prepareVideos = useCallback(async (rows: CreatorVideoRow[]) => {
    const client = supabase;
    if (!client) return rows.map((row) => ({ ...row, videoUrl: null }));
    return Promise.all(rows.map(async (row) => {
      const { data } = await client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600);
      return { ...row, videoUrl: data?.signedUrl ?? null };
    }));
  }, []);

  const refreshPlaylists = useCallback(async () => {
    if (!supabase) return;
    const { data, error: rpcError } = await supabase.rpc('get_qamar_creator_playlists_v1', { p_profile_id: profileId });
    if (rpcError) throw rpcError;
    setPlaylists((data ?? []) as CreatorPlaylist[]);
  }, [profileId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setNotice('');
    setCreator(null);
    setAvatarUrl(null);
    setVideos([]);
    setPlaylists([]);
    void (async () => {
      const client = supabase;
      if (!client) throw new Error('supabase_unavailable');
      const [summaryResult, videosResult, playlistsResult] = await Promise.all([
        client.rpc('get_qamar_my_creator_profile_v1', { p_profile_id: profileId }),
        client.rpc('get_qamar_creator_videos_v1', { p_creator_id: userId, p_profile_id: profileId, p_limit: PAGE_SIZE, p_offset: 0 }),
        client.rpc('get_qamar_creator_playlists_v1', { p_profile_id: profileId }),
      ]);
      if (summaryResult.error) throw summaryResult.error;
      if (videosResult.error) throw videosResult.error;
      if (playlistsResult.error) throw playlistsResult.error;
      const summary = ((summaryResult.data ?? []) as CreatorSummary[])[0];
      if (!summary) throw new Error('creator_profile_missing');
      if (!active) return;
      setCreator(summary);
      setPlaylists((playlistsResult.data ?? []) as CreatorPlaylist[]);
      const rows = (videosResult.data ?? []) as CreatorVideoRow[];
      const prepared = await prepareVideos(rows);
      if (!active) return;
      setVideos(prepared);
      setHasMoreVideos(rows.length === PAGE_SIZE);
      if (summary.avatar_path) {
        const { data } = await client.storage.from('qamar-creator-avatars').createSignedUrl(summary.avatar_path, 3600);
        if (active) setAvatarUrl(data?.signedUrl ?? null);
      }
      setLoading(false);
    })().catch(() => {
      if (active) {
        setError('تعذر تحميل ملفك الشخصي الآن. حاول تحديث الصفحة.');
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [userId, profileId, prepareVideos]);

  const loadPlaylist = useCallback(async (playlistId: string) => {
    if (!supabase) return;
    setSelectedPlaylistId(playlistId);
    setManagingPlaylist(false);
    setPlaylistVideos([]);
    setLoadingPlaylist(true);
    setNotice('');
    const { data, error: rpcError } = await supabase.rpc('get_qamar_creator_playlist_videos_v1', {
      p_playlist_id: playlistId,
      p_profile_id: profileId,
      p_limit: PAGE_SIZE,
      p_offset: 0,
    });
    if (rpcError) {
      setNotice('تعذر تحميل هذه القائمة. حاول مرة أخرى.');
      setHasMorePlaylistVideos(false);
    } else {
      const rows = (data ?? []) as CreatorVideoRow[];
      setPlaylistVideos(await prepareVideos(rows));
      setHasMorePlaylistVideos(rows.length === PAGE_SIZE);
    }
    setLoadingPlaylist(false);
  }, [profileId, prepareVideos]);

  async function loadMore() {
    if (!supabase || loadingMore || !canLoadMore) return;
    setLoadingMore(true);
    const isPlaylistView = Boolean(selectedPlaylistId && !managingPlaylist);
    const offset = isPlaylistView ? playlistVideos.length : videos.length;
    const result = isPlaylistView
      ? await supabase.rpc('get_qamar_creator_playlist_videos_v1', { p_playlist_id: selectedPlaylistId, p_profile_id: profileId, p_limit: PAGE_SIZE, p_offset: offset })
      : await supabase.rpc('get_qamar_creator_videos_v1', { p_creator_id: userId, p_profile_id: profileId, p_limit: PAGE_SIZE, p_offset: offset });
    if (result.error) setNotice('تعذر تحميل بقية المقاطع. حاول مرة أخرى.');
    else {
      const rows = (result.data ?? []) as CreatorVideoRow[];
      const prepared = await prepareVideos(rows);
      if (isPlaylistView) {
        setPlaylistVideos((current) => [...current, ...prepared]);
        setHasMorePlaylistVideos(rows.length === PAGE_SIZE);
      } else {
        setVideos((current) => [...current, ...prepared]);
        setHasMoreVideos(rows.length === PAGE_SIZE);
      }
    }
    setLoadingMore(false);
  }

  async function createPlaylist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const cleanName = playlistName.trim();
    if (!cleanName || cleanName.length > 32) { setNotice('اكتب اسماً للقائمة من حرف إلى 32 حرفاً.'); return; }
    setCreatingPlaylist(true);
    setNotice('');
    const { data, error: rpcError } = await supabase.rpc('create_qamar_creator_playlist_v1', { p_profile_id: profileId, p_name: cleanName });
    if (rpcError || typeof data !== 'string') {
      setNotice('تعذر إنشاء القائمة. يمكنك إنشاء ما يصل إلى 30 قائمة.');
      setCreatingPlaylist(false);
      return;
    }
    try { await refreshPlaylists(); } catch { /* Keep the successful create visible through a focused refresh below. */ }
    setPlaylistName('');
    setShowCreateForm(false);
    setManagingPlaylist(true);
    await loadPlaylist(data);
    setManagingPlaylist(true);
    setNotice('أُنشئت القائمة. اختر المقاطع المعتمدة المناسبة لإضافتها.');
    setCreatingPlaylist(false);
  }

  async function toggleVideoInPlaylist(video: CreatorVideo) {
    if (!supabase || !selectedPlaylist || busyVideoId) return;
    const alreadyInList = selectedPlaylist.video_ids.includes(video.id);
    setBusyVideoId(video.id);
    setNotice('');
    const { error: rpcError } = await supabase.rpc('set_qamar_creator_playlist_video_v1', {
      p_playlist_id: selectedPlaylist.id,
      p_video_id: video.id,
      p_profile_id: profileId,
      p_in_playlist: !alreadyInList,
    });
    if (rpcError) {
      setNotice('تعذر تحديث القائمة. لا يمكن إضافة إلا فيديو معتمد ومناسب لملف المشاهدة.');
      setBusyVideoId('');
      return;
    }
    setPlaylists((current) => current.map((playlist) => playlist.id !== selectedPlaylist.id ? playlist : {
      ...playlist,
      video_ids: alreadyInList ? playlist.video_ids.filter((id) => id !== video.id) : [...playlist.video_ids, video.id],
      video_count: Math.max(0, playlist.video_count + (alreadyInList ? -1 : 1)),
    }));
    setPlaylistVideos((current) => alreadyInList
      ? current.filter((item) => item.id !== video.id)
      : [...current, video]);
    setNotice(alreadyInList ? 'أُزيل المقطع من القائمة.' : 'أُضيف المقطع إلى القائمة.');
    setBusyVideoId('');
  }

  async function shareProfile() {
    const url = new URL(window.location.href);
    url.searchParams.set('creator', userId);
    try {
      if (typeof navigator.share === 'function') await navigator.share({ title: creator?.display_name ?? 'ملفي على قمر', url: url.toString() });
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url.toString()); setNotice('تم نسخ رابط ملفك.'); }
      else setNotice('المشاركة غير متاحة في هذا المتصفح.');
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) setNotice('تعذرت مشاركة الملف الآن.');
    }
  }

  const handle = `@qamar_${userId.replace(/-/g, '').slice(0, 6)}`;

  return (
    <section className="qf-self-profile" dir="rtl" aria-label="ملفي الشخصي">
      <header className="qf-self-topbar" dir="ltr">
        <div className="qf-self-top-actions">
          <button type="button" onClick={() => void shareProfile()} aria-label="مشاركة ملفي"><Share2 size={25} /></button>
          <button type="button" onClick={onOpenSettings ?? (() => onNavigate('account'))} aria-label="إعدادات الحساب"><Settings2 size={25} /></button>
        </div>
        <button className="qf-self-back" type="button" onClick={() => onNavigate('home')} aria-label="العودة للرئيسية"><ArrowRight size={29} /></button>
      </header>
      {loading && <p className="qf-profile-loading" role="status">جارٍ تحميل ملفك الشخصي…</p>}
      {error && <p className="qf-profile-error" role="alert">{error}</p>}
      {creator && !loading && (
        <main className="qf-self-main">
          <section className="qf-self-identity">
            <div className="qf-profile-avatar-wrap qf-self-avatar-wrap">
              <span className="qf-profile-avatar">{avatarUrl ? <img src={avatarUrl} alt="" referrerPolicy="no-referrer" /> : <CircleUserRound size={72} strokeWidth={1.4} aria-hidden="true" />}</span>
              <button className="qf-self-avatar-edit" type="button" onClick={() => onNavigate('account')} aria-label="تعديل صورة الملف"><Plus size={21} strokeWidth={3} /></button>
            </div>
            <h1 id="qf-self-title">{creator.display_name}</h1>
            <p className="qf-self-handle">{handle}</p>
            <div className="qf-profile-quick-actions">
              {onOpenParentDashboard && <button type="button" className="secondary-auth-button" onClick={onOpenParentDashboard}>لوحة ولي الأمر</button>}
              {onOpenTeacherDashboard && <button type="button" className="secondary-auth-button" onClick={onOpenTeacherDashboard}>لوحة المدرس</button>}
            </div>
          </section>

          <section className="qf-self-stats" aria-label="إحصاءات ملفي">
            <div><strong>{formatCount(creator.like_count)}</strong><span>تسجيلات الإعجاب</span></div>
            <div><strong>{formatCount(creator.follower_count)}</strong><span>متابعون</span></div>
            <div><strong>{formatCount(creator.following_count)}</strong><span>أتابعه</span></div>
          </section>

          <div className="qf-self-controls">
            <button type="button" className="qf-self-edit-button" onClick={() => onNavigate('account')}><Settings2 size={17} /> تعديل الملف</button>
            <button type="button" className="qf-self-count-button" onClick={() => setShowCreateForm((open) => !open)}><FolderPlus size={18} /> القوائم</button>
          </div>

          <p className="qf-self-bio">مقاطعك المعتمدة على قمر<br /><span>لا تظهر المقاطع قبل مراجعة الأدمن ومطابقة ملف المشاهدة</span></p>
          {notice && <p className="qf-self-notice" role="status">{notice}</p>}

          <nav className="qf-self-tabs" aria-label="أقسام ملفي">
            <button className="active" type="button" aria-current="page" aria-label="المقاطع"><Grid3X3 size={24} /></button>
            <button type="button" disabled aria-label="إعادات النشر غير متاحة بعد"><Repeat2 size={24} /></button>
            <button type="button" disabled aria-label="المحفوظات خاصة"><Bookmark size={24} /></button>
            <button type="button" disabled aria-label="الإعجابات خاصة"><Heart size={24} /></button>
          </nav>

          <section className="qf-self-playlists" aria-label="قوائم المقاطع">
            <div className="qf-self-playlists-heading"><div><ListVideo size={17} /><strong>قوائمي</strong></div><button type="button" onClick={() => setShowCreateForm((open) => !open)} aria-label="إنشاء قائمة"><Plus size={18} /></button></div>
            {showCreateForm && <form className="qf-self-create-form" onSubmit={(event) => void createPlaylist(event)}>
              <input value={playlistName} onChange={(event) => setPlaylistName(event.target.value)} maxLength={32} aria-label="اسم القائمة الجديدة" placeholder="مثال: أحب هذا النوع" />
              <button type="submit" disabled={creatingPlaylist}>{creatingPlaylist ? 'جارٍ الإنشاء…' : 'إنشاء'}</button>
              <button type="button" className="qf-self-cancel-create" onClick={() => { setShowCreateForm(false); setPlaylistName(''); }} aria-label="إغلاق إنشاء القائمة"><X size={17} /></button>
            </form>}
            <div className="qf-self-playlist-row">
              <button type="button" className={!selectedPlaylistId ? 'active' : ''} onClick={() => { setSelectedPlaylistId(null); setManagingPlaylist(false); setNotice(''); }}><Grid3X3 size={17} /><span>كل المقاطع</span><small>{formatCount(creator.video_count)}</small></button>
              {playlists.map((playlist) => <button type="button" key={playlist.id} className={selectedPlaylistId === playlist.id ? 'active' : ''} onClick={() => void loadPlaylist(playlist.id)}><ListVideo size={17} /><span>{playlist.name}</span><small>{formatCount(playlist.video_count)}</small></button>)}
            </div>
            {selectedPlaylist && <div className="qf-self-list-tools"><span>{managingPlaylist ? `اختيار مقاطع لقائمة «${selectedPlaylist.name}»` : `قائمة «${selectedPlaylist.name}»`}</span><button type="button" onClick={() => { setManagingPlaylist((active) => !active); setNotice(''); }}>{managingPlaylist ? 'إنهاء التعديل' : 'إدارة المقاطع'}</button></div>}
          </section>

          {loadingPlaylist && !managingPlaylist && <p className="qf-profile-loading" role="status">جارٍ تحميل القائمة…</p>}
          {selectedPlaylistId && !managingPlaylist && !loadingPlaylist && playlistVideos.length === 0 && <p className="qf-profile-empty">لا توجد مقاطع معتمدة ومناسبة في هذه القائمة حتى الآن.</p>}
          {!selectedPlaylistId && videos.length === 0 && !loading && <p className="qf-profile-empty">لا توجد مقاطع معتمدة مناسبة لهذا الملف بعد.</p>}
          {managingPlaylist && videos.length === 0 && !loading && <p className="qf-profile-empty">لا توجد مقاطع معتمدة ومناسبة يمكنك إضافتها إلى القائمة بعد.</p>}
          <div className="qf-profile-grid qf-self-grid">
            {visibleVideos.map((video) => {
              const isInList = Boolean(selectedPlaylist?.video_ids.includes(video.id));
              return <div className="qf-profile-tile-wrap" key={video.id}>
                <button className="qf-profile-tile" type="button" onClick={() => !managingPlaylist && onOpenVideo(video.id)} aria-label={managingPlaylist ? `اختيار ${video.title} للقائمة` : `فتح فيديو ${video.title}`}>
                  {video.videoUrl ? <video src={video.videoUrl} muted playsInline preload="metadata" controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture aria-hidden="true" /> : <span className="qf-profile-tile-fallback"><Play size={27} /></span>}
                  <span className="qf-profile-tile-title">{video.title}</span>
                  <span className="qf-profile-tile-play"><Play size={15} fill="currentColor" /></span>
                </button>
                {managingPlaylist && <button type="button" className={`qf-self-video-select${isInList ? ' selected' : ''}`} onClick={() => void toggleVideoInPlaylist(video)} disabled={busyVideoId === video.id} aria-label={isInList ? `إزالة ${video.title} من القائمة` : `إضافة ${video.title} إلى القائمة`}>{isInList ? <Check size={17} /> : <Plus size={17} />}</button>}
              </div>;
            })}
          </div>
          {canLoadMore && <button className="qf-profile-load-more" type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'جارٍ تحميل المزيد…' : 'عرض مقاطع أقدم'}</button>}
          <div className="qf-self-private-note"><Heart size={14} /> المجموعات خاصة بك؛ والمقاطع التي تعرض هنا فقط ما اعتمده الأدمن وناسب ملف المشاهدة.</div>
        </main>
      )}
    </section>
  );
}

function formatCount(value: number) {
  return new Intl.NumberFormat('ar', { maximumFractionDigits: 1, notation: value >= 10000 ? 'compact' : 'standard' }).format(value ?? 0);
}
