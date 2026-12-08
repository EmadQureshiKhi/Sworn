import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DottedAreaChart } from '../app/charts';
import { ArrowRight, Coins, Equal, Landmark, Plus, ReceiptText } from 'lucide-react';
import { Card, ErrorNote, Hash, Kpi, KpiRow, Loading, PageTitle, Pill } from '../components/ui';
import { useRail } from '../app/data';
import { asset, ccd, explorerAccount, explorerTx } from '../lib/api';
import { clock, short } from '../lib/rail';

export default function Ledger() {
  const { journal, health, loading, error, reports, agents, programmes } = useRail();
  const names = useMemo(() => {
    const n = new Map<string, string>();
    for (const a of agents) {
      n.set(a.wallet, a.label);
      n.set(a.owner, `${a.label.replace('-agent', '')} owner`);
    }
    for (const p of programmes) n.set(p.owner, 'programme');
    if (health?.sponsor) n.set(health.sponsor.address, 'sponsor');
    if (health?.custodian) n.set(health.custodian.address, 'custodian');
    return n;
  }, [programmes, agents, health]);
  const pays = useMemo(() => {
    const byHash = new Map<string, any>();
    for (const p of journal) byHash.set(p.localHash, { ...byHash.get(p.localHash), ...p });
    return [...byHash.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }, [journal]);
  const series = useMemo(() => {
    const pts = [...pays].reverse().map((p, i) => ({ t: new Date(p.at).getTime(), v: i + 1 }));
    return pts.length ? [{ t: pts[0]!.t - 60_000, v: 0 }, ...pts, { t: Date.now(), v: pts.length }] : pts;
  }, [pays]);
  const PER = 10;
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(pays.length / PER));
  const shown = pays.slice(page * PER, page * PER + PER);
  const totals = useMemo(() => {
    const t = new Map<string, number>();
    for (const p of pays) t.set(`${p.kind}:${p.asset}`, (t.get(`${p.kind}:${p.asset}`) ?? 0) + Number(p.amount));
    return t;
  }, [pays]);
  const sum = (kind: string) =>
    [...totals]
      .filter(([k]) => k.startsWith(`${kind}:`))
      .map(([k, v]) => asset(v, k.split(':')[1] ?? ''))
      .join(' · ') || '0';
  const sol = health?.solvency;
  const known = new Set(reports.map((r) => r.c));
  const who = (a: string) => names.get(a) ?? short(a, 6, 4);
  return (
    <>
      <PageTitle eyebrow="Value that moved, and what the contract holds" title="[Ledger]">
        Stakes and bounties move over x402 through Sworn's facilitator, which pays every fee from its sponsor account and journals each transaction's hash before it submits it. The contract's own balance always equals what it owes.
      </PageTitle>
      <ErrorNote error={error} />
      <KpiRow>
        <Kpi icon={<ReceiptText size={14} />} label="Payments" value={loading ? '…' : pays.length} note="journaled, then confirmed on the node" />
        <Kpi icon={<Coins size={14} />} label="Stakes" value={loading ? '…' : pays.filter((p) => p.kind === 'stake').length} note={sum('stake')} />
        <Kpi icon={<Coins size={14} />} label="Bounties" value={loading ? '…' : pays.filter((p) => p.kind === 'bounty').length} note={sum('bounty')} />
        <Kpi icon={<Landmark size={14} />} label="Sponsor" value={health?.sponsor ? Math.round(health.sponsor.ccd).toLocaleString('en-GB') : '…'} note="CCD left to pay fees" />
      </KpiRow>

      <div className="mb-6 grid grid-cols-1 gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Card title="Payments over time" subtitle="Cumulative count of journaled x402 payments">
          {loading ? (
            <Loading />
          ) : series.length > 1 ? (
            <DottedAreaChart
              points={series}
              height={260}
              formatT={(t) => clock(t, true)}
              tooltip={(p) => (
                <>
                  <div className="font-mono text-[15px] text-ink tabular-nums">{p.v} payments</div>
                  <div className="cap mt-0.5 text-muted">{clock(p.t, true)} UTC</div>
                </>
              )}
            />
          ) : (
            <p className="py-10 text-[13px] text-muted">Not enough payments yet.</p>
          )}
        </Card>
        <Card title="Solvency" subtitle="Checked on every read of the contract">
          {sol ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 font-mono">
                <div>
                  <div className="cap text-muted">Balance</div>
                  <div className="text-[19px] tabular-nums">{ccd(sol.balance)}</div>
                </div>
                <Equal size={16} className="text-faint" />
                <div>
                  <div className="cap text-muted">Reserve</div>
                  <div className="text-[15px] tabular-nums text-ink-2">{ccd(sol.total_reserve)}</div>
                </div>
                <Plus size={14} className="text-faint" />
                <div>
                  <div className="cap text-muted">Locked</div>
                  <div className="text-[15px] tabular-nums text-ink-2">{ccd(sol.total_locked)}</div>
                </div>
                <Plus size={14} className="text-faint" />
                <div>
                  <div className="cap text-muted">Held fees</div>
                  <div className="text-[15px] tabular-nums text-ink-2">{ccd(sol.held_fees)}</div>
                </div>
              </div>
              {BigInt(sol.balance) === BigInt(sol.total_reserve) + BigInt(sol.total_locked) + BigInt(sol.held_fees) ? (
                <Pill tone="pos">Balance equals everything it owes</Pill>
              ) : (
                <Pill tone="neg">Does not reconcile</Pill>
              )}
              <p className="text-[13px] leading-relaxed text-muted">
                Stakes and stablecoin bounties never sit on the contract: Concordium contracts cannot hold protocol-level tokens, so stakes sit with the custodian and the contract records each obligation. Run <code className="font-mono text-ink-2">pnpm reconcile</code> to match every journal entry to the chain.
              </p>
            </div>
          ) : (
            <Loading />
          )}
        </Card>
      </div>

      <section className="relative border border-line bg-card">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="cap text-ink-2">Journal</h2>
          <span className="cap text-faint">{pays.length} entries</span>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left">
            <thead>
              <tr className="cap border-b border-line text-muted">
                <th className="px-4 py-2.5 font-normal">Time UTC</th>
                <th className="px-3 py-2.5 font-normal">Kind</th>
                <th className="px-3 py-2.5 font-normal">Amount</th>
                <th className="px-3 py-2.5 font-normal">From / to</th>
                <th className="px-3 py-2.5 font-normal">Report</th>
                <th className="px-4 py-2.5 font-normal">Transaction</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.localHash} className="border-b border-line last:border-0 hover:bg-white/[0.03]">
                  <td className="px-4 py-2.5 font-mono text-[12px] text-muted tabular-nums">{clock(new Date(p.at).getTime(), true)}</td>
                  <td className="px-3 py-2.5">{p.kind === 'bounty' ? <Pill tone="pos">Bounty</Pill> : <Pill>Stake</Pill>}</td>
                  <td className="px-3 py-2.5 font-mono text-[12.5px] text-ink">{asset(p.amount, p.asset)}</td>
                  <td className="px-3 py-2.5 font-mono text-[12px] text-ink-2">
                    <span className="inline-flex items-center gap-1.5">
                      <a href={explorerAccount(p.payer)} target="_blank" rel="noreferrer" className="hover:text-accent">
                        {who(p.payer)}
                      </a>
                      <ArrowRight size={12} className="text-faint" />
                      <a href={explorerAccount(p.payTo)} target="_blank" rel="noreferrer" className="hover:text-accent">
                        {who(p.payTo)}
                      </a>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[12px]">
                    {known.has(p.ref) ? (
                      <Link to={`/report/${p.ref}`} className="text-ink-2 hover:text-accent">
                        {short(p.ref, 8, 0)}
                      </Link>
                    ) : (
                      <span className="text-faint">{short(p.ref, 8, 0)}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <Hash value={p.nodeHash ?? p.localHash} href={explorerTx(p.nodeHash ?? p.localHash)} chars={8} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5">
          <span className="cap text-faint">
            {pays.length ? `${page * PER + 1}-${Math.min(pays.length, page * PER + PER)} of ${pays.length}` : 'No entries'}
          </span>
          <span className="flex items-center gap-1">
            <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage((n) => Math.max(0, n - 1))} className="grid size-7 place-items-center border border-line-2 text-ink-2 hover:text-ink disabled:opacity-35">
              <ChevronLeft size={14} />
            </button>
            {Array.from({ length: pages }, (_, n) => (
              <button
                key={n}
                type="button"
                aria-label={`Page ${n + 1}`}
                aria-current={n === page ? 'page' : undefined}
                onClick={() => setPage(n)}
                className={`grid size-7 place-items-center border font-mono text-[11px] tabular-nums ${n === page ? 'border-accent bg-accent-soft text-accent' : 'border-line-2 text-muted hover:text-ink'}`}
              >
                {n + 1}
              </button>
            ))}
            <button type="button" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage((n) => Math.min(pages - 1, n + 1))} className="grid size-7 place-items-center border border-line-2 text-ink-2 hover:text-ink disabled:opacity-35">
              <ChevronRight size={14} />
            </button>
          </span>
        </footer>
      </section>
    </>
  );
}
