/** Commit, stake and deliver one report: shared by the hunting agent and the junk reporter. */
import { signMessage } from '@concordium/web-sdk';
import { bundleHash, canonicalJson, commitment, explorerTx, findingKey, getConfig, getMandate, getReport, unwrap, variant, mcp, newSalt, seal, sha256Hex, signerFor, TESTNET, type ReportBundle, type Terms } from '@sworn/chain';
import { api, sponsoredCall } from './api.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { privateDir, readJson, say, stringify, writeJson } from './common.js';

export interface Submitted {
  commitment: string;
  salt: string;
  commit_tx: string;
  stake_tx?: string;
  receipt: unknown;
}

async function payStake(terms: Terms, walletRole: string, url: string, body: unknown) {
  const { x402Client } = await import('@x402/core/client');
  const { wrapFetchWithPayment, decodePaymentResponseHeader } = await import('@x402/fetch');
  const { ExactConcordiumScheme } = await import('@x402/concordium/exact/client');
  const me = signerFor(walletRole);
  // Recipient allow list: a stake goes only to the custodian the Sworn contract names in its own config (never an
  // address taken from the 402 or the terms). With Protocol-Level Locks this becomes the lock's recipient list.
  const custodian = (await getConfig()).custodian;
  const selector = (_v: number, reqs: any[]) => {
    const ok = reqs.find((r) => r.payTo === custodian && String(r.amount) === String(terms.stake.amount) && (r.asset || 'CCD').toUpperCase() === terms.stake.asset.toUpperCase());
    if (!ok) throw new Error(`the stake asked for is not ${terms.stake.amount} ${terms.stake.asset} to the contract's custodian ${custodian}: ${stringify(reqs)}`);
    return ok;
  };
  // Spend controls: pay only this programme's stake, in its asset, never more.
  const client = new x402Client(selector as any).setSpendControls({ allowedAssets: [{ network: TESTNET.caip2 as any, asset: terms.stake.asset, maxAmountPerPayment: terms.stake.amount }] } as any);
  client.register(TESTNET.caip2 as any, new ExactConcordiumScheme({ accountAddress: me.address, signer: me.signer }) as any);
  const res = await wrapFetchWithPayment(fetch, client)(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
  return { status: res.status, body: (await res.json().catch(() => undefined)) as any, settle: (header ? decodePaymentResponseHeader(header) : undefined) as any };
}

/**
 * Cumulative spend control on top of x402's per-payment cap: an agent's stakes in one asset over the last 24 hours may
 * not exceed a budget its owner sets (SWORN_STAKE_BUDGET, in whole units of the asset; ten stakes' worth by default).
 * The ledger is the agent's own record of what it paid; it is checked before the sponsored commitment, so a run that
 * would go over the budget spends nothing at all.
 */
type Spend = { at: number; asset: string; amount: string; programme: number; commitment: string };
const DAY = 24 * 60 * 60_000;
const spendFile = (role: string) => join(privateDir(role), 'spend.json');
function spentToday(role: string, asset: string): bigint {
  const all: Spend[] = existsSync(spendFile(role)) ? readJson(spendFile(role)) : [];
  return all.filter((x) => x.asset === asset && Date.now() - x.at < DAY).reduce((t, x) => t + BigInt(x.amount), 0n);
}
function checkBudget(role: string, terms: Terms) {
  const asset = terms.stake.asset.toUpperCase();
  const stake = BigInt(terms.stake.amount);
  const env = process.env.SWORN_STAKE_BUDGET;
  const budget = env ? BigInt(Math.round(Number(env) * 10 ** terms.stake.decimals)) : stake * 10n;
  const spent = spentToday(role, asset);
  if (spent + stake > budget) {
    const unit = (v: bigint) => `${Number(v) / 10 ** terms.stake.decimals} ${asset}`;
    throw new Error(`stake budget reached: ${unit(spent)} staked in the last 24 hours, budget ${unit(budget)} (SWORN_STAKE_BUDGET); not committing`);
  }
}
function recordSpend(role: string, terms: Terms, commitment: string) {
  const all: Spend[] = existsSync(spendFile(role)) ? readJson(spendFile(role)) : [];
  all.push({ at: Date.now(), asset: terms.stake.asset.toUpperCase(), amount: String(terms.stake.amount), programme: terms.programme.id, commitment });
  writeJson(spendFile(role), all.filter((x) => Date.now() - x.at < 7 * DAY));
}

export async function submitReport(role: string, terms: Terms, agent: { tokenId: number; wallet: string }, walletRole: string, bundle: ReportBundle, claimsUrl?: string): Promise<Submitted> {
  const programme = terms.programme.id;
  const registry: any = await mcp('agent_of', { token_id: agent.tokenId });
  if (registry.agent_wallet !== agent.wallet || registry.status !== 'Active') throw new Error('the agent is not Active with this wallet in the registry');
  checkBudget(role, terms);
  // The owner's mandate on chain is the agent's licence to report here; without room in it, nothing is spent.
  const m = await getMandate(agent.tokenId, programme);
  if (!m || Number(m.open) >= Number(m.max_open) || new Date(m.expires_at).getTime() < Date.now()) {
    throw new Error(`no room in the owner's mandate for programme ${programme} (${m ? `${m.open}/${m.max_open} open, until ${m.expires_at}` : 'none set'}); the owner runs owner.ts mandate`);
  }
  if (!bundle.finding_id) throw new Error('a v2 report needs a finding_id');
  const salt = newSalt();
  const bh = bundleHash(bundle);
  const c = commitment({ programme, agentToken: agent.tokenId, agentWallet: agent.wallet, salt, bundleHash: Buffer.from(bh, 'hex') }).toString('hex');
  const finding_key = findingKey(salt, bundle.finding_id);
  const committed = await sponsoredCall('commitReport', { programme, agent_token: agent.tokenId, commitment: c, finding_key }, walletRole, { agentToken: agent.tokenId });
  say(role, `  committed ${c.slice(0, 16)} from the agent wallet ${explorerTx(committed.hash)}`);
  const ch = await api(`/programmes/${programme}/challenge`, { body: { agent_token: agent.tokenId } });
  const me = signerFor(walletRole);
  const challenge_signature = await signMessage(me.address, ch.message, me.signer);
  const sealed = seal(terms.encryption_key, Buffer.from(canonicalJson({ bundle, salt: salt.toString('hex') })));
  const body = { commitment: c, challenge_nonce: ch.nonce, challenge_signature, sealed, sealed_hash: sha256Hex(canonicalJson(sealed)), claims_url: claimsUrl, commit_tx: committed.hash };
  // The commitment is in the payment's resource URL, so the facilitator ties this stake to exactly this report.
  const paid = await payStake(terms, walletRole, `${terms.sworn_api}/programmes/${programme}/reports?commitment=${c}`, body);
  if (paid.settle?.transaction) recordSpend(role, terms, c);
  if (paid.status !== 200) {
    // A lost or garbled answer after the payment settled must not read as a refusal: the chain decides. The custodian
    // records a stake only once the payment is final, so a recorded stake here means the submission went through.
    for (let i = 0; i < 12 && paid.status !== 200; i++) {
      await new Promise((r) => setTimeout(r, 10_000));
      const onchain = await getReport(c, programme);
      if (onchain && variant(onchain.status) !== 'Committed') {
        if (!paid.settle?.transaction) recordSpend(role, terms, c);
        say(role, `  the service answered ${paid.status}, but the stake is recorded on chain (${unwrap(onchain.stake_tx)}); delivered`);
        return { commitment: c, salt: salt.toString('hex'), commit_tx: committed.hash, stake_tx: unwrap<string>(onchain.stake_tx), receipt: undefined };
      }
    }
    throw new Error(`submission refused: ${paid.status} ${stringify(paid.body)}`);
  }
  say(role, `  staked ${Number(terms.stake.amount) / 10 ** terms.stake.decimals} ${terms.stake.asset} over x402 (fee sponsored) and delivered sealed to the programme`);
  return { commitment: c, salt: salt.toString('hex'), commit_tx: committed.hash, stake_tx: paid.settle?.transaction, receipt: paid.body?.receipt };
}
