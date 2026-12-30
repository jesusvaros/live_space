import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DetailSkeleton, Modal } from '../components/ui/AppPrimitives';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Event, Profile, VenuePlace, EventSetlistEntry, Artist } from '../lib/types';
import { eventService } from '../services/event.service';
import { useAuth } from '../contexts/AuthContext';
import AppShell from '../components/AppShell';
import { NAV_CLEARANCE } from '../components/BottomNav';
import ShareSheet from '../components/ShareSheet';
import UploadsSheet from '../components/UploadsSheet';
import { IconBookmark, IconBookmarkFilled, IconCamera, IconCheckCircle, IconChevronRight, IconInfo, IconQrCode, IconShare, IconTicket, IconUser } from '../components/icons';
import { goingLabel, useGoingCounts } from '../features/events/goingCounts';
import DetailHeader from '../components/ui/DetailHeader';
import { fetchEventCardById } from '../data/eventQueries';
import { eventCacheKey, readCache } from '../data/pageCache';
import { useRouteEntityId } from '../hooks/useRouteEntityId';
import { useEventUploads } from '../media/useUploadQueue';
import { enableMomentNudges } from '../features/moments/momentNudge';
import { useFollowedSubjects } from '../hooks/useFollowedSubjects';
import { EventStatsCard, VenueFeedbackPrompt } from '../features/community';
import { festivalService } from '../services/festival.service';
import EventMerchSection from '../features/merch/EventMerchSection';
import TicketSlot from '../features/tickets/TicketSlot';
import { ticketLink, ticketLinkLabel } from '../features/tickets/ticketLink';
import FriendsGoingRow from '../features/friends/FriendsGoingRow';
import EventScheduleBanner from '../features/events/EventScheduleBanner';
import { TIME_TBC_LABEL } from '../features/events/upcomingListing';
import { scheduleState, type EventSchedule } from '../services/eventManagement.service';
import { useEventMerchStands } from '../features/merch/useEventMerchStands';
import AttendanceSuggestion from '../features/events/AttendanceSuggestion';
import {
  attendanceStoreVersion,
  attendanceVersion,
  isFreshAttendanceRead,
  localAttendance,
  setAttendance,
  subscribeAttendance,
} from '../features/events/attendanceSync';
import EventUploadButton from '../features/events/EventUploadButton';
import { useEventUploadBar } from '../features/events/useEventUploadBar';
import ConcertPlayer, { type SeekRequest } from '../features/moments/ConcertPlayer';
import { useConcertMoments, useConcertTimeline } from '../features/moments/useConcertTimeline';
import type { Clip } from '../features/moments/concertTimeline';
import EventSetlist, { UnplacedMoments } from '../features/events/EventSetlist';
import { useFirstContent } from '../lib/perfTiming';
import EventHero from '../features/events/EventHero';
import EventDescription from '../features/events/EventDescription';
import { uploadCountdown } from '../features/events/uploadCountdown';
import EventPhotos from '../features/photos/EventPhotos';
import { useHiddenPostIds } from '../features/photos/postCollections';
import { withoutHidden } from '../features/photos/photoAlbums';
import { stageIsMostlyVisible } from '../features/moments/stageParallax';
import { track } from '../features/analytics/analytics';
import { askForAccount } from '../auth/askForAccount';
import { useNewPostsNotice, useOwnPostPublished } from '../features/moments/livePosts';
import NewMomentsButton from '../features/moments/NewMomentsButton';
import { useAppResume } from '../shared/hooks/useAppResume';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';

// Bottom of the screen, from the edge up: the app's floating nav (about 72 px
// over the safe area), then this page's action bar (about 60 px) right above
// it. Whatever sits at the bottom of the page clears both, or just the nav
// when there is no action bar.
const ACTION_BAR_BOTTOM = 'bottom-[calc(76px+env(safe-area-inset-bottom,0px))]';
// «Podrás subir…» shows on the day of the concert, not weeks before.
const UPLOAD_HINT_WINDOW_MS = 12 * 60 * 60 * 1000;
const CLEAR_NAV = 'calc(84px + env(safe-area-inset-bottom, 0px))';
const CLEAR_NAV_AND_BAR = 'calc(146px + env(safe-area-inset-bottom, 0px))';

type EventDetailData = Event & {
  organizer?: Profile | null;
  venue_place?: VenuePlace | null;
  event_artists?: { artist: Artist | null }[];
};

const sameDay = (left: Date, right: Date) => left.toDateString() === right.toDateString();

const dayWord = (date: Date) => {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  if (sameDay(date, today)) return 'Hoy';
  if (sameDay(date, yesterday)) return 'Ayer';
  if (sameDay(date, tomorrow)) return 'Mañana';
  return null;
};

const kickerDate = (date: Date, timeTbc = false) => {
  const full = date
    .toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })
    .replace(/[.,]/g, '');
  // Without an announced time the concert's start is a placeholder (20:00).
  const time = timeTbc ? TIME_TBC_LABEL : date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return [dayWord(date), full, time].filter(Boolean).join(' · ').toUpperCase();
};

// The player's own controls: small dark pills, mono labels (like the
// stage chip), clearly apart from the per-clip ♥ / report buttons.
const STAGE_PILL =
  'flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-black/45 px-3.5 font-mono text-[12px] font-semibold uppercase tracking-[0.06em] text-white backdrop-blur';

type StageSheet = 'setlist' | 'merch';
type StageView = 'videos' | 'photos';

const EventDetail: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  // Just published to a concert we recognised from their photos (Upload).
  const suggestAttendance = Boolean((location.state as { suggestAttendance?: boolean } | null)?.suggestAttendance);
  // From a gallery slide in Momentos: straight to the concert's photos.
  const openPhotos = Boolean((location.state as { openPhotos?: boolean } | null)?.openPhotos);
  const id = useRouteEntityId() || '';
  const { user } = useAuth();
  // This concert's uploads show in its bottom button, not in the top pill.
  const eventUploads = useEventUploads(id);
  const uploadBar = useEventUploadBar(id, user?.id ?? null);
  const { isFollowing } = useFollowedSubjects();
  const [event, setEvent] = useState<EventDetailData | null>(() => readCache<EventDetailData>(eventCacheKey(id)) ?? null);
  const [festival, setFestival] = useState<{ id: string; name: string } | null>(null);
  const [loading, setLoading] = useState(() => !readCache(eventCacheKey(id)));
  const [error, setError] = useState('');
  const [setlist, setSetlist] = useState<EventSetlistEntry[]>([]);
  const [seekRequest, setSeekRequest] = useState<SeekRequest>(null);
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [uploadsOpen, setUploadsOpen] = useState(false);
  const [sheet, setSheet] = useState<StageSheet | null>(null);
  // The stage's two big views, switched by the tabs at its top.
  const [stageView, setStageView] = useState<StageView>('videos');
  const [followed, setFollowed] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  // The server's answer; a tap on this device (attendanceSync) shows over it.
  const [attendanceStatus, setAttendanceStatus] = useState<'going' | 'attended' | null>(() => localAttendance(id)?.status ?? null);
  const attendanceTick = useSyncExternalStore(subscribeAttendance, attendanceStoreVersion);
  const localStatus = useMemo(() => localAttendance(id), [id, attendanceTick]);
  const shownAttendance = localStatus ? localStatus.status : attendanceStatus;
  // Kept in step, so nothing jumps back once the local answer stops winning.
  useEffect(() => {
    if (localStatus) setAttendanceStatus(localStatus.status);
  }, [localStatus]);
  const [engagementError, setEngagementError] = useState('');
  // Cancelled / postponed by a manager, and whether this viewer manages it (QR).
  const [schedule, setSchedule] = useState<EventSchedule | null>(null);
  const [canManage, setCanManage] = useState(false);
  // Re-render once a minute: the «Subir» countdown and before/after-the-concert state.
  const [, setMinuteTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setMinuteTick(tick => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const contentRef = useRef<HTMLElement | null>(null);
  const { moments: loadedMoments, loading: momentsLoading, error: momentsError, removeMoment, reload: reloadMoments } = useConcertMoments(id);
  // Your own upload to this concert shows up as soon as it is published;
  // other people's are announced («N momentos nuevos») and load on a tap.
  useOwnPostPublished(post => {
    if (post.eventId === currentIdRef.current) void reloadMoments();
  });
  const newPosts = useNewPostsNotice({ eventId: id || null, currentUserId: user?.id ?? null, enabled: Boolean(id) });
  const loadNewPosts = () => {
    newPosts.reset();
    return reloadMoments();
  };
  // Back to the app: the socket may have slept, read them again.
  const resumeTick = useAppResume();
  const lastResumeTick = useRef(resumeTick);
  useEffect(() => {
    if (lastResumeTick.current === resumeTick) return;
    lastResumeTick.current = resumeTick;
    void loadNewPosts();
  }, [resumeTick]);
  const pull = usePullToRefresh(contentRef, () => {
    return Promise.all([
      loadPage(false),
      loadNewPosts(),
      fetchEventCardById(id)
        .then(data => {
          if (data && currentIdRef.current === id) setEvent(data as EventDetailData);
        })
        .catch(() => undefined),
    ]);
  });
  // What this viewer hid («Ocultar» on a photo) leaves the player and the albums.
  const hiddenIds = useHiddenPostIds();
  const moments = useMemo(() => withoutHidden(loadedMoments, hiddenIds, moment => moment.id), [loadedMoments, hiddenIds]);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);
  const photosRef = useRef<HTMLDivElement | null>(null);
  const [stageInView, setStageInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  useFirstContent('concert', Boolean(event));
  const currentIdRef = useRef(id);
  currentIdRef.current = id;

  // Setlist, cancelled / postponed state, whether this viewer manages it and
  // their save / «Voy»: one call (get_event_page) next to the concert card.
  // A refresh leaves the save / «Voy» alone so a tap in flight is not undone,
  // and a «Voy» read before the last tap never replaces it.
  const viewerId = user?.id ?? null;
  const loadPage = (withEngagement: boolean) => {
    const requestedId = id;
    const attendanceRead = attendanceVersion(requestedId);
    return eventService
      .getEventPage(id, viewerId)
      .then(page => {
        if (currentIdRef.current !== requestedId) return;
        setSetlist(page.setlist);
        setSchedule(page.schedule);
        setCanManage(page.canManage);
        if (withEngagement) {
          setFollowed(page.saved === true);
          if (isFreshAttendanceRead(requestedId, attendanceRead)) setAttendanceStatus(page.attendance);
        }
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    setSchedule(null);
    setCanManage(false);
    setFollowed(false);
    setAttendanceStatus(localAttendance(id)?.status ?? null);
    if (id) void loadPage(true);
  }, [id, viewerId]);

  const loadEvent = async () => {
    // A concert listed on the previous screen paints at once; the fetch below
    // only refreshes it.
    const cached = readCache<EventDetailData>(eventCacheKey(id));
    setEvent(cached ?? null);
    setLoading(!cached);
    setError('');

    try {
      const data = await fetchEventCardById(id);

      if (!data) {
        setError('No encontramos este evento.');
        setEvent(null);
        return;
      }

      setEvent(data as EventDetailData);
      setLoading(false);
    } catch (err) {
      // Offline with a cached copy: keep showing it.
      if (!cached) {
        setError('No se ha podido cargar este evento. Revisa tu conexión.');
        setEvent(null);
      }
    } finally {
      setLoading(false);
    }
  };

  // A festival set links back to its festival.
  useEffect(() => {
    if (!event?.festival_id) {
      setFestival(null);
      return undefined;
    }
    let cancelled = false;
    festivalService.forEvent(event.id).then(next => {
      if (!cancelled) setFestival(next);
    });
    return () => {
      cancelled = true;
    };
  }, [event?.id, event?.festival_id]);

  useEffect(() => {
    setSetlist([]);
    setSeekRequest(null);
    loadEvent();
    // Where the page opens (top for another concert, where it was left on
    // «Volver») is app/scrollMemory's job.
  }, [id]);

  const artists = useMemo(
    () => (event?.event_artists || []).map(entry => entry.artist).filter((artist): artist is Artist => Boolean(artist)),
    [event],
  );

  const heroTitle = useMemo(() => {
    if (!event) return 'Evento';
    if (artists[0]) return artists[0].name;
    const organizerName =
      event.organizer && event.organizer.role !== 'venue'
        ? (event.organizer.display_name || event.organizer.username)
        : null;
    return organizerName || event.name;
  }, [artists, event]);

  // "Morat - YEM World Tour" under a "Morat" title reads as "YEM World Tour".
  const tourName = useMemo(() => {
    if (!event) return '';
    const name = event.name.trim();
    if (name.toLowerCase() === heroTitle.toLowerCase()) return '';
    if (name.toLowerCase().startsWith(heroTitle.toLowerCase())) {
      return name.slice(heroTitle.length).replace(/^[\s\-–—:·|,]+/, '');
    }
    return name;
  }, [event, heroTitle]);

  const eventStart = useMemo(() => (event ? new Date(event.starts_at) : null), [event]);
  const eventEnd = useMemo(() => (event?.ends_at ? new Date(event.ends_at) : null), [event]);

  // The player and its timeline are videos only: photos live in «Fotos».
  const videoMoments = useMemo(() => moments.filter(moment => moment.mediaType !== 'image'), [moments]);
  const { timeline, reportDuration } = useConcertTimeline({
    moments: videoMoments,
    setlist,
    startsAt: event?.starts_at ?? null,
    endsAt: event?.ends_at ?? null,
    currentUserId: user?.id ?? null,
  });

  // Clips per setlist song, in concert order (tapping a song plays its first).
  const clipsBySong = useMemo(() => {
    const map = new Map<string, Clip[]>();
    for (const clip of timeline?.clips || []) {
      const songId = clip.moment.songId;
      if (!songId) continue;
      map.set(songId, [...(map.get(songId) || []), clip]);
    }
    return map;
  }, [timeline]);

  const hasStage = Boolean(timeline && timeline.clips.length > 0);

  // The stage is exactly one screen of the page's scroller tall.
  useEffect(() => {
    const scroller = contentRef.current;
    if (!scroller) return undefined;
    const measure = () => setViewportHeight(scroller.clientHeight || null);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // Plays only while most of the stage is on screen.
  useEffect(() => {
    const scroller = contentRef.current;
    const stage = stageRef.current;
    if (!hasStage || !scroller || !stage || typeof IntersectionObserver === 'undefined') {
      setStageInView(false);
      return undefined;
    }
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) setStageInView(stageIsMostlyVisible(entry.intersectionRatio));
      },
      { root: scroller, threshold: [0, 0.3, 0.6, 0.9, 1] },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, [hasStage, event?.id, loading]);

  // …and while the app is in front.
  useEffect(() => {
    const onVisibility = () => setPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const scrollToStage = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    contentRef.current?.scrollTo({ top: stage.offsetTop, behavior: reduced ? 'auto' : 'smooth' });
  };

  const openedPhotosRef = useRef(false);
  useEffect(() => {
    if (!openPhotos || openedPhotosRef.current || loading || momentsLoading || !event) return;
    openedPhotosRef.current = true;
    if (stageRef.current) {
      setStageView('photos');
      window.setTimeout(() => contentRef.current?.scrollTo({ top: photosRef.current?.offsetTop ?? 0, behavior: 'auto' }), 60);
    } else {
      window.setTimeout(() => document.getElementById('event-photos-title')?.scrollIntoView({ block: 'start' }), 60);
    }
  });

  // A song tapped in the setlist sheet: play it, back on the stage.
  const playClip = (clip: Clip) => {
    setSeekRequest({ clipId: clip.id, nonce: Date.now() });
    setSheet(null);
    scrollToStage();
  };

  // Setlist songs for the gallery's «Canciones».
  const photoSongs = useMemo(
    () =>
      setlist.flatMap(entry =>
        entry.song_id
          ? [{ songId: entry.song_id, label: `${String(entry.ordinal).padStart(2, '0')} · ${entry.song_title || 'Canción'}` }]
          : [],
      ),
    [setlist],
  );

  const onActiveSongChange = useCallback((songId: string | null) => setPlayingSongId(songId), []);

  // No account needed to start an upload: it is asked for only on publishing.
  const openUpload = (songOrdinal?: number) => {
    const params = new URLSearchParams({ event: id });
    if (songOrdinal) params.set('song', String(songOrdinal));
    navigate(`/tabs/upload?${params.toString()}`);
  };

  const toggleFollow = async () => {
    if (!user || !event) return;
    setEngagementError('');
    setFollowLoading(true);
    try {
      if (followed) {
        const { error: deleteError } = await supabase
          .from('event_saves')
          .delete()
          .eq('event_id', event.id)
          .eq('profile_id', user.id);
        if (deleteError) throw deleteError;
        setFollowed(false);
        track('unfollow', { kind: 'event' });
      } else {
        const { error: insertError } = await supabase
          .from('event_saves')
          .insert({
            event_id: event.id,
            profile_id: user.id,
          });
        if (insertError) throw insertError;
        setFollowed(true);
        track('follow', { kind: 'event' });
        // Morning-after "¿Subes lo de anoche?" for saved concerts.
        void enableMomentNudges(user.id);
      }
    } catch (err: any) {
      setEngagementError(err?.message || 'No se ha podido actualizar el seguimiento.');
    } finally {
      setFollowLoading(false);
    }
  };

  // Instant: shown now, written behind (attendanceSync). Fast taps collapse
  // into the last one; a failed write puts the previous state back.
  const updateAttendance = async (status: 'going' | 'attended') => {
    if (!user || !event) return false;
    setEngagementError('');
    const next = shownAttendance === status ? null : status;
    const result = await setAttendance(event.id, user.id, next, { current: shownAttendance, source: 'event' });
    if (!result.ok) {
      const message = (result.error as { message?: string } | undefined)?.message;
      if (currentIdRef.current === event.id) setEngagementError(message || 'No se ha podido actualizar la asistencia.');
      return false;
    }
    return result.status === next;
  };

  // Merch is reserved by people going to the concert: «Voy» inline.
  const markGoingForMerch = () => (shownAttendance ? Promise.resolve(true) : updateAttendance('going'));

  // Public link only: the QR upload token must never travel in a shared URL.
  const shareUrl = event ? `${window.location.origin}/event/${event.id}` : '';
  const now = new Date();
  const hasStarted = eventStart ? now >= eventStart : false;
  const isPastEvent = eventStart
    ? eventEnd
      ? now > eventEnd
      : now.getTime() > eventStart.getTime() + 6 * 60 * 60 * 1000
    : false;
  // After the concert, with something to show: the song-by-song view.
  const lived = hasStarted && (setlist.length > 0 || moments.length > 0);
  const attendanceTarget: 'going' | 'attended' = isPastEvent ? 'attended' : 'going';
  const attendanceActive = shownAttendance === attendanceTarget;
  // With something to play the page ends with the full-screen stage: nothing
  // below it, and its controls (setlist, photos, merch, «+ Subir») live in
  // the player.
  const stageMode = lived && hasStage;
  // After the concert the bottom bar is only «Sube lo que grabaste» (or its
  // progress / Reintentar): gone for someone who already uploaded here, and
  // on the stage, where «+ Subir» is one of the player's controls.
  const uploadMode = isPastEvent || lived;
  const cancelled = scheduleState(schedule) === 'cancelled';
  const tickets = event && !isPastEvent ? ticketLink(event) : null;
  // «Comprar» only for the seller's own link to a paid concert; the venue's
  // page (or a free concert) is «Más info».
  const ticketsLabel = tickets ? ticketLinkLabel(tickets, event?.is_free) : null;
  const TicketsIcon = ticketsLabel === 'Comprar' ? IconTicket : IconInfo;
  // Started, nothing uploaded yet: uploading leads the bar, «Voy» stays small.
  const liveUpload = hasStarted && !uploadMode && uploadBar.visible;
  // Saving adds nothing once you are going (it is in your agenda already);
  // it stays to undo a save made before.
  const showSave = !hasStarted && (followed || !attendanceActive);
  // Close enough to the concert to say when uploading opens.
  const uploadOpensIn =
    eventStart && !hasStarted && eventStart.getTime() - now.getTime() <= UPLOAD_HINT_WINDOW_MS
      ? uploadCountdown(eventStart, now, event?.timezone || 'Europe/Madrid')
      : null;
  const showBottomBar = !cancelled && (!uploadMode || (uploadBar.visible && !stageMode));
  const bottomClearance = showBottomBar ? CLEAR_NAV_AND_BAR : CLEAR_NAV;
  const pagePadding = stageMode
    ? ''
    : showBottomBar
      ? 'pb-[calc(156px+env(safe-area-inset-bottom,0px))]'
      : NAV_CLEARANCE;
  const merchStands = useEventMerchStands(id, event?.starts_at ?? null, stageMode);
  // «12 van»: only the number, only from 2 people, only before the concert.
  const goingIds = useMemo(() => (event && !isPastEvent ? [event.id] : []), [event, isPastEvent]);
  const goingCount = useGoingCounts(goingIds).get(event?.id ?? '') ?? 0;

  const handleFollowClick = () => {
    if (!user) {
      askForAccount(navigate, 'Crea tu cuenta para guardar este concierto y tenerlo en tu agenda.');
      return;
    }
    toggleFollow();
  };

  const handleAttendanceClick = () => {
    if (!user) {
      askForAccount(navigate, 'Crea tu cuenta para marcar que vas y reservar merch del concierto.');
      return;
    }
    updateAttendance(attendanceTarget);
  };

  const venue = event?.venue_place || null;
  const shareButton = (
    <button
      type="button"
      aria-label="Compartir"
      className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md"
      onClick={() => setShowShare(true)}
    >
      <IconShare size={19} />
    </button>
  );

  // «Vídeos · Fotos» at the top of the stage, between back and share.
  const stageTabs = (
    <div role="tablist" aria-label="Vídeos o fotos" className="flex rounded-full bg-black/55 p-1 backdrop-blur-md">
      {(['videos', 'photos'] as const).map(key => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={stageView === key}
          onClick={() => {
            setStageView(key);
            // One page, one scroll: jump to where the chosen view starts.
            window.requestAnimationFrame(() => {
              const target = key === 'videos' ? stageRef.current : photosRef.current;
              if (target) contentRef.current?.scrollTo({ top: target.offsetTop, behavior: 'auto' });
            });
          }}
          className={`min-h-9 rounded-full px-4 text-[13px] font-bold transition-colors ${
            stageView === key ? 'bg-app-ink text-app-bg' : 'text-white/75'
          }`}
        >
          {key === 'videos' ? 'Vídeos' : 'Fotos'}
        </button>
      ))}
    </div>
  );

  const kicker = eventStart ? kickerDate(eventStart, event?.time_tbc === true) : null;

  const setlistContent = event ? (
    <EventSetlist
      eventId={event.id}
      startsAt={event.starts_at}
      setlist={setlist}
      clipsBySong={clipsBySong}
      playingSongId={playingSongId}
      fallbackTitle={heroTitle}
      attendance={shownAttendance}
      onPlayClip={playClip}
      onUpload={openUpload}
      onSetlistApplied={() => void loadPage(false)}
    />
  ) : null;

  return (
    <AppShell
      headerProps={null}
      hideUploadPill={eventUploads.summary.state !== 'idle'}
      contentRef={contentRef}
      contentWrapperClassName={false}
      // No scroll snapping: the stage is the end of the page, reached by
      // scrolling down, never pulled back to.
      contentClassName="event-detail-content"
    >
      <PullToRefreshIndicator {...pull} />
      <NewMomentsButton
        count={newPosts.count}
        onSelect={() => void loadNewPosts()}
        className="fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+64px)] z-[1450]"
      />
      {loading && <DetailSkeleton heroHeight={380} />}

      {!loading && error && <div className="p-4"><p className="text-sm text-rose-400">{error}</p></div>}

      {!loading && event && (
        <>
          <DetailHeader
            title={heroTitle}
            scrollRef={contentRef}
            overlay={stageInView}
            center={stageMode ? stageTabs : undefined}
            actions={shareButton}
          />

          {lived ? (
            <div className={pagePadding}>
              {/* The poster, as before the concert; it drifts at half speed
                  while the stage below slides over it. */}
              <div ref={heroRef} className="relative z-0 will-change-transform">
                <EventHero
                  event={event}
                  title={heroTitle}
                  tourName={tourName}
                  kicker={kicker}
                  artists={artists}
                  venue={venue}
                  festival={festival}
                  isFollowing={isFollowing}
                />
              </div>

              {stageMode && timeline ? (
                <section
                  ref={stageRef}
                  aria-label="El concierto, a pantalla completa"
                  className={`relative z-10 mt-5 overflow-hidden bg-black ${stageView === 'photos' ? 'hidden' : ''}`}
                  style={{ height: viewportHeight ? `${viewportHeight}px` : '100dvh' }}
                >
                  <ConcertPlayer
                    timeline={timeline}
                    title={heroTitle}
                    seekRequest={seekRequest}
                    onActiveSongChange={onActiveSongChange}
                    onDuration={reportDuration}
                    inView={stageInView && pageVisible && stageView === 'videos'}
                    bottomClearance={bottomClearance}
                    actions={
                      <>
                        <button type="button" aria-haspopup="dialog" onClick={() => setSheet('setlist')} className={STAGE_PILL}>
                          Setlist
                          {setlist.length > 0 ? <span className="text-white/55">{setlist.length}</span> : null}
                        </button>
                        {merchStands.length > 0 ? (
                          <button type="button" aria-haspopup="dialog" onClick={() => setSheet('merch')} className={STAGE_PILL}>
                            Merch
                          </button>
                        ) : null}
                        <span className="min-w-0 flex-1" />
                        <EventUploadButton variant="pill" large bar={uploadBar} onUpload={() => openUpload()} onOpenUploads={() => setUploadsOpen(true)} />
                      </>
                    }
                  />
                </section>
              ) : null}
              {stageMode && timeline && stageView === 'photos' ? (
                // «Fotos»: part of the page, the same scroll as the poster above.
                <div ref={photosRef} className="relative z-10 min-h-[100dvh] bg-app-bg pt-[calc(60px+env(safe-area-inset-top,0px))]">
                  <EventPhotos
                    moments={moments}
                    currentUserId={user?.id ?? null}
                    onDeleted={removeMoment}
                    songs={photoSongs}
                    onUpload={() => openUpload()}
                    hideTitle
                  />
                  {/* «+ Subir» and its progress, at the bottom while scrolling the photos. */}
                  <div className="pointer-events-none sticky bottom-0 z-20 flex justify-end px-3 pt-3" style={{ paddingBottom: bottomClearance }}>
                    <div className="pointer-events-auto flex w-full min-w-0 justify-end">
                      <EventUploadButton variant="pill" bar={uploadBar} onUpload={() => openUpload()} onOpenUploads={() => setUploadsOpen(true)} />
                    </div>
                  </div>
                </div>
              ) : null}
              {stageMode && timeline ? null : (
                // Nothing to play yet: the setlist and the rest below the poster.
                <div className="relative z-10 bg-app-bg">
                  {momentsLoading ? (
                    <SkeletonRegion label="Cargando momentos" className="mx-4 mt-5">
                      <Skeleton className="h-[120px] w-full" />
                    </SkeletonRegion>
                  ) : videoMoments.length === 0 ? (
                    // No clips yet: no empty stage, just a small way in
                    // (only when the bottom bar is not already offering it).
                    showBottomBar ? null : <div className="px-4 pt-5">
                      <button
                        type="button"
                        onClick={() => openUpload()}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-app-line bg-app-surface pl-1.5 pr-4 text-sm font-semibold text-app-ink"
                      >
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-app-accent text-[#14151a]">
                          <IconCamera size={16} />
                        </span>
                        ¿Estuviste? Sube lo que grabaste
                      </button>
                    </div>
                  ) : (
                    <div className="px-4 pt-5">
                      <p className="font-display text-xl font-bold text-app-ink">Sube lo que grabaste</p>
                      <p className="mt-1 text-sm text-[#c9c5bd]">
                        {timeline && timeline.unplaced.length > 0
                          ? 'Los momentos de este concierto no tienen hora: están más abajo.'
                          : 'Lo que subáis se monta aquí como un solo vídeo, canción a canción.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => openUpload()}
                        className="mt-3 min-h-11 rounded-full bg-app-accent px-4 text-sm font-bold text-[#14151a]"
                      >
                        ¿La grabaste? Sube el primero
                      </button>
                    </div>
                  )}

                  {momentsError && <p className="px-4 pt-2 text-sm text-rose-400">{momentsError}</p>}

                  <EventPhotos
                    moments={moments}
                    currentUserId={user?.id ?? null}
                    onDeleted={removeMoment}
                    songs={photoSongs}
                    onUpload={hasStarted ? () => openUpload() : undefined}
                  />

                  <UnplacedMoments moments={timeline?.unplaced ?? []} fallbackTitle={heroTitle} />

                  <div className="px-4 pt-4 empty:hidden">
                    <VenueFeedbackPrompt eventId={event.id} />
                  </div>

                  {/* Sharing lives in the top bar only. */}
                  <h2 className="px-4 pt-5 font-display text-xl font-bold text-app-ink">El concierto, canción a canción</h2>
                  {setlistContent}
                  {engagementError && <p className="px-4 pt-3 text-sm text-rose-400">{engagementError}</p>}
                  <div className="px-4 pt-5 empty:hidden">
                    <EventMerchSection
                      eventId={event.id}
                      startsAt={event.starts_at}
                      endsAt={event.ends_at}
                      venueName={venue?.name ?? null}
                      attending={shownAttendance !== null}
                      onAttend={markGoingForMerch}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className={pagePadding}>
              <EventHero
                event={event}
                title={heroTitle}
                tourName={tourName}
                kicker={kicker}
                artists={artists}
                venue={venue}
                festival={festival}
                isFollowing={isFollowing}
              />

              <div className="flex flex-col gap-3 px-4 pt-3.5">
                <EventScheduleBanner schedule={schedule} startsAt={event.starts_at} />
                {canManage && !cancelled ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/gestion/evento/${event.id}/qr`)}
                    className="flex min-h-14 items-center gap-3 rounded-2xl border border-app-line bg-app-surface px-3.5 text-left"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-app-ink text-app-bg">
                      <IconQrCode size={18} />
                    </span>
                    <span className="flex-1 text-[15px] font-bold text-app-ink">QR del concierto</span>
                    <IconChevronRight size={18} className="text-white/40" />
                  </button>
                ) : null}
                {cancelled ? null : (
                <>
                {isPastEvent ? (
                  // Past and nothing uploaded: one small way in, no empty
                  // block (the bottom bar offers it when it is showing).
                  showBottomBar ? null : <button
                    type="button"
                    onClick={() => openUpload()}
                    className="inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-app-line bg-app-surface pl-1.5 pr-4 text-sm font-semibold text-app-ink"
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-app-accent text-[#14151a]">
                      <IconCamera size={16} />
                    </span>
                    ¿Estuviste? Sube lo que grabaste
                  </button>
                ) : uploadOpensIn ? (
                  // The day of the concert: when uploading opens. A line, not
                  // a button that cannot be pressed; once it starts the bar
                  // below leads with «Sube lo que grabaste».
                  <p className="flex items-center gap-2 text-[13px] text-white/55">
                    <IconCamera size={15} className="shrink-0" />
                    Podrás subir tus fotos y vídeos {uploadOpensIn}
                  </p>
                ) : hasStarted && uploadBar.alreadyUploaded ? (
                  // Already uploaded tonight: a discreet way to add more.
                  <button
                    type="button"
                    onClick={() => openUpload()}
                    className="inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-app-line bg-app-surface pl-1.5 pr-4 text-sm font-semibold text-app-ink"
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-app-line text-app-ink">
                      <IconCamera size={16} />
                    </span>
                    Subir más
                  </button>
                ) : null}

                {goingLabel(goingCount) ? (
                  <p className="inline-flex items-center gap-1.5 self-start rounded-full border border-app-line px-3 py-1.5 font-mono text-[12px] font-semibold text-app-ink/80">
                    <IconUser size={14} />
                    {goingLabel(goingCount)}
                  </p>
                ) : null}
                {!isPastEvent ? <FriendsGoingRow eventId={event.id} /> : null}
                {!isPastEvent && attendanceActive ? <TicketSlot eventId={event.id} eventName={heroTitle || event.name} /> : null}

                <EventMerchSection
                  eventId={event.id}
                  startsAt={event.starts_at}
                  endsAt={event.ends_at}
                  venueName={venue?.name ?? null}
                  attending={shownAttendance !== null}
                  onAttend={markGoingForMerch}
                />
                </>
                )}

                <EventStatsCard eventId={event.id} />

                {event.description ? <EventDescription text={event.description} /> : null}
                {engagementError && <p className="text-sm text-rose-400">{engagementError}</p>}
              </div>
            </div>
          )}

          {suggestAttendance ? (
            <AttendanceSuggestion
              key={event.id}
              eventId={event.id}
              startsAt={event.starts_at}
              endsAt={event.ends_at}
              onMarked={status => setAttendanceStatus(status)}
              // Asked once: going back to this page does not ask again.
              onClose={() => navigate(`${location.pathname}${location.search}`, { replace: true, state: null })}
              className={`fixed inset-x-4 z-[1301] shadow-xl ${
                showBottomBar ? 'bottom-[calc(146px+env(safe-area-inset-bottom,0px))]' : 'bottom-[calc(84px+env(safe-area-inset-bottom,0px))]'
              }`}
            />
          ) : null}

          {showBottomBar ? (
            // Floats right above the app's bottom nav, never over it.
            <div className={`pointer-events-none fixed inset-x-0 z-[1300] flex justify-center px-3 ${ACTION_BAR_BOTTOM}`}>
              <div className="pointer-events-auto flex w-full max-w-[34rem] items-center gap-2 rounded-full border border-white/10 bg-app-bg/85 p-1 shadow-[0_8px_28px_rgba(0,0,0,0.45)] backdrop-blur-xl">
                {uploadMode ? (
                  <EventUploadButton bar={uploadBar} onUpload={() => openUpload()} onOpenUploads={() => setUploadsOpen(true)} />
                ) : (
                  <>
                    {showSave ? (
                      <button
                        type="button"
                        aria-label={followed ? 'Quitar de guardados' : 'Guardar'}
                        aria-pressed={followed}
                        disabled={followLoading}
                        onClick={handleFollowClick}
                        className={`flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full border transition ${
                          followed ? 'border-app-accent bg-app-accent/15 text-app-accent' : 'border-app-line bg-app-surface text-app-ink'
                        }`}
                      >
                        {followed ? <IconBookmarkFilled className="h-5 w-5" /> : <IconBookmark className="h-5 w-5" />}
                      </button>
                    ) : null}
                    {/* The one filled button of the bar: «Voy» before the
                        concert, uploading once it has started. */}
                    <button
                      type="button"
                      aria-pressed={attendanceActive}
                      onClick={handleAttendanceClick}
                      className={`flex h-[50px] items-center justify-center gap-1.5 rounded-full border px-4 text-[15px] font-bold transition ${
                        attendanceActive
                          ? 'border-[#25d47b] bg-[#25d47b]/[0.12] text-[#25d47b]'
                          : liveUpload
                            ? 'border-app-line bg-app-surface text-app-ink'
                            : 'border-app-accent bg-app-accent text-[#14151a]'
                      } ${liveUpload ? 'shrink-0' : 'min-w-0 flex-1'}`}
                    >
                      {attendanceActive ? <IconCheckCircle size={18} /> : null}
                      Voy
                    </button>
                    {liveUpload ? (
                      <EventUploadButton bar={uploadBar} onUpload={() => openUpload()} onOpenUploads={() => setUploadsOpen(true)} />
                    ) : null}
                    {tickets ? (
                      <a
                        href={tickets.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={liveUpload ? ticketsLabel ?? undefined : undefined}
                        onClick={() => track('ticket_tap', { seller: tickets.seller, official: tickets.official })}
                        className={`flex h-[50px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-app-line bg-app-surface text-[15px] font-semibold text-app-ink ${
                          liveUpload ? 'w-[50px]' : 'px-4'
                        }`}
                      >
                        <TicketsIcon size={18} />
                        {liveUpload ? null : ticketsLabel}
                      </a>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}

      {stageMode && event ? (
        <>
          <Modal isOpen={sheet === 'setlist'} onDidDismiss={() => setSheet(null)} initialBreakpoint={0.8} title="Setlist">
            <div className="max-h-[85dvh] overflow-y-auto pb-[calc(20px+env(safe-area-inset-bottom,0px))] pt-3">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden />
              <h3 className="px-4 font-display text-lg font-bold text-app-ink">El concierto, canción a canción</h3>
              {setlistContent}
              <UnplacedMoments moments={timeline?.unplaced ?? []} fallbackTitle={heroTitle} />
              <div className="px-4 pt-4 empty:hidden">
                <VenueFeedbackPrompt eventId={event.id} />
              </div>
            </div>
          </Modal>

          <Modal isOpen={sheet === 'merch'} onDidDismiss={() => setSheet(null)} initialBreakpoint={0.9} title="Merch del concierto">
            <div className="max-h-[90dvh] overflow-y-auto px-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] pt-3">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden />
              <EventMerchSection
                eventId={event.id}
                startsAt={event.starts_at}
                endsAt={event.ends_at}
                venueName={venue?.name ?? null}
                attending={shownAttendance !== null}
                onAttend={markGoingForMerch}
                initialStands={merchStands}
              />
              {engagementError && <p className="pt-3 text-sm text-rose-400">{engagementError}</p>}
            </div>
          </Modal>
        </>
      ) : null}

      <ShareSheet isOpen={showShare} onClose={() => setShowShare(false)} link={shareUrl} />
      <UploadsSheet isOpen={uploadsOpen} onClose={() => setUploadsOpen(false)} eventId={id} />
    </AppShell>
  );
};

export default EventDetail;
