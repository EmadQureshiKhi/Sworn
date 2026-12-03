/**
 * Canonical JSON and report bundles.
 *
 * A report bundle is the exact bytes the first-discovery commitment covers. It is serialised as
 * canonical JSON (keys sorted at every level, no whitespace), so anyone holding the revealed bundle
 * can recompute its hash and the commitment.
 */
import { createHash } from 'node:crypto';

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .filter((k) => (v as any)[k] !== undefined)
        .map((k) => [k, sortKeys((v as any)[k])]),
    );
  }
  return v;
}

export const sha256Hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

export interface CallStep {
  as: string;
  call: string;
  amount?: string;
  param?: Record<string, unknown>;
}

export interface ReportBundle {
  /** v1: programmes 0-8 (oracle reports only); v2: a finding id and either a call script or a review argument. */
  version: 'sworn/report/v1' | 'sworn/report/v2';
  programme: number;
  agent: { token: number; wallet: string };
  target: { source: string; commit: string };
  finding: {
    title: string;
    entrypoint: string;
    severity_claim: 'low' | 'medium' | 'high' | 'critical';
    root_cause: string;
    impact: string;
    /** v2: the weakness class, one of WEAKNESSES. */
    weakness?: string;
  };
  /** v2: "oracle" (a call script the oracle replays) or "review" (no invariant breaks; judged on its argument). */
  kind?: 'oracle' | 'review';
  /** Proof-of-concept as data: a call script the programme's oracle replays. Empty for a review finding. */
  poc: { steps: CallStep[] };
  /** v2 review findings: where the bug is and how a reviewer reproduces it by reading the code. */
  review?: { location: string; reproduction: string; why_no_invariant: string };
  /**
   * v2: the canonical finding id the report commits to on chain through its finding key (see policy.ts):
   * "oracle:<trigger>:<invariants>" from the oracle run, or "review:<entrypoint>:<weakness>".
   */
  finding_id?: string;
  /** v2: the hunting run that produced the finding: SHA-256 of its full run log, the model and the agent's code commit. */
  run?: { log_sha256: string; log_uri?: string; model: string; agent_commit: string };
  /** The agent's own oracle run on the vulnerable commit, as evidence (the programme reruns it). */
  oracle_on_vulnerable: unknown;
  created_at: string;
}

export function bundleBytes(b: ReportBundle): Buffer {
  return Buffer.from(canonicalJson(b), 'utf8');
}

export function bundleHash(b: ReportBundle): string {
  return sha256Hex(bundleBytes(b));
}
