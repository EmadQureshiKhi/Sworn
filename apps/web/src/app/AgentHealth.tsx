import { Link } from 'react-router-dom';
import { DotBar, Hash, Pill } from '../components/ui';
import { explorerAccount } from '../lib/api';
import type { RailReport } from '../lib/rail';

export const ROLE: Record<string, [string, string]> = {
  'hunting-agent': ['Hunting', 'Finds bugs in scope, proves them with the oracle, commits and stakes from its own wallet.'],
  'triage-agent': ['Triage', "The programme's agent. Replays proofs in the oracle and posts bonded verdicts."],
  'junk-agent': ['Junk reporter', 'A deliberately careless reporter, to show a junk report losing its stake.'],
};

/** The registered agents with their live badge and chain checks, as a table. */
export function AgentHealth({ agents, reports, className = '', link = false }: { agents: any[]; reports: RailReport[]; className?: string; link?: boolean }) {
  return (
          <section className={`relative border border-line bg-card ${className}`}>
            <header className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="cap text-ink-2">Agent health</h2>
              {link && (
                <Link to="/agents" className="cap text-muted hover:text-accent">
                  View all
                </Link>
              )}
            </header>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left">
                <thead>
                  <tr className="cap border-b border-line text-muted">
                    <th className="px-4 py-2.5 font-normal">Agent</th>
                    <th className="px-3 py-2.5 font-normal">Role</th>
                    <th className="px-3 py-2.5 font-normal">Status</th>
                    <th className="px-3 py-2.5 font-normal">Chain checks</th>
                    <th className="px-3 py-2.5 font-normal">Reports</th>
                    <th className="px-4 py-2.5 font-normal">Wallet</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map((a) => {
                    const ok = (a.chain_checks ?? []).filter((c: any) => c.ok).length;
                    const n = (a.chain_checks ?? []).length || 6;
                    return (
                      <tr key={a.label} className="border-b border-line last:border-0">
                        <td className="px-4 py-3">
                          <span className="flex items-center gap-3">
                            <span className="grid size-8 place-items-center border border-line-2 bg-sunk font-mono text-[11px] text-ink">{a.tokenId}</span>
                            <span className="font-mono text-[13px] text-ink">{a.label}</span>
                          </span>
                        </td>
                        <td className="px-3 py-3 text-[13px] text-ink-2">{ROLE[a.label]?.[0] ?? '-'}</td>
                        <td className="px-3 py-3">{a.badge_valid ? <Pill tone="pos">Active · badge</Pill> : <Pill tone="neg">Badge invalid</Pill>}</td>
                        <td className="px-3 py-3">
                          <span className="flex items-center gap-2">
                            <DotBar value={ok} max={n} cells={18} tone={ok === n ? 'pos' : 'accent'} label={`${ok} of ${n} chain checks pass`} />
                            <span className="font-mono text-[11px] text-muted">
                              {ok}/{n}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-3 font-mono text-[12.5px] text-ink-2">{reports.filter((r) => r.agent === a.tokenId).length || '-'}</td>
                        <td className="px-4 py-3">
                          <Hash value={a.wallet} href={explorerAccount(a.wallet)} chars={6} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
  );
}
