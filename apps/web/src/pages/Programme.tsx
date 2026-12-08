import { Link, useParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { Card, ErrorNote, Hash, KV, Loading, PageTitle, Pill, StatusPill, VerdictPill } from '../components/ui';
import { asset, ccd, explorerAccount, opt, tag, when } from '../lib/api';
import { useApi } from '../lib/useApi';
import { outcomeLine } from '../lib/rail';

const duration = (d: string) =>
  String(d)
    .split(' ')
    .filter((x) => !/^0[a-z]+$/.test(x))
    .join(' ') || '0';

export default function Programme() {
  const { id } = useParams();
  const p = useApi<any>(`/programmes/${id}`, 30_000);
  const reports = useApi<any[]>(`/reports?programme=${id}&onchain=1`, 15_000);
  if (p.loading) return <Loading />;
  if (p.error && !p.data) return <ErrorNote error={p.error} />;
  const t = p.data.terms;
  const o = p.data.onchain;
  return (
    <>
      <PageTitle eyebrow={`Programme ${id}`} title={t.programme.name}>
        {t.programme.description}
      </PageTitle>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Pill tone="pos">
          <ShieldCheck size={13} /> Terms match the hash anchored on chain
        </Pill>
        <Pill>defaults {o.defaults}</Pill>
        <Pill>missed triage {o.missed_triage}</Pill>
        <a className="text-[13px] text-muted underline decoration-line-2 underline-offset-2 hover:text-ink" href={o.terms_uri} target="_blank" rel="noreferrer">
          terms.json
        </a>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Money on the line" subtitle="CCD held by the contract; the stake and bounties are in the programme's asset">
          <KV
            rows={[
              ['Stake per report', asset(o.stake, o.asset, t.stake.decimals)],
              ['Bond per verdict', ccd(o.bond)],
              ['Appeal fee', ccd(o.appeal_fee)],
              ['Free reserve', ccd(o.reserve)],
              ['Locked behind verdicts', ccd(o.locked)],
              [
                'Rewards',
                <ul className="space-y-0.5">
                  {t.rewards.map((r: any) => (
                    <li key={r.severity}>
                      <span className="font-medium capitalize">{r.label}</span> · {asset(r.bounty, t.stake.asset, t.stake.decimals)} bounty · {ccd(r.collateral_micro_ccd)} collateral
                    </li>
                  ))}
                </ul>,
              ],
              ['Windows', `triage ${duration(o.windows.triage)} · appeal ${duration(o.windows.appeal)} · arbiter ${duration(o.windows.resolution)} · payout ${duration(o.windows.payout)}`],
            ]}
          />
        </Card>

        <Card title="Who answers for what">
          <KV
            rows={[
              ['Programme owner', <Hash value={o.owner} href={explorerAccount(o.owner)} />],
              ['Triage agent', <>token {o.triage_agent} · <Hash value={t.triage_agent.wallet} href={explorerAccount(t.triage_agent.wallet)} /></>],
              ['Arbiter', <Hash value={o.arbiter} href={explorerAccount(o.arbiter)} />],
              ['Owner identity', <span className="text-ink-2">{t.programme.identity}</span>],
              ['Arbiter policy', <span className="text-ink-2">{t.arbiter.policy}</span>],
            ]}
          />
        </Card>

        <Card title="Scope and oracle">
          <KV
            rows={[
              ['Target', <>{t.scope.target.name} at <Hash value={t.scope.vulnerable_commit} chars={10} /></>],
              ['Source', <a className="break-all underline decoration-line-2 underline-offset-2" href={t.scope.target.source}>{t.scope.target.source}</a>],
              ['Fixed commit', <>anchored as <Hash value={t.scope.fixed_commit_commitment} /></>],
              [
                'Invariants',
                <ul className="space-y-1">
                  {t.oracle.invariants.map((i: any) => (
                    <li key={i.id}>
                      <code className="font-mono text-[12.5px]">{i.id}</code> <span className="text-ink-2">{i.meaning}</span>
                    </li>
                  ))}
                </ul>,
              ],
              ['Valid when', t.oracle.valid_when],
            ]}
          />
        </Card>

        <Card title="Known issues" subtitle="Committed before any report, revealed only to support a duplicate verdict">
          <KV
            rows={[
              ['Issues', t.known_issues.count],
              ...o.known_roots.map((k: any, i: number) => [`Root ${i}`, <><Hash value={k.root} /> <span className="text-muted">anchored {when(k.anchored_at)}</span></>] as [string, any]),
              ['Leaf', <span className="text-ink-2">{t.known_issues.leaf}</span>],
            ]}
          />
        </Card>

        <Card title="Triage policy" className="lg:col-span-2">
          <ul className="list-disc space-y-1.5 pl-5 text-[13.5px] leading-relaxed text-ink-2">
            {t.triage_policy.map((x: string) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Card>

        <Card title="Eligibility for payouts">
          <p className="text-[13.5px] leading-relaxed text-ink-2">{t.eligibility.statement}</p>
          <p className="mt-2 text-[13px] text-muted">
            Age {t.eligibility.minimum_age}+; excluded nationality and residence: {t.eligibility.excluded_nationality.join(', ')}.
          </p>
        </Card>

        <Card title="Safe harbour for agents" subtitle="Draft, needs counsel">
          <p className="text-[13.5px] leading-relaxed text-ink-2">{t.safe_harbour}</p>
        </Card>
      </div>

      <Card title="Reports" className="mt-6">
        {reports.loading && <Loading />}
        {!reports.loading && !reports.data?.length && <p className="text-[14px] text-muted">No reports yet.</p>}
        <ul className="divide-y divide-line">
          {(reports.data ?? []).map((r) => (
            <li key={r.commitment} className="py-3 first:pt-0 last:pb-0">
              <Link to={`/report/${r.commitment}`} className="block">
                <div className="flex flex-wrap items-center gap-2">
                  <Hash value={r.commitment} chars={12} />
                  <StatusPill status={r.onchain?.status} />
                  {opt(r.onchain?.verdict) && <VerdictPill verdict={opt<any>(opt<any>(r.onchain?.outcome)?.verdict) ?? opt<any>(r.onchain.verdict).verdict} />}
                  {tag(opt<any>(r.onchain?.outcome)?.reason) === 'AppealOverturned' && <Pill tone="seal">Overturned</Pill>}
                </div>
                <div className="mt-1 text-[13px] text-muted">
                  agent {r.agent_token} · committed {when(r.onchain?.committed_at)}
                  {outcomeLine(r.onchain, o) && <> · {outcomeLine(r.onchain, o)}</>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
