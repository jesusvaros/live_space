import React, { useCallback, useEffect, useRef, useState } from 'react';

// One photo of a full-screen viewer: pinch or double-tap to zoom, drag to pan
// while zoomed, drag down to dismiss (reported to the viewer, which moves the
// whole screen) and a single tap (the viewer shows or hides its controls).
// Sideways swipes are left to the viewer's native scroll.

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const DOUBLE_TAP_MS = 280;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

type ZoomableProps = {
  // Small copy, shown at once; the screen-sized one fades in over it.
  thumbSrc: string;
  fullSrc: string;
  alt: string;
  eager: boolean;
  onZoomChange: (zoomed: boolean) => void;
  onDrag: (dy: number) => void;
  onDragEnd: (dy: number) => void;
  // A single tap (not the first of a double tap).
  onTap?: () => void;
};

const ZoomablePhoto: React.FC<ZoomableProps> = ({ thumbSrc, fullSrc, alt, eager, onZoomChange, onDrag, onDragEnd, onTap }) => {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const view = useRef({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; scale: number; midX: number; midY: number; x: number; y: number } | null>(null);
  const drag = useRef<{ startX: number; startY: number; dy: number; vertical: boolean | null } | null>(null);
  const lastTap = useRef(-Infinity);
  const tapTimer = useRef(0);
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;
  const zoomedRef = useRef(false);
  const [zoomed, setZoomed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => () => window.clearTimeout(tapTimer.current), []);

  const apply = useCallback((next: { scale: number; x: number; y: number }) => {
    const frame = frameRef.current;
    const width = frame?.clientWidth ?? 0;
    const height = frame?.clientHeight ?? 0;
    const scale = clamp(next.scale, 1, MAX_SCALE);
    // Never pan past the photo's frame.
    const x = clamp(next.x, width - width * scale, 0);
    const y = clamp(next.y, height - height * scale, 0);
    view.current = { scale, x, y };
    if (layerRef.current) layerRef.current.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    const isZoomed = scale > 1.01;
    if (zoomedRef.current !== isZoomed) {
      zoomedRef.current = isZoomed;
      setZoomed(isZoomed);
      onZoomChange(isZoomed);
    }
  }, [onZoomChange]);

  const local = (event: React.PointerEvent) => {
    const rect = frameRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    pointers.current.set(event.pointerId, local(event));
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        scale: view.current.scale,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        x: view.current.x,
        y: view.current.y,
      };
      drag.current = null;
    } else if (pointers.current.size === 1) {
      const point = local(event);
      drag.current = { startX: point.x, startY: point.y, dy: 0, vertical: null };
    }
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!pointers.current.has(event.pointerId)) return;
    const previous = pointers.current.get(event.pointerId)!;
    const point = local(event);
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()];
      const start = gesture.current;
      const scale = clamp((start.scale * Math.hypot(a.x - b.x, a.y - b.y)) / start.dist, 1, MAX_SCALE);
      const ratio = scale / start.scale;
      apply({ scale, x: start.midX - (start.midX - start.x) * ratio, y: start.midY - (start.midY - start.y) * ratio });
      return;
    }
    if (view.current.scale > 1.01) {
      apply({ ...view.current, x: view.current.x + point.x - previous.x, y: view.current.y + point.y - previous.y });
      return;
    }
    const current = drag.current;
    if (!current) return;
    const dx = point.x - current.startX;
    const dy = point.y - current.startY;
    if (current.vertical === null && Math.hypot(dx, dy) > 8) current.vertical = Math.abs(dy) > Math.abs(dx);
    if (current.vertical) {
      current.dy = Math.max(0, dy);
      onDrag(current.dy);
    }
  };

  const onPointerEnd = (event: React.PointerEvent) => {
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) gesture.current = null;
    const current = drag.current;
    if (wasSingle && current) {
      drag.current = null;
      if (current.vertical) {
        onDragEnd(current.dy);
        return;
      }
      if (event.type !== 'pointerup' || current.vertical !== null) return;
      // A tap: two in a row zoom in at that point, or back out.
      const now = performance.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = -Infinity;
        window.clearTimeout(tapTimer.current);
        const point = local(event);
        if (view.current.scale > 1.01) apply({ scale: 1, x: 0, y: 0 });
        else apply({ scale: DOUBLE_TAP_SCALE, x: point.x - point.x * DOUBLE_TAP_SCALE, y: point.y - point.y * DOUBLE_TAP_SCALE });
      } else {
        lastTap.current = now;
        // Not a double tap after all: a plain tap.
        tapTimer.current = window.setTimeout(() => onTapRef.current?.(), DOUBLE_TAP_MS);
      }
    }
  };

  return (
    <div
      ref={frameRef}
      className="relative h-full w-full overflow-hidden"
      style={{ touchAction: zoomed ? 'none' : 'pan-x' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <div ref={layerRef} className="absolute inset-0 origin-top-left will-change-transform">
        {thumbSrc ? (
        <img
          src={thumbSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="absolute inset-0 h-full w-full select-none object-contain"
        />
        ) : null}
        <img
          src={fullSrc}
          alt={alt}
          draggable={false}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={() => setLoaded(true)}
          className={`absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
    </div>
  );
};

export default ZoomablePhoto;
