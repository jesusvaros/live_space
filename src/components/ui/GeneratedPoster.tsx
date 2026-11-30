import React from 'react';
import { hashString, pickPalette } from './generated';

type GeneratedPosterProps = {
  title: string;
  venue?: string | null;
  date?: string | null;
  className?: string;
  // Hero use: colours and shape only; the page prints the name.
  variant?: 'tile' | 'hero' | 'thumb';
};

// The grain used to be a translucent rect with mix-blend-mode: multiply, which
// put every generated poster of a list on its own compositing layer. Multiply
// by a uniform colour c at alpha a is the same as black at alpha a·(1 − c)
// (per channel; the average is close enough for a 2–6 % shade), so a plain
// black rect paints the same darkening without the blend.
const GRAIN_OPACITY = 0.35;
const grainShade = (grain: string): number => {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/.exec(grain);
  if (!match) return 0;
  const [r, g, b] = [match[1], match[2], match[3]].map(Number);
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const light = (r + g + b) / (3 * 255);
  return Math.round(GRAIN_OPACITY * alpha * (1 - light) * 1000) / 1000;
};

const shapes = ['circle', 'bars', 'rings', 'sun'] as const;

const PosterShape: React.FC<{ kind: (typeof shapes)[number]; color: string }> = ({ kind, color }) => {
  if (kind === 'circle') {
    return <circle cx="78" cy="22" r="30" fill={color} />;
  }
  if (kind === 'bars') {
    return (
      <g fill={color}>
        {[0, 1, 2, 3, 4].map(index => (
          <rect key={index} x={58 + index * 9} y={-4} width="4" height={40 - index * 5} />
        ))}
      </g>
    );
  }
  if (kind === 'rings') {
    return (
      <g fill="none" stroke={color} strokeWidth="2.4">
        {[10, 18, 26, 34].map(r => (
          <circle key={r} cx="84" cy="14" r={r} />
        ))}
      </g>
    );
  }
  return (
    <g fill={color}>
      <circle cx="50" cy="30" r="16" />
      {Array.from({ length: 12 }).map((_, index) => {
        const angle = (index / 12) * Math.PI * 2;
        return (
          <rect
            key={index}
            x="49"
            y="4"
            width="2"
            height="8"
            transform={`rotate(${(angle * 180) / Math.PI} 50 30)`}
          />
        );
      })}
    </g>
  );
};

// A typographic gig poster for concerts and artists without an image yet.
// Pure SVG and text, no requests; memoised because lists re-render it often.
const GeneratedPosterInner: React.FC<GeneratedPosterProps> = ({ title, venue, date, className, variant = 'tile' }) => {
  const palette = pickPalette(title);
  const shape = shapes[hashString(`${title}:shape`) % shapes.length];
  const words = title.trim().split(/\s+/);
  const longest = words.reduce((max, word) => Math.max(max, word.length), 0);
  const isHero = variant === 'hero';
  // Fit the longest word on one line: Archivo at 68% width is about 0.47em
  // per capital, so the size follows from the room the variant has.
  const room = variant === 'thumb' ? 40 : 140;
  const [min, max] = variant === 'thumb' ? [7, 13] : [14, 32];
  const fontSize = Math.max(min, Math.min(max, Math.floor(room / (0.47 * Math.max(longest, 1)))));

  return (
    <div
      aria-hidden
      className={`absolute inset-0 overflow-hidden ${className || ''}`}
      style={{ background: palette.ground, color: palette.ink }}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="xMaxYMin slice" className="absolute inset-0 h-full w-full">
        <PosterShape kind={shape} color={palette.accent} />
        <rect x="0" y="0" width="100" height="100" fill="#000" opacity={grainShade(palette.grain)} />
      </svg>
      {/* The hero's page already prints the name over it in big type. */}
      {!isHero ? (
        <div className={`absolute inset-x-0 ${variant === 'thumb' ? 'top-[30%] px-1.5' : 'bottom-3 px-3'}`}>
          <p style={{ fontSize }} className={`font-poster [word-break:keep-all] leading-[0.86] ${variant === 'thumb' ? 'line-clamp-4' : 'line-clamp-5'}`}>{title}</p>
        </div>
      ) : null}
      {!isHero && (venue || date) ? (
        <div className="absolute inset-x-3 bottom-3 border-t pt-1.5" style={{ borderColor: palette.ink }}>
          {date ? <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em]">{date}</p> : null}
          {venue ? <p className="font-mono text-[10px] uppercase tracking-[0.08em] line-clamp-1 opacity-80">{venue}</p> : null}
        </div>
      ) : null}
    </div>
  );
};

const GeneratedPoster = React.memo(GeneratedPosterInner);

export default GeneratedPoster;
