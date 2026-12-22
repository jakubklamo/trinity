import { useId } from 'react';

/** The Trinity cube mark, inline so it never flashes. */
export function Mark({ size = 32, glow = true, live = false, className }: { size?: number; glow?: boolean; live?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="250 250 524 524" width={size} height={size} className={[className, live && 'mark-live'].filter(Boolean).join(' ') || undefined} aria-hidden="true">
      {glow && (
        <defs>
          <clipPath id={`r${id}`} clipRule="evenodd"><path fillRule="evenodd" d="M512 258 732 385V639L512 766 292 639V385ZM512 365 639 438.5V585.5L512 659 385 585.5V438.5Z" /></clipPath>
          <filter id={`b${id}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="11" /></filter>
        </defs>
      )}
      {glow && (
        <g className="mark-glow" clipPath={`url(#r${id})`} filter={`url(#b${id})`} fill="none" style={{ stroke: 'var(--logo-glow)' }} strokeLinejoin="round">
          <path strokeOpacity=".55" strokeWidth="34" d="M512 258 732 385V639L512 766 292 639V385Z" />
          <path strokeOpacity=".3" strokeWidth="40" d="M292 385 512 512 732 385M512 512V766" />
        </g>
      )}
      <g fill="none" style={{ stroke: 'var(--logo-back)' }} strokeWidth={size < 40 ? 10 : 5} strokeLinejoin="round" strokeLinecap="round">
        <path d="M512 365 639 438.5V585.5L512 659 385 585.5V438.5Z" />
        <path d="M512 258V365M292 639 385 585.5M732 639 639 585.5" />
      </g>
      <g fill="none" style={{ stroke: 'var(--logo-front)' }} strokeWidth={size < 40 ? 18 : 9} strokeLinejoin="round" strokeLinecap="round">
        <path d="M512 258 732 385V639L512 766 292 639V385Z" />
        <path d="M292 385 512 512 732 385M512 512V766" />
      </g>
      {/* every few seconds a light runs around the inner edge, so the mark is not static */}
      {live && <path className="mark-trace" pathLength={1} fill="none" strokeWidth={size < 40 ? 16 : 8} strokeLinecap="round" strokeLinejoin="round" d="M512 365 639 438.5V585.5L512 659 385 585.5V438.5Z" />}
    </svg>
  );
}
