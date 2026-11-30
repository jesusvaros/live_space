import React, { useEffect, useRef, useState } from 'react';
import { isCoverLoaded, markCoverLoaded, stalledCoverNext, uniqueImageUrls } from '../../lib/eventCover';

type CoverImageProps = {
  /** Tried in order; http:// and empty values are dropped. */
  sources: ReadonlyArray<string | null | undefined>;
  /** Shown when there is no URL or every one failed (usually <GeneratedPoster>). */
  fallback: React.ReactNode;
  className?: string;
  alt?: string;
  /** Above the fold: load right away, ahead of the other images. */
  eager?: boolean;
  /**
   * Renditions of the first source (see posterSrcSet). Only used while the
   * first URL is the one on show and it is one of them; a failure drops it.
   */
  srcSet?: string | null;
  /** Rendered width for srcSet, e.g. "168px" or "100vw". */
  sizes?: string;
  /** Intrinsic size hint, so the box keeps its shape before the image arrives. */
  width?: number;
  height?: number;
};

// How long a visible cover may hang on a third-party server before the chain
// moves on (see stalledCoverNext).
const STALL_MS = 8000;

const srcSetUrls = (srcSet: string): string[] =>
  srcSet
    .split(',')
    .map(candidate => candidate.trim().split(/\s+/)[0])
    .filter(Boolean);

// A cover that walks its fallback chain on load errors: R2 thumbnail → R2 card
// → original → generated poster. data-own-fallback keeps the global broken
// image handler (lib/imageFallback.ts) from swapping in its placeholder.
// While it loads, the box shows the surface colour instead of nothing.
const CoverImage: React.FC<CoverImageProps> = ({
  sources,
  fallback,
  className,
  alt = '',
  eager = false,
  srcSet,
  sizes,
  width,
  height,
}) => {
  const urls = uniqueImageUrls(sources);
  const chainKey = urls.join('\n');
  const [failed, setFailed] = useState<{ chain: string; count: number }>({ chain: chainKey, count: 0 });
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  // A new chain (another event, or a poster that just got mirrored) starts over.
  const index = failed.chain === chainKey ? failed.count : 0;
  const src = urls[index];
  const stallNext = src ? stalledCoverNext(urls, index) : null;
  // Already loaded this session (a remount after back navigation): it is in
  // the browser's memory cache, so render it eagerly and decode it in the same
  // frame, without the surface colour flashing in between.
  const cached = src ? isCoverLoaded(src) : false;
  // The srcset only describes the first URL's renditions: once the chain has
  // moved on it would pull the browser back to the URL that just failed.
  const activeSrcSet = srcSet && index === 0 && src && srcSetUrls(srcSet).includes(src) ? srcSet : undefined;

  // Only a cover on screen counts as stalled: a lazy one below the fold has
  // not been requested yet.
  useEffect(() => {
    const image = imageRef.current;
    if (!image || stallNext === null || loadedSrc === src || (src && isCoverLoaded(src))) return;
    if (typeof IntersectionObserver === 'undefined') return;
    let timer: number | undefined;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting) || timer !== undefined) return;
      timer = window.setTimeout(() => {
        if (!image.complete || image.naturalWidth === 0) setFailed({ chain: chainKey, count: stallNext });
      }, STALL_MS);
    });
    observer.observe(image);
    return () => {
      observer.disconnect();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [chainKey, loadedSrc, src, stallNext]);

  if (!src) return <>{fallback}</>;
  return (
    <img
      key={src}
      ref={imageRef}
      src={src}
      srcSet={activeSrcSet}
      sizes={activeSrcSet ? sizes : undefined}
      width={width}
      height={height}
      alt={alt}
      loading={eager || cached ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      decoding={cached ? 'sync' : 'async'}
      data-own-fallback=""
      onLoad={() => {
        markCoverLoaded(src);
        setLoadedSrc(src);
      }}
      onError={() => setFailed({ chain: chainKey, count: index + 1 })}
      className={`${cached ? '' : 'bg-app-surface '}${className ?? ''}`}
    />
  );
};

export default CoverImage;
