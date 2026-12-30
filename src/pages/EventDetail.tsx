import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DetailSkeleton, Modal } from '../components/ui/AppPrimitives';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Event, Profile, VenuePlace, Artist } from '../lib/types';
import { useAuth, useViewerPending } from '../contexts/AuthContext';
import AppShell from '../components/AppShell';
import { NAV_CLEARANCE } from '../components/BottomNav';
import ShareSheet from '../components/ShareSheet';
import { useShare } from '../features/share/useShare';
import UploadsSheet from '../components/UploadsSheet';
import { IconBookmark, IconBookmarkFilled, IconCamera, IconCheckCircle, IconChevronRight, IconImage, IconInfo, IconPlay, IconQrCode, IconShare, IconTicket, IconUser } from '../components/icons';
import { goingLabel, useGoingCounts } from '../features/events/goingCounts';
import DetailHeader from '../components/ui/DetailHeader';
import { fetchEventCardById } from '../data/eventQueries';
import { eventCacheKey, readCache } from '../data/pageCache';
import { useRouteEntityId } from '../hooks/useRouteEntityId';
import { useEventUploads } from '../media/useUploadQueue';
import { enableMomentNudges } from '../features/moments/momentNudge';
import { useFollowedSubjects } from '../hooks/useFollowedSubjects';
import { EventStatsCard, VenueFeedbackPrompt } from '../features/community';
import EventMerchSection from '../features/merch/EventMerchSection';
import TicketSlot from '../features/tickets/TicketSlot';
import { ticketLink, ticketLinkLabel } from '../features/tickets/ticketLink';
import FriendsProof from '../features/friends/FriendsProof';
import { attendanceProofKind } from '../features/friends/socialProof';
import EventScheduleBanner from '../features/events/EventScheduleBanner';
import { TIME_TBC_LABEL } from '../features/events/upcomingListing';
import { scheduleState } from '../services/eventManagement.service';
import AttendanceSuggestion from '../features/events/AttendanceSuggestion';
import {
  attendanceStoreVersion,
  localAttendance,
  setAttendance,
  subscribeAttendance,
} from '../features/events/attendanceSync';
import { useEventPageData } from '../features/events/useEventPageData';
import { rememberEngagement } from '../features/events/eventPageCache';
import EventUploadButton from '../features/events/EventUploadButton';
import { useEventUploadBar } from '../features/events/useEventUploadBar';
import ConcertReel, { type ReelSeek } from '../features/moments/ConcertReel';
import { buildReel, filterReel, reelHasBothKinds, type ReelFilter, type ReelItem } from '../features/moments/reelItems';
import { useConcertMoments, useConcertTimeline } from '../features/moments/useConcertTimeline';
import type { Clip } from '../features/moments/concertTimeline';
import EventSetlist from '../features/events/EventSetlist';
import { useFirstContent } from '../lib/perfTiming';
import EventHero from '../features/events/EventHero';
import EventDescription from '../features/events/EventDescription';
import { uploadCountdown } from '../features/events/uploadCountdown';
import EventPhotos from '../features/photos/EventPhotos';
import { useHiddenPostIds } from '../features/photos/postCollections';
import { useInView } from '../shared/hooks/useInView';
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

// «Todo · Vídeos · Fotos» over the reel, only when the concert has both: a
// shape next to each word, never a colour of its own.
const REEL_FILTERS: { key: ReelFilter; label: string; icon: React.ReactNode }[] = [
  { key: 'all', label: 'Todo', icon: null },
  { key: 'videos', label: 'Vídeos', icon: <IconPlay size={13} /> },
  { key: 'photos', label: 'Fotos', icon: <IconImage size={13} /> },
];

const EventDetail: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  // Just published to a concert we recognised from their photos (Upload).
  const suggestAttendance = Boolean((location.state as { suggestAttendance?: boolean } | null)?.suggestAttendance);
  // From a gallery slide in Momentos: straight to the concert's photos.
  const openPhotos = Boolean((location.state as { openPhotos?: boolean } | null)?.openPhotos);
  const id = useRouteEntityId() || '';
  const { user } = useAuth();
  const viewerId = user?.id ?? null;
  // A stored session still being confirmed: whose «Voy» to show is not known
  // yet (it is not an anonymous visit).
  const viewerPending = useViewerPending();
  // This concert's uploads show in its bottom button, not in the top pill.
  const eventUploads = useEventUploads(id);
  const uploadBar = useEventUploadBar(id, user?.id ?? null);
  const { isFollowing } = useFollowedSubjects();
  const [event, setEvent] = useState<EventDetailData | null>(() => readCache<EventDetailData>(eventCacheKey(id)) ?? null);
  const [loading, setLoading] = useState(() => !readCache(eventCacheKey(id)));
  const [error, setError] = useState('');
  // Setlist, cancelled / postponed state, whether this viewer manages it, the
  // friends who are going, its festival and merch and the viewer's own save /
  // «Voy»: as the page was left last time, refreshed behind (useEventPageData).
  const pageData = useEventPageData({ eventId: id, viewerId, viewerPending, festivalId: event ? event.festival_id ?? null : undefined });
  const { setlist, schedule, canManage, friends, festival } = pageData;
  const [seekRequest, setSeekRequest] = useState<ReelSeek>(null);
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);
  // The system share sheet with the public link (signed with your @username).
  const { share, fallbackLink: shareLink, closeFallback: closeShare } = useShare();
  const [uploadsOpen, setUploadsOpen] = useState(false);
  const [setlistOpen, setSetlistOpen] = useState(false);
  // What the reel shows; only offered when the concert has videos and photos.
  const [reelFilter, setReelFilter] = useState<ReelFilter>('all');
  // A save being written: a second tap waits for it.
  const savingRef = useRef(false);
  // What the device knows of their «Voy» (undefined: nothing yet); a tap on
  // this device (attendanceSync) shows over it.
  const attendanceTick = useSyncExternalStore(subscribeAttendance, attendanceStoreVersion);
  const localStatus = useMemo(() => localAttendance(id), [id, attendanceTick]);
  const knownAttendance = localStatus ? localStatus.status : pageData.attendance;
  // Kept in step, so nothing jumps back once the local answer stops winning.
  const { setEngagement } = pageData;
  useEffect(() => {
    if (localStatus) setEngagement({ attendance: localStatus.status });
  }, [localStatus, setEngagement]);
  // Signed in and nothing knows yet whether they go: the bar holds its place
  // with a neutral shape. Never «Voy» off first and then on.
  const hasViewer = Boolean(viewerId) || viewerPending;
  const attendancePending = hasViewer && knownAttendance === undefined && !pageData.engagementSettled;
  const savePending = hasViewer && pageData.saved === undefined && !pageData.engagementSettled;
  const shownAttendance = knownAttendance ?? null;
  const followed = pageData.saved === true;
  const [engagementError, setEngagementError] = useState('');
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
      pageData.reload(false),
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
  const [stageInView, setStageInView] = useState(false);
  // Any of the stage on screen: its first clip may start loading.
  const [stageNear, setStageNear] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  useFirstContent('concert', Boolean(event));
  const currentIdRef = useRef(id);
  currentIdRef.current = id;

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

  useEffect(() => {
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

  // Videos and photos share one timeline: the reel shows them in the order
  // they happened.
  const { timeline, reportDuration } = useConcertTimeline({
    moments,
    setlist,
    startsAt: event?.starts_at ?? null,
    endsAt: event?.ends_at ?? null,
  });

  const reel = useMemo(() => (timeline ? buildReel(timeline, setlist) : []), [timeline, setlist]);
  const reelBothKinds = useMemo(() => reelHasBothKinds(reel), [reel]);
  const activeFilter: ReelFilter = reelBothKinds ? reelFilter : 'all';
  const reelItems = useMemo(() => filterReel(reel, activeFilter), [reel, activeFilter]);
  const hasStage = reel.length > 0;

  // Moments per setlist song, in concert order, as the reel names them: the
  // song they were tagged with, else the one playing at their hour (tapping
  // a song goes to its first).
  const clipsBySong = useMemo(() => {
    const clips = new Map((timeline?.clips || []).map(clip => [clip.id, clip]));
    const map = new Map<string, Clip[]>();
    for (const item of reel) {
      const clip = clips.get(item.id);
      const songId = item.song?.songId;
      if (!clip || !songId) continue;
      map.set(songId, [...(map.get(songId) || []), clip]);
    }
    return map;
  }, [timeline, reel]);

  // The photo albums sit a screen below the reel: they (and their pictures)
  // wait until the page is scrolled near them, or a link asks for them.
  const [albumsSentinel, albumsNear] = useInView<HTMLSpanElement>();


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

  // The stage is drawn once the page under the poster is known (see bodyReady).
  const stageMounted = pageData.ready && !momentsLoading;
  // Plays only while most of the stage is on screen.
  useEffect(() => {
    const scroller = contentRef.current;
    const stage = stageRef.current;
    if (!hasStage || !scroller || !stage || typeof IntersectionObserver === 'undefined') {
      setStageInView(false);
      setStageNear(false);
      return undefined;
    }
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          setStageInView(stageIsMostlyVisible(entry.intersectionRatio));
          setStageNear(entry.isIntersecting);
        }
      },
      { root: scroller, threshold: [0, 0.3, 0.6, 0.9, 1] },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, [hasStage, event?.id, loading, stageMounted]);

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
    window.setTimeout(() => document.getElementById('event-photos-title')?.scrollIntoView({ block: 'start' }), 60);
  });

  // A song tapped in the setlist: its first moment, back on the reel (shown
  // whatever the filter was).
  const playClip = (clip: Clip) => {
    if (!reelItems.some(item => item.id === clip.id)) setReelFilter('all');
    setSeekRequest({ id: clip.id, nonce: Date.now() });
    setSetlistOpen(false);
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

  const onActiveMoment = useCallback((item: ReelItem | null) => setPlayingSongId(item?.song?.songId ?? null), []);

  // No account needed to start an upload: it is asked for only on publishing.
  const openUpload = (songOrdinal?: number) => {
    const params = new URLSearchParams({ event: id });
    if (songOrdinal) params.set('song', String(songOrdinal));
    navigate(`/tabs/upload?${params.toString()}`);
  };

  // Shown at the tap, written behind; a failed write puts it back.
  const toggleFollow = async () => {
    if (!user || !event || savingRef.current) return;
    const eventId = event.id;
    const next = !followed;
    setEngagementError('');
    savingRef.current = true;
    setEngagement({ saved: next });
    try {
      if (next) {
        const { error: insertError } = await supabase.from('event_saves').insert({ event_id: eventId, profile_id: user.id });
        // Already saved (23505): what was wanted.
        if (insertError && insertError.code !== '23505') throw insertError;
        track('follow', { kind: 'event' });
        // Morning-after "¿Subes lo de anoche?" for saved concerts.
        void enableMomentNudges(user.id);
      } else {
        const { error: deleteError } = await supabase
          .from('event_saves')
          .delete()
          .eq('event_id', eventId)
          .eq('profile_id', user.id);
        if (deleteError) throw deleteError;
        track('unfollow', { kind: 'event' });
      }
    } catch (err: any) {
      // Back to what it was, also for the next visit (the page may have changed).
      rememberEngagement(user.id, eventId, { saved: !next });
      if (currentIdRef.current === eventId) {
        setEngagement({ saved: !next });
        setEngagementError(err?.message || 'No se ha podido actualizar el seguimiento.');
      }
    } finally {
      pageData.saveWritten();
      savingRef.current = false;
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
  // With moments, the reel takes one screen right under the poster; its
  // panel holds the setlist and «+ Subir». The photo albums and the merch
  // follow below it.
  const stageMode = lived && hasStage;
  // What goes under the poster depends on answers still on their way (the
  // page's, and the moments' once the concert has started). Until they are
  // in, one holder; then everything at once, so no row arrives late and
  // pushes the rest. A concert seen before has them from the first frame.
  const bodyReady = pageData.ready && (!hasStarted || !momentsLoading);
  // Until the moments answer we do not know which page this is (reel or
  // not): nothing of either is drawn, so nothing jumps when they arrive.
  const awaitingMoments = momentsLoading && !stageMode;
  // Under the reel the albums wait to be scrolled to; without it they are
  // right under the poster (or just the invitation to upload).
  const showAlbums = stageMode ? albumsNear || openPhotos : !awaitingMoments;
  // After the concert the bottom bar is only «Sube lo que grabaste» (or its
  // progress / Reintentar): gone for someone who already uploaded here, and
  // with the reel, whose panel has the one «+ Subir».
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
  // Not known whether it is saved: its place is held only where the button
  // would be either way (not going); going, it shows only if it was saved.
  const holdSave = savePending && !hasStarted && !attendanceActive;
  // Close enough to the concert to say when uploading opens.
  const uploadOpensIn =
    eventStart && !hasStarted && eventStart.getTime() - now.getTime() <= UPLOAD_HINT_WINDOW_MS
      ? uploadCountdown(eventStart, now, event?.timezone || 'Europe/Madrid')
      : null;
  // Before it starts the bar is always «Voy»; after, which bar (or none)
  // waits for the page like the rest.
  const showBottomBar = (bodyReady || !hasStarted) && !cancelled && (!uploadMode || (uploadBar.visible && !stageMode));
  const pagePadding = showBottomBar ? 'pb-[calc(156px+env(safe-area-inset-bottom,0px))]' : NAV_CLEARANCE;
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
      onClick={() => {
        if (!event) return;
        // Public link only: the QR upload token never travels in a shared URL.
        const place = event.venue_place?.name;
        share({ kind: 'event', eventId: event.id, text: `${event.name}${place ? ` en ${place}` : ''}. ¿Te vienes?` });
      }}
    >
      <IconShare size={19} />
    </button>
  );

  // «Todo · Vídeos · Fotos» between back and share, while the reel is on
  // screen and only when the concert has both.
  const reelTabs = (
    <div role="tablist" aria-label="Qué momentos ver" className="flex rounded-full bg-black/55 p-1 backdrop-blur-md">
      {REEL_FILTERS.map(option => (
        <button
          key={option.key}
          type="button"
          role="tab"
          aria-selected={activeFilter === option.key}
          onClick={() => setReelFilter(option.key)}
          className={`flex min-h-9 items-center gap-1 rounded-full px-3 text-[13px] font-bold transition-colors ${
            activeFilter === option.key ? 'bg-app-ink text-app-bg' : 'text-white/75'
          }`}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );

  const kicker = eventStart ? kickerDate(eventStart, event?.time_tbc === true) : null;

  // «Van Ana y 2 amigos más» right under the poster, «Fueron…» once it is
  // over; a tap lists them. Nothing when nobody you follow is going.
  const friendsProof = friends.length ? <FriendsProof kind={attendanceProofKind(Boolean(isPastEvent))} friends={friends} /> : null;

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
      onSetlistApplied={() => void pageData.reload(false)}
    />
  ) : null;

  return (
    <AppShell
      headerProps={null}
      hideUploadPill={eventUploads.summary.state !== 'idle'}
      contentRef={contentRef}
      contentWrapperClassName={false}
      // The reel is one screen tall: stopping near it settles on it
      // (proximity, never mandatory: the page scrolls past freely).
      contentClassName="event-detail-content snap-y snap-proximity"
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
            center={stageMode && reelBothKinds && stageInView ? reelTabs : undefined}
            actions={shareButton}
          />

          <div className={pagePadding}>
            {/* The poster: the same before the concert, after it (where it
                drifts at half speed while the stage below slides over it)
                and while the rest of the page is on its way. */}
            <div ref={heroRef} className={bodyReady && lived ? 'relative z-0 will-change-transform' : undefined}>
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
              {bodyReady && lived && !cancelled ? <div className="flex px-4 pt-2 empty:hidden">{friendsProof}</div> : null}
            </div>

          {!bodyReady ? (
            // The page under the poster is not known yet: its place, held.
            <SkeletonRegion label="Cargando el concierto" className="flex flex-col gap-3 px-4 pt-3.5">
              <Skeleton className="h-11 w-56" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-[120px] w-full" />
            </SkeletonRegion>
          ) : lived ? (
            <>
              {stageMode ? (
                <section
                  ref={stageRef}
                  aria-label="El concierto, momento a momento"
                  className="relative z-10 mt-5 snap-start overflow-hidden bg-black"
                  style={{ height: viewportHeight ? `${viewportHeight}px` : '100dvh' }}
                >
                  <ConcertReel
                    items={reelItems}
                    inView={stageInView && pageVisible}
                    near={stageNear && pageVisible}
                    seek={seekRequest}
                    onActiveChange={onActiveMoment}
                    onDuration={reportDuration}
                    bottomClearance={CLEAR_NAV}
                    setlistCount={setlist.length}
                    onOpenSetlist={() => setSetlistOpen(true)}
                    upload={<EventUploadButton variant="pill" large bar={uploadBar} onUpload={() => openUpload()} onOpenUploads={() => setUploadsOpen(true)} />}
                  />
                </section>
              ) : null}

              {/* Below the reel (or straight under the poster while nobody
                  has uploaded): the photo albums, the setlist, the merch. */}
              <div className="relative z-10 bg-app-bg">
                {stageMode ? null : awaitingMoments ? (
                  <SkeletonRegion label="Cargando momentos" className="mx-4 mt-5">
                    <Skeleton className="h-[120px] w-full" />
                  </SkeletonRegion>
                ) : showBottomBar ? null : (
                  // Nothing yet: no empty stage, just a small way in (only
                  // when the bottom bar is not already offering it).
                  <div className="px-4 pt-5">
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
                )}

                {momentsError && <p className="px-4 pt-2 text-sm text-rose-400">{momentsError}</p>}

                {/* Reached a little before the albums come up. */}
                {stageMode ? (
                  <span ref={albumsSentinel} aria-hidden="true" className="pointer-events-none absolute -top-[240px] left-0 h-px w-px" />
                ) : null}
                {showAlbums ? (
                  <EventPhotos
                    moments={moments}
                    currentUserId={user?.id ?? null}
                    onDeleted={removeMoment}
                    songs={photoSongs}
                    onUpload={hasStarted && !stageMode ? () => openUpload() : undefined}
                  />
                ) : null}

                <div className="px-4 pt-4 empty:hidden">
                  <VenueFeedbackPrompt eventId={event.id} />
                </div>

                {/* With the reel the setlist is one tap away, in its sheet. */}
                {stageMode || awaitingMoments ? null : (
                  <>
                    <h2 className="px-4 pt-5 font-display text-xl font-bold text-app-ink">El concierto, canción a canción</h2>
                    {setlistContent}
                  </>
                )}
                {engagementError && <p className="px-4 pt-3 text-sm text-rose-400">{engagementError}</p>}
                <div className="px-4 pt-5 empty:hidden">
                  <EventMerchSection
                    eventId={event.id}
                    startsAt={event.starts_at}
                    endsAt={event.ends_at}
                    venueName={venue?.name ?? null}
                    attending={shownAttendance !== null}
                    onAttend={markGoingForMerch}
                    initialStands={pageData.stands ?? undefined}
                  />
                </div>
              </div>
            </>
          ) : (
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
                {friendsProof}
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
                {!isPastEvent && attendanceActive ? <TicketSlot eventId={event.id} eventName={heroTitle || event.name} /> : null}

                <EventMerchSection
                  eventId={event.id}
                  startsAt={event.starts_at}
                  endsAt={event.ends_at}
                  venueName={venue?.name ?? null}
                  attending={shownAttendance !== null}
                  onAttend={markGoingForMerch}
                  initialStands={pageData.stands ?? undefined}
                />
                </>
                )}

                <EventStatsCard eventId={event.id} />

                {event.description ? <EventDescription text={event.description} /> : null}
                {engagementError && <p className="text-sm text-rose-400">{engagementError}</p>}
              </div>
          )}
          </div>

          {suggestAttendance ? (
            <AttendanceSuggestion
              key={event.id}
              eventId={event.id}
              startsAt={event.starts_at}
              endsAt={event.ends_at}
              onMarked={status => setEngagement({ attendance: status })}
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
                    {attendancePending ? (
                      // Whether they go is not known yet: the shape of the
                      // buttons, in neither state.
                      <SkeletonRegion
                        data-engagement-pending=""
                        label="Cargando tus planes"
                        className={`flex items-center gap-2 ${liveUpload ? 'shrink-0' : 'min-w-0 flex-1'}`}
                      >
                        {hasStarted ? null : <Skeleton className="h-[50px] w-[50px] shrink-0 rounded-full" />}
                        <Skeleton className={`h-[50px] rounded-full ${liveUpload ? 'w-[76px]' : 'min-w-0 flex-1'}`} />
                      </SkeletonRegion>
                    ) : (
                    <>
                    {holdSave ? (
                      <Skeleton className="h-[50px] w-[50px] shrink-0 rounded-full" />
                    ) : showSave ? (
                      <button
                        type="button"
                        aria-label={followed ? 'Quitar de guardados' : 'Guardar'}
                        aria-pressed={followed}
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
                    </>
                    )}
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
        <Modal isOpen={setlistOpen} onDidDismiss={() => setSetlistOpen(false)} initialBreakpoint={0.8} title="Setlist">
          <div className="max-h-[85dvh] overflow-y-auto pb-[calc(20px+env(safe-area-inset-bottom,0px))] pt-3">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden />
            <h3 className="px-4 font-display text-lg font-bold text-app-ink">El concierto, canción a canción</h3>
            {setlistContent}
          </div>
        </Modal>
      ) : null}

      <ShareSheet isOpen={Boolean(shareLink)} onClose={closeShare} link={shareLink} />
      <UploadsSheet isOpen={uploadsOpen} onClose={() => setUploadsOpen(false)} eventId={id} />
    </AppShell>
  );
};

export default EventDetail;
