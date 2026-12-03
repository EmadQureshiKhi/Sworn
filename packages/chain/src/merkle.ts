/**
 * Known-issue Merkle tree, matching the contract's check in `postVerdict`:
 *   v2 leaf = SHA-256("sworn/v2/known-issue" || salt(32) || issue_hash(32) || SHA-256(finding id))
 *   v1 leaf = SHA-256("sworn/v1/known-issue" || salt(32) || issue_hash(32))   (programmes 0 to 8)
 *   node = SHA-256(0x01 || min(a, b) || max(a, b))
 * An odd node is promoted unchanged to the next level, so its proof simply has one sibling fewer.
 */
import { createHash, randomBytes } from 'node:crypto';
import { canonicalJson } from './bundle.js';

export const KNOWN_ISSUE_DOMAIN = Buffer.from('sworn/v1/known-issue');
export const KNOWN_ISSUE_DOMAIN_V2 = Buffer.from('sworn/v2/known-issue');

const sha = (...parts: Buffer[]): Buffer<ArrayBufferLike> => createHash('sha256').update(Buffer.concat(parts)).digest();

export interface KnownIssue {
  id: string;
  title: string;
  /** Entrypoints the issue is about. */
  entrypoints: string[];
  status: 'known' | 'accepted' | 'fixed';
  description: string;
  /**
   * v2: the canonical finding id this issue is (see policy.ts). A duplicate verdict citing the issue must open the
   * report's finding key with this id, so an issue cannot be stretched over a different finding.
   */
  finding_id?: string;
}

export interface SaltedIssue {
  issue: KnownIssue;
  salt: string; // hex, 32 bytes
}

export const issueHash = (issue: KnownIssue) => sha(Buffer.from(canonicalJson(issue)));

/** A known-issue leaf: v2 when the finding id is given, else the v1 form. */
export function leafOf(salt: Buffer, issue_hash: Buffer, findingId?: string): Buffer<ArrayBufferLike> {
  if (findingId === undefined) return sha(KNOWN_ISSUE_DOMAIN, salt, issue_hash);
  return sha(KNOWN_ISSUE_DOMAIN_V2, salt, issue_hash, sha(Buffer.from(findingId, 'utf8')));
}

export function nodeOf(a: Buffer, b: Buffer): Buffer<ArrayBufferLike> {
  return Buffer.compare(a, b) <= 0 ? sha(Buffer.from([1]), a, b) : sha(Buffer.from([1]), b, a);
}

export function saltIssues(issues: KnownIssue[]): SaltedIssue[] {
  return issues.map((issue) => ({ issue, salt: randomBytes(32).toString('hex') }));
}

export interface KnownIssueTree {
  root: string;
  leaves: string[];
  proofs: string[][];
}

/** v2 trees need every issue's finding id; v1 trees (programmes 0 to 8) have none. */
export function buildTree(salted: SaltedIssue[], version: 'v1' | 'v2' = 'v2'): KnownIssueTree {
  if (!salted.length) throw new Error('A known-issue tree needs at least one issue');
  if (version === 'v2' && salted.some((s) => !s.issue.finding_id)) throw new Error('every v2 known issue needs a finding_id');
  const leaves = salted.map((s) => leafOf(Buffer.from(s.salt, 'hex'), issueHash(s.issue), version === 'v2' ? s.issue.finding_id : undefined));
  const proofs: Buffer[][] = leaves.map(() => []);
  let level: { node: Buffer<ArrayBufferLike>; members: number[] }[] = leaves.map((node, i) => ({ node, members: [i] }));
  while (level.length > 1) {
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += 2) {
      const a = level[i]!;
      const b = level[i + 1];
      if (!b) {
        next.push(a);
        continue;
      }
      for (const m of a.members) proofs[m]!.push(b.node);
      for (const m of b.members) proofs[m]!.push(a.node);
      next.push({ node: nodeOf(a.node, b.node), members: [...a.members, ...b.members] });
    }
    level = next;
  }
  return { root: level[0]!.node.toString('hex'), leaves: leaves.map((l) => l.toString('hex')), proofs: proofs.map((p) => p.map((x) => x.toString('hex'))) };
}

export function verifyProof(leaf: string, proof: string[], root: string): boolean {
  let node: Buffer<ArrayBufferLike> = Buffer.from(leaf, "hex");
  for (const s of proof) node = nodeOf(node, Buffer.from(s, 'hex'));
  return node.toString('hex') === root;
}
