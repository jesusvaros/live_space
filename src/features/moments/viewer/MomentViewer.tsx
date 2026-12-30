import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import ShareSheet from '../../../components/ShareSheet';
import { useShare } from '../../share/useShare';
import { IconCalendar, IconCheckCircle, IconChevronDown, IconChevronLeft, IconChevronRight, IconFlag, IconHeart, IconHeartFilled, IconMap, IconMic, IconMore, IconPlus, IconShare, IconTrash } from '../../../components/icons';
import { Modal, useToast } from '../../../components/ui/AppPrimitives';
import Avatar from '../../../components/ui/Avatar';
import { useAuth } from '../../../contexts/AuthContext';
import { useBlockedUserIds } from '../../blocks/useBlockedUsers';
import { MomentReuseControls, ReportMomentButton } from '../../community';
import { compactCount } from '../../people/photographers.service';
import { likesShown } from '../../photos/likeCount';
import { neighbourIndexes } from '../../photos/photoAlbums';
import { deleteMyPost } from '../../photos/postCollections';
import { usePostLikes } from '../../photos/usePostLikes';
import FriendLikesLine from '../../friends/FriendLikesLine';
import { useFriendLikes } from '../../friends/useFriendLikes';
import ZoomablePhoto from '../../photos/ZoomablePhoto';
import { ExternalMomentCard } from '../../socialImport';
import { useViewerFollow } from './viewerFollow';
import { SpeakerIcon, useSlideGestures, useVideoPlayback, VideoBar, VideoCentre, VideoSlide, type SlideGestures } from './viewerMedia';
import {
  eventDay,
  indexAfterChange,
  isCurrentPage,
  momentFull,
  momentStill,
  momentWatermark,
  momentWhen,
  targetPath,
  type ViewerMoment,
  type ViewerTarget,
} from './viewerMoments';

// The moment viewer: a card over the dimmed page it was opened from, never
// the bare picture. Each moment is one card, and the card is the unit that
// moves: who posted it (with «Seguir») on top, the photo or video framed in
// the middle, ♥ and the rest underneath. A screenshot of the viewer therefore
// always carries the credit, and the picture itself has the handle written in
// a corner for the ones that get cropped.
//
//  - nothing hides the credit: a tap on a photo does nothing, on a video it
//    plays or pauses;
//  - sideways moves to the next card of the list it was opened from (native
//    scroll snap; only the card on screen and its neighbours are mounted,
//    which is also what preloads them);
//  - pull down, the button, Escape or Android's back: close (AppBackHandler
//    finds the `data-app-overlay` marker and presses the button after it);
//  - who posted it, the concert, its artists and its venue are links, left
//    out when the page underneath already is that one;
//  - deleting (yours), the licence and reporting (someone else's) are behind
//    «Más», which only shows when it has something.

type MomentViewerProps = {
  moments: readonly ViewerMoment[];
  startIndex: number;
  onClose: () => void;
  // A moment was deleted: the owner of the list drops it.
  onRemoved?: (id: string) => void;
  // Opened as its own page (a shared link): the button goes back, not down.
  page?: boolean;
};

const DISMISS_PX = 110;
const CLOSE_MS = 150;
const BAR_BUTTON = 'flex h-11 w-11 shrink-0 items-center justify-center bg-white/10 text-white';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// Sound stays as the person left it for the rest of the session.
let soundOff = false;

/** Test helper. */
export const resetViewerSound = () => {
  soundOff = false;
};

const reducedMotion = () =>
  typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ExternalSlide: React.FC<SlideGestures & { moment: ViewerMoment }> = ({ moment, ...gestures }) => {
  const handlers = useSlideGestures(gestures);
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ touchAction: 'pan-x' }} {...handlers}>
      {moment.external ? <ExternalMomentCard post={moment.external} variant="media" className="absolute inset-0" hideReport /> : null}
    </div>
  );
};

const Chip: React.FC<{ icon: React.ReactNode; label: string; hint: string; onClick: () => void }> = ({ icon, label, hint, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={`${hint}: ${label}`}
    className="flex h-11 max-w-[72vw] shrink-0 items-center gap-2 border border-app-line bg-app-surface px-3 text-[13px] font-semibold text-app-ink"
  >
    <span className="shrink-0 text-app-muted">{icon}</span>
    <span className="truncate">{label}</span>
  </button>
);

/**
 * The picture's frame: black, with a blurred copy filling what the picture
 * leaves empty, and the credit written over the picture's own corner (not the
 * frame's: the box below takes the picture's shape once its size is known).
 */
const MediaFrame: React.FC<{ still: string; mark: string; corner: 'top' | 'bottom'; children: React.ReactNode }> = ({ still, mark, corner, children }) => {
  const [ratio, setRatio] = useState<number | null>(null);
  const exact = useRef(false);

  const measure = (event: React.SyntheticEvent) => {
    const target = event.target as HTMLImageElement & HTMLVideoElement;
    const width = target.naturalWidth || target.videoWidth;
    const height = target.naturalHeight || target.videoHeight;
    if (!width || !height) return;
    // The photo or the video itself decides; its thumbnail only until then.
    const real = target.getAttribute('aria-hidden') !== 'true';
    if (exact.current && !real) return;
    exact.current = real;
    setRatio(width / height);
  };

  return (
    <div
      data-moment-media
      className="relative min-h-0 flex-1 overflow-hidden bg-black [-webkit-touch-callout:none] [container-type:size]"
      onLoadCapture={measure}
      onLoadedMetadataCapture={measure}
      onContextMenu={event => event.preventDefault()}
    >
      {still ? (
        <img
          src={still}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full scale-125 select-none object-cover opacity-40 blur-2xl"
        />
      ) : null}
      {children}
      {mark ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-auto"
          style={ratio ? { width: `min(100cqw, calc(100cqh * ${ratio}))`, height: `min(100cqh, calc(100cqw / ${ratio}))` } : undefined}
        >
          <span
            data-moment-watermark
            className={`absolute right-2 max-w-[70%] truncate font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-white/80 [text-shadow:0_1px_2px_rgba(0,0,0,0.9),0_0_8px_rgba(0,0,0,0.6)] ${
              corner === 'top' ? 'top-2' : 'bottom-2'
            }`}
          >
            {mark}
          </span>
        </div>
      ) : null}
    </div>
  );
};

const Caption: React.FC<{ text: string }> = ({ text }) => {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setOpen(value => !value)}
      aria-expanded={open}
      className={`px-3 pb-2 text-left text-[15px] leading-snug text-app-ink ${open ? 'max-h-[22vh] overflow-y-auto' : 'line-clamp-2'}`}
    >
      {text}
    </button>
  );
};

const MomentViewer: React.FC<MomentViewerProps> = ({ moments: allMoments, startIndex, onClose, onRemoved, page = false }) => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { presentToast } = useToast();
  const blocked = useBlockedUserIds();
  const { likedIds, ready: likesReady, setLiked } = usePostLikes();
  const follow = useViewerFollow();
  // Which of the people you follow liked each moment: one request for the
  // whole list, none when nobody else liked any (or signed out).
  const likedMoments = useMemo(
    () => allMoments.map(item => ({ id: item.id, likes: item.likes, likedByMe: item.likedAtLoad })),
    [allMoments],
  );
  const friendLikes = useFriendLikes(user?.id, likedMoments);
  // Blocking someone from here takes their moments out at once.
  const moments = useMemo(
    () => (blocked.size ? allMoments.filter(moment => !moment.userId || !blocked.has(moment.userId)) : allMoments),
    [allMoments, blocked],
  );

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(() => clamp(startIndex, 0, Math.max(0, moments.length - 1)));
  const [zoomed, setZoomed] = useState(false);
  const [muted, setMuted] = useState(soundOff);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [menu, setMenu] = useState(false);
  const [reporting, setReporting] = useState(false);
  // The system share sheet; `sharing` is the copy-and-QR sheet where there is none.
  const { share, fallbackLink: shareLink, closeFallback: closeShare } = useShare();
  const sharing = Boolean(shareLink);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const moment = moments[index] ?? null;
  const currentIdRef = useRef<string | null>(moment?.id ?? null);
  const playback = useVideoPlayback(video);
  const toggleRef = useRef(playback.toggle);
  toggleRef.current = playback.toggle;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closing = useRef(0);

  useEffect(() => () => window.clearTimeout(closing.current), []);

  // Leaves the way it came: the card sinks and the page comes back up.
  const close = useCallback((pulled = false) => {
    if (closing.current) return;
    const root = rootRef.current;
    const shell = shellRef.current;
    if (page || reducedMotion() || !root || !shell) {
      onCloseRef.current();
      return;
    }
    root.style.pointerEvents = 'none';
    root.style.transition = `opacity ${CLOSE_MS}ms ease-out`;
    root.style.opacity = '0';
    shell.style.transition = `transform ${CLOSE_MS}ms ease-in`;
    shell.style.transform = pulled ? 'translateY(60%) scale(0.9)' : 'translateY(28px) scale(0.98)';
    closing.current = window.setTimeout(() => onCloseRef.current(), CLOSE_MS);
  }, [page]);

  // Opens on the chosen moment.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollLeft = index * scroller.clientWidth;
    // Only on open.
  }, []);

  // The list changed under us (deleted, blocked, more of the concert loaded):
  // stay on the same moment if it is still there.
  const ids = useMemo(() => moments.map(item => item.id), [moments]);
  useLayoutEffect(() => {
    if (ids.length === 0) {
      onCloseRef.current();
      return;
    }
    const next = indexAfterChange(ids, currentIdRef.current, index);
    if (next !== index) setIndex(next);
    const scroller = scrollerRef.current;
    if (scroller && Math.round(scroller.scrollLeft / (scroller.clientWidth || 1)) !== next) scroller.scrollLeft = next * scroller.clientWidth;
    currentIdRef.current = ids[next] ?? null;
    // Only when the list itself changes.
  }, [ids]);

  useEffect(() => {
    currentIdRef.current = moment?.id ?? null;
    setConfirmDelete(false);
  }, [moment?.id]);

  // Whatever was playing underneath (the concert's player) waits meanwhile.
  useEffect(() => {
    const root = rootRef.current;
    const paused: HTMLVideoElement[] = [];
    document.querySelectorAll('video').forEach(other => {
      if (root?.contains(other) || other.paused) return;
      other.pause();
      paused.push(other);
    });
    return () => paused.forEach(other => {
      if (other.isConnected) void other.play().catch(() => undefined);
    });
  }, []);

  const step = useCallback((direction: 1 | -1) => {
    const scroller = scrollerRef.current;
    scroller?.scrollBy({ left: direction * scroller.clientWidth, behavior: 'smooth' });
  }, []);

  // Escape closes; the arrows move (desktop / keyboard). Not while a sheet is open.
  const sheetOpen = menu || reporting || sharing;
  useEffect(() => {
    if (sheetOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      // A sheet that just closed with this same Escape already used it.
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowRight') step(1);
      if (event.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheetOpen, step, close]);

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller || !scroller.clientWidth) return;
    const next = clamp(Math.round(scroller.scrollLeft / scroller.clientWidth), 0, moments.length - 1);
    if (next !== index) setIndex(next);
  };

  // Pulling the picture down takes the whole card with it (credit included)
  // and lets the page show through.
  const onDrag = useCallback((dy: number) => {
    const shell = shellRef.current;
    if (!shell || closing.current) return;
    shell.style.transform = `translateY(${dy}px) scale(${Math.max(0.9, 1 - dy / 2400)})`;
    if (backdropRef.current) backdropRef.current.style.opacity = String(Math.max(0.35, 1 - dy / 480));
  }, []);

  const onDragEnd = useCallback((dy: number) => {
    const shell = shellRef.current;
    if (dy > DISMISS_PX) {
      close(true);
      return;
    }
    if (shell) {
      shell.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
      shell.style.transform = '';
      window.setTimeout(() => {
        if (!closing.current) shell.style.transition = '';
      }, 200);
    }
    if (backdropRef.current) backdropRef.current.style.opacity = '';
  }, [close]);

  // A tap never clears the card: on a video it plays or pauses, on a photo nothing.
  const onVideoTap = useCallback(() => toggleRef.current(), []);
  const noTap = useCallback(() => undefined, []);

  const toggleSound = () => {
    soundOff = !muted;
    setMuted(soundOff);
  };
  // Refused by the browser, not chosen: silent until the person turns it on,
  // without remembering it as their preference.
  const onSoundBlocked = useCallback(() => setMuted(true), []);

  const go = (target: ViewerTarget) => {
    if (isCurrentPage(target, pathname)) close();
    else navigate(targetPath(target));
  };

  const mine = Boolean(user && moment?.userId && moment.userId === user.id);
  const isVideo = Boolean(moment && moment.mediaType === 'video' && !moment.external);
  // «Más» only when there is something behind it: yours to delete or license,
  // someone else's to report (or to download, for the concert's artist and venue).
  const hasMenu = Boolean(user && moment && (mine || !moment.external));

  const remove = async () => {
    if (!moment) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await deleteMyPost(moment.id);
      setMenu(false);
      presentToast({ message: 'Momento eliminado.', position: 'bottom' });
      onRemoved?.(moment.id);
    } catch {
      presentToast({ message: 'No se ha podido eliminar. Inténtalo otra vez.', position: 'bottom' });
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const likeCount = (item: ViewerMoment, liked: boolean) => {
    if (item.likes === null) return null;
    // Signed in but the likes are still on their way: the number as it came.
    if (user && !likesReady) return item.likes;
    return likesShown(item.likes, item.likedAtLoad, liked);
  };

  const card = (item: ViewerMoment, active: boolean) => {
    const still = momentStill(item);
    const video_ = item.mediaType === 'video' && !item.external;
    const own = Boolean(user && item.userId && item.userId === user.id);
    const liked = likedIds.has(item.id);
    const count = likeCount(item, liked);
    const event = item.event;
    const authorTarget: ViewerTarget | null = item.userId && !item.external ? { kind: 'profile', id: item.userId } : null;
    // Your own profile lives in its tab.
    const onAuthorPage = Boolean(authorTarget && (isCurrentPage(authorTarget, pathname) || (own && pathname === '/tabs/profile')));
    const eventTarget: ViewerTarget | null = event ? { kind: 'event', id: event.id } : null;
    const showEvent = Boolean(eventTarget && !isCurrentPage(eventTarget, pathname));
    const artists = (event?.artists ?? []).filter(artist => !isCurrentPage({ kind: 'artist', id: artist.id }, pathname));
    const venue = event?.venue?.id && !isCurrentPage({ kind: 'venue', id: event.venue.id }, pathname) ? event.venue : null;
    const when = momentWhen(item.capturedAt);
    const authorName = item.author || (item.external ? item.external.external_author_name || item.external.external_author_handle || 'Clip importado' : 'Alguien del público');
    // «Seguir» for someone else's moment; signed in, once we know whether you already do.
    const canFollow = Boolean(authorTarget && !own && (!follow.signedIn || follow.ready));
    const following = Boolean(item.userId && follow.following.has(item.userId));

    const credit = (
      <>
        <Avatar name={authorName} src={item.avatarUrl} className="h-10 w-10 shrink-0 text-[14px]" />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-bold text-app-ink">{authorName}</span>
          {when ? <span className="block truncate font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-app-muted">{when}</span> : null}
        </span>
      </>
    );

    return (
      <article
        data-moment-card
        aria-label={`Momento de ${authorName}`}
        // The cards on either side are there to be swiped to, not to be used.
        aria-hidden={active ? undefined : true}
        inert={active ? undefined : true}
        className="mx-auto flex h-full w-full max-w-[560px] flex-col overflow-hidden border border-app-line bg-app-bg shadow-[0_18px_60px_rgba(0,0,0,0.55)]"
      >
        {/* Who posted it, always on the card, with «Seguir». */}
        <header data-moment-credit className="flex min-h-14 shrink-0 items-center gap-2 pl-3 pr-2">
          {authorTarget && !onAuthorPage ? (
            <button
              type="button"
              onClick={() => go(authorTarget)}
              aria-label={`Perfil de ${authorName}`}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              {credit}
            </button>
          ) : (
            <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5">{credit}</div>
          )}
          {canFollow && item.userId ? (
            <button
              type="button"
              aria-pressed={following}
              aria-label={`${following ? 'Siguiendo' : 'Seguir'} a ${authorName}`}
              onClick={() => void follow.setFollowing(item.userId!, !following)}
              className="flex h-11 shrink-0 items-center"
            >
              <span
                className={`flex h-9 items-center gap-1.5 px-3 text-[13px] font-bold ${
                  following ? 'border border-app-line text-app-ink' : 'bg-app-ink text-app-bg'
                }`}
              >
                {following ? <IconCheckCircle size={15} /> : <IconPlus size={15} />}
                {following ? 'Siguiendo' : 'Seguir'}
              </span>
            </button>
          ) : null}
        </header>

        <MediaFrame still={still} mark={momentWatermark(item)} corner={video_ ? 'top' : 'bottom'}>
          {item.external ? (
            <ExternalSlide moment={item} onTap={noTap} onDrag={onDrag} onDragEnd={onDragEnd} />
          ) : video_ ? (
            <VideoSlide
              moment={item}
              still={still}
              active={active}
              muted={muted}
              onSoundBlocked={onSoundBlocked}
              onVideo={setVideo}
              onTap={active ? onVideoTap : noTap}
              onDrag={onDrag}
              onDragEnd={onDragEnd}
            />
          ) : (
            <ZoomablePhoto
              thumbSrc={still}
              fullSrc={momentFull(item)}
              alt={item.caption || `Foto de ${item.author || 'alguien del público'}`}
              eager
              onZoomChange={setZoomed}
              onDrag={onDrag}
              onDragEnd={onDragEnd}
            />
          )}
          {active && video_ && video ? (
            <>
              <VideoCentre playing={playback.playing} waiting={playback.waiting} onToggle={playback.toggle} />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-3 pt-6">
                <VideoBar video={video} playing={playback.playing} onToggle={playback.toggle} />
              </div>
            </>
          ) : null}
        </MediaFrame>

        <footer className="flex shrink-0 flex-col">
          <div className="flex min-h-12 items-center gap-1 px-1">
            <button
              type="button"
              data-moment-like
              aria-label={`${liked ? 'Quitar me gusta' : 'Me gusta'}${count === null ? '' : ` (${count})`}`}
              aria-pressed={liked}
              onClick={() => setLiked(item.id, !liked)}
              className={`flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 px-2 ${liked ? 'text-app-accent' : 'text-app-ink'}`}
            >
              {liked ? <IconHeartFilled size={22} /> : <IconHeart size={22} />}
              {count === null ? null : <span className="font-mono text-[13px] font-bold tabular-nums text-app-ink">{compactCount(count)}</span>}
            </button>
            <button type="button" aria-label="Compartir" onClick={() => share({ kind: 'post', eventId: item.event?.id, momentId: item.id, text: item.event?.title ? `Mira este momento de ${item.event.title} en Live Space` : 'Mira este momento en Live Space' })} className="flex h-11 w-11 shrink-0 items-center justify-center text-app-ink">
              <IconShare size={20} />
            </button>
            {item.songTitle ? <p className="m-0 min-w-0 flex-1 truncate pr-2 text-right text-[13px] font-semibold text-app-muted">♪ {item.songTitle}</p> : null}
          </div>

          <FriendLikesLine likes={friendLikes.get(item.id)} className="px-3 pb-2" />

          {item.caption ? <Caption text={item.caption} /> : null}

          {showEvent || artists.length || venue ? (
            <div className="flex gap-2 overflow-x-auto px-3 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {showEvent && event && eventTarget ? (
                <Chip
                  icon={<IconCalendar size={16} />}
                  hint="Concierto"
                  label={[event.title, eventDay(event.startsAt)].filter(Boolean).join(' · ') || 'Ver concierto'}
                  onClick={() => go(eventTarget)}
                />
              ) : null}
              {artists.map(artist => (
                <Chip key={artist.id} icon={<IconMic size={16} />} hint="Artista" label={artist.name} onClick={() => go({ kind: 'artist', id: artist.id })} />
              ))}
              {venue?.id ? (
                <Chip icon={<IconMap size={16} />} hint="Sala" label={venue.name} onClick={() => go({ kind: 'venue', id: venue.id! })} />
              ) : null}
            </div>
          ) : null}
        </footer>
      </article>
    );
  };

  const mounted = new Set(neighbourIndexes(index, moments.length, 1));

  const viewer = (
    <>
      <span data-app-overlay hidden />
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-label="Momento"
        data-moment-viewer
        className="fixed inset-0 z-[2500] flex flex-col overscroll-contain"
      >
        {/* The page it was opened from stays visible, dimmed, around the card. */}
        <div
          ref={backdropRef}
          aria-hidden="true"
          className={`absolute inset-0 animate-viewer-dim motion-reduce:animate-none ${page ? 'bg-black' : 'bg-black/75'}`}
        />

        {/* Above the card: close, where we are in the list, sound and «Más». */}
        <div className="relative flex shrink-0 items-center gap-2 px-2 pb-2 pt-[calc(8px+env(safe-area-inset-top,0px))]">
          <button type="button" onClick={() => close()} aria-label={page ? 'Volver' : 'Cerrar'} data-modal-close className={BAR_BUTTON}>
            {page ? <IconChevronLeft size={22} /> : <IconChevronDown size={22} />}
          </button>
          <p className="m-0 min-w-0 flex-1 text-center font-mono text-[12px] font-semibold tabular-nums tracking-[0.06em] text-white/80" aria-live="polite">
            {moments.length > 1 ? `${index + 1} / ${moments.length}` : ''}
          </p>
          {isVideo ? (
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={!muted}
              aria-label={muted ? 'Activar sonido' : 'Silenciar'}
              // Silent stands out (filled), so the way back to sound is obvious.
              className={`flex h-11 w-11 shrink-0 items-center justify-center ${muted ? 'bg-white text-[#14151a]' : 'bg-white/10 text-white'}`}
            >
              <SpeakerIcon muted={muted} />
            </button>
          ) : null}
          {hasMenu ? (
            <button type="button" onClick={() => setMenu(true)} aria-label="Más opciones" className={BAR_BUTTON}>
              <IconMore size={22} />
            </button>
          ) : (
            // Keeps the counter centred when «Cerrar» is alone.
            !isVideo && <span className="w-11 shrink-0" aria-hidden="true" />
          )}
        </div>

        <div ref={shellRef} className="relative min-h-0 flex-1 animate-viewer-card will-change-transform motion-reduce:animate-none">
          <div
            ref={scrollerRef}
            onScroll={onScroll}
            className={`flex h-full w-full snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
              zoomed ? 'overflow-hidden' : 'overflow-x-auto'
            }`}
          >
            {moments.map((item, itemIndex) => (
              <div
                key={item.id}
                data-moment-slide={mounted.has(itemIndex) ? item.id : undefined}
                className="h-full w-full shrink-0 snap-center snap-always px-2 pb-[calc(8px+env(safe-area-inset-bottom,0px))]"
              >
                {mounted.has(itemIndex) ? card(item, itemIndex === index) : null}
              </div>
            ))}
          </div>

          {/* Sideways with a mouse (no swipe there). */}
          {moments.length > 1 ? (
            <>
              {index > 0 ? (
                <button type="button" onClick={() => step(-1)} aria-label="Momento anterior" className={`${BAR_BUTTON} absolute left-3 top-1/2 -mt-[22px] hidden md:flex`}>
                  <IconChevronLeft size={22} />
                </button>
              ) : null}
              {index < moments.length - 1 ? (
                <button type="button" onClick={() => step(1)} aria-label="Momento siguiente" className={`${BAR_BUTTON} absolute right-3 top-1/2 -mt-[22px] hidden md:flex`}>
                  <IconChevronRight size={22} />
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {moment ? (
        <>
          <Modal isOpen={menu} onDidDismiss={() => setMenu(false)} initialBreakpoint={0.5} title="Opciones del momento">
            <div className="flex flex-col gap-2 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))]">
              {/* Asks for the licence only once the sheet is open. */}
              {menu && !moment.external ? <MomentReuseControls postId={moment.id} /> : null}
              {mine ? (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void remove()}
                  className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl bg-rose-500/10 px-3.5 text-left text-[15px] font-semibold text-rose-400 disabled:opacity-60"
                >
                  <IconTrash size={20} />
                  {deleting ? 'Eliminando…' : confirmDelete ? 'Toca otra vez para eliminarlo' : 'Eliminar'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMenu(false);
                    setReporting(true);
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl bg-app-surface px-3.5 text-left text-[15px] font-semibold text-app-ink"
                >
                  <IconFlag size={20} />
                  Reportar o bloquear
                </button>
              )}
            </div>
          </Modal>
          {!mine && !moment.external ? (
            <ReportMomentButton
              postId={moment.id}
              authorId={moment.userId}
              authorLabel={moment.author || undefined}
              variant="none"
              open={reporting}
              onClose={() => setReporting(false)}
            />
          ) : null}
          <ShareSheet isOpen={sharing} onClose={closeShare} link={shareLink} kind="post" />
        </>
      ) : null}
    </>
  );

  return createPortal(viewer, document.body);
};

export default MomentViewer;
