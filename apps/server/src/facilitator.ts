/**
 * Sworn's own x402 facilitator. The sponsor key pays the fees of stakes and bounties, so it sponsors only
 * payments that match an obligation Sworn knows about:
 *   - a stake: payTo is the custodian, the amount and asset are a programme's stake, and the payer is the
 *     agent wallet of a report waiting for its stake;
 *   - a bounty: payTo is the agent wallet of a valid report with an unpaid bounty, the amount is that
 *     bounty, and the payer is the programme's owner.
 * Every fully signed transaction is journaled with its locally computed hash before submission, and
 * finality is later confirmed on the node from that journal, never from what settle reports.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { x402Facilitator } from '@x402/core/facilitator';
import { ExactConcordiumScheme } from '@x402/concordium/exact/facilitator';
import { toConcordiumFacilitatorSigner } from '@x402/concordium';
import { Transaction, TransactionHash } from '@concordium/web-sdk';
import { account, grpc, keysDir, TESTNET } from '@sworn/chain';
import { join } from 'node:path';
import { Log } from './store.js';

export interface PaymentJournal {
  localHash: string;
  payer: string;
  nonce: string;
  payTo?: string;
  amount?: string;
  asset?: string;
  kind?: 'stake' | 'bounty';
  ref?: string;
  at: string;
  nodeHash?: string;
}

export const paymentJournal = new Log<PaymentJournal>('payments');

/**
 * Payments in the journal, one per transaction. Each is written before submission, so this includes a
 * payment whose answer from the node was lost; the node, not the journal, says whether it landed.
 */
export function journaledPayments(filter: (p: PaymentJournal) => boolean): PaymentJournal[] {
  const seen = new Map<string, PaymentJournal>();
  for (const p of paymentJournal.all()) if (filter(p)) seen.set(p.localHash, { ...seen.get(p.localHash), ...p });
  return [...seen.values()];
}

/**
 * Whether this facilitator already submitted a payment for bounty `commitment` that the chain has not
 * rejected: received, committed or finalized. A payment the node never saw does not count.
 */
export async function bountyPaymentInFlight(commitment: string): Promise<boolean> {
  for (const x of journaledPayments((e) => e.kind === 'bounty' && e.ref === commitment)) {
    let status: any;
    try {
      status = await grpc().getBlockItemStatus(TransactionHash.fromHexString(x.localHash));
    } catch {
      continue; // unknown to the node
    }
    if (status.status !== 'finalized') return true;
    const s = status.outcome?.summary;
    if (!(s?.type === 'accountTransaction' && s.transactionType === 'failed')) return true;
  }
  return false;
}

export type Policy = (payer: string, req: { payTo: string; amount: string; asset: string }, resource?: string) => Promise<{ kind: 'stake' | 'bounty'; ref: string }>;

const signKey = (role: string) => JSON.parse(readFileSync(join(keysDir, 'accounts', `${role}.export`), 'utf8')).value.accountKeys.keys['0'].keys['0'].signKey as string;

export function createFacilitator(policy: Policy) {
  const sponsor = account('sponsor').address;
  const stock = toConcordiumFacilitatorSigner(sponsor, signKey('sponsor'), { host: TESTNET.grpcHost, port: TESTNET.grpcPort, useTls: true, network: TESTNET.caip2 } as any);
  let pending: { kind: 'stake' | 'bounty'; ref: string; payTo: string; amount: string; asset: string } | undefined;
  const journaled = new Proxy(stock, {
    get(target, prop, receiver) {
      if (prop !== 'submitTransaction') {
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      }
      return async (json: Parameters<typeof stock.submitTransaction>[0]) => {
        const signable: any = Transaction.signableFromJSON(json);
        const localHash = createHash('sha256').update(Transaction.serializeBlockItem(Transaction.finalize(signable))).digest('hex');
        const entry: PaymentJournal = { localHash, payer: signable.header.sender.toString(), nonce: signable.header.nonce.toString(), at: new Date().toISOString(), ...pending };
        paymentJournal.append(entry); // durable before submission
        const nodeHash = await target.submitTransaction(json);
        if (nodeHash !== localHash) throw new Error(`hash mismatch: local ${localHash} node ${nodeHash}`);
        paymentJournal.append({ ...entry, nodeHash });
        return nodeHash;
      };
    },
  });
  const facilitator = new x402Facilitator().register(TESTNET.caip2 as any, new ExactConcordiumScheme({ signer: journaled, requireFinalization: true }));

  const payerOf = (payload: any): string => String(payload?.payload?.signedTransaction?.header?.sender ?? payload?.payload?.sender ?? '');
  const reqOf = (r: any) => ({ payTo: String(r.payTo), amount: String(r.amount), asset: String(r.asset || 'CCD') });

  let queue = Promise.resolve();
  return {
    sponsor,
    getSupported: async () => facilitator.getSupported(),
    async verify(payload: any, requirements: any) {
      const res: any = await facilitator.verify(payload, requirements);
      if (!res.isValid) return res;
      try {
        await policy(payerOf(payload), reqOf(requirements), String(payload?.resource?.url ?? ""));
      } catch (e) {
        return { isValid: false, invalidReason: 'sponsor_policy', invalidMessage: (e as Error).message, payer: payerOf(payload) };
      }
      return res;
    },
    /** Settlements run one at a time so each journal entry carries the right obligation. */
    settle(payload: any, requirements: any): Promise<any> {
      const run = async () => {
        const obligation = await policy(payerOf(payload), reqOf(requirements), String(payload?.resource?.url ?? ""));
        pending = { ...obligation, ...reqOf(requirements) };
        try {
          return await facilitator.settle(payload, requirements);
        } finally {
          pending = undefined;
        }
      };
      const p = queue.then(run, run);
      queue = p.then(
        () => undefined,
        () => undefined,
      );
      return p;
    },
  };
}
