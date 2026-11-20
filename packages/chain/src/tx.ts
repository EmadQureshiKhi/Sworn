/**
 * Sign, submit and confirm account transactions.
 *
 * Every submission computes the transaction hash locally as SHA-256 of the serialized block item and
 * refuses to continue if the node reports a different hash. Money-moving code must key idempotency on
 * this locally computed hash, never on a hash a facilitator or helper reports.
 */
import { createHash } from 'node:crypto';
import {
  AccountAddress,
  Cbor,
  CborAccountAddress,
  CcdAmount,
  Energy,
  TokenAmount,
  TokenId,
  TokenOperationType,
  Transaction,
  TransactionExpiry,
  TransactionHash,
  TransactionSummaryType,
  type AccountSigner,
  type BlockItemSummaryInBlock,
} from '@concordium/web-sdk';
import { grpc } from './client.js';
import { signerFor } from './keys.js';

export interface Submitted {
  hash: string;
  sender: string;
}

export interface Final {
  hash: string;
  blockHash: string;
  summary: BlockItemSummaryInBlock['summary'];
  energyCost: bigint;
  costMicroCcd: bigint;
  /** Unix ms of the finalized block's slot time. */
  blockTime: number;
}

export function blockItemHash(finalized: Transaction.Finalized): string {
  return createHash('sha256').update(Transaction.serializeBlockItem(finalized)).digest('hex');
}

export type Who = string | { address: AccountAddress.Type; signer: AccountSigner };
const resolveWho = (who: Who) => (typeof who === 'string' ? signerFor(who) : who);

/**
 * Sign and send a protocol-level sponsored transaction: `sender` signs as sender, `sponsor` co-signs and
 * pays the fee. The hash is computed locally from the serialized block item and checked against the node's.
 */
export async function submitSponsored(
  tx: { addMetadata: (m: { sender: AccountAddress.Type; nonce: any; expiry?: any }) => any },
  sender: Who,
  sponsor: Who,
): Promise<Submitted> {
  const s = resolveWho(sender);
  const sp = resolveWho(sponsor);
  const { nonce } = await grpc().getNextAccountNonce(s.address);
  const built = (tx.addMetadata({ sender: s.address, nonce, expiry: TransactionExpiry.futureMinutes(5) }) as any).addSponsor(sp.address).build();
  const signed = await Transaction.sign(built, s.signer);
  const cosigned = await Transaction.sponsor(signed as any, sp.signer);
  const finalized = Transaction.finalize(cosigned);
  const local = blockItemHash(finalized);
  const remote = (await grpc().sendTransaction(finalized)).toString();
  if (local !== remote) throw new Error(`Hash mismatch: local ${local} node ${remote}`);
  return { hash: local, sender: s.address.toString() };
}

/** Decimals of a protocol-level token, read from the chain (never from a counterparty). */
export async function tokenDecimals(asset: string): Promise<number> {
  const info = await grpc().getTokenInfo(TokenId.fromString(asset));
  return info.state.decimals;
}

/** A transfer of `amount` atomic units of `asset` ("CCD" or a PLT id) to `to`, not yet signed. */
export async function assetTransfer(asset: string, to: string, amount: bigint) {
  if (asset.toUpperCase() === 'CCD') {
    return Transaction.transfer({ toAddress: AccountAddress.fromBase58(to), amount: CcdAmount.fromMicroCcd(amount) });
  }
  const decimals = await tokenDecimals(asset);
  const ops = [
    {
      [TokenOperationType.Transfer]: {
        amount: TokenAmount.create(amount, decimals),
        recipient: CborAccountAddress.fromAccountAddress(AccountAddress.fromBase58(to)),
        memo: undefined,
      },
    },
  ];
  return Transaction.tokenUpdate({ tokenId: TokenId.fromString(asset), operations: Cbor.encode(ops as any) });
}

export interface Movement {
  from: string;
  to: string;
  /** Atomic units: microCCD, or the token's smallest unit. */
  amount: bigint;
  /** "CCD" or the protocol-level token id. */
  asset: string;
}

/** CCD and protocol-level token transfers in one transaction summary, read from its content. */
export function movementsOf(summary: any): Movement[] {
  const out: Movement[] = [];
  const s = summary;
  if (s?.transfer) out.push({ from: s.sender.toString(), to: s.transfer.to.toString(), amount: BigInt(s.transfer.amount.microCcdAmount ?? s.transfer.amount), asset: 'CCD' });
  for (const e of s?.events ?? []) {
    if (e.tag !== 'TokenTransfer') continue;
    out.push({ from: (e.from?.address ?? e.from).toString(), to: (e.to?.address ?? e.to).toString(), amount: BigInt(e.amount?.value ?? e.amount), asset: String(e.tokenId) });
  }
  return out;
}

/** The one transfer of `asset` to `to` in a summary, if there is exactly one. */
export function paymentTo(summary: any, to: string, asset: string): Movement | undefined {
  const m = movementsOf(summary).filter((x) => x.to === to && x.asset.toUpperCase() === asset.toUpperCase());
  return m.length === 1 ? m[0] : undefined;
}

/** Balance of `asset` in atomic units. */
export async function assetBalance(asset: string, address: string): Promise<bigint> {
  const info: any = await grpc().getAccountInfo(AccountAddress.fromBase58(address));
  if (asset.toUpperCase() === 'CCD') return BigInt(info.accountAmount.microCcdAmount);
  const t = (info.accountTokens ?? []).find((x: any) => x.id?.toString?.() === asset || x.id?.value === asset);
  return t ? BigInt(t.state.balance.value) : 0n;
}

/** Sign and send a built transaction as `role` (or with an explicit signer). Returns once the node accepted it. */
export async function submitAs(
  tx: { addMetadata: (m: { sender: AccountAddress.Type; nonce: any }) => any },
  who: Who,
): Promise<Submitted> {
  const { address, signer } = resolveWho(who);
  const { nonce } = await grpc().getNextAccountNonce(address);
  const signable = (tx.addMetadata({ sender: address, nonce }) as any).build();
  const finalized = await Transaction.signAndFinalize(signable, signer);
  const local = blockItemHash(finalized);
  const remote = (await grpc().sendTransaction(finalized)).toString();
  if (local !== remote) throw new Error(`Hash mismatch: local ${local} node ${remote}`);
  return { hash: local, sender: address.toString() };
}

/** Wait for finalization; retries while the node has not seen the hash yet. Throws on a rejected transaction. */
export async function waitFinal(hash: string): Promise<Final> {
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await grpc().waitForTransactionFinalization(TransactionHash.fromHexString(hash));
      const s: any = out.summary;
      if (s.type === TransactionSummaryType.AccountTransaction && s.transactionType === 'failed') {
        throw new Error(`Transaction ${hash} rejected: ${JSON.stringify(s.failedTransactionType ?? '')} ${JSON.stringify(s.rejectReason, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
      }
      const block = await grpc().getBlockInfo(out.blockHash);
      return {
        hash,
        blockHash: out.blockHash.toString(),
        summary: out.summary,
        energyCost: BigInt(s.energyCost?.value ?? s.energyCost ?? 0),
        costMicroCcd: BigInt(typeof s.cost === 'bigint' ? s.cost : (s.cost?.microCcdAmount ?? 0)),
        blockTime: block.blockSlotTime.getTime(),
      };
    } catch (e: any) {
      if (e?.code !== 'NOT_FOUND' || attempt > 30) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

export const energy = (n: number | bigint) => Energy.create(n);
