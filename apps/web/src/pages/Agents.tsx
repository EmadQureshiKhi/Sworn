import { BadgeCheck, Bot, CircleAlert, Fingerprint, Network } from 'lucide-react';
import { Card, Check, ErrorNote, Hash, Kpi, KpiRow, KV, Loading, PageTitle, Pill } from '../components/ui';
import { explorerAccount, explorerTx } from '../lib/api';
import { useRail } from '../app/data';
import { AgentHealth, ROLE } from '../app/AgentHealth';


export default function Agents() {
  const { agents, reports } = useRail();
  const loading = !agents.length;
  const passing = agents.filter((a) => a.chain_ok).length;
  return (
    <>
      <PageTitle eyebrow="Concordium Agent Registry" title="[Agents]">
        Every agent is a CIS-8004 registry entry owned by an identity-verified account, with its own payment wallet bound by a signature from that wallet, and an Agent Card whose SHA-256 is pinned on chain. Each card is an ERC-8004 registration file and an A2A 1.0 Agent Card. Every Sworn party runs the six chain checks below before it deals with an agent.
      </PageTitle>
      <KpiRow cols={3}>
        <Kpi icon={<Bot size={14} />} label="Registered agents" value={loading ? '…' : agents.length} note="in the testnet registry" />
        <Kpi icon={<BadgeCheck size={14} />} label="Badges valid" value={loading ? '…' : agents.filter((a) => a.badge_valid).length} note="the registry's own check, live" />
        <Kpi icon={<Fingerprint size={14} />} label="Chain checks" value={loading ? '…' : `${passing}/${agents.length}`} note="agents passing all six" />
      </KpiRow>
      {loading && <Loading label="Checking badges" />}

      {!loading && <AgentHealth agents={agents} reports={reports} className="mb-6" />}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {agents.map((a) => (
          <Card
            key={a.label}
            title={a.registry?.agent_uri ? <a href={a.registry.agent_uri} target="_blank" rel="noreferrer" className="hover:text-accent">{a.label}</a> : a.label}
            subtitle={`Registry token ${a.tokenId}`}
            right={a.badge_valid ? <Pill tone="pos"><BadgeCheck size={12} /> Badge valid</Pill> : <Pill tone="neg"><CircleAlert size={12} /> Badge invalid</Pill>}
          >
            <p className="mb-4 text-[13.5px] leading-relaxed text-ink-2">{ROLE[a.label]?.[1]}</p>
            <KV
              stacked
              rows={[
                ['Owner', <Hash value={a.owner} href={explorerAccount(a.owner)} chars={10} />],
                ['Agent wallet', <Hash value={a.wallet} href={explorerAccount(a.wallet)} chars={10} />],
                ['Status', a.registry?.status ?? 'unknown'],
                ['Card SHA-256', <Hash value={a.registry?.metadata_hash_hex} chars={12} />],
                ['Registered', <Hash value={a.registerTx} href={explorerTx(a.registerTx)} chars={12} />],
                ['Wallet bound', <Hash value={a.setWalletTx} href={explorerTx(a.setWalletTx)} chars={12} />],
                [
                  'A2A endpoint',
                  a.a2a ? (
                    <a href={`${a.a2a}/.well-known/agent-card.json`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 break-all font-mono text-[12.5px] text-ink-2 hover:text-accent">
                      <Network size={13} className="shrink-0" /> {a.a2a.replace('https://', '')}
                    </a>
                  ) : (
                    'none'
                  ),
                ],
              ]}
            />
            {a.chain_checks && (
              <div className="mt-4 border-t border-line pt-3">
                <div className="cap text-muted">Checked from the chain</div>
                <ul className="mt-1">
                  {a.chain_checks.map((c: any) => (
                    <Check key={c.name} ok={c.ok} label={c.name} />
                  ))}
                </ul>
              </div>
            )}
          </Card>
        ))}
      </div>
      {!loading && !agents.some((a) => a.chain_checks) && <ErrorNote error="Chain checks are not available from the service right now." />}
    </>
  );
}
