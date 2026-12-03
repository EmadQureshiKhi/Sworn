/**
 * Minimal Concordium binary codec for the few types Sworn passes to and from contracts by hand.
 * Layouts follow concordium-contracts-common: integers little-endian, Vec/String with u32 length,
 * CIS-2 token ids with u8 length, Option as a 0/1 tag.
 */
import { AccountAddress } from '@concordium/web-sdk';

/** Copy a Node Buffer or Uint8Array into a standalone ArrayBuffer, which is what the SDK's typed APIs expect. */
export const toArrayBuffer = (b: Uint8Array): ArrayBuffer => {
  const out = new ArrayBuffer(b.byteLength);
  new Uint8Array(out).set(b);
  return out;
};

export class Writer {
  private parts: Buffer[] = [];
  u8(n: number) { this.parts.push(Buffer.from([n])); return this; }
  u32(n: number) { const b = Buffer.alloc(4); b.writeUInt32LE(n); this.parts.push(b); return this; }
  u64(n: bigint | number) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); this.parts.push(b); return this; }
  bytes(b: Uint8Array) { this.parts.push(Buffer.from(b)); return this; }
  vec(b: Uint8Array) { return this.u32(b.length).bytes(b); }
  string(s: string) { return this.vec(Buffer.from(s, 'utf8')); }
  account(a: string | AccountAddress.Type) {
    const addr = typeof a === 'string' ? AccountAddress.fromBase58(a) : a;
    return this.bytes(AccountAddress.toBuffer(addr));
  }
  tokenId(id: Uint8Array) { return this.u8(id.length).bytes(id); }
  contract(index: bigint | number, subindex: bigint | number = 0) { return this.u64(index).u64(subindex); }
  done() { return Buffer.concat(this.parts); }
}

export class Reader {
  private pos = 0;
  constructor(private buf: Buffer) {}
  u8() { return this.buf[this.pos++]!; }
  u32() { const v = this.buf.readUInt32LE(this.pos); this.pos += 4; return v; }
  u64() { const v = this.buf.readBigUInt64LE(this.pos); this.pos += 8; return v; }
  bytes(n: number) { const v = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return Buffer.from(v); }
  vec() { return this.bytes(this.u32()); }
  string() { return this.vec().toString('utf8'); }
  account() { return AccountAddress.fromBuffer(toArrayBuffer(this.bytes(32))).address; }
  tokenId() { return this.bytes(this.u8()); }
  option<T>(f: () => T): T | undefined { return this.u8() === 1 ? f() : undefined; }
  get remaining() { return this.buf.length - this.pos; }
}

/** CIS-8004 token ids are u64 little-endian in an 8-byte CIS-2 token id. */
export const agentTokenId = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export interface AgentInfo {
  tokenId: bigint;
  owner: string;
  agentUri?: string;
  metadataHash?: string;
  agentWallet?: string;
  status: 'Active' | 'Revoked';
  registeredAt: number;
}

/** Decode the CIS-8004 `agentOf` return value (Option<AgentInfo>). */
export function decodeAgentOf(buf: Buffer): AgentInfo | undefined {
  const r = new Reader(buf);
  return r.option(() => {
    const tokenId = r.tokenId().readBigUInt64LE(0);
    const owner = r.account();
    const agentUri = r.option(() => r.string());
    const metadataHash = r.option(() => r.bytes(32).toString('hex'));
    r.option(() => {
      r.u64(); r.u64();
      const kind = r.u8();
      if (kind !== 0) throw new Error(`Unknown external reference kind ${kind}`);
      r.string(); r.string(); r.vec();
    });
    const agentWallet = r.option(() => r.account());
    const status = r.u8() === 0 ? 'Active' : 'Revoked';
    const registeredAt = Number(r.u64());
    return { tokenId, owner, agentUri, metadataHash, agentWallet, status, registeredAt } as AgentInfo;
  });
}
