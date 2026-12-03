/**
 * A programme's terms: the document whose SHA-256 the contract anchors. Agents fetch it from the
 * programme's terms_uri and refuse to act unless its hash equals the on-chain terms_hash.
 */
import { createHash } from 'node:crypto';
import type { TargetSpec } from './oracle.js';
import { getProgramme } from './sworn.js';

export interface Terms {
  version: 'sworn/terms/v1';
  programme: { id: number; name: string; owner: string; description: string; identity: string };
  contract: { index: number; subindex: number };
  sworn_api: string;
  triage_agent: { token: number; wallet: string; card: string };
  arbiter: { account: string; encryption_key: string; policy: string };
  /** X25519 public key (raw, base64url) that reports are sealed to. */
  encryption_key: string;
  scope: {
    target: TargetSpec & { name: string };
    vulnerable_commit: string;
    /** SHA-256(salt || fixed commit id), revealed after the programme's verdicts. */
    fixed_commit_commitment: string;
    rules: string[];
  };
  oracle: { invariants: { id: string; meaning: string; severity: number }[]; valid_when: string; /** absent means fixed-commit (programmes 0-7) */ mode?: 'fixed-commit' | 'open' };
  /** v2: findings that break no invariant, judged by the triage agent's model on the code; absent means not accepted. */
  review?: { accepted: boolean; max_severity: number; weaknesses: string[]; meaning: string };
  stake: { asset: string; amount: string; decimals: number };
  rewards: { severity: number; label: string; bounty: string; collateral_micro_ccd: string }[];
  bond_micro_ccd: string;
  appeal_fee_micro_ccd: string;
  windows: { triage: string; appeal: string; resolution: string; payout: string };
  eligibility: { minimum_age: number; excluded_nationality: string[]; excluded_residence: string[]; statement: string };
  known_issues: { root: string; count: number; leaf: string };
  triage_policy: string[];
  safe_harbour: string;
  published_at: string;
}

export const termsBytes = (t: Terms) => Buffer.from(JSON.stringify(t, null, 2) + '\n', 'utf8');
export const termsHash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Fetch a programme's terms from its on-chain terms_uri and check the bytes against the anchored hash. */
export async function fetchTerms(programme: number): Promise<{ terms: Terms; onchain: any }> {
  const onchain = await getProgramme(programme);
  if (!onchain) throw new Error(`Programme ${programme} does not exist on chain`);
  const res = await fetch(onchain.terms_uri, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Terms of programme ${programme} not served at ${onchain.terms_uri}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const hash = termsHash(bytes);
  if (hash !== onchain.terms_hash) throw new Error(`Terms at ${onchain.terms_uri} hash to ${hash}, but the chain anchors ${onchain.terms_hash}`);
  const terms = JSON.parse(bytes.toString('utf8')) as Terms;
  if (terms.programme.id !== programme) throw new Error(`Terms are for programme ${terms.programme.id}, not ${programme}`);
  return { terms, onchain };
}
