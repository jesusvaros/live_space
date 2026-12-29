import React, { useEffect, useRef, useState } from 'react';
import { BLANK_POSTER } from '../../../media/videoPoster';
import { VIEW_AFTER_MS } from '../concertTimeline';
import { recordPostView } from '../postViews';
import type { ViewerMoment } from './viewerMoments';

// The moving parts of the moment viewer's slides: the tap / pull-down gesture
// of a slide that does not zoom, the video itself and its controls.

export const SpeakerIcon: React.FC<{ muted: boolean }> = ({ muted }) => (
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

export const PlayPauseIcon: React.FC<{ playing: boolean; size?: number }> = ({ playing, size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {playing ? (
      <>
        <rect x="6" y="5" width="4" height="14" rx="1" />
        <rect x="14" y="5" width="4" height="14" rx="1" />
      </>
    ) : (
      <path d="M8 5.5v13l10.5-6.5z" />
    )}
  </svg>
);

export type SlideGestures = {
  onTap: () => void;
  onDrag: (dy: number) => void;
  onDragEnd: (dy: number) => void;
};

/**
 * Tap and pull-down for a slide: a vertical drag is reported (the viewer
 * follows the finger and closes past a threshold); a touch that never moved
 * is a tap, unless it landed on a control. Sideways goes to the pager's
 * native scroll (`touch-action: pan-x` on the element).
 */
export const useSlideGestures = ({ onTap, onDrag, onDragEnd }: SlideGestures) => {
  const drag = useRef<{ id: number; x: number; y: number; dy: number; vertical: boolean | null } | null>(null);

  const onPointerDown = (event: React.PointerEvent) => {
    if (!event.isPrimary) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dy: 0, vertical: null };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (current.vertical === null && Math.hypot(dx, dy) > 8) current.vertical = Math.abs(dy) > Math.abs(dx);
    if (current.vertical) {
      current.dy = Math.max(0, dy);
      onDrag(current.dy);
    }
  };
  const onPointerEnd = (event: React.PointerEvent) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    if (current.vertical) {
      onDragEnd(current.dy);
      return;
    }
    if (event.type !== 'pointerup' || current.vertical !== null) return;
    if ((event.target as Element | null)?.closest?.('button, a, input, [data-no-tap]')) return;
    onTap();
  };

  return { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd };
};

type VideoSlideProps = SlideGestures & {
  moment: ViewerMoment;
  still: string;
  // On screen now: plays. Otherwise it waits at its first frame.
  active: boolean;
  muted: boolean;
  // The browser refused to start with sound: the viewer turns it off.
  onSoundBlocked: () => void;
  // The element once this slide is the one on screen (for the controls).
  onVideo: (video: HTMLVideoElement | null) => void;
};

export const VideoSlide: React.FC<VideoSlideProps> = ({ moment, still, active, muted, onSoundBlocked, onVideo, ...gestures }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const blockedRef = useRef(onSoundBlocked);
  blockedRef.current = onSoundBlocked;
  const onVideoRef = useRef(onVideo);
  onVideoRef.current = onVideo;
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
  const handlers = useSlideGestures(gestures);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    if (!active) {
      video.pause();
      if (video.readyState > 0 && video.currentTime > 0) video.currentTime = 0;
      return undefined;
    }
    onVideoRef.current(video);
    video.muted = mutedRef.current;
    void video.play().catch((error: { name?: string } | null) => {
      // No sound without a gesture (a link opened cold): play it silent.
      if (error?.name !== 'NotAllowedError' || video.muted) return;
      video.muted = true;
      blockedRef.current();
      void video.play().catch(() => undefined);
    });
    return () => onVideoRef.current(null);
  }, [active]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ touchAction: 'pan-x' }} {...handlers}>
      {/* The still holds the place until the first frame is painted. */}
      {still && !shown ? (
        <img src={still} alt="" aria-hidden="true" draggable={false} className="absolute inset-0 h-full w-full select-none object-contain" />
      ) : null}
      <video
        ref={videoRef}
        src={moment.mediaUrl}
        poster={BLANK_POSTER}
        playsInline
        loop
        muted={muted}
        preload={active ? 'auto' : 'metadata'}
        aria-label={`Vídeo de ${moment.author || 'alguien del público'}`}
        onPlaying={() => setShown(true)}
        onError={() => setFailed(true)}
        onTimeUpdate={event => {
          if (active && event.currentTarget.currentTime * 1000 >= VIEW_AFTER_MS) recordPostView(moment.id);
        }}
        className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`}
      />
      {failed ? (
        <p className="absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-sm text-white/80">No se ha podido cargar este vídeo.</p>
      ) : null}
    </div>
  );
};

const clock = (seconds: number) => {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
};

const ratioOf = (video: HTMLVideoElement) =>
  Number.isFinite(video.duration) && video.duration > 0 ? Math.min(1, video.currentTime / video.duration) : 0;

/** Calls `paint` now and whenever the video's position or length changes. */
const useVideoProgress = (video: HTMLVideoElement, paint: () => void) => {
  const paintRef = useRef(paint);
  paintRef.current = paint;
  useEffect(() => {
    const run = () => paintRef.current();
    run();
    const events = ['timeupdate', 'durationchange', 'seeked'] as const;
    events.forEach(name => video.addEventListener(name, run));
    return () => events.forEach(name => video.removeEventListener(name, run));
  }, [video]);
};

/** Whether the video on screen is playing or stuck loading, and a way to toggle it. */
export const useVideoPlayback = (video: HTMLVideoElement | null) => {
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!video) {
      setPlaying(false);
      setWaiting(false);
      return undefined;
    }
    let spinner = 0;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    // A short stall is not worth a spinner.
    const onWaiting = () => {
      window.clearTimeout(spinner);
      spinner = window.setTimeout(() => setWaiting(true), 350);
    };
    const onFlowing = () => {
      window.clearTimeout(spinner);
      setWaiting(false);
    };
    setPlaying(!video.paused);
    setWaiting(false);
    if (!video.paused && video.readyState < 3) onWaiting();
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onFlowing);
    video.addEventListener('canplay', onFlowing);
    return () => {
      window.clearTimeout(spinner);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onFlowing);
      video.removeEventListener('canplay', onFlowing);
    };
  }, [video]);

  const toggle = () => {
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  return { playing, waiting, toggle };
};

/** Over the picture: a spinner while it loads, a big play button while paused. */
export const VideoCentre: React.FC<{ playing: boolean; waiting: boolean; onToggle: () => void }> = ({ playing, waiting, onToggle }) => {
  if (waiting) {
    return (
      <span
        role="status"
        aria-label="Cargando vídeo"
        className="pointer-events-none absolute left-1/2 top-1/2 -ml-5 -mt-5 h-10 w-10 animate-spin rounded-full border-2 border-white/25 border-t-white motion-reduce:animate-none"
      />
    );
  }
  if (playing) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label="Reproducir"
      className="absolute left-1/2 top-1/2 -ml-8 -mt-8 flex h-16 w-16 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md"
    >
      <PlayPauseIcon playing={false} size={30} />
    </button>
  );
};

/** With the controls hidden, a hairline of progress along the bottom edge. */
export const VideoHairline: React.FC<{ video: HTMLVideoElement }> = ({ video }) => {
  const lineRef = useRef<HTMLSpanElement | null>(null);
  useVideoProgress(video, () => {
    if (lineRef.current) lineRef.current.style.transform = `scaleX(${ratioOf(video)})`;
  });
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/20">
      <span ref={lineRef} className="block h-full origin-left bg-white/80" style={{ transform: 'scaleX(0)' }} />
    </span>
  );
};

type VideoBarProps = { video: HTMLVideoElement; playing: boolean; onToggle: () => void };

/** Play / pause, a bar to drag and the time, for the video on screen. */
export const VideoBar: React.FC<VideoBarProps> = ({ video, playing, onToggle }) => {
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useVideoProgress(video, () => {
    if (fillRef.current) fillRef.current.style.transform = `scaleX(${ratioOf(video)})`;
    if (timeRef.current) timeRef.current.textContent = `${clock(video.currentTime)} / ${clock(video.duration)}`;
    barRef.current?.setAttribute('aria-valuenow', String(Math.round(ratioOf(video) * 100)));
  });

  const seek = (event: React.PointerEvent) => {
    const bar = barRef.current;
    if (!bar || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / (rect.width || 1)));
    video.currentTime = ratio * video.duration;
  };

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={onToggle}
        aria-label={playing ? 'Pausar' : 'Reproducir'}
        className="-ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center text-white"
      >
        <PlayPauseIcon playing={playing} />
      </button>
      <div
        ref={barRef}
        role="slider"
        aria-label="Posición del vídeo"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        tabIndex={0}
        className="flex h-11 min-w-0 flex-1 cursor-pointer items-center"
        style={{ touchAction: 'none' }}
        onPointerDown={event => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          seek(event);
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) seek(event);
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.stopPropagation();
            video.currentTime = Math.max(0, video.currentTime + (event.key === 'ArrowRight' ? 5 : -5));
          }
        }}
      >
        <span className="block h-[3px] w-full overflow-hidden bg-white/25">
          <span ref={fillRef} className="block h-full origin-left bg-white" style={{ transform: 'scaleX(0)' }} />
        </span>
      </div>
      <span ref={timeRef} className="shrink-0 pl-2 font-mono text-[11px] font-semibold tabular-nums text-white/70" />
    </div>
  );
};
