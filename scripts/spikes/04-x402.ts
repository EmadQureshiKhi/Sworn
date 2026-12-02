/**
 * Spike 4: one sponsored x402 `exact` payment through our own facilitator, then an independent finality
 * check on the node. The facilitator's own settle result is logged but never trusted on its own
 * (x402 issue 4492: settle can report failure for a transaction that finalized).
 *
 * Roles: payer = hunter-agent (pays the stake), payTo = custodian (stake account), feePayer = sponsor.
 * Usage: tsx spikes/04-x402.ts [asset] [atomicAmount]   default: CCD 1000000 (1 CCD)
 */
import express from 'express';
import { readFileSync } from 'node:fs';
import { x402Facilitator } from '@x402/core/facilitator';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { x402Client } from '@x402/core/client';
import { decodePaymentResponseHeader, wrapFetchWithPayment } from '@x402/fetch';
import { paymentMiddleware } from '@x402/express';
import { ExactConcordiumScheme as FacilitatorScheme } from '@x402/concordium/exact/facilitator';
import { ExactConcordiumScheme as ServerScheme } from '@x402/concordium/exact/server';
import { ExactConcordiumScheme as ClientScheme } from '@x402/concordium/exact/client';
import { toConcordiumFacilitatorSigner } from '@x402/concordium';
import { AccountAddress, Transaction, TransactionHash, buildBasicAccountSigner } from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { account, grpc, keysDir, TESTNET } from '@sworn/chain';
import { join } from 'node:path';

const [asset = 'CCD', amount = '1000000'] = process.argv.slice(2);
const keyOf = (role: string) => {
  const exp = JSON.parse(readFileSync(join(keysDir, 'accounts', `${role}.export`), 'utf8'));
  return exp.value.accountKeys.keys['0'].keys['0'].signKey as string;
};
const sponsor = account('sponsor').address;
const payer = account('hunter-agent').address;
const payTo = account('custodian').address;

// --- facilitator (sponsor key lives only here) ---
// The stock signer is wrapped so every fully signed transaction is journaled, with its hash computed locally
// from the serialized block item, BEFORE it is submitted. Settlement is then confirmed from that journal on
// the node, never from what /settle reports (x402 issue 4492).
const journalDir = join(keysDir, '..', 'spikes');
mkdirSync(journalDir, { recursive: true });
const journal: { localHash: string; payer: string; nonce: string; at: string; nodeHash?: string }[] = [];
const stock = toConcordiumFacilitatorSigner(sponsor, keyOf('sponsor'), { host: TESTNET.grpcHost, port: TESTNET.grpcPort, useTls: true });
// Proxy: every signer method passes through unchanged except submitTransaction.
const journaled = new Proxy(stock, {
  get(target, prop, receiver) {
    if (prop !== 'submitTransaction') {
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    }
    return async (json: Parameters<typeof stock.submitTransaction>[0]) => {
    const signable: any = Transaction.signableFromJSON(json);
    const localHash = createHash('sha256').update(Transaction.serializeBlockItem(Transaction.finalize(signable))).digest('hex');
    const entry = { localHash, payer: signable.header.sender.toString(), nonce: signable.header.nonce.toString(), at: new Date().toISOString() } as (typeof journal)[number];
    journal.push(entry);
    writeFileSync(join(journalDir, 'spike4-journal.json'), JSON.stringify(journal, null, 2)); // durable before submit
    const nodeHash = await target.submitTransaction(json);
    entry.nodeHash = nodeHash;
    writeFileSync(join(journalDir, 'spike4-journal.json'), JSON.stringify(journal, null, 2));
    if (nodeHash !== localHash) throw new Error(`hash mismatch: local ${localHash} node ${nodeHash}`);
    return nodeHash;
    };
  },
});
const facilitator = new x402Facilitator().register(
  TESTNET.caip2 as any,
  new FacilitatorScheme({ signer: journaled, requireFinalization: true }),
);
const fac = express().use(express.json());
fac.get('/supported', (_req, res) => { res.json(facilitator.getSupported()); });
fac.post('/verify', async (req, res) => { res.json(await facilitator.verify(req.body.paymentPayload, req.body.paymentRequirements)); });
fac.post('/settle', async (req, res) => {
  try {
    const out = await facilitator.settle(req.body.paymentPayload, req.body.paymentRequirements);
    console.log('[facilitator] settle result:', JSON.stringify(out));
    res.json(out);
  } catch (e) {
    console.log('[facilitator] settle threw:', (e as Error).message);
    res.status(500).json({ error: (e as Error).message });
  }
});
const facServer = fac.listen(4402);

// --- seller (the stake endpoint) ---
const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: 'http://localhost:4402' })).register(
  TESTNET.caip2 as any,
  new ServerScheme(),
);
const seller = express();
seller.use(
  paymentMiddleware(
    {
      'POST /stake': {
        accepts: [{ scheme: 'exact', network: TESTNET.caip2 as any, payTo, price: { amount, asset } as any }],
        description: 'Sworn spike stake',
        mimeType: 'application/json',
      },
    },
    resourceServer,
  ),
);
seller.post('/stake', (_req, res) => { res.json({ ok: true, staked: { asset, amount } }); });
const sellerServer = seller.listen(4403);

// --- buyer (hunter-agent key only) with explicit spend controls ---
const client = new x402Client().setSpendControls({
  allowedAssets: [{ network: TESTNET.caip2 as any, asset, maxAmountPerPayment: '5000000' }],
});
client.register(TESTNET.caip2 as any, new ClientScheme({ accountAddress: AccountAddress.fromBase58(payer), signer: buildBasicAccountSigner(keyOf('hunter-agent')) }) as any);
const pay = wrapFetchWithPayment(fetch, client);

try {
  await new Promise((r) => setTimeout(r, 500));
  const res = await pay('http://localhost:4403/stake', { method: 'POST' });
  console.log(`[buyer] HTTP ${res.status}`, await res.text());
  const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
  const settle: any = header ? decodePaymentResponseHeader(header) : undefined;
  console.log('[buyer] payment response:', JSON.stringify(settle));
  // Confirm from the journal (payer, nonce, locally computed hash), not from the settle response.
  const entry = journal.find((j) => j.payer === payer);
  if (!entry) throw new Error('No journaled transaction for the payer');
  console.log(`[journal] payer ${entry.payer} nonce ${entry.nonce} local hash ${entry.localHash}; node returned the same hash: ${entry.nodeHash === entry.localHash}; settle response agrees: ${settle?.transaction === entry.localHash}`);
  const nextNonce = (await grpc().getNextAccountNonce(AccountAddress.fromBase58(payer))).nonce;
  console.log(`[journal] payer's next nonce is now ${nextNonce} (journaled nonce ${entry.nonce} is used)`);
  const hash = entry.localHash;

  // Independent check on the node.
  const out: any = await grpc().waitForTransactionFinalization(TransactionHash.fromHexString(hash));
  const s = out.summary;
  const transfer = (s.transfer ?? s.events?.find?.((e: any) => e.tag === 'Transferred')) as any;
  const sponsorDetails = s.sponsorDetails ?? s.sponsor;
  console.log(
    JSON.stringify(
      {
        finalized: true,
        sender: s.sender?.toString(),
        transactionType: s.transactionType,
        to: transfer?.to?.toString?.() ?? transfer?.to,
        amount: transfer?.amount?.toString?.() ?? transfer?.amount,
        senderPaid: s.cost?.toString(),
        sponsor: sponsorDetails,
        energy: s.energyCost?.value?.toString(),
      },
      (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
      1,
    ),
  );
} finally {
  facServer.close();
  sellerServer.close();
}
