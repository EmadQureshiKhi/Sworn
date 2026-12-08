import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Card, Check, ErrorNote, Hash, KV, PageTitle } from '../components/ui';
import { explorerAccount, explorerTx, get, opt, when } from '../lib/api';
import { commitment } from '../lib/verify';

export default function Verify() {
  const [tx, setTx] = useState('');
  const [txOut, setTxOut] = useState<any>();
  const [txErr, setTxErr] = useState<string>();
  const [c, setC] = useState('');
  const [bundle, setBundle] = useState('');
  const [salt, setSalt] = useState('');
  const [cOut, setCOut] = useState<{ ok: boolean; recomputed: string; report: any }>();
  const [cErr, setCErr] = useState<string>();
  const field = 'w-full border border-line-2 bg-[#0b0b0b] px-3 py-2.5 font-mono text-[13px] text-ink outline-none placeholder:text-faint focus:border-accent';
  const [params] = useSearchParams();
  const decode = async (hash: string) => {
    setTxErr(undefined);
    setTxOut(undefined);
    try {
      setTxOut(await get(`/tx/${hash.trim()}`));
    } catch (x) {
      setTxErr((x as Error).message);
    }
  };
  useEffect(() => {
    const t = params.get('tx');
    if (t && /^[0-9a-fA-F]{64}$/.test(t)) {
      setTx(t);
      void decode(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  return (
    <>
      <PageTitle eyebrow="Check it yourself" title="[Verify]">
        Decode any Sworn transaction, or recompute a revealed report's commitment in this browser and compare it with what the agent anchored. For a check with no Sworn code at all, run <code className="font-mono text-[13px]">pnpm verify</code> from the repository.
      </PageTitle>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="A transaction" subtitle="Sender, block time and the contract's own events">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void decode(tx);
            }}
          >
            <label className="cap block text-muted" htmlFor="tx">
              Transaction hash
            </label>
            <input id="tx" className={field} value={tx} onChange={(e) => setTx(e.target.value)} placeholder="64 hex characters" pattern="[0-9a-fA-F]{64}" required />
            <Button type="submit">Decode</Button>
          </form>
          <div className="mt-4 space-y-3">
            <ErrorNote error={txErr} />
            {txOut && (
              <>
                <KV
                  rows={[
                    ['Transaction', <Hash value={txOut.hash} href={explorerTx(txOut.hash)} />],
                    ['Sender', txOut.sender ? <Hash value={txOut.sender} href={explorerAccount(txOut.sender)} chars={8} /> : 'none'],
                    ['Block time', when(txOut.block_time)],
                    ['Sponsored by', txOut.sponsor ? <Hash value={String(txOut.sponsor.sponsor ?? txOut.sponsor.account ?? txOut.sponsor)} chars={8} /> : 'not sponsored'],
                  ]}
                />
                <pre className="thin-scroll max-h-80 overflow-auto border border-line bg-[#0b0b0b] p-3 font-mono text-[12px] leading-relaxed text-ink-2">{JSON.stringify(txOut.events, null, 2)}</pre>
              </>
            )}
          </div>
        </Card>

        <Card title="A revealed report" subtitle="SHA-256(domain, programme, agent token, agent wallet, salt, SHA-256(bundle))">
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setCErr(undefined);
              setCOut(undefined);
              try {
                const rec = await get<any>(`/reports/${c.trim()}`);
                const r = rec.onchain;
                const recomputed = await commitment(Number(r.programme), Number(r.agent_token), r.agent_wallet, salt.trim(), JSON.parse(bundle));
                setCOut({ ok: recomputed === c.trim(), recomputed, report: r });
              } catch (x) {
                setCErr((x as Error).message);
              }
            }}
          >
            <label className="cap block text-muted" htmlFor="c">
              Commitment
            </label>
            <input id="c" className={field} value={c} onChange={(e) => setC(e.target.value)} pattern="[0-9a-fA-F]{64}" required />
            <label className="cap block text-muted" htmlFor="salt">
              Salt
            </label>
            <input id="salt" className={field} value={salt} onChange={(e) => setSalt(e.target.value)} pattern="[0-9a-fA-F]{64}" required />
            <label className="cap block text-muted" htmlFor="bundle">
              Report bundle (JSON)
            </label>
            <textarea id="bundle" className={`${field} h-32`} value={bundle} onChange={(e) => setBundle(e.target.value)} required />
            <Button type="submit">Recompute</Button>
          </form>
          <div className="mt-4">
            <ErrorNote error={cErr} />
            {cOut && (
              <ul>
                <Check ok={cOut.ok} label={cOut.ok ? 'The revealed bundle and salt open the anchored commitment' : 'Does not match the anchored commitment'} detail={<Hash value={cOut.recomputed} />} />
                <Check ok label={<>Anchored {when(cOut.report.committed_at)} from the agent wallet</>} detail={<Hash value={cOut.report.agent_wallet} chars={8} />} />
                {opt(cOut.report.stake_tx) && <Check ok label="Stake recorded" detail={<Hash value={opt(cOut.report.stake_tx)} href={explorerTx(opt(cOut.report.stake_tx)!)} />} />}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
