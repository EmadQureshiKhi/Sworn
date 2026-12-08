import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Width of an element, kept current. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** A number that counts up to its value the first time it shows. */
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString('en-GB'), duration = 900 }: { value: number; format?: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(reduced() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      const e = 1 - (1 - k) ** 3;
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{format(shown)}</>;
}

/** Zero-length strokes with round or square caps: thousands of dots in one path. */
const dots = (pts: [number, number][]) => pts.map(([x, y]) => `M${x.toFixed(1)} ${y.toFixed(1)}h0`).join('');

export interface Point {
  t: number;
  v: number;
}

/**
 * An area chart drawn as a halftone: square dots packed tight under the line, thinning to sparse points towards
 * the axis, with plus marks on the grid, after the second reference dashboard. Hover reads the nearest point.
 */
export function DottedAreaChart({
  points,
  height = 250,
  format = (v) => Math.round(v).toLocaleString('en-GB'),
  formatT,
  tooltip,
}: {
  points: Point[];
  height?: number;
  format?: (v: number) => string;
  formatT: (t: number) => string;
  tooltip?: (p: Point) => ReactNode;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number>();
  const [drawn, setDrawn] = useState(reduced());
  useEffect(() => {
    if (drawn) return;
    const t = setTimeout(() => setDrawn(true), 60);
    return () => clearTimeout(t);
  }, [drawn]);
  const pad = { l: 44, r: 10, t: 14, b: 26 };
  const geo = useMemo(() => {
    if (!w || points.length < 2) return undefined;
    const pw = w - pad.l - pad.r;
    const ph = height - pad.t - pad.b;
    const t0 = points[0]!.t;
    const t1 = points.at(-1)!.t;
    const max = Math.max(1, ...points.map((p) => p.v));
    const axis = niceAxis(max);
    const nice = axis.max;
    const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * pw;
    const y = (v: number) => pad.t + ph - (v / nice) * ph;
    const at = (t: number) => {
      // value of the series at time t, held between points (a step after the last change)
      let v = points[0]!.v;
      for (const p of points) {
        if (p.t > t) break;
        v = p.v;
      }
      return v;
    };
    const s = 6;
    const squares: [number, number][] = [];
    const big: [number, number][] = [];
    const small: [number, number][] = [];
    const base = pad.t + ph;
    for (let cx = pad.l + s / 2, i = 0; cx < pad.l + pw; cx += s, i++) {
      const tAt = t0 + ((cx - pad.l) / pw) * (t1 - t0);
      const top = y(at(tAt));
      for (let cy = base - s / 2, j = 0; cy > top; cy -= s, j++) {
        const d = cy - top;
        if (d < s * 2.2) squares.push([cx, cy]);
        else if (d < s * 9) big.push([cx, cy]);
        else if ((i + j) % 2 === 0) small.push([cx, cy]);
      }
    }
    const line = points.map((p, k) => `${k ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
    const steps = points.map((p, k) => (k ? `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}` : `M${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`)).join('');
    const yTicks = Array.from({ length: axis.n + 1 }, (_, k) => (k * nice) / axis.n);
    const nx = Math.max(2, Math.min(5, Math.floor(pw / 130)));
    const xTicks = Array.from({ length: nx + 1 }, (_, k) => t0 + ((t1 - t0) * k) / nx);
    return { pw, ph, x, y, squares, big, small, line, steps, yTicks, xTicks, base };
  }, [w, height, points]);

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {geo && (
        <svg
          width={w}
          height={height}
          className="block"
          role="img"
          aria-label={`From ${format(points[0]!.v)} to ${format(points.at(-1)!.v)} between ${formatT(points[0]!.t)} and ${formatT(points.at(-1)!.t)}`}
          onMouseLeave={() => setHover(undefined)}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const mx = e.clientX - r.left;
            let best = 0;
            let bd = Infinity;
            points.forEach((p, k) => {
              const d = Math.abs(geo.x(p.t) - mx);
              if (d < bd) {
                bd = d;
                best = k;
              }
            });
            setHover(best);
          }}
        >
          <defs>
            <clipPath id="draw-in">
              <rect x="0" y="0" height={height} width={drawn ? w : pad.l} style={{ transition: reduced() ? undefined : 'width 1.4s cubic-bezier(.2,.7,.2,1)' }} />
            </clipPath>
          </defs>
          {geo.yTicks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={geo.y(v)} y2={geo.y(v)} stroke="rgb(255 255 255 / 0.07)" strokeDasharray="2 5" />
              <text x={pad.l - 10} y={geo.y(v) + 3.5} textAnchor="end" className="font-mono text-[10px]" fill="rgb(138 133 124)">
                {format(v)}
              </text>
            </g>
          ))}
          {geo.xTicks.map((t, k) => (
            <g key={k}>
              {geo.yTicks.map((v) => (
                <path key={v} d={`M${geo.x(t) - 3} ${geo.y(v)}h6M${geo.x(t)} ${geo.y(v) - 3}v6`} stroke="rgb(255 255 255 / 0.16)" strokeWidth="1" />
              ))}
              <text x={geo.x(t)} y={height - 8} textAnchor={k === 0 ? 'start' : k === geo.xTicks.length - 1 ? 'end' : 'middle'} className="font-mono text-[10px]" fill="rgb(138 133 124)">
                {formatT(t)}
              </text>
            </g>
          ))}
          <g clipPath="url(#draw-in)">
            <path d={dots(geo.small)} stroke="#ff5a1f" strokeOpacity="0.45" strokeWidth="1.7" strokeLinecap="round" fill="none" />
            <path d={dots(geo.big)} stroke="#ff5a1f" strokeOpacity="0.7" strokeWidth="2.5" strokeLinecap="round" fill="none" />
            <path d={dots(geo.squares)} stroke="#ff5a1f" strokeWidth="3.4" strokeLinecap="square" fill="none" />
            <path d={geo.steps} stroke="#ff7a45" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
          </g>
          {hover !== undefined && points[hover] && (
            <g pointerEvents="none">
              <line x1={geo.x(points[hover]!.t)} x2={geo.x(points[hover]!.t)} y1={pad.t} y2={geo.base} stroke="rgb(255 255 255 / 0.35)" strokeDasharray="3 3" />
              <circle cx={geo.x(points[hover]!.t)} cy={geo.y(points[hover]!.v)} r="4.5" fill="#0e0e0e" stroke="#ff5a1f" strokeWidth="2" />
            </g>
          )}
        </svg>
      )}
      {geo && hover !== undefined && points[hover] && (
        <div
          className="pointer-events-none absolute z-10 min-w-36 border border-line-2 bg-[#0c0c0c]/95 px-3 py-2 shadow-2xl"
          style={{ left: Math.min(w - 160, Math.max(0, geo.x(points[hover]!.t) + 12)), top: Math.max(0, geo.y(points[hover]!.v) - 54) }}
        >
          {tooltip ? (
            tooltip(points[hover]!)
          ) : (
            <>
              <div className="font-mono text-[15px] text-ink tabular-nums">{format(points[hover]!.v)}</div>
              <div className="cap mt-0.5 text-muted">{formatT(points[hover]!.t)}</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** A round top for the y axis whose ticks fall on whole, readable steps (four or five intervals). */
function niceAxis(v: number) {
  const step = (x: number) => {
    const p = 10 ** Math.floor(Math.log10(x));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
    return 10 * p;
  };
  const four = step(v / 4) * 4;
  const five = step(v / 5) * 5;
  return five <= four ? { max: five, n: 5 } : { max: four, n: 4 };
}

export interface Cell {
  row: number;
  col: number;
  n: number;
}

/**
 * A dot matrix in the manner of the reference's dotted world map: each cell is a small waffle of dots, one lit
 * dot per event, so the whole grid reads as a field of points and busy cells stand out. Hover shows the cell.
 */
export function DotMatrix({
  rows,
  cols,
  cells,
  rowLabel,
  colLabel,
  describe,
  height = 250,
}: {
  rows: number;
  cols: number;
  cells: Cell[];
  rowLabel: (r: number) => string;
  colLabel: (c: number) => string;
  describe: (c: Cell) => ReactNode;
  height?: number;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<Cell>();
  const byKey = useMemo(() => new Map(cells.map((c) => [`${c.row}:${c.col}`, c])), [cells]);
  const padL = 30;
  const padB = 20;
  const gw = Math.max(1, w - padL);
  const gh = height - padB - 4;
  const cw = gw / cols;
  const rh = gh / rows;
  const pitch = 5.2;
  const nx = Math.max(1, Math.floor((cw - 4) / pitch));
  const ny = Math.max(1, Math.floor((rh - 3) / pitch));
  const faint: [number, number][] = [];
  const lit: [number, number][] = [];
  const hot: [number, number][] = [];
  if (w) {
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const n = byKey.get(`${row}:${col}`)?.n ?? 0;
        const x0 = padL + col * cw + (cw - (nx - 1) * pitch) / 2;
        const y0 = 4 + row * rh + (rh - (ny - 1) * pitch) / 2;
        let k = 0;
        // fill bottom-up, left to right, like a bar made of dots
        for (let j = ny - 1; j >= 0; j--)
          for (let i = 0; i < nx; i++, k++) (k < n ? (n >= 4 ? hot : lit) : faint).push([x0 + i * pitch, y0 + j * pitch]);
      }
  }
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {w > 0 && (
        <svg width={w} height={height} className="block" role="img" aria-label={`${cells.reduce((a, c) => a + c.n, 0)} events across ${rows} rows and ${cols} columns`} onMouseLeave={() => setHover(undefined)}>
          {Array.from({ length: rows }, (_, row) => (
            <text key={row} x={0} y={4 + (row + 0.5) * rh + 3.5} className="font-mono text-[10px]" fill="rgb(138 133 124)">
              {rowLabel(row)}
            </text>
          ))}
          <path d={dots(faint)} stroke="rgb(235 232 226 / 0.12)" strokeWidth="2.2" strokeLinecap="round" fill="none" />
          <path d={dots(lit)} stroke="#ff5a1f" strokeOpacity="0.75" strokeWidth="3" strokeLinecap="square" fill="none" />
          <path d={dots(hot)} stroke="#ff5a1f" strokeWidth="3.4" strokeLinecap="square" fill="none" />
          {Array.from({ length: rows }, (_, row) =>
            Array.from({ length: cols }, (_, col) => {
              const c = byKey.get(`${row}:${col}`) ?? { row, col, n: 0 };
              const on = hover && hover.row === row && hover.col === col;
              return (
                <rect
                  key={`${row}:${col}`}
                  x={padL + col * cw + 1}
                  y={4 + row * rh + 1}
                  width={cw - 2}
                  height={rh - 2}
                  fill="transparent"
                  stroke={on ? 'rgb(235 232 226 / 0.6)' : 'transparent'}
                  onMouseEnter={() => setHover(c)}
                />
              );
            }),
          )}
          {Array.from({ length: cols }, (_, col) => (
            <text key={col} x={padL + (col + 0.5) * cw} y={height - 5} textAnchor="middle" className="font-mono text-[9.5px]" fill="rgb(138 133 124)">
              {colLabel(col)}
            </text>
          ))}
        </svg>
      )}
      {hover && w > 0 && (
        <div className="pointer-events-none absolute z-10 min-w-44 border border-line-2 bg-[#0c0c0c]/95 px-3 py-2 shadow-2xl" style={{ left: Math.min(w - 190, padL + (hover.col + 1) * cw + 6), top: Math.max(0, 4 + hover.row * rh - 6) }}>
          {describe(hover)}
        </div>
      )}
    </div>
  );
}
