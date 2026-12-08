/**
 * Checks this page does itself, in the browser, so you do not have to trust the Sworn service:
 * canonical JSON hashes, the first-discovery commitment, and known-issue Merkle proofs.
 * Same constructions as the contract and packages/chain.
 */
const enc = new TextEncoder();

export async function sha256(...parts: Uint8Array[]): Promise<Uint8Array<ArrayBuffer>> {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
}

export const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
export const utf8 = (s: string) => enc.encode(s);

export function canonicalJson(v: unknown): string {
  const sort = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(sort);
    if (x && typeof x === 'object')
      return Object.fromEntries(
        Object.keys(x as object)
          .sort()
          .filter((k) => (x as any)[k] !== undefined)
          .map((k) => [k, sort((x as any)[k])]),
      );
    return x;
  };
  return JSON.stringify(sort(v));
}

export const hashJson = async (v: unknown) => hex(await sha256(utf8(canonicalJson(v))));

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** Decode a Concordium account address (base58check, version byte 1) to its 32 bytes. */
export async function accountBytes(address: string): Promise<Uint8Array> {
  let n = 0n;
  for (const ch of address) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('not base58');
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const ch of address) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  const raw = new Uint8Array(bytes);
  if (raw.length !== 37 || raw[0] !== 1) throw new Error('not a Concordium account address');
  const body = raw.slice(0, 33);
  const check = (await sha256(await sha256(body))).slice(0, 4);
  if (hex(check) !== hex(raw.slice(33))) throw new Error('bad address checksum');
  return raw.slice(1, 33);
}

const u64 = (n: number | bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};

/** c = SHA-256("sworn/v1/commit" || programme || agent token || agent wallet || salt || SHA-256(bundle)) */
export async function commitment(programme: number, agentToken: number, agentWallet: string, saltHex: string, bundle: unknown): Promise<string> {
  const bundleHash = await sha256(utf8(canonicalJson(bundle)));
  return hex(await sha256(utf8('sworn/v1/commit'), u64(programme), u64(agentToken), await accountBytes(agentWallet), unhex(saltHex), bundleHash));
}

/** A known-issue leaf: v2 (programmes from 9 on) commits to the issue's finding id as well. */
export async function knownIssueLeaf(saltHex: string, issue: any): Promise<string> {
  const issueHash = await sha256(utf8(canonicalJson(issue)));
  if (typeof issue?.finding_id === 'string') return hex(await sha256(utf8('sworn/v2/known-issue'), unhex(saltHex), issueHash, await sha256(utf8(issue.finding_id))));
  return hex(await sha256(utf8('sworn/v1/known-issue'), unhex(saltHex), issueHash));
}

/** A report's finding key, SHA-256("sworn/v2/finding" || salt || finding id), as the contract checks it. */
export async function findingKey(saltHex: string, findingId: string): Promise<string> {
  return hex(await sha256(utf8('sworn/v2/finding'), unhex(saltHex), utf8(findingId)));
}

export async function merkleRoot(leafHex: string, proof: string[]): Promise<string> {
  let node: Uint8Array = unhex(leafHex);
  for (const s of proof) {
    const sib = unhex(s);
    const [a, b] = hex(node) <= s ? [node, sib] : [sib, node];
    node = await sha256(new Uint8Array([1]), a, b);
  }
  return hex(node);
}
