import React from 'react';

// The one placeholder block of the app: a square patch of surface that
// pulses while what goes there loads. Square like the rest of the app, no
// colour of its own, and still for people who ask for less motion.
type SkeletonProps = {
  className?: string;
  style?: React.CSSProperties;
};

export const Skeleton: React.FC<SkeletonProps> = ({ className = '', style }) => (
  <div aria-hidden="true" style={style} className={`animate-pulse bg-app-surface motion-reduce:animate-none ${className}`} />
);

type SkeletonRegionProps = {
  /** Read out once for the whole block instead of every patch. */
  label?: string;
  className?: string;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'className'>;

/** Wraps the skeleton of a screen or section: one «Cargando» for screen readers. */
export const SkeletonRegion: React.FC<SkeletonRegionProps> = ({ label = 'Cargando', className, children, ...props }) => (
  <div role="status" aria-busy="true" aria-label={label} className={className} {...props}>
    {children}
  </div>
);

export default Skeleton;
