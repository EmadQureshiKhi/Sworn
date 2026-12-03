/**
 * What the keeper must do next for one report, decided from the contract's view alone (pure, so it is unit-tested).
 * The service's worker executes the action; the contract checks every precondition again.
 */
import { unwrap, variant } from './sworn.js';

export type KeeperAction =
  | 'expireTriage'
  | 'finalize'
  | 'expireAppeal'
  | 'settleStake'
  | 'settleAsserted'
  | 'claimCollateral'
  | 'releaseCollateral'
  | 'wait'
  | 'done';

/** Schema durations come back as strings such as "10m" or "1h 30m". */
export function durationMs(d: string | number): number {
  if (typeof d === 'number') return d;
  let total = 0;
  for (const [, n, u] of d.matchAll(/(\d+)\s*(ms|d|h|m|s)/g)) total += Number(n) * { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[u as 'ms']!;
  return total;
}

const t = (x: string) => new Date(x).getTime();

/**
 * @param report  the contract's report view
 * @param windows the programme's windows
 * @param elig    the owner's eligibility record for the programme, if any
 * @param now     the time to decide at, already less a safety margin
 */
export function keeperAction(report: any, windows: { payout: string; claim?: string }, elig: { verified_at: string; expires_at: string } | undefined, now: number): KeeperAction {
  const status = variant(report.status);
  if (status === 'Staked') return t(unwrap<string>(report.triage_due)!) < now ? 'expireTriage' : 'wait';
  if (status === 'Judged') return t(unwrap<any>(report.verdict)!.appeal_due) < now ? 'finalize' : 'wait';
  if (status === 'Appealed') return t(unwrap<any>(report.appeal)!.resolution_due) < now ? 'expireAppeal' : 'wait';
  if (status !== 'Final') return 'wait';
  const outcome = unwrap<any>(report.outcome)!;
  if (!unwrap(outcome.stake_settled_tx)) return 'settleStake';
  const b = unwrap<any>(outcome.bounty);
  if (!b || unwrap(b.settled_tx) || b.collateral_paid || b.lapsed) return 'done';
  const asserted = unwrap<any>(b.asserted);
  if (asserted) return !asserted.disputed && t(asserted.dispute_due) < now ? 'settleAsserted' : 'wait';
  const payoutEnd = t(b.window_start) + durationMs(windows.payout);
  const claimDeadline = payoutEnd + durationMs(windows.claim ?? '0s');
  if (elig && t(elig.verified_at) <= claimDeadline) {
    const start = Math.max(t(elig.verified_at), t(b.window_start));
    return t(elig.expires_at) > now && start + durationMs(windows.payout) < now ? 'claimCollateral' : 'wait';
  }
  return windows.claim && claimDeadline < now ? 'releaseCollateral' : 'wait';
}
