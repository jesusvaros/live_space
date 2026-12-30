import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * True once the element has been on screen (or within `rootMargin` of it),
 * and from then on: for work worth doing only for what is really looked at.
 * Without IntersectionObserver it is true at once.
 */
export const useInView = <T extends Element>(rootMargin = '200px'): [(node: T | null) => void, boolean] => {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  const observerRef = useRef<IntersectionObserver | null>(null);

  const ref = useCallback((node: T | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(node);
    observerRef.current = observer;
  }, [rootMargin]);

  useEffect(() => () => observerRef.current?.disconnect(), []);

  return [ref, seen];
};
