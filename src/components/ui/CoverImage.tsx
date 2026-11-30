import React, { useEffect, useRef, useState } from 'react';
import { stalledCoverNext, uniqueImageUrls } from '../../lib/eventCover';

type CoverImageProps = {
  /** Tried in order; http:// and empty values are dropped. */
  sources: ReadonlyArray<string | null | undefined>;
  /** Shown when there is no URL or every one failed (usually <GeneratedPoster>). */
  fallback: React.ReactNode;
  className?: string;
  alt?: string;
  /** Above the fold: load right away, ahead of the other images. */
  eager?: boolean;
};

// How long a visible cover may hang on a third-party server before the chain
// moves on (see stalledCoverNext).
const STALL_MS = 8000;

// A cover that walks its fallback chain on load errors: R2 thumbnail → R2 card
// → original → generated poster. data-own-fallback keeps the global broken
// image handler (lib/imageFallback.ts) from swapping in its placeholder.
// While it loads, the box shows the surface colour instead of nothing.
const CoverImage: React.FC<CoverImageProps> = ({ sources, fallback, className, alt = '', eager = false }) => {
  const urls = uniqueImageUrls(sources);
  const chainKey = urls.join('\n');
  const [failed, setFailed] = useState<{ chain: string; count: number }>({ chain: chainKey, count: 0 });
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  // A new chain (another event, or a poster that just got mirrored) starts over.
  const index = failed.chain === chainKey ? failed.count : 0;
  const src = urls[index];
  const stallNext = src ? stalledCoverNext(urls, index) : null;

  // Only a cover on screen counts as stalled: a lazy one below the fold has
  // not been requested yet.
  useEffect(() => {
    const image = imageRef.current;
    if (!image || stallNext === null || loadedSrc === src) return;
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
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      decoding="async"
      data-own-fallback=""
      onLoad={() => setLoadedSrc(src)}
      onError={() => setFailed({ chain: chainKey, count: index + 1 })}
      className={`bg-app-surface ${className ?? ''}`}
    />
  );
};

export default CoverImage;
