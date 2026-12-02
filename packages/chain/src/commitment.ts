/**
 * First-discovery commitment, bound to the programme, the agent's registry token and the agent's wallet:
 *
 *   c = SHA-256( "sworn/v1/commit" || programme u64 LE || agent token u64 LE || agent wallet (32 bytes)
 *                || salt (32 bytes) || SHA-256(report bundle) )
 *
 * Binding the token and wallet means a copied commitment proves nothing for anyone else; the 32-byte salt
 * stops brute force of short or guessable reports.
 */
import { createHash, randomBytes } from 'node:crypto';
import { AccountAddress } from '@concordium/web-sdk';

export const COMMIT_DOMAIN = 'sworn/v1/commit';

export interface CommitInput {
  programme: bigint | number;
  agentToken: bigint | number;
  agentWallet: string;
  salt: Buffer;
  bundleHash: Buffer;
}

const u64 = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest();

export function commitment(i: CommitInput): Buffer {
  if (i.salt.length !== 32) throw new Error('salt must be 32 bytes');
  if (i.bundleHash.length !== 32) throw new Error('bundle hash must be 32 bytes');
  return sha256(
    Buffer.concat([
      Buffer.from(COMMIT_DOMAIN),
      u64(i.programme),
      u64(i.agentToken),
      AccountAddress.toBuffer(AccountAddress.fromBase58(i.agentWallet)),
      i.salt,
      i.bundleHash,
    ]),
  );
}

export const newSalt = () => randomBytes(32);
