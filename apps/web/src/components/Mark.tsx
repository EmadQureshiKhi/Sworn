/**
 * The Sworn mark: a seal broken along an S into two halves, one verdict held by two parties. The left half takes
 * the surface's ink, the right half is the accent, and a hair of a seam runs between them; on hover the halves
 * close. The paths live here and in public/favicon.svg.
 */
export const SEAL_LEFT = 'M16 3A6.5 6.5 0 0 1 16 16A6.5 6.5 0 0 0 16 29A13 13 0 0 1 16 3Z';
export const SEAL_RIGHT = 'M16 3A6.5 6.5 0 0 1 16 16A6.5 6.5 0 0 0 16 29A13 13 0 0 0 16 3Z';
export const SEAL_TURN = 'rotate(-30 16 16)';

export function Mark({ size = 24, className = '', lower = '#ff5a1f' }: { size?: number; className?: string; lower?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={`shrink-0 overflow-visible ${className}`}>
      <g transform={SEAL_TURN}>
        <path d={SEAL_LEFT} fill="currentColor" className="-translate-x-[0.75px] transition-transform duration-300 ease-out group-hover:translate-x-0" />
        <path d={SEAL_RIGHT} style={{ fill: lower }} className="translate-x-[0.75px] transition-[translate,fill] duration-300 ease-out group-hover:translate-x-0" />
      </g>
    </svg>
  );
}

/** Mark and name. Place inside a link with the `group` class for the hover. */
export function Wordmark({ className = '', size = 24, lower }: { className?: string; size?: number; lower?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <Mark size={size} lower={lower} />
      <span className="text-[20px] leading-none font-medium tracking-[-0.02em]">Sworn</span>
    </span>
  );
}
