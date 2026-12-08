/**
 * Paying a valid report's bounty, as an agent: the programme's triage agent pays from its own low-balance registry
 * wallet (the programme owner funds it), so a bounty is an agent paying an agent. The owner's account can still pay
 * as a fallback (`programme.ts pay`).
 *
 * The payer deals only with an agent it has checked on chain (trusted registry, active, card URL and bytes, owner,
 * and the wallet the report was committed from) and pays only a recipient on its allow list: the registry wallet of
 * an agent this programme owes a bounty to. That list is what a Protocol-Level Lock's recipients will be once Locks
 * ship. Spend controls: the exact amount the contract records, in the programme's asset, and a 24-hour budget.
 * The claim goes over A2A with the a2a-x402 extension when the agent's pinned card names an A2A endpoint, else over
 * plain HTTP x402 at the claims URL the agent gave with its report.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { explorerTx, getEligibility, getProgramme, getReport, paymentTo, requireAgent, signerFor, TESTNET, unwrap, variant, waitFinal } from '@sworn/chain';
import { a2aEndpoint, message03, sendMessage } from './a2a-protocol.js';
import { API, privateDir, readJson, say, stringify, writeJson } from './common.js';

type Paid = { at: number; asset: string; amount: string; commitment: string };
const DAY = 24 * 60 * 60_000;

/** The payer's own 24-hour ledger: SWORN_PAYOUT_BUDGET whole units of the asset, ten bounties' worth by default. */
function checkPayoutBudget(role: string, asset: string, amount: bigint) {
  const file = join(privateDir(role), 'payouts.json');
  const all: Paid[] = existsSync(file) ? readJson(file) : [];
  const spent = all.filter((x) => x.asset === asset && Date.now() - x.at < DAY).reduce((t, x) => t + BigInt(x.amount), 0n);
  const env = process.env.SWORN_PAYOUT_BUDGET;
  const budget = env ? BigInt(Math.round(Number(env) * 1e6)) : amount * 10n;
  if (spent + amount > budget) throw new Error(`payout budget reached: ${spent} paid in the last 24 hours, budget ${budget} (SWORN_PAYOUT_BUDGET)`);
  return (commitment: string) => writeJson(file, [...all.filter((x) => Date.now() - x.at < 7 * DAY), { at: Date.now(), asset, amount: String(amount), commitment }]);
}

/**
 * A bounty payment for this report that already landed: the facilitator journals every payment it settles before
 * submitting it, and the node says whether it is final and what it moved. A lost or garbled settle answer must never
 * lead to paying again.
 */
export async function landedBountyPayment(commitment: string, payee: string, asset: string, amount: bigint): Promise<string | undefined> {
  const journal = await fetch(`${API}/journal`).then((r) => (r.ok ? r.json() : { payments: [] })).catch(() => ({ payments: [] }));
  const hashes = [...new Set(((journal as any).payments as any[]).filter((p) => p.kind === 'bounty' && p.ref === commitment).map((p) => p.localHash as string))];
  for (const h of hashes) {
    const f = await waitFinal(h).catch(() => undefined);
    const pay = f && paymentTo(f.summary, payee, asset);
    if (pay && pay.amount >= amount) return h;
  }
  return undefined;
}

export async function payBounty(role: string, signerRole: string, commitment: string, programmeId: number): Promise<string | undefined> {
  const { x402Client } = await import('@x402/core/client');
  const { ExactConcordiumScheme } = await import('@x402/concordium/exact/client');
  const report = await getReport(commitment, programmeId);
  if (!report) throw new Error('No such report');
  const outcome = unwrap<any>(report.outcome);
  const bounty = outcome && unwrap<any>(outcome.bounty);
  if (!bounty) throw new Error(`Report ${commitment} has no bounty owed (status ${variant(report.status)})`);
  if (unwrap(bounty.settled_tx) || bounty.collateral_paid || bounty.lapsed) throw new Error('Bounty already settled');
  const p = await getProgramme(programmeId);
  if (Number(report.programme) !== programmeId) throw new Error(`report ${commitment.slice(0, 12)} belongs to programme ${report.programme}`);
  const elig = await getEligibility(programmeId, report.agent_owner);
  if (!elig || new Date(elig.expires_at).getTime() < Date.now()) throw new Error(`Owner ${report.agent_owner} has no valid eligibility proof for this programme`);
  const agent = await requireAgent(Number(report.agent_token), { wallet: report.agent_wallet });
  say(role, `agent ${report.agent_token} checked on chain: ${agent.checks.map((c) => c.name).join(', ')}`);
  const amount = String(bounty.amount);
  const already = await landedBountyPayment(commitment, report.agent_wallet, p.asset, BigInt(amount));
  if (already) {
    say(role, `a payment for this bounty already landed (${explorerTx(already)}); not paying again`);
    return already;
  }
  const record = checkPayoutBudget(role, p.asset.toUpperCase(), BigInt(amount));
  const allowList = new Set([report.agent_wallet]);
  const client = new x402Client(((_v: number, reqs: any[]) => {
    const ok = reqs.find((r) => allowList.has(r.payTo) && String(r.amount) === amount && (r.asset || 'CCD').toUpperCase() === p.asset.toUpperCase());
    if (!ok) throw new Error(`the payment asked for is not ${amount} ${p.asset} to an allowed recipient: ${stringify(reqs)}`);
    return ok;
  }) as any).setSpendControls({ allowedAssets: [{ network: TESTNET.caip2 as any, asset: p.asset, maxAmountPerPayment: amount }] } as any);
  const me = signerFor(signerRole);
  client.register(TESTNET.caip2 as any, new ExactConcordiumScheme({ accountAddress: me.address, signer: me.signer }) as any);
  say(role, `paying ${amount} ${p.asset} from ${me.address.toString()} to the agent wallet ${report.agent_wallet}`);

  const endpoint = process.env.SWORN_HUNTER_CLAIMS ? undefined : a2aEndpoint(agent.card);
  try {
    const tx = endpoint ? await payOverA2A(role, endpoint, commitment, client) : await payOverHttp(role, commitment, client, agent.card);
    if (tx) record(commitment);
    return tx;
  } catch (e) {
    // The answer can fail after the payment settled (a node error while confirming finality): the chain decides.
    await new Promise((r) => setTimeout(r, 15_000));
    const landed = await landedBountyPayment(commitment, report.agent_wallet, p.asset, BigInt(amount));
    if (landed) {
      record(commitment);
      say(role, `the claim answered with an error, but the payment landed (${explorerTx(landed)})`);
      return landed;
    }
    throw e;
  }
}

/** a2a-x402, client side: ask the agent for the claim, sign the payment it asks for, send it back on the same task. */
async function payOverA2A(role: string, endpoint: string, commitment: string, client: any) {
  say(role, `claiming over A2A at ${endpoint}`);
  const asked = await sendMessage(endpoint, message03([{ data: { skill: 'bounty-claim', commitment } }]));
  if (asked.state !== 'input-required' || asked.metadata?.['x402.payment.status'] !== 'payment-required') throw new Error(`the agent did not ask for payment: ${asked.state} ${asked.text}`);
  const payload = await client.createPaymentPayload(asked.metadata['x402.payment.required']);
  const done = await sendMessage(endpoint, message03([{ text: 'Payment authorization for the bounty.' }], { taskId: asked.id, contextId: asked.contextId, metadata: { 'x402.payment.status': 'payment-submitted', 'x402.payment.payload': payload } }));
  const receipt = (done.metadata?.['x402.payment.receipts'] as any[] | undefined)?.[0];
  if (done.state !== 'completed' || done.metadata?.['x402.payment.status'] !== 'payment-completed' || !receipt?.transaction) {
    throw new Error(`bounty for ${commitment.slice(0, 12)} not paid: ${done.state} ${done.metadata?.['x402.payment.error'] ?? ''} ${done.text}`);
  }
  say(role, `bounty paid over A2A ${explorerTx(receipt.transaction)} (finality is confirmed by the payee and the facilitator journal, not by this answer)`);
  return receipt.transaction as string;
}

/** Plain HTTP x402 at the claims URL the agent gave: a claim that fails before anything is settled is retried. */
async function payOverHttp(role: string, commitment: string, client: any, card: any) {
  const { wrapFetchWithPayment, decodePaymentResponseHeader } = await import('@x402/fetch');
  const record = await (await fetch(`${API}/reports/${commitment}`)).json().catch(() => ({}));
  const claimsBase: string | undefined = process.env.SWORN_HUNTER_CLAIMS ?? findKey(card, 'swornClaims') ?? record?.claims_url;
  if (!claimsBase) throw new Error('Agent card names no claims endpoint (set SWORN_HUNTER_CLAIMS)');
  const claim = wrapFetchWithPayment(fetch, client);
  for (let attempt = 1; ; attempt++) {
    const res = await claim(`${claimsBase.replace(/\/$/, '')}/claims/${commitment}`);
    const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
    const settle: any = header ? decodePaymentResponseHeader(header) : undefined;
    say(role, `bounty claim answered ${res.status}: ${await res.text()}`);
    if (settle?.transaction) {
      say(role, `bounty paid ${explorerTx(settle.transaction)} (finality is confirmed by the payee and the facilitator journal, not by this response)`);
      return settle.transaction as string;
    }
    if (settle || attempt >= 4) throw new Error(`bounty for ${commitment.slice(0, 12)} not paid; check the facilitator journal before paying again`);
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
}

function findKey(v: any, key: string): string | undefined {
  if (!v || typeof v !== 'object') return undefined;
  if (typeof v[key] === 'string') return v[key];
  for (const x of Object.values(v)) {
    const f = findKey(x, key);
    if (f) return f;
  }
  return undefined;
}
