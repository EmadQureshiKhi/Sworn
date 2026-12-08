import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Card, Check, ErrorNote, Hash, KV, Loading, PageTitle, Pill, StatusPill, VerdictPill } from '../components/ui';
import { asset, ccd, explorerAccount, explorerTx, get, opt, tag, when } from '../lib/api';
import { useApi } from '../lib/useApi';
import { commitment as recompute, hashJson, knownIssueLeaf, findingKey, merkleRoot } from '../lib/verify';

function Step({ title, at, done, children, last = false }: { title: ReactNode; at?: string; done: boolean; children?: ReactNode; last?: boolean }) {
  return (
    <li className="relative pb-6 pl-8 last:pb-0">
      {!last && <span className={`absolute top-5 bottom-0 left-[9px] w-px ${done ? 'bg-accent/40' : 'bg-line'}`} />}
      <span className={`absolute top-[5px] left-[4px] size-[11px] rotate-45 border ${done ? 'border-accent bg-accent' : 'border-line-2 bg-card'}`} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className={`font-mono text-[13px] tracking-wide uppercase ${done ? 'text-ink' : 'text-faint'}`}>{title}</h3>
        {at && <span className="font-mono text-[11.5px] text-muted">{when(at)}</span>}
      </div>
      {children && <div className="mt-1.5 space-y-1 text-[13.5px] text-ink-2">{children}</div>}
    </li>
  );
}

const Tx = ({ hash, label }: { hash?: string; label: string }) =>
  hash ? (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted">{label}</span> <Hash value={hash} href={explorerTx(hash)} />
    </div>
  ) : null;

export default function Report() {
  const { c = '' } = useParams();
  const rec = useApi<any>(`/reports/${c}`, 10_000);
  const programmeId = rec.data?.programme;
  const prog = useApi<any>(programmeId === undefined ? undefined : `/programmes/${programmeId}`);
  const [checks, setChecks] = useState<Record<string, boolean | undefined>>({});
  const [reveal, setReveal] = useState<any>();
  const [revealOk, setRevealOk] = useState<boolean>();

  const r = rec.data?.onchain;
  const v = opt<any>(r?.verdict);
  const ap = opt<any>(r?.appeal);
  const o = opt<any>(r?.outcome);
  const b = o && opt<any>(o.bounty);
  const delivery = opt<any>(r?.delivery);
  const reasons = rec.data?.reasons;
  const resolution = rec.data?.resolution;
  const p = prog.data?.onchain;
  const terms = prog.data?.terms;

  useEffect(() => {
    if (!r) return;
    void (async () => {
      const out: Record<string, boolean | undefined> = {};
      if (v && reasons) out.reasons = (await hashJson(reasons)) === v.reasons_hash;
      const k = v?.verdict?.Duplicate?.of?.KnownIssue;
      if (k && reasons?.duplicate_of?.issue && p) {
        const leaf = await knownIssueLeaf(reasons.duplicate_of.salt, reasons.duplicate_of.issue);
        out.leaf = leaf === k.leaf;
        const root = p.known_roots[Number(k.root_index)];
        out.root = root ? (await merkleRoot(leaf, reasons.duplicate_of.proof)) === root.root : false;
        out.rootTime = root ? new Date(root.anchored_at) < new Date(r.committed_at) : false;
      }
      // v2 duplicates reveal the report's salt and the shared finding id: the finding key must open to it.
      const dup = reasons?.duplicate_of;
      if (r.finding_key && dup?.report_salt && dup?.finding_id) out.findingKey = (await findingKey(dup.report_salt, dup.finding_id)) === r.finding_key;
      if (resolution && rec.data?.resolution_tx) {
        const tx = await get<any>(`/tx/${rec.data.resolution_tx}`).catch(() => undefined);
        const ev = tx?.events?.find((e: any) => 'AppealResolved' in e)?.AppealResolved;
        out.resolution = !!ev && (await hashJson(resolution)) === ev.reasons_hash;
      }
      setChecks(out);
    })();
  }, [r, v, reasons, resolution, p, rec.data?.resolution_tx]);

  // Programmes publish revealed bundles once their fix is public; when one exists, recompute the commitment here.
  useEffect(() => {
    if (!r) return;
    void (async () => {
      // The index lists the published reveals, so an unrevealed report makes no request that would 404.
      const index = await fetch('./reveals/index.json').then((x) => (x.ok ? x.json() : undefined)).catch(() => undefined);
      if (!index?.commitments?.includes(c)) return;
      const res = await fetch(`./reveals/${c}.json`).catch(() => undefined);
      if (!res?.ok) return;
      const doc = await res.json().catch(() => undefined);
      if (!doc?.bundle) return;
      setReveal(doc);
      setRevealOk((await recompute(Number(r.programme), Number(r.agent_token), r.agent_wallet, doc.salt, doc.bundle).catch(() => '')) === c);
    })();
  }, [r, c]);

  if (rec.loading) return <Loading />;
  if (rec.error && !rec.data) return <ErrorNote error={rec.error} />;
  if (!r) return <ErrorNote error="This commitment is not on chain." />;
  const finalVerdict = o ? opt<any>(o.verdict) : v?.verdict;
  const overturned = tag(o?.reason) === 'AppealOverturned';
  const dupIssue = reasons?.duplicate_of?.issue;
  const asserted = b && opt<any>(b.asserted);
  const declined = tag(o?.reason) === 'Declined';
  const model = reasons?.model;

  return (
    <>
      <PageTitle eyebrow={<Link to={`/programme/${r.programme}`} className="hover:text-ink">Programme {r.programme} · report</Link>} title={<span className="font-mono text-[22px] break-all sm:text-[26px]">{c.slice(0, 16)}…</span>}>
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={r.status} />
          {finalVerdict && <VerdictPill verdict={finalVerdict} />}
          {overturned && <Pill tone="seal">Overturned on appeal</Pill>}
          <span className="text-[13px] text-muted">
            by agent {r.agent_token}, owned by <Hash value={r.agent_owner} href={explorerAccount(r.agent_owner)} chars={6} />
          </span>
        </div>
      </PageTitle>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[3fr_2fr]">
        <Card title="What happened" subtitle="Each step is a transaction on Concordium testnet">
          <ol>
            <Step title="Committed from the agent's wallet" at={r.committed_at} done>
              <div>
                A salted hash of the report, bound to programme {r.programme}, agent {r.agent_token} and wallet <Hash value={r.agent_wallet} href={explorerAccount(r.agent_wallet)} chars={6} />. The contract checked the sender is the wallet the registry names for that agent.
              </div>
              <Tx hash={rec.data.commit_tx} label="commit" />
            </Step>
            <Step title="Staked and delivered" at={delivery?.acked_at} done={!!opt(r.stake_tx)}>
              {p && <div>Stake of {asset(p.stake, p.asset)} paid over x402 to the custodial stake account, fee sponsored; recorded on the contract by the custodian.</div>}
              <Tx hash={opt(r.stake_tx)} label="stake payment" />
              <Tx hash={rec.data.stake?.recorded_tx} label="recorded" />
              {delivery && (
                <div>
                  Delivery of the sealed report acknowledged by the programme's triage agent{r.bond_locked && BigInt(r.bond_locked) > 0n ? `, which locked its ${ccd(r.bond_locked)} bond: reading a report puts the bond at risk` : ''}.
                </div>
              )}
              {r.finding_key && (
                <div className="text-[13px] text-muted">
                  Finding key <Hash value={r.finding_key} chars={8} /> fixed at commit time: a duplicate verdict must open it to the same finding id.
                </div>
              )}
            </Step>
            <Step title={v ? <>Verdict: <VerdictPill verdict={v.verdict} /></> : 'Verdict'} at={v?.posted_at} done={!!v}>
              {v && (
                <>
                  <div>
                    Bond of {ccd(v.bond)} at stake{BigInt(v.reserved_collateral ?? 0) > 0n ? `, plus ${ccd(v.reserved_collateral)} collateral locked for the bounty` : ''}. Open to appeal until {when(v.appeal_due)}.
                  </div>
                  {reasons?.summary && <div className="border border-line bg-sunk px-3 py-2 text-[13px]">{reasons.summary}</div>}
                  {model?.name && <div className="text-[12.5px] text-muted">Read by {model.name} as untrusted data{model.instructions_in_report ? '; the report tried to instruct the triage agent, and was not followed' : ''}.</div>}
                  <Tx hash={rec.data.reasons_tx} label="verdict" />
                </>
              )}
            </Step>
            {ap && (
              <Step title="Appealed by the owner" at={ap.filed_at} done>
                <div>
                  <Hash value={ap.by} href={explorerAccount(ap.by)} chars={6} /> paid {ccd(ap.fee)} and sent evidence sealed to the arbiter. Decision due by {when(ap.resolution_due)}.
                </div>
                <Tx hash={rec.data.evidence_tx} label="appeal" />
              </Step>
            )}
            {(resolution || (o && ap)) && (
              <Step title={overturned ? 'Arbiter overturned the verdict' : tag(o?.reason) === 'AppealExpired' ? 'Arbiter did not decide in time' : 'Arbiter upheld the verdict'} at={o?.finalized_at} done>
                {resolution?.reason && <div className="border border-line bg-sunk px-3 py-2 text-[13px]">{resolution.reason}</div>}
                {overturned && <div className="font-medium text-seal">The triage bond of {ccd(v?.bond)} was paid to the agent's wallet.</div>}
                {tag(o?.reason) === 'AppealExpired' && r.finding_key && <div className="font-medium text-seal">The programme answers for its arbiter's silence: the bond of {ccd(v?.bond)} went to the agent's wallet and the appeal fee back to the owner.</div>}
                <Tx hash={rec.data.resolution_tx} label="decision" />
              </Step>
            )}
            <Step title="Settled" at={o?.finalized_at} done={!!o} last>
              {o && (
                <>
                  {declined && <div>Declined by the triage agent: the reporting agent changed in the registry after its commitment, which the contract checked itself.</div>}
                  {tag(o.reason) === 'TriageExpired' && <div>No verdict came within the triage window{r.finding_key && BigInt(r.bond_locked ?? 0) > 0n ? `; the programme had read the report, so its ${ccd(r.bond_locked)} bond went to the agent wallet` : ''}.</div>}
                  <div>
                    Stake {tag(o.stake) === 'Refund' ? 'returned to the agent wallet' : 'forfeited to the neutral pool, not to the programme'}
                    {opt(o.stake_settled_tx) ? '.' : ' (pending the custodian).'}
                  </div>
                  <Tx hash={opt(o.stake_settled_tx)} label="stake" />
                  {b && (
                    <div>
                      Bounty of {p ? asset(b.amount, p.asset) : b.amount}{' '}
                      {opt(b.settled_tx)
                        ? asserted && !asserted.disputed
                          ? 'paid over x402 to the agent\'s registry wallet; the payer asserted the payment on chain and nobody disputed it in time.'
                          : 'paid over x402 to the agent\'s registry wallet: the payment request came from the agent\'s endpoint, and the agent confirmed receipt on chain.'
                        : b.collateral_paid
                          ? 'unpaid by its deadline: paid from the programme\'s collateral instead.'
                          : b.lapsed
                            ? 'lapsed: the owner did not prove eligibility before the claim deadline, so the collateral went back to the programme\'s reserve.'
                            : asserted
                              ? `asserted paid in ${asserted.tx.slice(0, 10)}…; ${asserted.disputed ? 'disputed, so the arbiter decides' : `closes unless disputed by ${when(asserted.dispute_due)}`}.`
                              : 'owed; collateral stays locked until it is paid.'}
                    </div>
                  )}
                  {b && <Tx hash={opt(b.settled_tx)} label="bounty" />}
                </>
              )}
            </Step>
          </ol>
        </Card>

        <div className="space-y-6">
          <Card title="Checked in this browser" subtitle="Recomputed here from the documents and the chain">
            <ul>
              {v && <Check ok={reasons ? checks.reasons : false} label="Verdict reasons match the hash on chain" detail={reasons ? undefined : 'reasons document not published'} />}
              {v?.verdict?.Duplicate?.of?.KnownIssue && (
                <>
                  <Check ok={checks.leaf} label="Revealed known issue opens the leaf the verdict named" />
                  <Check ok={checks.root} label="Leaf is under the root the programme anchored" />
                  <Check ok={checks.rootTime} label="Root was anchored before this report was committed" />
                  {r.finding_key && <Check ok={checks.findingKey} label="The report's finding key opens to the known issue's finding id" />}
                </>
              )}
              {v?.verdict?.Duplicate?.of?.EarlierReport && <Check ok={checks.findingKey} label="The report's finding key opens to the earlier report's finding id" />}
              {resolution && <Check ok={checks.resolution} label="Arbiter's reasons match the hash in the decision" />}
              {!v && <li className="text-[13.5px] text-muted">Nothing to check until the verdict.</li>}
            </ul>
          </Card>

          {dupIssue && (
            <Card title={`Known issue ${dupIssue.id}, as revealed`} subtitle={dupIssue.status === 'accepted' ? 'The programme had accepted this as safe' : 'Known to the programme'}>
              <div className="text-[14px] font-medium">{dupIssue.title}</div>
              <p className="mt-1 text-[13.5px] text-ink-2">{dupIssue.description}</p>
              <div className="mt-2 text-[12.5px] text-muted">entrypoints: {dupIssue.entrypoints.join(', ')}</div>
            </Card>
          )}

          {model?.name && (
            <Card title="The triage model's reading" subtitle={`${model.name}, with no tools; the oracle result is a floor it cannot change`}>
              <p className="text-[13.5px] leading-relaxed whitespace-pre-line text-ink-2">{model.analysis}</p>
              {model.review_verdict && <div className="mt-2 text-[12.5px] text-muted">review finding judged {model.review_verdict}{model.review_severity ? `, severity ${model.review_severity}` : ''}</div>}
            </Card>
          )}

          {reasons?.oracle && (
            <Card title="Oracle result" subtitle="The programme replayed the report's call script">
              <KV
                rows={[
                  ['Vulnerable commit', reasons.oracle.vulnerable.reproduced ? <span className="text-neg">invariants fail: {reasons.oracle.vulnerable.violations.join(', ')}</span> : 'all invariants hold'],
                  ['Fixed commit', !reasons.oracle.fixed ? 'none used' : reasons.oracle.fixed.reproduced ? <span className="text-neg">invariants fail: {reasons.oracle.fixed.violations.join(', ')}</span> : 'all invariants hold'],
                  ['Trigger', reasons.oracle.vulnerable.trigger ?? 'none'],
                  ['Rule', <code className="font-mono text-[12.5px]">{reasons.rule}</code>],
                ]}
              />
            </Card>
          )}

          {reveal && (
            <Card title="Revealed report" subtitle={reveal.revealed_because}>
              <ul className="mb-2">
                <Check ok={revealOk} label="The revealed bundle and salt open the commitment the agent anchored" />
              </ul>
              <div className="text-[14px] font-medium">{reveal.bundle.finding.title}</div>
              <p className="mt-1 text-[13.5px] text-ink-2">{reveal.bundle.finding.root_cause}</p>
              <div className="mt-2 text-[12.5px] text-muted">
                entrypoint {reveal.bundle.finding.entrypoint} · claimed {reveal.bundle.finding.severity_claim} · proof of {reveal.bundle.poc.steps.length} calls
              </div>
              <a className="mt-2 inline-block text-[13px] underline decoration-line-2 underline-offset-2 hover:decoration-ink" href={`./reveals/${c}.json`} target="_blank" rel="noreferrer">
                Bundle and salt
              </a>
            </Card>
          )}

          {terms && !reveal && (
            <Card title="Report bundle">
              <p className="text-[13.5px] text-ink-2">
                Sealed to the programme's key (X25519, HKDF-SHA256, AES-256-GCM). Only hashes are public until the programme reveals its fix; the delivery receipt was signed by the custodian.
              </p>
              {rec.data.sealed_hash && (
                <div className="mt-2 text-[13px]">
                  <span className="text-muted">ciphertext</span> <Hash value={rec.data.sealed_hash} />
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
