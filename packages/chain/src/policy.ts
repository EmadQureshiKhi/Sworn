import { createHash } from 'node:crypto';

/**
 * How a programme's anchored terms turn an oracle run into a verdict class. Programmes 0-7 anchored the
 * "fixed-commit" rule; new programmes anchor "open", which pays for bugs the programme did not know.
 *
 * fixed-commit: valid only if the proof breaks an invariant on the vulnerable commit and not on the fixed commit
 *   the programme committed to in advance; a proof that also breaks the fixed commit is an honest mistake.
 * open: valid if the proof breaks an invariant on the commit in scope. A fixed commit, when the programme has one,
 *   is evidence only: a proof that still breaks it is a bug the programme's own fix misses, and it is valid too.
 * Under both rules a proof that breaks nothing on the commit in scope is junk.
 */
export type OracleMode = 'fixed-commit' | 'open';
export type OracleClass = 'junk' | 'honest-mistake' | 'valid' | 'valid-unfixed';

export const oracleMode = (terms: { oracle?: { mode?: string } }): OracleMode => (terms.oracle?.mode === 'open' ? 'open' : 'fixed-commit');

export function classify(mode: OracleMode, vulnerableReproduced: boolean, fixedReproduced: boolean | null | undefined): OracleClass {
  if (!vulnerableReproduced) return 'junk';
  if (fixedReproduced) return mode === 'open' ? 'valid-unfixed' : 'honest-mistake';
  return 'valid';
}

export const pays = (k: OracleClass) => k === 'valid' || k === 'valid-unfixed';

/**
 * Review findings (contract v2 programmes that accept them): a bug that makes no oracle invariant fail, such as a denial
 * of service or a check the oracle's world does not measure. The triage agent's model judges it from the code and the
 * hunter's argument, a verdict on it is bonded and appealable like any other, and it pays at most the programme's
 * review severity cap.
 */
export const WEAKNESSES = ['access-control', 'accounting', 'validation', 'denial-of-service', 'logic'] as const;
export type Weakness = (typeof WEAKNESSES)[number];

/**
 * Canonical finding ids, deliberately coarse: an oracle finding is the entrypoint after which the oracle first sees a
 * violation ("oracle:<trigger>"), a review finding the entrypoint it names ("review:<entrypoint>"). The contract lets a
 * duplicate verdict stand only between equal ids; whether two reports with equal ids are really the same bug is the
 * triage model's call, and the arbiter's on appeal. A coarse id avoids missing a true duplicate because a stronger
 * exploit of the same bug breaks one more invariant; the model and the arbiter stop a false one.
 */
export const oracleFindingId = (trigger: string | null | undefined, _invariants?: string[]) => `oracle:${trigger ?? '-'}`;
export const reviewFindingId = (entrypoint: string, _weakness?: string) => `review:${entrypoint}`;
/** Older finding ids carried the invariants or the weakness; the entrypoint part is the id. */
export const coarseFindingId = (id: string) => id.split(':').slice(0, 2).join(':');

export const FINDING_DOMAIN = 'sworn/v2/finding';
/** The finding key a v2 report commits on chain: SHA-256("sworn/v2/finding" || report salt || finding id). */
export function findingKey(salt: Buffer, findingId: string): string {
  if (salt.length !== 32) throw new Error('salt must be 32 bytes');
  return createHash('sha256').update(Buffer.concat([Buffer.from(FINDING_DOMAIN), salt, Buffer.from(findingId, 'utf8')])).digest('hex');
}
