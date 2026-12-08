/**
 * The contract's view of reports, read sparingly from the public node.
 * A settled report can no longer change, so it is read once; any other report at most every few seconds,
 * with concurrent requests sharing one read.
 */
import { getReport, unwrap, variant } from '@sworn/chain';

/** Nothing left to happen: final, stake settled, and the bounty (if any) paid, covered by collateral, or lapsed. */
export function settled(onchain: any): boolean {
  if (!onchain || variant(onchain.status) !== 'Final') return false;
  const o = unwrap<any>(onchain.outcome);
  if (!o || !unwrap(o.stake_settled_tx)) return false;
  const b = unwrap<any>(o.bounty);
  return !b || !!unwrap(b.settled_tx) || !!b.collateral_paid || !!b.lapsed;
}

const FRESH_MS = 5_000;
const cache = new Map<string, { at: number; value: Promise<any>; settled: boolean }>();

/** For public reads only; anything that acts on a report reads the chain itself. */
export function reportView(commitment: string): Promise<any> {
  const hit = cache.get(commitment);
  if (hit && (hit.settled || Date.now() - hit.at < FRESH_MS)) return hit.value;
  const entry = { at: Date.now(), settled: false, value: Promise.resolve<any>(undefined) };
  entry.value = getReport(commitment).then(
    (v) => {
      entry.settled = settled(v);
      return v;
    },
    (e) => {
      if (cache.get(commitment) === entry) cache.delete(commitment);
      throw e;
    },
  );
  cache.set(commitment, entry);
  return entry.value;
}
