/**
 * Custodian and keeper loop.
 *
 *  - Records a stake on the contract once the stake payment is finalized on the node (read from the
 *    facilitator's journal, never from the settle response).
 *  - Moves deadlines along: finalizes unappealed verdicts, expires missed triage and arbiter windows.
 *  - Executes each stake obligation exactly once (refund to the agent wallet, or forfeit to the pool),
 *    journaled before submission, then closes it on the contract with the transaction hash.
 *  - Closes a bounty whose asserted payment went undisputed, claims collateral for an unpaid bounty after its
 *    deadline, and releases the collateral of a bounty whose owner never proved eligibility (contract v2).
 *    It never closes a bounty itself: only the payee, or an undisputed assertion, can.
 */
import { TransactionHash } from '@concordium/web-sdk';
import { account, getEligibility, getProgramme, getReport, grpc, keeperAction, ms, swornCall, unwrap, variant, versionOfProgramme } from '@sworn/chain';
import { settled } from './onchain.js';
import { journaledPayments } from './facilitator.js';
import { transferOnce } from './journal.js';
import { reports, type ReportRecord } from './reports.js';

const MARGIN_MS = 15_000;
const STAKE_TIMEOUT_MS = 15 * 60_000;
const log = (msg: string) => console.log(`[worker] ${new Date().toISOString()} ${msg}`);

async function finalized(hash: string): Promise<boolean> {
  try {
    const s: any = await grpc().getBlockItemStatus(TransactionHash.fromHexString(hash));
    return s.status === 'finalized' && s.outcome?.summary?.transactionType !== 'failed';
  } catch {
    return false;
  }
}

async function recordStake(r: ReportRecord) {
  const p = await getProgramme(r.programme);
  // The stake payment the facilitator tied to this report (its resource URL names the commitment). A payment the
  // facilitator tied to another report is never borrowed, so two waiting reports cannot swap or share a stake.
  const used = new Set(reports.all().map((x) => x.stake?.tx).filter(Boolean));
  const candidates = journaledPayments((x) => x.kind === 'stake' && x.ref === r.commitment && x.payer === r.agent_wallet && x.amount === String(p.stake) && (x.asset ?? 'CCD').toUpperCase() === p.asset.toUpperCase() && !used.has(x.localHash));
  for (const pay of candidates) {
    if (!(await finalized(pay.localHash))) continue;
    const final = await swornCall('recordStake', { commitment: r.commitment, stake_tx: pay.localHash, asset: p.asset, amount: Number(p.stake) }, 'custodian', { sponsor: 'sponsor' });
    reports.update(r.commitment, (x) => {
      x.state = 'staked';
      x.stake = { tx: pay.localHash, recorded_tx: final.hash, at: new Date().toISOString() };
    });
    log(`stake of ${r.commitment.slice(0, 12)} recorded (${final.hash.slice(0, 12)})`);
    return;
  }
  if (Date.now() - ms(r.submitted_at) > STAKE_TIMEOUT_MS) {
    reports.update(r.commitment, (x) => {
      x.state = 'rejected';
      x.error = 'no finalized stake payment';
    });
  }
}

/** Reports with nothing left to do, skipped on later passes so the node is not asked again. */
const closed = new Set<string>();

async function keep(r: ReportRecord) {
  // Contract v1 (programmes 0 to 8) is closed: every report there is final and settled. The worker writes to v2 only.
  if (versionOfProgramme(r.programme) === 'v1') return void closed.add(r.commitment);
  const onchain = await getReport(r.commitment, r.programme);
  if (!onchain) return;
  if (settled(onchain)) return void closed.add(r.commitment);
  const p = await getProgramme(r.programme);
  const elig = variant(onchain.status) === 'Final' ? await getEligibility(r.programme, onchain.agent_owner) : undefined;
  const action = keeperAction(onchain, p.windows, elig, Date.now() - MARGIN_MS);
  const mark = (k: string, h: string) => reports.update(r.commitment, (x) => void ((x.keeper ??= {})[k] = h));
  const c = r.commitment;
  switch (action) {
    case 'claimCollateral':
      // A bounty payment this facilitator settled for the report, final on the node, is a payment: the payer asserts
      // it or the payee confirms it. Collateral is for bounties nobody paid.
      for (const pay of journaledPayments((x) => x.kind === 'bounty' && x.ref === c)) {
        if (await finalized(pay.localHash)) return log(`${c.slice(0, 12)}: a bounty payment ${pay.localHash.slice(0, 12)} is final; waiting for its confirmation or assertion instead of claiming collateral`);
      }
    // falls through
    case 'expireTriage':
    case 'finalize':
    case 'expireAppeal':
    case 'settleAsserted':
    case 'releaseCollateral': {
      const f = await swornCall(action, c, 'custodian', { sponsor: 'sponsor' });
      mark(action, f.hash);
      log(`${c.slice(0, 12)}: ${DESCRIBE[action]} (${f.hash.slice(0, 12)})`);
      return;
    }
    case 'settleStake': {
      const outcome = unwrap<any>(onchain.outcome)!;
      const leg = variant(outcome.stake);
      const to = leg === 'Refund' ? r.agent_wallet : account('pool').address;
      const t = await transferOnce(`stake:${c}`, 'custodian', 'sponsor', p.asset, to, BigInt(p.stake));
      const f = await swornCall('markSettled', { commitment: c, leg: { Stake: [] }, tx: t.hash }, 'custodian', { sponsor: 'sponsor' });
      reports.update(c, (x) => void (x.stake_settlement = { tx: t.hash, marked_tx: f.hash, leg }));
      log(`stake of ${c.slice(0, 12)} ${leg === 'Refund' ? 'refunded to the agent wallet' : 'forfeited to the pool'} (${t.hash.slice(0, 12)})`);
      return;
    }
    default:
      return;
  }
}

const DESCRIBE: Record<string, string> = {
  expireTriage: 'triage window expired; stake owed back, and the bond to the agent if the report was read',
  finalize: 'verdict final after its appeal window',
  expireAppeal: 'arbiter did not decide in time; bond to the agent wallet, fee back to the owner',
  settleAsserted: 'bounty closed by its undisputed payment assertion',
  claimCollateral: 'bounty unpaid after its deadline; collateral paid to the agent wallet',
  releaseCollateral: 'bounty lapsed with no eligibility proof; collateral back to the programme\'s reserve',
};

/** Schema durations come back as strings such as "10m" or "1h 30m". */
export { durationMs } from '@sworn/chain';

let running = false;
export async function tick() {
  if (running) return;
  running = true;
  try {
    for (const r of reports.all()) {
      try {
        if (r.state === 'awaiting_stake') await recordStake(r);
        else if (r.state === 'staked' && !closed.has(r.commitment)) await keep(r);
      } catch (e) {
        log(`report ${r.commitment.slice(0, 12)}: ${(e as Error).message}`);
      }
    }
  } finally {
    running = false;
  }
}

export function startWorker(intervalMs = 6_000) {
  const t = setInterval(() => void tick(), intervalMs);
  void tick();
  return () => clearInterval(t);
}

