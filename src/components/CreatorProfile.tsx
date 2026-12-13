import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BadgeCheck, BookOpen, CircleUserRound, Clock3, Grid3X3, Heart, Play, Share2, UserCheck, UserPlus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PersonalProfile } from './PersonalProfile';

type CreatorVideoRow = { id: string; title: string; description: string | null; storage_path: string; submitted_at: string; view_count: number };
type CreatorVideo = CreatorVideoRow & { videoUrl: string | null };
type CreatorProfileRow = {
  creator_id: string;
  display_name: string;
  username: string | null;
  bio: string | null;
  avatar_path: string | null;
  video_count: number;
  follower_count: number;
  following_count: number;
  likes_count: number;
  viewer_follows_creator: boolean;
};
type TeacherPublicRow = {
  user_id: string;
  display_name: string;
  bio: string | null;
  subjects: string[];
  school_grades: string[];
  experience_years: number;
  teaching_method: string | null;
  certifications: string | null;
  is_available: boolean;
  live_price_sar: number;
  live_duration_minutes: number;
  live_pricing_status: string;
};
type TeacherCourse = { id: string; title: string; description: string | null; school_grade: string; subject: string; price_sar: number; duration_minutes: number };
type AppTab = 'home' | 'following' | 'education' | 'upload' | 'profile' | 'account';
type Props = {
  creatorId: string;
  profileId: string;
  onClose: () => void;
  onOpenVideo: (videoId: string) => void;
  onNavigate: (tab: AppTab) => void;
};
const PAGE_SIZE = 24;

function formatCount(value: number) {
  return new Intl.NumberFormat('ar', { maximumFractionDigits: 1, notation: value >= 10000 ? 'compact' : 'standard' }).format(value ?? 0);
}

export function CreatorProfile({ creatorId, profileId, onClose, onOpenVideo, onNavigate }: Props) {
  const [profile, setProfile] = useState<CreatorProfileRow | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [tab, setTab] = useState<'videos' | 'liked'>('videos');
  const [videos, setVideos] = useState<CreatorVideo[]>([]);
  const [likedVideos, setLikedVideos] = useState<CreatorVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [isOwnProfile, setIsOwnProfile] = useState(false);
  const [viewerReady, setViewerReady] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [teacher, setTeacher] = useState<TeacherPublicRow | null>(null);
  const [courses, setCourses] = useState<TeacherCourse[]>([]);

  const signVideos = useCallback(async (rows: CreatorVideoRow[]) => {
    const client = supabase;
    if (!client) return [] as CreatorVideo[];
    return Promise.all(rows.map(async (row) => {
      const { data: signed } = await client.storage.from('qamar-videos').createSignedUrl(row.storage_path, 600);
      return { ...row, videoUrl: signed?.signedUrl ?? null };
    }));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setProfile(null);
    setVideos([]);
    setLikedVideos([]);
    setTeacher(null);
    setCourses([]);
    setTab('videos');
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
      const { data: profileData, error: profileError } = await client.rpc('get_qamar_creator_profile_v2', {
        p_creator_id: creatorId,
        p_profile_id: profileId,
      });
      if (profileError) throw profileError;
      const row = ((profileData ?? []) as CreatorProfileRow[])[0] ?? null;
      if (!active) return;
      setProfile(row);
      const { data: teacherData } = await client.from('qamar_teacher_profiles')
        .select('user_id,display_name,bio,subjects,school_grades,experience_years,teaching_method,certifications,is_available,live_price_sar,live_duration_minutes,live_pricing_status')
        .eq('user_id', creatorId).eq('is_verified', true).maybeSingle();
      if (teacherData && active) {
        setTeacher(teacherData as TeacherPublicRow);
        const { data: courseData } = await client.from('qamar_teacher_courses')
          .select('id,title,description,school_grade,subject,price_sar,duration_minutes')
          .eq('teacher_id', creatorId).eq('status', 'approved').order('created_at', { ascending: false }).limit(12);
        if (active) setCourses((courseData ?? []) as TeacherCourse[]);
      }
      if (row?.avatar_path) {
        const { data: signed } = await client.storage.from('qamar-creator-avatars').createSignedUrl(row.avatar_path, 3600);
        if (active) setAvatarUrl(signed?.signedUrl ?? null);
      }
      const { data: videoData, error: videoError } = await client.rpc('get_qamar_creator_videos_v2', {
        p_creator_id: creatorId,
        p_profile_id: profileId,
        p_limit: PAGE_SIZE,
        p_offset: 0,
      });
      if (videoError) throw videoError;
      const rows = (videoData ?? []) as CreatorVideoRow[];
      const prepared = await signVideos(rows);
      if (!active) return;
      setVideos(prepared);
      setHasMore(rows.length === PAGE_SIZE);
      setLoading(false);
    })().catch(() => {
      if (active) {
        setError('تعذر تحميل ملف المنشئ. حاول مرة أخرى.');
        setViewerReady(true);
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [creatorId, profileId, signVideos]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function loadLiked() {
    if (likedVideos.length > 0 || !supabase) return;
    setLoading(true);
    setError('');
    const { data, error: rpcError } = await supabase.rpc('get_qamar_creator_liked_videos_v1', {
      p_creator_id: creatorId,
      p_profile_id: profileId,
      p_limit: PAGE_SIZE,
      p_offset: 0,
    });
    if (rpcError) {
      setError('تعذر تحميل الفيديوهات التي أعجبته. حاول مرة أخرى.');
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as CreatorVideoRow[];
    const prepared = await signVideos(rows);
    setLikedVideos(prepared);
    setHasMore(rows.length === PAGE_SIZE);
    setLoading(false);
  }

  async function loadMore() {
    const client = supabase;
    if (!client || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const source = tab === 'videos' ? videos : likedVideos;
    const procedure = tab === 'videos' ? 'get_qamar_creator_videos_v2' : 'get_qamar_creator_liked_videos_v1';
    const { data, error: rpcError } = await client.rpc(procedure, {
      p_creator_id: creatorId,
      p_profile_id: profileId,
      p_limit: PAGE_SIZE,
      p_offset: source.length,
    });
    if (rpcError) {
      setError('تعذر تحميل بقية الفيديوهات. حاول مرة أخرى.');
      setLoadingMore(false);
      return;
    }
    const rows = (data ?? []) as CreatorVideoRow[];
    const prepared = await signVideos(rows);
    if (tab === 'videos') setVideos((current) => [...current, ...prepared]);
    else setLikedVideos((current) => [...current, ...prepared]);
    setHasMore(rows.length === PAGE_SIZE);
    setLoadingMore(false);
  }

  async function toggleFollow() {
    if (!supabase || !profile || followBusy) return;
    const anchorVideo = videos[0]?.id;
    if (!anchorVideo) {
      setNotice('المتابعة تتاح بعد ما يظهر فيديو معتمد من المنشئ لملفك.');
      return;
    }
    setFollowBusy(true);
    setNotice('');
    const { data, error: followError } = await supabase.rpc('toggle_qamar_creator_follow', {
      p_video_id: anchorVideo,
      p_profile_id: profileId,
    });
    if (followError) {
      setNotice('تعذر تحديث المتابعة. حاول مرة أخرى.');
      setFollowBusy(false);
      return;
    }
    const following = Boolean(data);
    setProfile((current) => current ? {
      ...current,
      viewer_follows_creator: following,
      follower_count: Math.max(0, Number(current.follower_count) + (following ? 1 : -1)),
    } : current);
    setFollowBusy(false);
  }

  async function shareProfile() {
    const url = `${window.location.origin}${window.location.pathname}?creator=${creatorId}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('تم نسخ رابط الملف.');
    } catch {
      setNotice(url);
    }
  }

  const visibleVideos = tab === 'videos' ? videos : likedVideos;

  return (
    <div className="qf-creator-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={`qf-creator-page qf-visited-profile qt-profile-page${isOwnProfile ? ' qf-visited-self' : ''}`} role="dialog" aria-modal="true" aria-label={isOwnProfile ? 'ملفي الشخصي' : 'ملف المنشئ'} dir="rtl">
        {isOwnProfile && viewerReady ? (
          <PersonalProfile userId={creatorId} profileId={profileId} onNavigate={(nextTab) => { onClose(); onNavigate(nextTab); }} onOpenVideo={onOpenVideo} />
        ) : (
          <>
            <header className="qt-profile-topbar">
              <button className="qf-profile-icon-button" type="button" onClick={onClose} aria-label="العودة"><ArrowRight size={24} /></button>
              <strong>{profile?.display_name || 'الملف الشخصي'}</strong>
              <button className="qf-profile-icon-button" type="button" onClick={() => void shareProfile()} aria-label="نسخ رابط الملف"><Share2 size={21} /></button>
            </header>

            <div className="qt-profile-scroll">
              {loading && !profile && <p className="qf-profile-loading" role="status">جارٍ تحميل الملف…</p>}
              {error && <p className="qf-profile-error" role="alert">{error}</p>}
              {profile && (
                <>
                  <div className="qt-profile-head">
                    <div className="qt-profile-avatar">
                      {avatarUrl ? <img src={avatarUrl} alt={`صورة ${profile.display_name}`} referrerPolicy="no-referrer" /> : <CircleUserRound size={46} aria-hidden="true" />}
                    </div>
                    <h2 className="qt-profile-name">{profile.display_name}</h2>
                    <p className="qt-profile-username" dir="ltr">@{profile.username || `qamar_${creatorId.slice(0, 6)}`}</p>
                    <div className="qt-profile-stats">
                      <div><strong>{formatCount(profile.following_count)}</strong><span>يتابع</span></div>
                      <div><strong>{formatCount(profile.follower_count)}</strong><span>متابع</span></div>
                      <div><strong>{formatCount(profile.likes_count)}</strong><span>إعجاب</span></div>
                    </div>
                    <button
                      type="button"
                      className={`qt-profile-follow${profile.viewer_follows_creator ? ' is-following' : ''}`}
                      onClick={() => void toggleFollow()}
                      disabled={followBusy}
                    >
                      {profile.viewer_follows_creator ? <UserCheck size={17} /> : <UserPlus size={17} />}
                      {followBusy ? 'جارٍ التحديث…' : profile.viewer_follows_creator ? 'متابَع' : 'متابعة'}
                    </button>
                    {profile.bio && <p className="qt-profile-bio">{profile.bio}</p>}
                    {teacher && (
                      <section className="qt-teacher-card" aria-label="بيانات المدرس">
                        <div className="qt-teacher-title"><BadgeCheck size={18} /> <strong>مدرس موثق من إدارة قمر</strong></div>
                        <div className="qt-teacher-facts">
                          <span><BookOpen size={15} /> {teacher.subjects.length ? teacher.subjects.join('، ') : 'مواد تعليمية متنوعة'}</span>
                          <span><Clock3 size={15} /> {teacher.experience_years ? `${teacher.experience_years} سنة خبرة` : 'الخبرة قيد التحديث'}</span>
                          {teacher.school_grades.length > 0 && <span>الفصول: {teacher.school_grades.join('، ')}</span>}
                        </div>
                        {teacher.teaching_method && <p>{teacher.teaching_method}</p>}
                        {teacher.certifications && <small>المؤهلات: {teacher.certifications}</small>}
                        {teacher.live_pricing_status === 'approved' && (
                          <button type="button" className="qt-teacher-book" onClick={() => { onClose(); onNavigate('education'); }}>
                            احجز حصة مباشرة · {teacher.live_price_sar ? `${teacher.live_price_sar} ر.س` : 'مجانية'} · {teacher.live_duration_minutes} دقيقة
                          </button>
                        )}
                      </section>
                    )}
                    {notice && <p className="qt-profile-notice" role="status">{notice}</p>}
                  </div>

                  {teacher && courses.length > 0 && (
                    <section className="qt-paid-lessons" aria-label="الحصص المدفوعة المعتمدة">
                      <div className="qt-section-heading"><h3><BookOpen size={18} /> حصص مسجلة معتمدة</h3><span>{courses.length}</span></div>
                      <div className="qt-course-list">
                        {courses.map((course) => <article className="qt-course-card" key={course.id}>
                          <strong>{course.title}</strong>
                          <span>{course.subject} · {course.school_grade}</span>
                          {course.description && <p>{course.description}</p>}
                          <small>{course.price_sar ? `${course.price_sar} ر.س` : 'مجانية'} · {course.duration_minutes} دقيقة · متاحة بعد اعتماد الإدارة</small>
                        </article>)}
                      </div>
                    </section>
                  )}

                  <nav className="qt-profile-tabs" aria-label="أقسام الملف">
                    <button type="button" className={tab === 'videos' ? 'active' : ''} onClick={() => { setTab('videos'); setNotice(''); }}>
                      <Grid3X3 size={17} /> فيديوهات <span>{formatCount(profile.video_count)}</span>
                    </button>
                    <button type="button" className={tab === 'liked' ? 'active' : ''} onClick={() => { setTab('liked'); setNotice(''); void loadLiked(); }}>
                      <Heart size={17} /> أعجبني
                    </button>
                  </nav>

                  {loading && profile && <p className="qf-profile-loading" role="status">جارٍ تحميل الفيديوهات…</p>}
                  {!loading && visibleVideos.length === 0 && (
                    <p className="qf-profile-empty">{tab === 'videos' ? 'لا توجد فيديوهات معتمدة ومناسبة لملف المشاهدة هذا.' : 'لسه معملش إعجاب بفيديوهات ظاهرة لملفك.'}</p>
                  )}
                  <div className="qf-profile-grid qt-profile-grid">
                    {visibleVideos.map((video) => (
                      <button className="qf-profile-tile qt-profile-tile" key={video.id} type="button" onClick={() => onOpenVideo(video.id)} aria-label={`فتح فيديو ${video.title}`}>
                        {video.videoUrl ? <video src={video.videoUrl} muted playsInline preload="metadata" controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture aria-hidden="true" /> : <span className="qf-profile-tile-fallback"><CircleUserRound size={28} /></span>}
                        <span className="qt-profile-views"><Play size={13} fill="currentColor" /> {formatCount(Number(video.view_count) || 0)}</span>
                        <span className="qf-profile-tile-title">{video.title}</span>
                      </button>
                    ))}
                  </div>
                  {hasMore && <button className="qf-profile-load-more" type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'جارٍ التحميل…' : 'عرض المزيد'}</button>}
                </>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
