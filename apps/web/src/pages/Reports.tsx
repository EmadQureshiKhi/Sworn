import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Ban, Gavel, ScrollText, Wallet } from 'lucide-react';
import { DotBar, ErrorNote, Kpi, KpiRow, Loading, PageTitle, Pill } from '../components/ui';
import { useRail } from '../app/data';
import { asset } from '../lib/api';
import { STAGE_LABEL, clock, short, type RailReport } from '../lib/rail';

const FILTERS = ['all', 'open', 'settled', 'overturned', 'forfeited'] as const;
type Filter = (typeof FILTERS)[number];
const PROGRESS = { commit: 1, staked: 2, judged: 3, appealed: 4, final: 5 } as const;

export function stagePill(r: RailReport) {
  if (r.stage === 'final') return r.overturned ? <Pill tone="seal">Overturned</Pill> : r.forfeited ? <Pill tone="neg">Forfeited</Pill> : <Pill>Settled</Pill>;
  return <Pill tone="seal">{STAGE_LABEL[r.stage]}</Pill>;
}

export function verdictPill(label?: string) {
  if (!label) return <span className="text-faint">pending</span>;
  if (label.startsWith('Valid')) return <Pill tone="pos">{label}</Pill>;
  if (label === 'Junk') return <Pill tone="neg">Junk</Pill>;
  if (label === 'Declined' || label === 'No verdict in time') return <Pill>{label}</Pill>;
  return <Pill tone="info">{label}</Pill>;
}

export function bountyTotals(reports: RailReport[], programmeById: Map<number, any>) {
  const sums = new Map<string, number>();
  for (const r of reports) {
    if (!r.bounty?.paid) continue;
    // Each bounty is in its programme's asset; until the programmes are read, say so rather than guess CCD.
    const sym = programmeById.get(r.programme)?.asset;
    if (!sym) return 'reading';
    sums.set(sym, (sums.get(sym) ?? 0) + Number(r.bounty.amount));
  }
  return [...sums].map(([sym, v]) => asset(v, sym)).join(' · ') || '0';
}

export default function Reports() {
  const { scoped, loading, error, programmeById, scope } = useRail();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const now = Date.now();
  const rows = useMemo(
    () =>
      scoped.filter((r) =>
        filter === 'all' ? true : filter === 'open' ? r.stage !== 'final' : filter === 'settled' ? r.stage === 'final' : filter === 'overturned' ? r.overturned : r.forfeited,
      ),
    [scoped, filter],
  );
  const judged = scoped.filter((r) => r.verdict).length;
  const recent = scoped.filter((r) => now - r.committedAt < 86_400_000).length;

  return (
    <>
      <PageTitle eyebrow={scope === 'all' ? 'Every programme' : `Programme ${scope}`} title="[Reports]">
        Every report committed on the contract, from the hunting agent's wallet commitment to its settlement. Open one for its full timeline and the checks your browser runs against the chain.
      </PageTitle>
      <ErrorNote error={error && `The Sworn service is not reachable (${error}). The chain itself is unaffected.`} />
      <KpiRow>
        <Kpi icon={<ScrollText size={14} />} label="Reports" value={loading ? '…' : scoped.length} note={`${judged} with a bonded verdict`} delta={recent ? `+${recent} in 24h` : undefined} />
        <Kpi icon={<Gavel size={14} />} label="Overturned" value={loading ? '…' : scoped.filter((r) => r.overturned).length} note="bond paid to the hunter" />
        <Kpi icon={<Ban size={14} />} label="Forfeited" value={loading ? '…' : scoped.filter((r) => r.forfeited).length} note="stakes to the neutral pool" />
        <Kpi icon={<Wallet size={14} />} label="Bounties paid" value={loading ? '…' : scoped.filter((r) => r.bounty?.paid).length} note={bountyTotals(scoped, programmeById)} />
      </KpiRow>

      <section className="relative border border-line bg-card">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="cap text-ink-2">Report health</h2>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter reports">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`border px-2.5 py-1 font-mono text-[11px] tracking-wider uppercase ${filter === f ? 'border-accent bg-accent-soft text-accent' : 'border-line-2 text-muted hover:text-ink'}`}
              >
                {f}
              </button>
            ))}
          </div>
        </header>
        {loading && <div className="px-4"><Loading /></div>}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[860px] text-left">
            <thead>
              <tr className="cap border-b border-line text-muted">
                <th className="px-4 py-2.5 font-normal">Report</th>
                <th className="px-3 py-2.5 font-normal">Agent</th>
                <th className="px-3 py-2.5 font-normal">Stage</th>
                <th className="px-3 py-2.5 font-normal">Verdict</th>
                <th className="px-3 py-2.5 font-normal">Progress</th>
                <th className="px-3 py-2.5 font-normal">Bounty</th>
                <th className="px-4 py-2.5 text-right font-normal">Committed UTC</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const p = programmeById.get(r.programme);
                return (
                  <tr key={r.c} onClick={() => navigate(`/report/${r.c}`)} className="group cursor-pointer border-b border-line last:border-0 hover:bg-white/[0.03]">
                    <td className="px-4 py-3">
                      <Link to={`/report/${r.c}`} className="font-mono text-[13px] text-ink group-hover:text-accent" onClick={(e) => e.stopPropagation()}>
                        {short(r.c, 10, 4)}
                      </Link>
                      <div className="cap mt-0.5 text-faint">Programme {r.programme}{p ? ` · ${p.asset}` : ''}</div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[12.5px] text-ink-2">{r.agent}</td>
                    <td className="px-3 py-3">{stagePill(r)}</td>
                    <td className="px-3 py-3">{verdictPill(r.finalVerdict)}</td>
                    <td className="px-3 py-3">
                      <span className="flex items-center gap-2">
                        <DotBar value={PROGRESS[r.stage]} max={5} cells={15} tone={r.stage === 'final' ? 'ink' : 'accent'} label={`stage ${PROGRESS[r.stage]} of 5`} />
                        <span className="font-mono text-[11px] text-faint">{PROGRESS[r.stage]}/5</span>
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[12.5px] text-ink-2">{r.bounty ? `${p ? asset(r.bounty.amount, p.asset) : r.bounty.amount}${r.bounty.paid ? ' paid' : r.bounty.collateral ? ' from collateral' : r.bounty.lapsed ? ' lapsed' : ' owed'}` : <span className="text-faint">none</span>}</td>
                    <td className="px-4 py-3 text-right font-mono text-[12px] text-muted tabular-nums">{clock(r.committedAt, true)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ul className="divide-y divide-line md:hidden">
          {rows.map((r) => (
            <li key={r.c}>
              <Link to={`/report/${r.c}`} className="block px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[13px] text-ink">{short(r.c, 8, 4)}</span>
                  <ArrowUpRight size={14} className="text-faint" />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {stagePill(r)}
                  {verdictPill(r.finalVerdict)}
                </div>
                <div className="cap mt-2 text-faint">
                  Programme {r.programme} · agent {r.agent} · {clock(r.committedAt, true)} UTC
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {!loading && !rows.length && <p className="px-4 py-6 text-[13.5px] text-muted">No reports match.</p>}
      </section>
    </>
  );
}
