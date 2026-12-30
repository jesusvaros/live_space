import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconChevronDown, IconHeart, IconHeartFilled, IconPlay } from '../../components/icons';
import Avatar from '../../components/ui/Avatar';
import LazyImage from '../../components/ui/LazyImage';
import { devicePixels, sizedImage, stillSource } from '../../media/imageSize';
import { videoPoster } from '../../media/videoPoster';
import { ReportMomentButton } from '../community';
import { likesShown } from '../photos/likeCount';
import { neighbourIndexes } from '../photos/photoAlbums';
import { usePostLikes } from '../photos/usePostLikes';
import FriendLikesLine from '../friends/FriendLikesLine';
import { useFriendLikes } from '../friends/useFriendLikes';
import { ExternalMomentCard } from '../socialImport';
import {
  PHOTO_MS,
  PHOTO_VIEW_MS,
  reelClock,
  reelFit,
  reelHandle,
  reelIndexAfterChange,
  reelSongStarts,
  reelVideoPreload,
  SMOOTH_JUMP_MAX,
  WARM_AFTER_SEC,
  type ReelItem,
} from './reelItems';
import { VIEW_AFTER_MS } from './concertTimeline';
import { recordPostView } from './postViews';
import { fromTimelineMoment, openMomentViewer } from './viewer';

// The concert's moments on its page, as a reel: videos and photos one after
// another in the order they happened, a sideways swipe apart (native scroll
// snap, so it moves with the finger). It fills its parent (the page's stage,
// one screen tall).
//
// Nothing sits over the picture but the song that starts («Suena») for a
// moment: the song, who recorded it, ♥ and the rest live in a panel under
// it, with a film strip of every moment (a number where each song starts)
// and the one way to upload.
//
// A video plays muted while the stage is on screen (`inView`) and stops when
// it leaves; when it ends the reel moves on. A photo stays PHOTO_MS (a finger
// resting on it holds it). A tap pauses a video; on a photo it opens the
// moment viewer. Two quick taps ♥.
//
// Light on the phone: only the slide on screen and its neighbours hold
// pictures, never more than two <video> (the one on screen and, once that one
// plays by itself, the next), and nothing of a video is downloaded while the
// stage is off screen (reelVideoPreload).

const DOUBLE_TAP_MS = 260;
// Flicking through several slides: only the one the finger stops on loads its video.
const SETTLE_MS = 140;
// A programmatic slide that never reports its end still gives the scroll back.
const JUMP_TIMEOUT_MS = 900;
const THUMB_CSS_WIDTH = 80;

export type ReelSeek = { id: string; nonce: number } | null;

type ConcertReelProps = {
  items: ReelItem[];
  // Most of the stage on screen and the app in front: the reel plays.
  inView: boolean;
  // Some of the stage on screen: the first clip may fetch its first bytes.
  near?: boolean;
  // A song tapped in the setlist: go to this moment.
  seek?: ReelSeek;
  onActiveChange?: (item: ReelItem | null) => void;
  onDuration?: (momentId: string, seconds: number) => void;
  // A moment really watched (default: count it in post_views).
  onView?: (momentId: string) => void;
  // Space the page keeps over the bottom of the stage (its floating nav).
  bottomClearance?: string;
  setlistCount: number;
  onOpenSetlist: () => void;
  // The page's one way to upload («+ Subir» and its progress).
  upload?: React.ReactNode;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const reducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const SpeakerIcon: React.FC<{ muted: boolean }> = ({ muted }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
    {muted ? (
      <>
        <path d="m22 9-6 6" />
        <path d="m16 9 6 6" />
      </>
    ) : (
      <>
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M18.5 5.5a9 9 0 0 1 0 13" />
      </>
    )}
  </svg>
);

const NoteIcon: React.FC = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 18V5l11-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="17" cy="16" r="3" />
  </svg>
);

const ExpandIcon: React.FC = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" />
  </svg>
);

const kindWord = (item: ReelItem) => (item.kind === 'photo' ? 'foto' : 'vídeo');

const stillOf = (item: ReelItem) => stillSource(item.kind !== 'photo', item.moment.mediaUrl, item.moment.thumbnailUrl);

type ThumbProps = {
  item: ReelItem;
  index: number;
  count: number;
  current: boolean;
  // The stage has been watched: the strip may load its pictures.
  armed: boolean;
  songOrdinal: number | null;
  onSelect: (index: number) => void;
};

// One frame of the film strip. Memoised: moving on re-renders two of them,
// not the whole concert.
const Thumb = React.memo<ThumbProps>(({ item, index, count, current, armed, songOrdinal, onSelect }) => {
  const still = stillOf(item);
  return (
    <>
      {songOrdinal !== null ? (
        <span aria-hidden="true" className="flex h-[52px] w-[18px] shrink-0 flex-col items-center gap-1">
          <span className="font-mono text-[10px] font-bold leading-none text-white/70">{String(songOrdinal).padStart(2, '0')}</span>
          <span className="w-px flex-1 bg-white/25" />
        </span>
      ) : null}
      <button
        type="button"
        data-reel-thumb={index}
        aria-current={current ? 'true' : undefined}
        aria-label={`Momento ${index + 1} de ${count}: ${kindWord(item)} de ${reelHandle(item.moment)}${item.at !== null ? `, ${reelClock(item.at)}` : ''}`}
        onClick={() => onSelect(index)}
        className={`relative h-[52px] w-10 shrink-0 overflow-hidden rounded-md bg-app-surface transition-[opacity,transform] duration-200 ${
          current ? 'opacity-100 ring-2 ring-inset ring-white' : 'opacity-55'
        }`}
      >
        {still && armed ? (
          <LazyImage
            src={sizedImage(still, devicePixels(THUMB_CSS_WIDTH))}
            alt=""
            draggable={false}
            className="h-full w-full object-cover"
          />
        ) : null}
        {item.kind !== 'photo' ? (
          <span className="absolute bottom-0.5 left-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/60 text-white">
            <IconPlay size={9} />
          </span>
        ) : null}
      </button>
    </>
  );
});
Thumb.displayName = 'ReelThumb';

const ConcertReel: React.FC<ConcertReelProps> = ({
  items,
  inView,
  near = inView,
  seek = null,
  onActiveChange,
  onDuration,
  onView = recordPostView,
  bottomClearance = 'calc(84px + env(safe-area-inset-bottom, 0px))',
  setlistCount,
  onOpenSetlist,
  upload,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLSpanElement | null>(null);
  const videosRef = useRef(new Map<string, HTMLVideoElement>());
  const indexRef = useRef(0);
  // A slide we started ourselves (film strip, setlist, the end of a clip):
  // until it arrives, the slides it passes over are not «the one on screen».
  const jumpRef = useRef<{ target: number; timer: number } | null>(null);
  const frameRef = useRef(0);
  const mutedRef = useRef(true);
  const lastActiveRef = useRef<{ id: string | null; at: number | null; index: number }>({ id: null, at: null, index: 0 });
  const viewedRef = useRef(new Set<string>());
  const tapRef = useRef({ at: 0, timer: 0 });
  const burstTimerRef = useRef(0);
  const onViewRef = useRef(onView);
  onViewRef.current = onView;

  const [index, setIndexState] = useState(0);
  // The slide the finger stopped on: the only one whose video loads.
  const [settled, setSettled] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(true);
  const [ended, setEnded] = useState(false);
  const [buffering, setBuffering] = useState(false);
  // The video on screen has shown a frame / can play by itself.
  const [framedId, setFramedId] = useState<string | null>(null);
  const [warmId, setWarmId] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [frame, setFrame] = useState({ width: 390, height: 590 });
  const [burst, setBurst] = useState(0);
  // A finger resting on the picture holds a photo where it is.
  const [held, setHeld] = useState(false);
  const { likedIds, ready: likesReady, signedIn, userId: viewerId, setLiked } = usePostLikes();

  // «Le gusta a Ana y 2 amigos más» for the moment on screen: one request for
  // the whole concert, none when nobody else liked anything (or signed out).
  const likedMoments = useMemo(
    () => items.map(item => ({ id: item.id, likes: item.moment.likes, likedByMe: item.moment.likedByMe === true })),
    [items],
  );
  const friendLikes = useFriendLikes(viewerId, likedMoments);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  // Which moments, in which order: what «the list changed» means (a longer
  // measured clip rebuilds the items without moving anything).
  const idsKey = useMemo(() => items.map(item => item.id).join(','), [items]);

  // Until the stage has been watched once, only the picture it opens on is
  // fetched: not its neighbours, not the film strip.
  const [armed, setArmed] = useState(inView);
  useEffect(() => {
    if (inView) setArmed(true);
  }, [inView]);

  const count = items.length;
  const active = items[clamp(index, 0, Math.max(0, count - 1))] ?? null;
  const settledItem = settled === index ? active : null;
  const songStarts = useMemo(() => reelSongStarts(items), [items]);

  const setIndex = useCallback((next: number) => {
    indexRef.current = next;
    setIndexState(next);
  }, []);

  const endJump = useCallback(() => {
    if (jumpRef.current) window.clearTimeout(jumpRef.current.timer);
    jumpRef.current = null;
  }, []);

  /** Slides to `target`: smoothly when it is next door, at once when it is far. */
  const goTo = useCallback((target: number, options: { instant?: boolean } = {}) => {
    const scroller = scrollerRef.current;
    const next = clamp(target, 0, Math.max(0, itemsRef.current.length - 1));
    const smooth = !options.instant && Math.abs(next - indexRef.current) <= SMOOTH_JUMP_MAX && !reducedMotion();
    endJump();
    if (scroller) {
      const left = next * scroller.clientWidth;
      if (smooth && typeof scroller.scrollTo === 'function') {
        jumpRef.current = { target: next, timer: window.setTimeout(endJump, JUMP_TIMEOUT_MS) };
        scroller.scrollTo({ left, behavior: 'smooth' });
      } else {
        scroller.scrollLeft = left;
      }
    }
    setEnded(false);
    setPlaying(true);
    setIndex(next);
    // We know where it lands: its video can start loading on the way.
    setSettled(next);
  }, [endJump, setIndex]);

  // The frame's size: how much of each picture fits, and which copy to ask for.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    const measure = () => {
      if (scroller.clientWidth && scroller.clientHeight) setFrame({ width: scroller.clientWidth, height: scroller.clientHeight });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      measure();
      // Rotating the phone: stay on the same slide.
      scroller.scrollLeft = indexRef.current * scroller.clientWidth;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // The list changed under us (a filter, a new upload, one hidden or
  // deleted): stay on the same moment, else on the next one in time.
  useLayoutEffect(() => {
    const next = reelIndexAfterChange(itemsRef.current, lastActiveRef.current);
    endJump();
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollLeft = next * scroller.clientWidth;
    setIndex(next);
    setSettled(next);
    setEnded(false);
  }, [idsKey, endJump, setIndex]);

  useEffect(() => {
    lastActiveRef.current = { id: active?.id ?? null, at: active?.at ?? null, index };
    onActiveChange?.(active);
  }, [active, index, onActiveChange]);

  // The slide the finger stopped on loads its video; the ones flicked past do not.
  useEffect(() => {
    if (settled === index) return undefined;
    const timer = window.setTimeout(() => setSettled(index), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [index, settled]);

  // How long the photo on screen has been shown (it stops while the reel
  // does, and goes on from there).
  const photoShownRef = useRef(0);
  useEffect(() => {
    setBuffering(false);
    photoShownRef.current = 0;
    const bar = progressRef.current;
    if (bar) {
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(0)';
    }
  }, [active?.id]);

  // A song tapped in the setlist.
  useEffect(() => {
    if (!seek) return;
    const target = itemsRef.current.findIndex(item => item.id === seek.id);
    if (target >= 0) goTo(target);
  }, [seek, goTo]);

  const onScroll = () => {
    if (frameRef.current) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = 0;
      const scroller = scrollerRef.current;
      if (!scroller || !scroller.clientWidth) return;
      const next = clamp(Math.round(scroller.scrollLeft / scroller.clientWidth), 0, Math.max(0, itemsRef.current.length - 1));
      const jump = jumpRef.current;
      if (jump) {
        if (next === jump.target) endJump();
        return;
      }
      if (next !== indexRef.current) {
        setIndex(next);
        // Moving on by hand starts the reel again.
        setEnded(false);
        setPlaying(true);
      }
    });
  };

  const advance = useCallback(() => {
    if (indexRef.current < itemsRef.current.length - 1) {
      goTo(indexRef.current + 1);
      return;
    }
    setEnded(true);
    setPlaying(false);
  }, [goTo]);

  const countView = useCallback((id: string) => {
    if (viewedRef.current.has(id)) return;
    viewedRef.current.add(id);
    onViewRef.current(id);
  }, []);

  const playsNow = inView && playing && !ended;

  // The video on screen follows the stage: plays in view, stops out of it.
  useEffect(() => {
    for (const [id, video] of videosRef.current) {
      if (id !== settledItem?.id && !video.paused) video.pause();
    }
    if (!settledItem || settledItem.kind !== 'video') return;
    const video = videosRef.current.get(settledItem.id);
    if (!video) return;
    video.muted = mutedRef.current;
    if (playsNow) {
      // A clip that failed to load (no signal) is asked for again on «play».
      if (video.error) video.load();
      video.play().catch(() => {
        // Autoplay refused (power saving, no gesture yet): wait for a tap.
        setPlaying(false);
      });
    } else if (!video.paused) {
      video.pause();
    }
  }, [settledItem, playsNow]);

  // A photo stays PHOTO_MS of watched time, the line under it filling up,
  // then the reel moves on. With reduced motion it waits for the finger.
  useEffect(() => {
    if (!settledItem || settledItem.kind !== 'photo' || !playsNow || held || reducedMotion()) return undefined;
    const bar = progressRef.current;
    const started = performance.now();
    const remaining = Math.max(0, PHOTO_MS - photoShownRef.current);
    if (bar) {
      bar.style.transition = 'none';
      bar.style.transform = `scaleX(${photoShownRef.current / PHOTO_MS})`;
      // Read back so the line starts from here, not from where it was.
      void bar.offsetWidth;
      bar.style.transition = `transform ${remaining}ms linear`;
      bar.style.transform = 'scaleX(1)';
    }
    const timer = window.setTimeout(advance, remaining);
    return () => {
      window.clearTimeout(timer);
      photoShownRef.current = Math.min(PHOTO_MS, photoShownRef.current + performance.now() - started);
      if (bar) {
        bar.style.transition = 'none';
        bar.style.transform = `scaleX(${photoShownRef.current / PHOTO_MS})`;
      }
    };
  }, [settledItem?.id, settledItem?.kind, playsNow, held, advance]);

  // A photo watched for a while counts as seen.
  useEffect(() => {
    if (!settledItem || settledItem.kind !== 'photo' || !inView) return undefined;
    const id = settledItem.id;
    const timer = window.setTimeout(() => countView(id), PHOTO_VIEW_MS);
    return () => window.clearTimeout(timer);
  }, [settledItem, inView, countView]);

  // The film strip keeps the moment on screen in its middle (only sideways:
  // the page's own scroll is never moved).
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = strip?.querySelector<HTMLElement>(`[data-reel-thumb="${index}"]`);
    if (!strip || !thumb) return;
    const target = Math.max(0, thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2);
    if (Math.abs(strip.scrollLeft - target) < 4) return;
    if (typeof strip.scrollTo === 'function') strip.scrollTo({ left: target, behavior: reducedMotion() ? 'auto' : 'smooth' });
    else strip.scrollLeft = target;
  }, [index, count]);

  useEffect(() => {
    const tap = tapRef.current;
    return () => {
      window.clearTimeout(tap.timer);
      window.clearTimeout(burstTimerRef.current);
      window.cancelAnimationFrame(frameRef.current);
      if (jumpRef.current) window.clearTimeout(jumpRef.current.timer);
    };
  }, []);

  const liked = active ? likedIds.has(active.id) : false;
  // Same rule as the viewer (likesShown): the count as loaded, moved by this
  // person's ♥. Signed in with the likes still on their way: as it came.
  const loadedLikes = active?.moment.likes ?? 0;
  const likeCount = !active
    ? 0
    : signedIn && !likesReady
      ? loadedLikes
      : likesShown(loadedLikes, active.moment.likedByMe === true, liked);

  const showBurst = () => {
    window.clearTimeout(burstTimerRef.current);
    setBurst(value => value + 1);
    burstTimerRef.current = window.setTimeout(() => setBurst(0), 750);
  };

  const openViewer = useCallback(() => {
    const list = itemsRef.current;
    if (list.length === 0) return;
    // The viewer takes the screen (and the sound): the reel waits.
    setPlaying(false);
    openMomentViewer({ moments: list.map(item => fromTimelineMoment(item.moment)), index: indexRef.current });
  }, []);

  const togglePlay = () => {
    if (ended) {
      goTo(0, { instant: true });
      return;
    }
    setPlaying(value => !value);
  };
  // The delayed single tap runs the latest version (not the one at the tap).
  const singleTapRef = useRef<() => void>(() => undefined);
  singleTapRef.current = () => {
    if (!active) return;
    if (active.kind === 'video') togglePlay();
    else if (active.kind === 'photo') openViewer();
  };

  // One tap: pause or play a video, open a photo. Two quick taps: ♥ (never
  // takes it back). A sideways drag is the browser's scroll, not a tap.
  const onPictureTap = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('button, a, iframe')) return;
    const tap = tapRef.current;
    const now = performance.now();
    window.clearTimeout(tap.timer);
    if (tap.at && now - tap.at < DOUBLE_TAP_MS) {
      tap.at = 0;
      if (active && setLiked(active.id, true)) showBurst();
      return;
    }
    tap.at = now;
    tap.timer = window.setTimeout(() => {
      tap.at = 0;
      singleTapRef.current();
    }, DOUBLE_TAP_MS);
  };

  const toggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    for (const video of videosRef.current.values()) video.muted = next;
    // Turning the sound on is a gesture: a refused autoplay can start now.
    if (!next && !ended) setPlaying(true);
  };

  // One stable ref per clip (a new function every render would detach and
  // re-attach the element). A <video> that leaves lets go of its download.
  const videoRefs = useRef(new Map<string, (node: HTMLVideoElement | null) => void>());
  const registerVideo = (id: string) => {
    let register = videoRefs.current.get(id);
    if (!register) {
      register = node => {
        const previous = videosRef.current.get(id);
        if (node) {
          videosRef.current.set(id, node);
          return;
        }
        videosRef.current.delete(id);
        videoRefs.current.delete(id);
        if (previous) {
          previous.pause();
          previous.removeAttribute('src');
          previous.load();
        }
      };
      videoRefs.current.set(id, register);
    }
    return register;
  };

  const onSelectThumb = useCallback((target: number) => goTo(target), [goTo]);

  const frameAspect = frame.width / frame.height;
  const fullWidth = devicePixels(frame.width);
  const mounted = new Set(neighbourIndexes(index, count, 1));
  const activeWarm = Boolean(settledItem && warmId === settledItem.id);
  const song = active?.song ?? null;
  const handle = active ? reelHandle(active.moment) : '';
  const showSpinner = Boolean(
    settledItem?.kind === 'video' && playsNow && (buffering || framedId !== settledItem.id),
  );

  return (
    <section className="flex h-full w-full flex-col bg-black" aria-label="Momentos del concierto">
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollerRef}
          role="group"
          aria-roledescription="carrusel"
          aria-label="Vídeos y fotos, en orden"
          tabIndex={0}
          onScroll={onScroll}
          onClick={onPictureTap}
          // The finger takes over a slide we started, and holds a photo.
          onPointerDown={() => {
            endJump();
            setHeld(true);
          }}
          onPointerUp={() => setHeld(false)}
          onPointerCancel={() => setHeld(false)}
          onPointerLeave={() => setHeld(false)}
          className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item, itemIndex) => {
            if (!mounted.has(itemIndex)) {
              return <div key={item.id} className="h-full w-full shrink-0 snap-center snap-always" />;
            }
            const isActive = itemIndex === index;
            const isSettled = isActive && settled === index;
            const still = stillOf(item);
            const size = sizes[item.id] ?? (item.moment.width && item.moment.height ? { width: item.moment.width, height: item.moment.height } : null);
            const fit = reelFit(size?.width, size?.height, frameAspect);
            const objectFit = fit === 'contain' ? 'object-contain' : 'object-cover';
            const small = still && armed ? sizedImage(still, devicePixels(THUMB_CSS_WIDTH)) : null;
            const preload = item.kind === 'video'
              ? reelVideoPreload({
                  isActive: isSettled,
                  inView,
                  near,
                  activeWarm: itemIndex === index + 1 && settled === index && activeWarm,
                })
              : null;
            const hasVideo = item.kind === 'video' && preload !== null && (isSettled || itemIndex === index + 1);
            const onSize = (width: number, height: number) => {
              if (!width || !height) return;
              setSizes(previous =>
                previous[item.id]?.width === width && previous[item.id]?.height === height
                  ? previous
                  : { ...previous, [item.id]: { width, height } });
            };
            return (
              <div
                key={item.id}
                data-reel-slide={itemIndex}
                aria-hidden={!isActive}
                className="relative h-full w-full shrink-0 snap-center snap-always overflow-hidden [contain:layout_paint]"
              >
                {/* A picture shown whole sits over its own blurred copy, not between black bands. */}
                {fit === 'contain' && small ? (
                  <img src={small} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-2xl" />
                ) : null}
                {item.kind === 'external' && item.moment.post ? (
                  <div className="absolute inset-0 mx-auto max-w-[480px]" onClickCapture={() => setPlaying(false)}>
                    <ExternalMomentCard post={item.moment.post} variant="media" />
                  </div>
                ) : (
                  <>
                    {/* The small copy (the film strip's, already here) first… */}
                    {small ? (
                      <img src={small} alt="" aria-hidden="true" draggable={false} className={`absolute inset-0 h-full w-full ${objectFit}`} />
                    ) : null}
                    {/* …then the screen-sized photo, or the video's poster. */}
                    {still && (isActive || armed) ? (
                      <img
                        src={item.kind === 'photo' ? sizedImage(item.moment.mediaUrl || still, fullWidth) : still}
                        alt={isActive ? `${item.kind === 'photo' ? 'Foto' : 'Vídeo'} de ${reelHandle(item.moment)}` : ''}
                        draggable={false}
                        decoding="async"
                        fetchPriority={isActive ? 'high' : 'low'}
                        onLoad={event => {
                          if (item.kind === 'photo') onSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight);
                        }}
                        className={`absolute inset-0 h-full w-full ${objectFit}`}
                      />
                    ) : null}
                    {hasVideo ? (
                      <video
                        ref={registerVideo(item.id)}
                        src={item.moment.mediaUrl}
                        // Always a poster: without one Android paints a grey play icon.
                        poster={videoPoster(item.moment.thumbnailUrl)}
                        muted={muted}
                        playsInline
                        preload={preload ?? 'none'}
                        aria-hidden="true"
                        className={`absolute inset-0 h-full w-full transition-opacity duration-200 motion-reduce:transition-none ${objectFit} ${
                          isSettled && framedId === item.id ? 'opacity-100' : 'opacity-0'
                        }`}
                        onLoadedMetadata={event => {
                          const video = event.currentTarget;
                          if (Number.isFinite(video.duration) && !item.moment.durationSec) onDuration?.(item.id, video.duration);
                          onSize(video.videoWidth, video.videoHeight);
                        }}
                        onTimeUpdate={event => {
                          if (!isSettled) return;
                          const video = event.currentTarget;
                          const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
                          const bar = progressRef.current;
                          if (bar && duration) {
                            bar.style.transition = 'transform 300ms linear';
                            bar.style.transform = `scaleX(${clamp(video.currentTime / duration, 0, 1)})`;
                          }
                          if (video.currentTime > 0 && framedId !== item.id) setFramedId(item.id);
                          if (video.currentTime >= WARM_AFTER_SEC && warmId !== item.id) setWarmId(item.id);
                          const needed = Math.min(VIEW_AFTER_MS / 1000, Math.max(0, duration - 0.15) || VIEW_AFTER_MS / 1000);
                          if (video.currentTime >= needed) countView(item.id);
                        }}
                        onCanPlayThrough={() => {
                          if (isSettled && warmId !== item.id) setWarmId(item.id);
                        }}
                        onWaiting={() => isSettled && setBuffering(true)}
                        onPlaying={() => {
                          if (!isSettled) return;
                          setBuffering(false);
                          setFramedId(item.id);
                        }}
                        onEnded={() => isSettled && advance()}
                        // It did not load (no signal, a broken file): the
                        // poster stays and «play» tries again. Never a run
                        // through every clip of the concert.
                        onError={() => {
                          if (!isSettled) return;
                          setBuffering(false);
                          setPlaying(false);
                        }}
                      />
                    ) : null}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* «Suena»: the song, for a moment, when it changes. Never in the way of a tap. */}
        {song && inView ? (
          <p
            key={`${song.ordinal}-${song.title}`}
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 bottom-4 animate-reel-song font-poster text-[34px] leading-[0.9] text-white opacity-0 drop-shadow-[0_2px_14px_rgba(0,0,0,0.7)] motion-reduce:animate-none"
          >
            <span className="mb-1 block font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-white/80">
              Suena · {String(song.ordinal).padStart(2, '0')}
            </span>
            {song.title}
          </p>
        ) : null}

        {showSpinner ? (
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-10 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-2 border-white/25 border-t-white motion-reduce:animate-none" />
        ) : null}

        {active && (active.kind === 'video' || ended) && !playing ? (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={ended ? 'Volver al principio' : 'Reproducir'}
            className="absolute left-1/2 top-1/2 flex h-16 min-w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-2 rounded-full bg-app-ink/90 px-5 text-app-bg shadow-[0_8px_30px_rgba(0,0,0,0.45)]"
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
            {ended ? <span className="text-sm font-bold">Volver al principio</span> : null}
          </button>
        ) : null}

        {burst ? (
          <div
            key={burst}
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-app-accent drop-shadow-[0_6px_24px_rgba(0,0,0,0.45)]"
          >
            <div className="animate-like-burst motion-reduce:animate-none">
              <IconHeartFilled size={96} />
            </div>
          </div>
        ) : null}
      </div>

      {/* How far into the clip (or the photo's few seconds): the edge between picture and panel. */}
      <div className="h-[3px] shrink-0 bg-white/10" aria-hidden="true">
        <span ref={progressRef} className="block h-full origin-left scale-x-0 bg-white" />
      </div>

      <div className="shrink-0 bg-app-bg px-3 pt-2" style={{ paddingBottom: bottomClearance }}>
        {/* The song (it opens the setlist), and where we are in the concert. */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={onOpenSetlist}
            aria-label={song ? `Suena ${song.title}. Ver el setlist` : 'Ver el setlist'}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left text-app-ink"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-app-line text-app-ink">
              <NoteIcon />
            </span>
            <span key={song ? song.ordinal : 'none'} className="min-w-0 truncate animate-timeline-fade text-[15px] font-bold motion-reduce:animate-none">
              {song ? (
                <>
                  <span className="mr-1.5 font-mono text-[12px] font-semibold text-white/55">{String(song.ordinal).padStart(2, '0')}</span>
                  {song.title}
                  {song.estimated ? <span className="text-white/45"> ~</span> : null}
                </>
              ) : (
                <>
                  Setlist
                  {setlistCount > 0 ? <span className="ml-1.5 font-mono text-[12px] font-semibold text-white/55">{setlistCount}</span> : null}
                </>
              )}
            </span>
            <IconChevronDown size={16} className="shrink-0 text-white/45" />
          </button>
          {count > 1 ? (
            <p className="m-0 shrink-0 font-mono text-[12px] font-semibold tabular-nums text-white/55" aria-label={`Momento ${index + 1} de ${count}`}>
              {index + 1} / {count}
            </p>
          ) : null}
        </div>

        {/* Who recorded it (a light credit) and what you can do with it. */}
        {active ? (
          <div className="flex items-center gap-1">
            <Link
              to={`/profile/${active.moment.userId}`}
              aria-label={`Ver el perfil de ${handle}`}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-app-ink"
            >
              <Avatar name={handle.replace('@', '') || 'anónimo'} src={active.moment.avatarUrl} className="h-7 w-7 text-[11px]" />
              <span className="min-w-0 truncate text-[14px] font-semibold">{handle}</span>
              <span className="shrink-0 font-mono text-[12px] text-white/55">
                {active.at === null ? 'sin hora' : `${active.placement === 'song' ? '~' : ''}${reelClock(active.at)}`}
              </span>
            </Link>
            {active.kind === 'video' ? (
              <button
                type="button"
                onClick={toggleMute}
                aria-pressed={!muted}
                aria-label={muted ? 'Activar sonido' : 'Silenciar'}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-app-ink"
              >
                <SpeakerIcon muted={muted} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setLiked(active.id, !liked)}
              aria-pressed={liked}
              aria-label={liked ? `Quitar me gusta (${likeCount})` : `Me gusta (${likeCount})`}
              className={`flex h-11 shrink-0 items-center gap-1 rounded-full px-2 ${liked ? 'text-app-accent' : 'text-app-ink'}`}
            >
              {liked ? <IconHeartFilled size={22} /> : <IconHeart size={22} />}
              {likeCount > 0 ? <span className="font-mono text-[12px] font-bold tabular-nums">{likeCount}</span> : null}
            </button>
            {active.kind !== 'external' ? (
              <button
                type="button"
                onClick={openViewer}
                aria-label="Abrir el momento"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-app-ink"
              >
                <ExpandIcon />
              </button>
            ) : null}
            {active.kind !== 'external' ? (
              <ReportMomentButton
                postId={active.id}
                authorId={active.moment.userId}
                authorLabel={active.moment.userName ? `@${active.moment.userName}` : undefined}
                variant="icon"
              />
            ) : null}
          </div>
        ) : null}
        {active ? <FriendLikesLine likes={friendLikes.get(active.id)} className="pb-1.5" /> : null}

        {/* Film strip: every moment, a number where each song starts; then «Subir». */}
        <div className="flex items-center gap-2 pb-2 pt-1">
          <div
            ref={stripRef}
            role="group"
            aria-label="Todos los momentos"
            className="-ml-3 flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto overscroll-x-contain pl-3 pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {items.map((item, itemIndex) => (
              <Thumb
                key={item.id}
                item={item}
                index={itemIndex}
                count={count}
                current={itemIndex === index}
                armed={armed}
                songOrdinal={songStarts.has(itemIndex) ? item.song?.ordinal ?? null : null}
                onSelect={onSelectThumb}
              />
            ))}
          </div>
          {upload}
        </div>
      </div>
    </section>
  );
};

export default ConcertReel;
