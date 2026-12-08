import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Gavel, Landmark, ScrollText, Wallet } from 'lucide-react';
import { ErrorNote, Kpi, KpiRow, PageTitle } from '../components/ui';
import { useRail } from '../app/data';
import { AgentHealth } from '../app/AgentHealth';
import { CountUp, DotMatrix, DottedAreaChart, type Cell, type Point } from '../app/charts';
import { ccd } from '../lib/api';
import { STAGE_LABEL, clock, short } from '../lib/rail';
import { bountyTotals } from './Reports';

const RANGES = { all: 'All time', week: 'Last 7 days', day: 'Last 24 hours' } as const;
type Range = keyof typeof RANGES;
const SPAN: Record<Range, number> = { all: Infinity, week: 7 * 86_400_000, day: 86_400_000 };
const KINDS: [string, string, string[]][] = [
  ['CMT', 'Commits', ['commit']],
  ['STK', 'Stakes', ['stake']],
  ['DLV', 'Deliveries', ['deliver']],
  ['VRD', 'Verdicts', ['verdict']],
  ['APL', 'Appeals', ['appeal']],
  ['OVR', 'Overturns', ['overturn']],
  ['STL', 'Settlements', ['refund', 'upheld', 'expired']],
  ['FFT', 'Forfeits', ['forfeit']],
  ['PAY', 'Bounties paid', ['bounty']],
];

function Panel({ title, value, side, children }: { title: string; value: React.ReactNode; side?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="relative flex min-w-0 flex-col border border-line bg-card">
      <header className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <h2 className="font-mono text-[13px] text-ink-2">{title}</h2>
          <div className="mt-2 font-pixel text-[34px] leading-none text-ink tabular-nums">{value}</div>
        </div>
        {side}
      </header>
      <div className="px-4 pt-3 pb-3">{children}</div>
    </section>
  );
}

/** The dashboard's first page: the headline figures, activity over time, activity by programme, agent health. */
export default function Overview() {
  const { scoped, events, programmes, agents, reports, health, alerts, error, loading, programmeById } = useRail();
  const [range, setRange] = useState<Range>('all');
  const now = Date.now();

  const series = useMemo<Point[]>(() => {
    const asc = [...events].sort((a, b) => a.at - b.at);
    const from = range === 'all' ? (asc[0]?.at ?? now - 86_400_000) : now - SPAN[range];
    const before = asc.filter((e) => e.at < from).length;
    const pts: Point[] = [{ t: from, v: before }];
    let n = before;
    for (const e of asc) if (e.at >= from) pts.push({ t: e.at, v: ++n });
    pts.push({ t: now, v: n });
    return pts;
  }, [events, range, now]);

  const matrix = useMemo(() => {
    const ids = [...new Set(scoped.map((r) => r.programme))].sort((a, b) => a - b);
    const cells = new Map<string, Cell>();
    for (const e of events) {
      const row = ids.indexOf(e.programme);
      const col = KINDS.findIndex(([, , kinds]) => kinds.includes(e.kind));
      if (row < 0 || col < 0) continue;
      const key = `${row}:${col}`;
      const c = cells.get(key) ?? { row, col, n: 0 };
      c.n++;
      cells.set(key, c);
    }
    return { ids, cells: [...cells.values()] };
  }, [scoped, events]);

  const sol = health?.solvency;
  const solvent = sol && BigInt(sol.balance) === BigInt(sol.total_reserve) + BigInt(sol.total_locked) + BigInt(sol.held_fees);
  const recent = scoped.filter((r) => now - r.committedAt < 86_400_000).length;
  const recentEvents = events.filter((e) => now - e.at < 86_400_000).length;
  const open = scoped.filter((r) => r.stage !== 'final').length;

  return (
    <>
      <PageTitle
        eyebrow="What is happening on the rail"
        title="[Overview]"
        right={
          <Link to="/rail" className="inline-flex h-9 items-center gap-2 border border-line-2 px-3 font-mono text-[12px] tracking-[0.08em] text-ink uppercase hover:border-accent hover:text-accent">
            Open the rail view <ArrowUpRight size={14} />
          </Link>
        }
      />
      <ErrorNote error={error && `The Sworn service is not reachable (${error}). The chain itself is unaffected.`} />
      <KpiRow>
        <Kpi icon={<ScrollText size={14} />} label="Reports" value={loading ? '…' : <CountUp value={scoped.length} />} note={`${scoped.filter((r) => r.verdict).length} with a bonded verdict`} delta={recent ? `↑ ${recent} in 24h` : undefined} />
        <Kpi icon={<Gavel size={14} />} label="Overturned" value={loading ? '…' : <CountUp value={scoped.filter((r) => r.overturned).length} />} note="bond paid to the hunter" delta={open ? `${open} open` : undefined} />
        <Kpi icon={<Wallet size={14} />} label="Bounties paid" value={loading ? '…' : <CountUp value={scoped.filter((r) => r.bounty?.paid).length} />} note={bountyTotals(scoped, programmeById)} />
        <Kpi
          icon={<Landmark size={14} />}
          label="Programme reserves"
          value={sol ? <CountUp value={Number(sol.balance) / 1e6} /> : '…'}
          note={sol ? (BigInt(sol.total_locked) === 0n ? 'CCD in the contract, none tied to an open verdict' : `CCD in the contract, ${ccd(sol.total_locked)} tied to open verdicts`) : 'reading'}
          delta={sol ? (solvent ? 'solvent' : 'mismatch') : undefined}
        />
      </KpiRow>

      <div className="mb-6 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Panel
          title="Rail activity"
          value={<CountUp value={series.at(-1)?.v ?? 0} />}
          side={
            <label className="relative inline-flex items-center border border-line-2 bg-[#0c0c0c] hover:border-ink-2">
              <span className="sr-only">Range</span>
              <select value={range} onChange={(e) => setRange(e.target.value as Range)} className="appearance-none bg-transparent py-1.5 pr-8 pl-3 font-mono text-[12px] text-ink outline-none">
                {(Object.keys(RANGES) as Range[]).map((k) => (
                  <option key={k} value={k}>
                    {RANGES[k]}
                  </option>
                ))}
              </select>
              <ChevronDown size={13} className="pointer-events-none absolute right-2 text-faint" />
            </label>
          }
        >
          <div className="mb-2 flex items-center justify-between font-mono text-[11px] tracking-wide text-muted uppercase">
            <span>Events on chain, cumulative</span>
            <span className="text-accent">↑ {recentEvents} in 24h</span>
          </div>
          {series.length > 1 ? (
            <DottedAreaChart
              points={series}
              height={250}
              formatT={(t) => (range === 'day' ? clock(t) : clock(t, true))}
              tooltip={(p) => (
                <>
                  <div className="font-mono text-[15px] text-ink tabular-nums">{p.v} events</div>
                  <div className="cap mt-0.5 text-muted">{clock(p.t, true)} UTC</div>
                </>
              )}
            />
          ) : (
            <p className="py-16 text-center font-mono text-[12px] tracking-wide text-muted uppercase">{loading ? 'Reading the chain…' : 'No events in this range'}</p>
          )}
        </Panel>

        <Panel
          title="Activity by programme"
          value={<CountUp value={matrix.ids.length} />}
          side={
            <div className="flex flex-col items-end gap-2">
              <Link to="/programmes" className="border border-line-2 px-3 py-1.5 font-mono text-[12px] text-ink hover:border-accent hover:text-accent">
                View all
              </Link>
              <span className="font-mono text-[11px] tracking-wide text-accent uppercase">{alerts.length} waiting</span>
            </div>
          }
        >
          <div className="mb-2 flex items-center justify-between font-mono text-[11px] tracking-wide text-muted uppercase">
            <span>Every lit dot is one event on chain</span>
            <span>{programmes.length} anchored</span>
          </div>
          <DotMatrix
            rows={Math.max(1, matrix.ids.length)}
            cols={KINDS.length}
            cells={matrix.cells}
            height={250}
            rowLabel={(r) => `P${matrix.ids[r] ?? ''}`}
            colLabel={(c) => KINDS[c]?.[0] ?? ''}
            describe={(c) => {
              const id = matrix.ids[c.row];
              const p = id !== undefined ? programmeById.get(id) : undefined;
              return (
                <>
                  <div className="flex items-center justify-between gap-3 font-mono text-[12px] text-ink">
                    <span>Programme {id}</span>
                    <span className="size-2 bg-accent" />
                  </div>
                  <div className="mt-1 h-px bg-line-2" />
                  <div className="mt-1.5 flex justify-between gap-3 font-mono text-[11px] text-muted">
                    <span>{KINDS[c.col]?.[1]}</span>
                    <span className="text-ink tabular-nums">{c.n}</span>
                  </div>
                  <div className="cap mt-1 text-faint">{p ? `${p.asset} · stake ${p.stake / 1e6}` : ''}</div>
                </>
              );
            }}
          />
        </Panel>
      </div>

      <AgentHealth agents={agents} reports={reports} link className="mb-6" />

      {alerts.length > 0 && (
        <section className="relative border border-line bg-card">
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="cap text-ink-2">Waiting on someone</h2>
            <Link to="/rail" className="cap text-muted hover:text-accent">
              See them on the rail
            </Link>
          </header>
          <ul className="divide-y divide-line">
            {alerts.slice(0, 5).map((a) => {
              const r = scoped.find((x) => x.c === a.c);
              return (
                <li key={`${a.c}-${a.title}`}>
                  <Link to={`/report/${a.c}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 hover:bg-white/[0.03]">
                    <span className="min-w-0">
                      <span className="block font-mono text-[13px] tracking-wide text-accent uppercase">{a.title}</span>
                      <span className="block truncate font-mono text-[11.5px] text-muted uppercase">
                        {short(a.c, 8, 4)} · programme {a.programme} · {r ? STAGE_LABEL[r.stage] : ''} · {a.detail}
                      </span>
                    </span>
                    <span className="font-mono text-[11.5px] text-faint tabular-nums">{a.due ? `due ${clock(a.due, true)}` : ''}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
