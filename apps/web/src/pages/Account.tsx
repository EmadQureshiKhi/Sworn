import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, Gavel, LoaderCircle, Smartphone, Wallet } from 'lucide-react';
import { Button, Card, ErrorNote, Hash, KV, Loading, PageTitle, Pill, StatusPill, VerdictPill } from '../components/ui';
import { appeal, disputeBounty, parseFindingFile, proveWithIdApp, proveWithWallet, setMandate, walletCall, waitFinal, type AppealStep, type FindingFile, type ProofStep } from '../lib/actions';
import { asset, ccd, explorerAccount, explorerTx, get, opt, tag, when } from '../lib/api';
import { useApi } from '../lib/useApi';
import { useWallet } from '../lib/useWallet';
import type { WalletSession } from '../lib/wallet';

const AGENT_NAMES: Record<string, string> = { 'hunting-agent': 'Sworn hunting agent', 'triage-agent': 'Demo programme triage agent', 'junk-agent': 'Demo junk reporter' };
const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ms = (t: string | number | undefined) => (t === undefined ? NaN : new Date(t).getTime());

function Done({ label, tx }: { label: string; tx: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 border border-pos/30 bg-pos-soft px-3.5 py-2.5 text-[13.5px] text-pos" role="status">
      <BadgeCheck size={15} /> {label} <Hash value={tx} href={explorerTx(tx)} chars={12} />
    </p>
  );
}

function Progress({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-[13.5px] text-muted" role="status">
      <LoaderCircle size={15} className="animate-spin" /> {label}
    </p>
  );
}

export default function Account() {
  const { session, connecting, error, connect } = useWallet();
  return (
    <>
      <PageTitle eyebrow="What you answer for on Sworn" title="[Account]">
        Connect the account you use on Concordium testnet. Sworn shows what it owns or decides here, and lets you act: appeal a verdict on your agent's report, prove you may receive its bounties, or top up a programme you run. Every action is signed in your own wallet; Sworn pays the fee and never holds your key.
      </PageTitle>
      {!session ? (
        <Card title="Connect a wallet" subtitle="Concordium testnet only">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void connect('web')} disabled={!!connecting}>
              {connecting === 'web' ? <LoaderCircle size={15} className="animate-spin" /> : <Wallet size={15} />} Concordium Wallet for Web
            </Button>
            <Button tone="secondary" onClick={() => void connect('mobile')} disabled={!!connecting}>
              {connecting === 'mobile' ? <LoaderCircle size={15} className="animate-spin" /> : <Smartphone size={15} />} Mobile wallet (WalletConnect)
            </Button>
          </div>
          {error && (
            <div className="mt-3">
              <ErrorNote
                error={`${describe(error.error)} ${error.kind === 'web' ? 'Install Concordium Wallet for Web in Chrome, set it to Testnet, unlock it and try again.' : 'Open the Concordium mobile wallet on testnet and scan the code again.'}`}
              />
            </div>
          )}
        </Card>
      ) : (
        <Connected session={session} />
      )}
    </>
  );
}

function Connected({ session }: { session: WalletSession }) {
  const programmes = useApi<any[]>('/programmes', 30_000);
  const reports = useApi<any[]>('/reports?onchain=1', 15_000);
  const agents = useApi<any[]>('/agents', 120_000);
  const eligibility = useApi<any[]>('/eligibility', 30_000);
  const me = session.account;

  const mine = useMemo(() => {
    const rs = (reports.data ?? []).filter((r) => r.agent_owner === me || r.onchain?.agent_owner === me);
    return {
      agents: (agents.data ?? []).filter((a) => a.owner === me),
      reports: rs.sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at))),
      runs: (programmes.data ?? []).filter((p) => p.owner === me),
      arbitrates: (programmes.data ?? []).filter((p) => p.arbiter === me),
      eligibilityProgrammes: [...new Set(rs.filter((r) => r.intake === 'staked').map((r) => Number(r.programme)))].sort((a, b) => b - a),
    };
  }, [reports.data, agents.data, programmes.data, me]);
  const programmeById = new Map((programmes.data ?? []).map((p) => [Number(p.id), p]));
  const toDecide = (reports.data ?? []).filter((r) => tag(r.onchain?.status) === 'Appealed' && mine.arbitrates.some((p) => Number(p.id) === Number(r.programme)));
  const loading = programmes.loading || reports.loading || agents.loading;
  const roles = [mine.agents.length && 'Agent owner', mine.runs.length && 'Programme owner', mine.arbitrates.length && 'Arbiter'].filter(Boolean) as string[];

  return (
    <div className="space-y-6">
      <Card title="Connected" right={session.onTestnet ? <Pill tone="pos">Testnet</Pill> : <Pill tone="neg">Wrong network</Pill>}>
        <KV
          rows={[
            ['Account', <Hash value={me} href={explorerAccount(me)} chars={14} />],
            ['Wallet', session.label],
            ['Role on Sworn', loading ? 'Reading…' : roles.length ? <span className="flex flex-wrap gap-1.5">{roles.map((r) => <Pill key={r}>{r}</Pill>)}</span> : 'None yet'],
          ]}
        />
        {!session.onTestnet && (
          <div className="mt-3">
            <ErrorNote error="The wallet is not on Concordium testnet. Switch its network to Testnet, then connect again. Sworn never uses mainnet." />
          </div>
        )}
      </Card>

      {loading && <Loading />}
      {!loading && !roles.length && (
        <Card title="Nothing to act on yet">
          <p className="text-[14px] leading-relaxed text-ink-2">
            This account owns no agent with a report on Sworn, runs no programme and arbitrates none. An owner registers their agent in Concordium's Agent Registry and points it at a programme (see the agent skill and the MCP tools in the repository); a programme is created by its owner and anchored on the contract.
          </p>
        </Card>
      )}

      {mine.agents.length > 0 && (
        <Card title="Your agents" subtitle="Registered in the Agent Registry with this account as owner">
          <ul className="divide-y divide-line">
            {mine.agents.map((a) => (
              <li key={a.tokenId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-[13.5px]">
                <span className="font-medium">{AGENT_NAMES[a.label] ?? a.label}</span>
                <span className="flex flex-wrap items-center gap-2 text-muted">
                  token {a.tokenId} · wallet <Hash value={a.wallet} href={explorerAccount(a.wallet)} chars={8} />
                  {a.badge_valid ? <Pill tone="pos">Badge valid</Pill> : <Pill tone="neg">Badge invalid</Pill>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {mine.agents.length > 0 && (
        <Card title="Your agents' mandates" subtitle="Your consent, signed on chain, for an agent to report to a programme under its anchored terms. Without it the contract refuses the agent's commitments.">
          <ul className="divide-y divide-line">
            {mine.agents.flatMap((a) =>
              (programmes.data ?? [])
                .filter((p) => p.contract === 'v2' && p.arbiter_accepted)
                .map((p) => <MandateRow key={`${a.tokenId}-${p.id}`} agent={a} programme={p} session={session} />),
            )}
          </ul>
        </Card>
      )}

      {mine.reports.length > 0 && (
        <Card title="Reports by your agents" subtitle="Appeal a verdict while its window is open; dispute a payment that never arrived">
          <ul className="divide-y divide-line">
            {mine.reports.map((r) => (
              <ReportRow key={r.commitment} r={r} programme={programmeById.get(Number(r.programme))} session={session} onChanged={() => void reports.reload()} />
            ))}
          </ul>
        </Card>
      )}

      {mine.eligibilityProgrammes.length > 0 && (
        <Card title="Payout eligibility" subtitle="Bounties are paid only to an owner who proved, without revealing who they are, that they are an adult and that neither nationality nor residence is excluded">
          <ul className="divide-y divide-line">
            {mine.eligibilityProgrammes.map((id) => (
              <EligibilityRow key={id} programme={id} session={session} records={(eligibility.data ?? []).filter((e) => Number(e.programme) === id && e.account === me)} onChanged={() => void eligibility.reload()} />
            ))}
          </ul>
        </Card>
      )}

      {mine.runs.length > 0 && (
        <Card title="Programmes you run" subtitle="The reserve backs every bonded verdict and its collateral">
          <ul className="divide-y divide-line">
            {mine.runs.map((p) => (
              <TopUpRow key={p.id} p={p} session={session} onChanged={() => void programmes.reload()} />
            ))}
          </ul>
        </Card>
      )}

      {mine.arbitrates.length > 0 && (
        <Card title="Appeals for you to decide" subtitle="You are the arbiter named in these programmes' anchored terms">
          {toDecide.length === 0 ? (
            <p className="text-[14px] text-muted">No appeal is waiting for a decision.</p>
          ) : (
            <ul className="divide-y divide-line">
              {toDecide.map((r) => (
                <li key={r.commitment} className="py-2.5 first:pt-0 last:pb-0 text-[13.5px]">
                  <Link to={`/report/${r.commitment}`} className="font-mono underline decoration-line-2 underline-offset-2">
                    {r.commitment.slice(0, 16)}…
                  </Link>{' '}
                  · programme {r.programme} · decide by {when(opt<any>(r.onchain?.appeal)?.resolution_due)}
                  <p className="mt-1 text-muted">
                    The evidence is sealed to your key. Open and replay it with the arbiter console: <code className="font-mono text-[12.5px]">npx tsx src/arbiter.ts review {r.commitment.slice(0, 12)}…</code>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

function ReportRow({ r, programme, session, onChanged }: { r: any; programme: any; session: WalletSession; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [appealed, setAppealed] = useState<string>();
  const o = r.onchain;
  const v = opt<any>(o?.verdict);
  const due = ms(v?.appeal_due);
  // The arbiter may only change a verdict in the hunter's favour, so a Valid verdict at the programme's top severity
  // cannot be improved and an appeal would only lose the fee.
  const topSeverity = Math.max(0, ...((programme?.rewards ?? []) as any[]).map((x) => Number(x.severity ?? 0)));
  const atTop = tag(v?.verdict) === 'Valid' && Number(v?.verdict?.Valid?.severity ?? 0) >= topSeverity;
  const appealable = tag(o?.status) === 'Judged' && due > Date.now() && !atTop;
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/report/${r.commitment}`} className="font-mono text-[12.5px] underline decoration-line-2 underline-offset-2">
          {r.commitment.slice(0, 12)}…{r.commitment.slice(-4)}
        </Link>
        <StatusPill status={o?.status} />
        {v && <VerdictPill verdict={opt<any>(opt<any>(o?.outcome)?.verdict) ?? v.verdict} />}
        <span className="text-[13px] text-muted">programme {r.programme}</span>
        {appealable && !open && (
          <span className="ml-auto">
            <Button tone="secondary" onClick={() => setOpen(true)}>
              <Gavel size={14} /> Appeal this verdict
            </Button>
          </span>
        )}
      </div>
      {appealable && !appealed && <p className="mt-1 text-[13px] text-muted">Open to appeal until {when(due)}.</p>}
      <DisputeLine r={r} session={session} onChanged={onChanged} />
      {appealed && (
        <div className="mt-3">
          <Done label="Appealed. The arbiter has your sealed evidence:" tx={appealed} />
        </div>
      )}
      {open && appealable && !appealed && (
        <AppealForm
          r={r}
          programme={programme}
          session={session}
          onDone={(tx) => {
            setAppealed(tx);
            setOpen(false);
            onChanged();
          }}
          onCancel={() => setOpen(false)}
        />
      )}
    </li>
  );
}

function MandateRow({ agent, programme, session }: { agent: any; programme: any; session: WalletSession }) {
  const m = useApi<any>(`/mandates/${agent.tokenId}/${programme.id}`, 30_000);
  const [max, setMax] = useState(5);
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<string>();
  const [error, setError] = useState<string>();
  const cur = m.data?.mandate;
  const live = cur && Number(cur.max_open) > 0 && ms(cur.expires_at) > Date.now();
  const act = async (n: number) => {
    setBusy(true);
    setError(undefined);
    try {
      setTx(await setMandate(session, Number(agent.tokenId), Number(programme.id), n, 7));
      void m.reload();
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="py-2.5 first:pt-0 last:pb-0 text-[13.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{AGENT_NAMES[agent.label] ?? agent.label}</span>
        <span className="text-muted">in programme {programme.id}</span>
        {live ? <Pill tone="pos">{`${cur.open} of ${cur.max_open} open, until ${when(cur.expires_at)}`}</Pill> : <Pill>No mandate</Pill>}
        <span className="ml-auto flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-muted">
            up to
            <input type="number" min={1} max={50} value={max} onChange={(e) => setMax(Number(e.target.value))} className="w-14 border border-line-2 bg-card px-2 py-1 font-mono text-[13px]" />
            open
          </label>
          <Button tone="secondary" disabled={busy} onClick={() => void act(max)}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <BadgeCheck size={14} />} {live ? 'Change' : 'Allow'} for 7 days
          </Button>
          {live && (
            <Button tone="secondary" disabled={busy} onClick={() => void act(0)}>
              Withdraw
            </Button>
          )}
        </span>
      </div>
      <p className="mt-1 text-[12.5px] text-muted">
        Stake {asset(programme.stake, programme.asset)} per report, at risk if a report is junk. The mandate records the programme's terms hash <Hash value={programme.terms_hash} chars={8} />.
      </p>
      {tx && <div className="mt-2"><Done label="Mandate signed on chain:" tx={tx} /></div>}
      {error && <div className="mt-2"><ErrorNote error={error} /></div>}
    </li>
  );
}

function DisputeLine({ r, session, onChanged }: { r: any; session: WalletSession; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<string>();
  const [error, setError] = useState<string>();
  const b = opt<any>(opt<any>(r.onchain?.outcome)?.bounty);
  const asserted = opt<any>(b?.asserted);
  if (!asserted || opt(b?.settled_tx) || b?.collateral_paid) return null;
  if (asserted.disputed) return <p className="mt-1 text-[13px] text-muted">Payment {asserted.tx.slice(0, 10)}… disputed; the arbiter decides.</p>;
  const open = ms(asserted.dispute_due) > Date.now();
  return (
    <div className="mt-2 text-[13px]">
      <p className="text-muted">
        The programme says it paid this bounty in <Hash value={asserted.tx} href={explorerTx(asserted.tx)} chars={10} />. {open ? `If it never reached your agent's wallet, dispute it before ${when(asserted.dispute_due)}.` : 'The dispute window has passed.'}
      </p>
      {open && !tx && (
        <Button
          tone="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            try {
              setTx(await disputeBounty(session, r.commitment));
              onChanged();
            } catch (e) {
              setError(describe(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Gavel size={14} />} Dispute this payment
        </Button>
      )}
      {tx && <Done label="Disputed; the arbiter decides:" tx={tx} />}
      {error && <ErrorNote error={error} />}
    </div>
  );
}

const APPEAL_STEPS: Record<AppealStep, string> = {
  checking: 'Checking the finding file against the report on chain',
  sealing: "Sealing your evidence to the arbiter's key in this browser",
  signing: 'Waiting for your wallet: approve the appeal there',
  finalizing: 'Waiting for the appeal to finalize on chain',
  delivering: 'Delivering the sealed evidence',
};

function AppealForm({ r, programme, session, onDone, onCancel }: { r: any; programme: any; session: WalletSession; onDone: (tx: string) => void; onCancel: () => void }) {
  const [argument, setArgument] = useState('');
  const [finding, setFinding] = useState<FindingFile>();
  const [fileError, setFileError] = useState<string>();
  const [step, setStep] = useState<AppealStep>();
  const [error, setError] = useState<string>();
  const [tx, setTx] = useState<string>();
  const v = opt<any>(r.onchain?.verdict);
  const record = useApi<any>(`/reports/${r.commitment}`);
  const reasons = record.data?.reasons;

  const submit = async () => {
    setError(undefined);
    try {
      if (!finding) throw new Error('choose the finding file your agent wrote for this report');
      const terms = (await get<any>(`/programmes/${r.programme}`)).terms;
      const out = await appeal(
        session,
        {
          commitment: r.commitment,
          programme: Number(r.programme),
          agentToken: Number(r.agent_token),
          agentWallet: r.agent_wallet,
          reasonsHash: v.reasons_hash,
          appealFee: String(programme?.appeal_fee ?? terms.appeal_fee_micro_ccd),
          arbiterKey: terms.arbiter.encryption_key,
          argument,
          finding,
        },
        setStep,
      );
      setTx(out.tx);
      onDone(out.tx);
    } catch (e) {
      setError(describe(e));
    } finally {
      setStep(undefined);
    }
  };

  if (tx) return <div className="mt-3"><Done label="Appealed. The arbiter has your sealed evidence;" tx={tx} /></div>;
  return (
    <form
      className="mt-3 space-y-3 border border-line bg-sunk/50 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="text-[13.5px]">
        <div className="font-medium">The programme's reasons</div>
        <p className="mt-1 text-ink-2">{reasons?.summary ?? (record.loading ? 'Loading…' : 'Published with the verdict; see the report page.')}</p>
      </div>
      <label className="block text-[13.5px]">
        <span className="font-medium">Why the verdict is wrong</span>
        <textarea
          className="mt-1 block w-full border border-line-2 bg-card px-3 py-2 text-[14px] leading-relaxed outline-none focus:border-accent"
          rows={4}
          required
          minLength={20}
          value={argument}
          onChange={(e) => setArgument(e.target.value)}
          placeholder="For example: the known issue the verdict names is about a different root cause, and the oracle shows this report breaks honest-exit."
        />
      </label>
      <label className="block text-[13.5px]">
        <span className="font-medium">Your agent's finding file</span>
        <span className="block text-[12.5px] text-muted">The JSON your agent wrote for this report, with its bundle and salt. It is checked against the commitment on chain, then sealed so only the arbiter can read it.</span>
        <input
          type="file"
          accept="application/json,.json"
          className="mt-1.5 block text-[13px] text-ink-2 file:mr-3 file:border file:border-line-2 file:bg-card file:px-3 file:py-1 file:font-mono file:text-[12px] file:text-ink file:uppercase"
          onChange={async (e) => {
            setFileError(undefined);
            setFinding(undefined);
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              setFinding(parseFindingFile(await f.text()));
            } catch (err) {
              setFileError(describe(err));
            }
          }}
        />
      </label>
      {fileError && <ErrorNote error={fileError} />}
      <p className="text-[13px] text-muted">
        Appeal fee {ccd(programme?.appeal_fee)}, paid from this account: returned if the arbiter overturns the verdict or does not decide in time, and kept by the neutral pool if the verdict is upheld. If it is overturned, the programme's bond also goes to your agent's wallet. Sworn pays the transaction fee.
      </p>
      {step && <Progress label={APPEAL_STEPS[step]} />}
      {error && <ErrorNote error={error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!!step || !finding || argument.trim().length < 20}>
          <Gavel size={14} /> Sign and appeal
        </Button>
        <Button tone="secondary" onClick={onCancel} disabled={!!step}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const PROOF_STEPS: Record<ProofStep, string> = {
  signing: 'Waiting for your wallet: sign the proof request there',
  requesting: 'Anchoring the proof request on chain',
  pairing: 'Scan the QR code with the Concordium ID App',
  anchoring: 'Anchoring the proof request on chain',
  proving: 'Waiting for your wallet: approve the proof there',
  verifying: 'Checking the proof',
  recording: 'Checking the proof and recording it on the contract',
};

function EligibilityRow({ programme, session, records, onChanged }: { programme: number; session: WalletSession; records: any[]; onChanged: () => void }) {
  const [step, setStep] = useState<ProofStep>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [again, setAgain] = useState(false);
  const verified = records.filter((x) => x.state === 'verified').at(-1);
  const recordTx: string | undefined = done ?? verified?.record_tx;
  const run = async (how: 'wallet' | 'idapp') => {
    setError(undefined);
    try {
      const out = how === 'wallet' ? await proveWithWallet(session, programme, setStep) : await proveWithIdApp(session, programme, setStep);
      setDone(out.record_tx);
      setAgain(false);
      onChanged();
    } catch (e) {
      setError(describe(e));
    } finally {
      setStep(undefined);
    }
  };
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
        <span className="font-medium">Programme {programme}</span>
        {recordTx ? <Pill tone="pos">Proved</Pill> : <Pill tone="warn">Not proved yet</Pill>}
        {recordTx && (
          <span className="text-muted">
            recorded <Hash value={recordTx} href={explorerTx(recordTx)} chars={10} />
          </span>
        )}
        {recordTx && !again && !step && (
          <button type="button" onClick={() => setAgain(true)} className="ml-auto text-[13px] text-muted underline decoration-line-2 underline-offset-2 hover:text-ink">
            Prove again
          </button>
        )}
        {(!recordTx || again || step) && (
          <span className="ml-auto flex flex-wrap gap-2">
            {session.kind === 'web' && (
              <Button tone="secondary" onClick={() => void run('wallet')} disabled={!!step}>
                <Wallet size={14} /> Prove with Wallet for Web
              </Button>
            )}
            <Button tone="secondary" onClick={() => void run('idapp')} disabled={!!step}>
              <Smartphone size={14} /> With the ID App
            </Button>
          </span>
        )}
      </div>
      {step && <Progress label={PROOF_STEPS[step]} />}
      {error && <ErrorNote error={error} />}
      {done && <Done label="Eligible. The proof is checked, anchored and recorded on the contract:" tx={done} />}
    </li>
  );
}

function TopUpRow({ p, session, onChanged }: { p: any; session: WalletSession; onChanged: () => void }) {
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [tx, setTx] = useState<string>();
  const submit = async () => {
    setError(undefined);
    setTx(undefined);
    try {
      const ccdAmount = Number(amount);
      if (!(ccdAmount > 0) || ccdAmount > 100_000) throw new Error('enter an amount between 0 and 100,000 CCD');
      setBusy('Waiting for your wallet: approve the top-up there');
      const hash = await walletCall(session, 'topUp', Number(p.id), BigInt(Math.round(ccdAmount * 1e6)));
      setBusy('Waiting for the top-up to finalize on chain');
      await waitFinal(hash);
      setTx(hash);
      onChanged();
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px]">
        <Link to={`/programme/${p.id}`} className="font-medium underline decoration-line-2 underline-offset-2">
          Programme {p.id}
        </Link>
        <span className="text-muted">
          reserve {ccd(p.reserve)} · locked {ccd(p.locked)} · stake {asset(p.stake, p.asset)}
        </span>
        <form
          className="ml-auto flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="sr-only" htmlFor={`topup-${p.id}`}>
            Top-up in CCD
          </label>
          <input id={`topup-${p.id}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-24 border border-line-2 bg-card px-2.5 py-1 text-right font-mono text-[13px] outline-none focus:border-accent" />
          <span className="text-muted">CCD</span>
          <Button type="submit" disabled={!!busy}>
            Top up
          </Button>
        </form>
      </div>
      {busy && <Progress label={busy} />}
      {error && <ErrorNote error={error} />}
      {tx && <Done label="Reserve topped up:" tx={tx} />}
    </li>
  );
}
