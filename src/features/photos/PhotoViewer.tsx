import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ReportMomentButton } from '../community';
import type { TimelineMoment } from '../moments/concertTimeline';
import { neighbourIndexes, photoCredit, photoFullUrl, photoThumbUrl } from './photoAlbums';
import PhotoActions, { type PhotoActionHandlers } from './PhotoActions';
import ZoomablePhoto from './ZoomablePhoto';

// Full-screen photo viewer: swipe sideways through the album (native scroll
// snap), pinch or double-tap to zoom, drag down or X to close, tap to hide
// or show the controls. Only the photo on screen and its neighbours are
// mounted; each shows its small thumbnail at once and the screen-sized copy
// when it arrives. Android's back button closes it (AppBackHandler finds the
// `data-app-overlay` marker and presses the button after it).

type PhotoViewerProps = PhotoActionHandlers & {
  photos: TimelineMoment[];
  startIndex: number;
  albumLabel?: string;
  onClose: () => void;
  // Extra link under the credit (e.g. «Ver concierto» in Guardadas).
  renderExtra?: (photo: TimelineMoment) => React.ReactNode;
  // Rendered in place instead of on document.body: inside a sheet (a modal
  // dialog), anything outside it can't be tapped and would close it.
  inline?: boolean;
};

const DISMISS_PX = 120;

const CloseIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const PhotoViewer: React.FC<PhotoViewerProps> = ({
  photos,
  startIndex,
  albumLabel,
  onClose,
  renderExtra,
  inline = false,
  ...actions
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(() => clamp(startIndex, 0, Math.max(0, photos.length - 1)));
  const [zoomed, setZoomed] = useState(false);
  const [chrome, setChrome] = useState(true);
  const toggleChrome = useCallback(() => setChrome(shown => !shown), []);
  const photo = photos[index] ?? null;
  const currentIdRef = useRef<string | null>(photo?.id ?? null);

  // Opens on the chosen photo.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollLeft = index * scroller.clientWidth;
    // Only on open.
  }, []);

  // The list changed under us (a photo hidden or deleted): stay on the same
  // photo if it is still there, else on the one that took its place.
  useEffect(() => {
    if (photos.length === 0) {
      onClose();
      return;
    }
    const keep = currentIdRef.current ? photos.findIndex(item => item.id === currentIdRef.current) : -1;
    const next = keep >= 0 ? keep : clamp(index, 0, photos.length - 1);
    if (next !== index) setIndex(next);
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollLeft = next * scroller.clientWidth;
    currentIdRef.current = photos[next]?.id ?? null;
  }, [photos]);

  useEffect(() => {
    currentIdRef.current = photo?.id ?? null;
  }, [photo?.id]);

  // Escape closes; the arrows move (desktop / keyboard).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const scroller = scrollerRef.current;
      if (event.key === 'Escape') onClose();
      if (!scroller) return;
      if (event.key === 'ArrowRight') scroller.scrollBy({ left: scroller.clientWidth, behavior: 'smooth' });
      if (event.key === 'ArrowLeft') scroller.scrollBy({ left: -scroller.clientWidth, behavior: 'smooth' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onScroll = () => {
    const scroller = scrollerRef.current;
    if (!scroller || !scroller.clientWidth) return;
    const next = clamp(Math.round(scroller.scrollLeft / scroller.clientWidth), 0, photos.length - 1);
    if (next !== index) setIndex(next);
  };

  const onDrag = useCallback((dy: number) => {
    const shell = shellRef.current;
    if (!shell) return;
    shell.style.transform = `translateY(${dy}px)`;
    shell.style.opacity = String(Math.max(0.35, 1 - dy / 500));
  }, []);

  const onDragEnd = useCallback((dy: number) => {
    const shell = shellRef.current;
    if (dy > DISMISS_PX) {
      onClose();
      return;
    }
    if (shell) {
      shell.style.transition = 'transform 160ms ease-out, opacity 160ms ease-out';
      shell.style.transform = '';
      shell.style.opacity = '';
      window.setTimeout(() => {
        if (shell) shell.style.transition = '';
      }, 180);
    }
  }, [onClose]);

  const mounted = new Set(neighbourIndexes(index, photos.length, 1));

  // Hidden controls take no taps (visibility), yet Android's back still finds «Cerrar».
  const hidden = chrome ? '' : 'invisible opacity-0';
  const viewer = (
    <>
    <span data-app-overlay hidden />
    <div className="fixed inset-0 z-[3000] bg-black" role="dialog" aria-modal="true" aria-label={albumLabel ? `Fotos: ${albumLabel}` : 'Fotos'}>
      <div ref={shellRef} className="absolute inset-0">
        <div
          ref={scrollerRef}
          onScroll={onScroll}
          className={`flex h-full w-full snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
            zoomed ? 'overflow-hidden' : 'overflow-x-auto'
          }`}
        >
          {photos.map((item, itemIndex) => (
            <div key={item.id} className="h-full w-full shrink-0 snap-center snap-always">
              {mounted.has(itemIndex) ? (
                <ZoomablePhoto
                  thumbSrc={photoThumbUrl(item)}
                  fullSrc={photoFullUrl(item)}
                  alt={`Foto de ${photoCredit(item)}`}
                  eager={Math.abs(itemIndex - index) <= 1}
                  onTap={toggleChrome}
                  onZoomChange={setZoomed}
                  onDrag={onDrag}
                  onDragEnd={onDragEnd}
                />
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Top: credit and close */}
      <div
        className={`absolute inset-x-0 top-0 flex items-start gap-3 bg-gradient-to-b from-black/70 to-transparent px-4 pb-8 pt-[calc(12px+env(safe-area-inset-top,0px))] pointer-events-none transition-opacity duration-150 ${hidden}`}
      >
        <div className="min-w-0 flex-1">
          {photo ? <p className="truncate font-display text-[17px] font-bold text-white">{photoCredit(photo)}</p> : null}
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-white/60">
            {albumLabel ? `${albumLabel} · ` : ''}
            {index + 1} / {photos.length}
          </p>
          {photo && renderExtra ? <div className="pointer-events-auto mt-1">{renderExtra(photo)}</div> : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          data-modal-close
          className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur"
        >
          <CloseIcon />
        </button>
      </div>

      {/* Bottom: actions */}
      {photo ? (
        <div
          className={`absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/75 to-transparent px-4 pb-[calc(14px+env(safe-area-inset-bottom,0px))] pt-10 transition-opacity duration-150 ${hidden}`}
        >
          <PhotoActions photo={photo} variant="bar" {...actions} />
          <ReportMomentButton
            postId={photo.id}
            authorId={photo.userId}
            authorLabel={photo.userName ? `@${photo.userName}` : undefined}
            variant="round"
          />
        </div>
      ) : null}
    </div>
    </>
  );
  return inline ? viewer : createPortal(viewer, document.body);
};

export default PhotoViewer;
