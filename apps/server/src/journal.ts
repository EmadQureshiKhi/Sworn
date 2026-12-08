/**
 * Idempotent money movement for the custodian.
 *
 * Every transfer is identified by a key (for example "refund:<commitment>"). Before submitting, the fully
 * signed transaction, its locally computed hash (SHA-256 of the serialized block item), nonce and expiry
 * are written to the journal. On every later attempt the journal is consulted first: a finalized
 * transaction is reused, a pending one is awaited, and a new transaction is only built when the previous
 * one is not on chain and its expiry has passed, so it can never land later. No refund is ever retried
 * on the strength of an error message or a helper's reported hash.
 */
import { AccountAddress, Transaction, TransactionExpiry, TransactionHash } from '@concordium/web-sdk';
import { assetTransfer, blockItemHash, grpc, signerFor, waitFinal, type Final } from '@sworn/chain';
import { Collection } from './store.js';

export interface JournalEntry {
  key: string;
  attempt: number;
  hash: string;
  sender: string;
  nonce: string;
  expiry: number;
  to: string;
  asset: string;
  amount: string;
  state: 'submitted' | 'finalized' | 'failed' | 'abandoned';
  at: string;
  error?: string;
}

const journal = new Collection<{ key: string; entries: JournalEntry[] }>('journal');
const safeKey = (k: string) => k.replace(/[^A-Za-z0-9_.-]/g, '_');

async function status(hash: string): Promise<'finalized' | 'failed' | 'pending' | 'absent'> {
  try {
    const s: any = await grpc().getBlockItemStatus(TransactionHash.fromHexString(hash));
    if (s.status === 'finalized') {
      const summary = s.outcome?.summary;
      return summary?.transactionType === 'failed' ? 'failed' : 'finalized';
    }
    return 'pending';
  } catch (e: any) {
    if (e?.code === 'NOT_FOUND') return 'absent';
    throw e;
  }
}

/**
 * Transfer `amount` of `asset` from `senderRole` to `to`, at most once for `key`.
 * The sponsor co-signs and pays the fee.
 */
export async function transferOnce(key: string, senderRole: string, sponsorRole: string, asset: string, to: string, amount: bigint): Promise<Final> {
  const id = safeKey(key);
  const rec = journal.get(id) ?? { key, entries: [] };
  for (const e of rec.entries) {
    if (e.state === 'finalized') return waitFinal(e.hash);
    if (e.state === 'submitted') {
      const s = await status(e.hash);
      if (s === 'finalized') {
        e.state = 'finalized';
        journal.put(id, rec);
        return waitFinal(e.hash);
      }
      if (s === 'pending') {
        const f = await waitFinal(e.hash);
        e.state = 'finalized';
        journal.put(id, rec);
        return f;
      }
      if (s === 'failed') {
        e.state = 'failed';
        journal.put(id, rec);
        continue;
      }
      // Absent: safe to replace only once its expiry has passed (plus a margin for slot-time drift).
      if (Date.now() < e.expiry * 1000 + 60_000) throw new Error(`${key}: transaction ${e.hash} is not visible yet and has not expired; retry later`);
      e.state = 'abandoned';
      journal.put(id, rec);
    }
  }
  const s = signerFor(senderRole);
  const sp = signerFor(sponsorRole);
  const { nonce } = await grpc().getNextAccountNonce(s.address);
  const expiry = TransactionExpiry.futureMinutes(5);
  const built = ((await assetTransfer(asset, to, amount)) as any).addMetadata({ sender: s.address, nonce, expiry }).addSponsor(sp.address).build();
  const signed = await Transaction.sign(built, s.signer);
  const finalized = Transaction.finalize(await Transaction.sponsor(signed as any, sp.signer));
  const hash = blockItemHash(finalized);
  const entry: JournalEntry = {
    key,
    attempt: rec.entries.length + 1,
    hash,
    sender: s.address.toString(),
    nonce: nonce.value.toString(),
    expiry: Number(expiry.expiryEpochSeconds),
    to,
    asset,
    amount: amount.toString(),
    state: 'submitted',
    at: new Date().toISOString(),
  };
  rec.entries.push(entry);
  journal.put(id, rec); // durable before submission
  const remote = (await grpc().sendTransaction(finalized)).toString();
  if (remote !== hash) throw new Error(`hash mismatch: local ${hash} node ${remote}`);
  const final = await waitFinal(hash);
  entry.state = 'finalized';
  journal.put(id, rec);
  return final;
}

export const journalEntries = () => journal.all().flatMap((r) => r.entries);
export const addressOf = (a: string) => AccountAddress.fromBase58(a);
