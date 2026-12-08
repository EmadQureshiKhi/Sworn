import { useEffect, useMemo, useRef, useState } from 'react';
import { RailView } from './RailView';
import type { LayerKey, SceneMarker } from './scene/railScene';
import { useRail } from './data';
import { Feed, Inspector, Layers, Queue, Timing } from './panels';
import { STAGE_LABEL, clock, short } from '../lib/rail';
import { ErrorNote } from '../components/ui';

/** The dashboard's home: the rail as a strait, the report in focus as the galley, and its instruments. */
export default function Rail() {
  const { scoped, selected, select, layers, loading, error, programmeById } = useRail();
  const panels = useRef<HTMLDivElement>(null);
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const el = panels.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setInset(window.matchMedia('(min-width: 1024px)').matches ? el.offsetHeight : 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const markers = useMemo<SceneMarker[]>(
    () =>
      scoped.map((r) => {
        const ls: LayerKey[] = [r.stage === 'final' ? 'settled' : 'open'];
        if (r.overturned) ls.push('overturned');
        if (r.forfeited) ls.push('forfeit');
        return { id: r.c, stage: r.stage, tone: r.stage !== 'final' ? 'open' : r.overturned || r.forfeited ? 'hot' : 'settled', layers: ls };
      }),
    [scoped],
  );
  const byId = useMemo(() => new Map(scoped.map((r) => [r.c, r])), [scoped]);
  const r = selected ? byId.get(selected) : undefined;

  return (
    <div className="thin-scroll h-full overflow-y-auto lg:overflow-hidden">
      <div className="relative h-[62svh] min-h-[360px] lg:absolute lg:inset-0 lg:h-auto">
        <RailView
          markers={markers}
          selected={selected}
          stage={r?.stage}
          layers={layers}
          onSelect={select}
          inset={inset}
          label={r ? `Report ${short(r.c, 6, 0)} · ${r.finalVerdict ?? STAGE_LABEL[r.stage]}` : undefined}
          describe={(id) => {
            const m = byId.get(id);
            if (!m) return null;
            const p = programmeById.get(m.programme);
            return (
              <div className="space-y-1 font-mono text-[11px] tracking-wide uppercase">
                <div className="flex justify-between gap-2 text-ink">
                  <span>{short(m.c, 8, 4)}</span>
                  <span className={m.stage === 'final' ? 'text-muted' : 'text-accent'}>{STAGE_LABEL[m.stage]}</span>
                </div>
                <div className="text-muted">
                  Programme {m.programme}
                  {p ? ` · ${p.asset}` : ''} · agent {m.agent}
                </div>
                <div className="text-ink-2">{m.overturned ? 'Overturned on appeal' : m.forfeited ? 'Stake forfeited' : (m.finalVerdict ?? 'Awaiting verdict')}</div>
                <div className="text-faint">Committed {clock(m.committedAt, true)} UTC · click to inspect</div>
              </div>
            );
          }}
        />
        {!loading && !scoped.length && !error && (
          <div className="absolute inset-x-0 top-1/3 mx-auto w-fit border border-line-2 bg-black/80 px-4 py-3 font-mono text-[12px] tracking-wide text-ink-2 uppercase">No reports in this scope yet</div>
        )}
        {error && (
          <div className="absolute top-4 right-4 left-4 lg:left-auto lg:w-96">
            <ErrorNote error={`The Sworn service is not reachable (${error}). The chain itself is unaffected.`} />
          </div>
        )}
      </div>
      <div ref={panels} className="relative z-10 grid grid-cols-1 border-t border-line bg-[#080808]/90 backdrop-blur-md md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:absolute lg:inset-x-0 lg:bottom-0 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.05fr)]">
        <Inspector r={r} />
        <div className="min-w-0 border-t border-line md:border-t-0 md:border-l">
          <Queue />
        </div>
        <div className="min-w-0 border-t border-line md:col-span-2 lg:col-span-1 lg:border-t-0 lg:border-l">
          <Feed />
        </div>
      </div>
      <div className="grid gap-6 border-t border-line bg-[#0a0a0a] p-4 sm:grid-cols-2 lg:hidden">
        <Layers />
        <Timing />
      </div>
    </div>
  );
}
