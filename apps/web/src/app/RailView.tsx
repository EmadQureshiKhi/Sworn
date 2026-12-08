import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FrameInfo, LayerKey, RailScene, SceneMarker } from './scene/railScene';
import { GATES } from './scene/terrain';
import { STAGES, STAGE_LABEL, type Stage } from '../lib/rail';
import vaultImage from '../assets/img/vault-1600.webp';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * The rail as a dotted strait: the WebGL scene plus its instrument overlay (crosshair, reticle, north, gates,
 * compass, stage ruler). The overlay is plain DOM moved every frame from the scene's projections, so text stays
 * crisp and React does not re-render per frame.
 */
export function RailView({
  markers,
  selected,
  stage,
  layers,
  onSelect,
  describe,
  label,
  inset = 0,
}: {
  markers: SceneMarker[];
  selected?: string;
  stage?: Stage;
  layers: Record<LayerKey, boolean>;
  onSelect: (id: string) => void;
  describe: (id: string) => ReactNode;
  label?: ReactNode;
  inset?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<RailScene>();
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<string>();
  const [ready, setReady] = useState(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const hoverRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    let s: RailScene | undefined;
    let cancelled = false;
    void import('./scene/railScene')
      .then(({ RailScene }) => {
        if (cancelled || !host.current) return;
        s = new RailScene(host.current, {
          reducedMotion: reduced(),
          onFrame: (f) => paint(hud.current, f, hoverRef.current, setReady),
          onPick: (id) => onSelectRef.current(id),
          onHover: (id) => {
            hoverRef.current = id;
            setHover(id);
          },
        });
        setScene(s);
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      s?.dispose();
    };
  }, []);

  const key = useMemo(() => markers.map((m) => `${m.id}:${m.stage}:${m.tone}`).join(','), [markers]);
  useEffect(() => {
    scene?.setMarkers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, key]);
  useEffect(() => {
    scene?.select(selected);
  }, [scene, selected]);
  useEffect(() => {
    scene?.setLayers(layers);
  }, [scene, layers]);
  useEffect(() => {
    scene?.setInset(inset);
  }, [scene, inset]);

  const compass = useMemo(() => {
    const ticks: ReactNode[] = [];
    for (let copy = -1; copy <= 1; copy++)
      for (let d = 0; d < 360; d += 5) {
        const x = (copy * 360 + d) * 7;
        ticks.push(
          <span key={`${copy}-${d}`} className="absolute bottom-0 flex flex-col items-center" style={{ left: x }}>
            {d % 10 === 0 && <span className="mb-1 font-mono text-[12px] text-ink-2 tabular-nums">{pad2(d / 10 === 36 ? 0 : d / 10)}</span>}
            <span className={`w-px ${d % 10 === 0 ? 'h-3 bg-ink-2' : 'h-1.5 bg-faint'}`} />
          </span>,
        );
      }
    return ticks;
  }, []);

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#050505]" style={{ ['--panels' as string]: `${inset}px` }}>
      <div ref={host} className="absolute inset-0" aria-hidden="true" />
      {failed && <img src={vaultImage} alt="" className="absolute inset-0 size-full object-cover opacity-60" />}
      {!failed && (
        <div className={`pointer-events-none absolute inset-x-0 top-[calc(50%-var(--panels)/2)] flex -translate-y-1/2 justify-center transition-opacity duration-700 ${ready ? 'opacity-0' : 'opacity-100'}`} aria-hidden={ready}>
          <span className="cap animate-pulse text-muted">Reading the chain · drawing the strait</span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-y-0 left-0 hidden w-64 bg-gradient-to-r from-black/75 to-transparent sm:block" />
      <div ref={hud} className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${ready ? 'opacity-100' : 'opacity-0'}`}>
        <div data-hud="cross-v" className="absolute top-0 bottom-0 w-px bg-white/[0.09]" />
        <div data-hud="cross-h" className="absolute right-0 left-0 h-px bg-white/[0.09]" />
        <div data-hud="reticle" className="absolute">
          {(['top-0 left-0 border-t border-l', 'top-0 right-0 border-t border-r', 'bottom-0 left-0 border-b border-l', 'right-0 bottom-0 border-r border-b'] as const).map((c) => (
            <span key={c} className={`absolute size-[22%] max-h-16 max-w-16 border-white/80 ${c}`} />
          ))}
          <span data-hud="ring" className="absolute top-1/2 left-1/2 aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-white/35" />
          {label && <span className="absolute -top-7 left-0 cap whitespace-nowrap text-ink">{label}</span>}
        </div>
        <span data-hud="north" className="absolute -translate-x-1/2 -translate-y-1/2 font-mono text-[20px] font-light text-ink">N</span>
        {GATES.map((g) => (
          <span key={g.id} data-gate={g.id} className="absolute flex -translate-y-1/2 items-center gap-2">
            <span className="h-px w-5 bg-white/40" />
            <span className="cap bg-black/55 px-1 py-0.5 leading-tight text-ink-2">
              {g.label}
              <span className="block text-faint">{g.sub}</span>
            </span>
          </span>
        ))}
        {markers.map((m) => (
          <span key={m.id} data-marker={m.id} className="absolute -translate-x-1/2 -translate-y-full pb-3">
            {m.tone !== 'settled' && (
              <button type="button" onClick={() => onSelect(m.id)} className="cap pointer-events-auto block bg-black/60 px-1 text-accent hover:bg-accent hover:text-black" aria-label={`Focus report ${m.id.slice(0, 8)}`}>
                {m.id.slice(0, 6)}
              </button>
            )}
          </span>
        ))}
        <div data-hud="tip" className="absolute z-10 hidden w-64 -translate-x-1/2 translate-y-4 border border-line-2 bg-black/85 p-3 backdrop-blur">
          {hover && describe(hover)}
        </div>
        <div className="absolute bottom-[calc(var(--panels,0px)+14px)] left-1/2 w-[min(420px,60%)] -translate-x-1/2">
          <div className="relative h-8 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_25%,black_75%,transparent)]">
            <div data-hud="compass" className="absolute bottom-0 left-1/2 h-8">
              {compass}
            </div>
          </div>
          <div className="mt-1 flex flex-col items-center text-ink">
            <span className="h-2.5 w-px bg-ink" />
            <span data-hud="heading" className="font-mono text-[13px] tabular-nums">000°T</span>
          </div>
        </div>
        <ol className="absolute top-[calc(50%-var(--panels)/2)] left-4 hidden -translate-y-1/2 flex-col-reverse gap-7 sm:flex" aria-label="Stages">
          {STAGES.map((s, i) => (
            <li key={s} className={`flex items-center gap-2 font-mono text-[12px] ${s === stage ? 'text-accent' : 'text-ink-2'}`}>
              <span className="tabular-nums">{pad2(i + 1)}</span>
              <span className={`h-px ${s === stage ? 'w-6 bg-accent' : 'w-3 bg-ink-2'}`} />
              <span className={`cap bg-black/60 px-1 py-0.5 ${s === stage ? '' : 'text-ink-2'}`}>{STAGE_LABEL[s]}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function paint(root: HTMLDivElement | null, f: FrameInfo, hover: string | undefined, setReady: (r: boolean) => void) {
  if (!root) return;
  const q = (s: string) => root.querySelector<HTMLElement>(s);
  setReady(f.ready);
  const { ship } = f;
  const v = q('[data-hud="cross-v"]');
  const h = q('[data-hud="cross-h"]');
  if (v) v.style.transform = `translateX(${ship.x}px)`;
  if (h) h.style.transform = `translateY(${ship.y}px)`;
  const ret = q('[data-hud="reticle"]');
  if (ret) {
    const w = Math.max(170, ship.w * 1.2);
    const hh = Math.max(160, ship.h * 1.15);
    ret.style.width = `${w}px`;
    ret.style.height = `${hh}px`;
    ret.style.transform = `translate(${ship.x - w / 2}px, ${ship.y - hh / 2}px)`;
    const ring = q('[data-hud="ring"]');
    if (ring) ring.style.width = `${Math.min(w, hh) * 0.62}px`;
  }
  const n = q('[data-hud="north"]');
  if (n) {
    const dx = f.north.x - ship.x;
    const dy = f.north.y - ship.y;
    const len = Math.hypot(dx, dy) || 1;
    const r = Math.max(130, ship.h * 0.9);
    n.style.transform = `translate(${ship.x + (dx / len) * r}px, ${ship.y + (dy / len) * r}px) translate(-50%, -50%)`;
  }
  for (const g of f.gates) {
    const el = q(`[data-gate="${g.id}"]`);
    if (!el) continue;
    el.style.display = g.visible ? 'flex' : 'none';
    el.style.transform = `translate(${g.x}px, ${g.y}px) translateY(-50%)`;
  }
  const seen = new Set<string>();
  for (const m of f.markers) {
    seen.add(m.id);
    const el = q(`[data-marker="${CSS.escape(m.id)}"]`);
    if (!el) continue;
    el.style.display = m.visible ? 'block' : 'none';
    el.style.transform = `translate(${m.x}px, ${m.y}px) translate(-50%, -100%)`;
  }
  root.querySelectorAll<HTMLElement>('[data-marker]').forEach((el) => {
    if (!seen.has(el.dataset.marker!)) el.style.display = 'none';
  });
  const tip = q('[data-hud="tip"]');
  if (tip) {
    const m = hover && f.markers.find((x) => x.id === hover);
    if (m && m.visible) {
      tip.style.display = 'block';
      const x = Math.min(f.width - 140, Math.max(140, m.x));
      tip.style.transform = `translate(${x}px, ${m.y}px) translate(-50%, 16px)`;
    } else tip.style.display = 'none';
  }
  const c = q('[data-hud="compass"]');
  if (c) c.style.transform = `translateX(${-f.bearing * 7}px)`;
  const hd = q('[data-hud="heading"]');
  if (hd) hd.textContent = `${String(Math.round(f.heading) % 360).padStart(3, '0')}°T`;
}
