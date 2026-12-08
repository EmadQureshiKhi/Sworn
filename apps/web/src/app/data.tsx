import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { API, get } from '../lib/api';
import { useApi } from '../lib/useApi';
import { alertsOf, eventsOf, readReport, type Alert, type RailEvent, type RailReport } from '../lib/rail';
import type { LayerKey } from './scene/railScene';

export type Scope = 'all' | number;

interface RailData {
  health: any;
  healthError?: string;
  latency?: number;
  programmes: any[];
  programmeById: Map<number, any>;
  agents: any[];
  journal: any[];
  reports: RailReport[];
  scoped: RailReport[];
  events: RailEvent[];
  alerts: Alert[];
  loading: boolean;
  error?: string;
  scope: Scope;
  setScope: (s: Scope) => void;
  selected?: string;
  select: (c: string | undefined) => void;
  layers: Record<LayerKey, boolean>;
  setLayer: (k: LayerKey, on: boolean) => void;
  reload: () => void;
}

const Ctx = createContext<RailData | undefined>(undefined);

const readScope = (): Scope => {
  try {
    const v = localStorage.getItem('sworn.scope');
    return v && /^\d+$/.test(v) ? Number(v) : 'all';
  } catch {
    return 'all';
  }
};

/** /health timed from this browser, so the top bar's latency is a real round trip to the Sworn service. */
function useHealth() {
  const [health, setHealth] = useState<any>();
  const [latency, setLatency] = useState<number>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let alive = true;
    let warm = false;
    const run = async () => {
      try {
        // the first request also pays for DNS, TCP and TLS; time a second one so the figure is the round trip
        if (!warm) {
          await get('/health').catch(() => undefined);
          warm = true;
        }
        const t0 = performance.now();
        const h = await get('/health');
        if (!alive) return;
        setLatency(Math.round(performance.now() - t0));
        setHealth(h);
        setError(undefined);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    };
    void run();
    const t = setInterval(run, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return { health, latency, error };
}

export function RailDataProvider({ children }: { children: ReactNode }) {
  const { health, latency, error: healthError } = useHealth();
  const programmes = useApi<any[]>('/programmes', 30_000);
  const reports = useApi<any[]>('/reports?onchain=1', 15_000);
  const agents = useApi<any[]>('/agents', 120_000);
  const journal = useApi<any>('/journal', 30_000);
  const [scope, setScopeState] = useState<Scope>(readScope);
  const [selected, setSelected] = useState<string>();
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ open: true, settled: true, overturned: true, forfeit: true, gates: true });

  const setScope = useCallback((s: Scope) => {
    setScopeState(s);
    setSelected(undefined);
    try {
      localStorage.setItem('sworn.scope', String(s));
    } catch {
      /* private mode */
    }
  }, []);

  const value = useMemo<RailData>(() => {
    const progs = programmes.data ?? [];
    const programmeById = new Map(progs.map((p) => [Number(p.id), p]));
    const pays: any[] = journal.data?.payments ?? [];
    const all = (reports.data ?? []).map(readReport).filter((r): r is RailReport => !!r).sort((a, b) => b.committedAt - a.committedAt);
    const scoped = scope === 'all' ? all : all.filter((r) => r.programme === scope);
    const events = scoped.flatMap((r) => eventsOf(r, programmeById.get(r.programme), pays)).sort((a, b) => b.at - a.at);
    const alerts = alertsOf(scoped);
    const fallback = alerts[0]?.c ?? scoped[0]?.c;
    const sel = selected && scoped.some((r) => r.c === selected) ? selected : fallback;
    return {
      health,
      healthError,
      latency,
      programmes: progs,
      programmeById,
      agents: agents.data ?? [],
      journal: pays,
      reports: all,
      scoped,
      events,
      alerts,
      loading: reports.loading || programmes.loading,
      error: reports.error ?? programmes.error,
      scope: scope !== 'all' && progs.length && !programmeById.has(scope) ? 'all' : scope,
      setScope,
      selected: sel,
      select: setSelected,
      layers,
      setLayer: (k, on) => setLayers((l) => ({ ...l, [k]: on })),
      reload: () => {
        void reports.reload();
        void programmes.reload();
      },
    };
  }, [health, healthError, latency, programmes.data, programmes.loading, programmes.error, reports.data, reports.loading, reports.error, agents.data, journal.data, scope, selected, layers, setScope, reports.reload, programmes.reload]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRail() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useRail outside RailDataProvider');
  return v;
}

export const apiHost = API.replace(/^https?:\/\//, '');
