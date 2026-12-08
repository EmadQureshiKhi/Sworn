import { Link } from 'react-router-dom';
import { ArrowUpRight, Landmark, Lock, ShieldCheck, Timer } from 'lucide-react';
import { DotBar, ErrorNote, Kpi, KpiRow, Loading, PageTitle, Pill } from '../components/ui';
import { useRail } from '../app/data';
import { asset, ccd } from '../lib/api';
import { clock, durationMs, span } from '../lib/rail';

export default function Programmes() {
  const { programmes, reports, loading, error, health } = useRail();
  const list = [...programmes].reverse();
  const reserve = programmes.reduce((s, p) => s + Number(p.reserve), 0);
  const locked = programmes.reduce((s, p) => s + Number(p.locked), 0);
  const sol = health?.solvency;
  return (
    <>
      <PageTitle eyebrow="Terms anchored on chain" title="[Programmes]">
        A programme anchors its terms, its known issues and its arbiter before any report arrives, and keeps a CCD reserve on the contract that backs every bonded verdict and its collateral.
      </PageTitle>
      <ErrorNote error={error} />
      <KpiRow>
        <Kpi icon={<Landmark size={14} />} label="Programmes" value={loading ? '…' : programmes.length} note="each with anchored terms" />
        <Kpi icon={<ShieldCheck size={14} />} label="Free reserve" value={loading ? '…' : `${Math.round(reserve / 1e6).toLocaleString('en-GB')}`} note="CCD across programmes" />
        <Kpi icon={<Lock size={14} />} label="Locked" value={loading ? '…' : `${Math.round(locked / 1e6).toLocaleString('en-GB')}`} note="CCD behind open verdicts" />
        <Kpi
          icon={<Timer size={14} />}
          label="Contracts"
          value={sol ? `${Math.round((Number(sol.balance) + Number(health?.solvency_v1?.balance ?? 0)) / 1e6).toLocaleString('en-GB')}` : '…'}
          note={sol ? 'CCD in v2 and v1, each equal to all it owes' : 'reading'}
        />
      </KpiRow>
      {loading && <Loading />}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {list.map((p) => {
          const rs = reports.filter((r) => r.programme === Number(p.id));
          const open = rs.filter((r) => r.stage !== 'final').length;
          const total = Number(p.reserve) + Number(p.locked);
          const top = p.rewards?.at(-1);
          return (
            <Link key={p.id} to={`/programme/${p.id}`} className="group relative flex flex-col border border-line bg-card transition-colors hover:border-line-2">
              <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                <div>
                  <div className="cap text-muted">Programme</div>
                  <div className="mt-1 font-pixel text-[34px] leading-none">{String(p.id).padStart(2, '0')}</div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <Pill tone={open ? 'seal' : 'neutral'}>{open ? `${open} open` : rs.length ? 'all settled' : p.contract === 'v2' && p.arbiter_accepted ? 'open, no reports yet' : 'no reports'}</Pill>
                  <span className="cap text-faint">
                    {p.asset} · contract {p.contract ?? 'v1'}
                    {p.contract === 'v2' && !p.arbiter_accepted ? ' · arbiter not yet accepted' : ''}
                  </span>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 px-5 py-4 text-[13px]">
                <div>
                  <dt className="cap text-muted">Stake</dt>
                  <dd className="mt-0.5 font-mono">{asset(p.stake, p.asset)}</dd>
                </div>
                <div>
                  <dt className="cap text-muted">Bond</dt>
                  <dd className="mt-0.5 font-mono">{ccd(p.bond)}</dd>
                </div>
                <div>
                  <dt className="cap text-muted">Appeal fee</dt>
                  <dd className="mt-0.5 font-mono">{ccd(p.appeal_fee)}</dd>
                </div>
                <div>
                  <dt className="cap text-muted">Top bounty</dt>
                  <dd className="mt-0.5 font-mono">{top ? asset(top.bounty, p.asset) : '-'}</dd>
                </div>
                <div>
                  <dt className="cap text-muted">Appeal window</dt>
                  <dd className="mt-0.5 font-mono">{span(durationMs(p.windows?.appeal))}</dd>
                </div>
                <div>
                  <dt className="cap text-muted">Reports</dt>
                  <dd className="mt-0.5 font-mono">{rs.length}</dd>
                </div>
                {p.contract === 'v2' && (
                  <div className="col-span-2">
                    <dt className="cap text-muted">On its record</dt>
                    <dd className="mt-0.5 font-mono text-[12px]">
                      {p.missed_triage} missed triage · {p.arbiter_lapses} arbiter lapses · {p.defaults} defaults · {p.declined} declined
                    </dd>
                  </div>
                )}
              </dl>
              <div className="mt-auto border-t border-line px-5 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="cap text-muted">Reserve</span>
                  <span className="font-mono text-[12px] text-ink-2">{ccd(p.reserve)}</span>
                </div>
                <div className="mt-2">
                  <DotBar value={Number(p.reserve)} max={total || 1} cells={34} tone="ink" label={`${ccd(p.reserve)} free of ${ccd(String(total))}`} />
                </div>
                <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] tracking-wider text-faint uppercase">
                  <span>{ccd(p.locked)} locked</span>
                  <span className="inline-flex items-center gap-1 text-ink-2 group-hover:text-accent">
                    Created {clock(new Date(p.created_at).getTime(), true)} <ArrowUpRight size={12} />
                  </span>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}
