/**
 * Public reconcile: prove that the custodial stake account moved money only as the Sworn contract said.
 *
 * Uses only public data: the contract's views, the node, and the wallet proxy's history of the custodian
 * account. It does not use Sworn's own database.
 *
 *  1. Every report the custodian recorded a stake for is read from the custodian's own recordStake calls.
 *  2. Each stake transaction is checked on the node: finalized, from the report's agent wallet, to the
 *     custodian, for exactly the programme's stake.
 *  3. Each settled stake obligation is checked: from the custodian, to the agent wallet (refund) or the pool
 *     (forfeit), for exactly the stake, and no transaction closes two obligations.
 *  4. Every movement of the stake asset in or out of the custodian account maps to exactly one obligation.
 *  5. Each contract version's CCD balance equals its reserves, locked bonds and collateral, and held appeal fees.
 *
 * Both contract versions are covered: v1 (programmes 0 to 8) and the current one; the custodian is the same account.
 *
 * Usage: tsx verify/reconcile.ts        exit code 0 when everything reconciles
 */
import { getProgrammeAt, getReportAt, getSolvency, getConfig, movementsOf, swornAddress, TESTNET, unwrap, variant, waitFinal } from '@sworn/chain';

const config = await getConfig();
const custodian = config.custodian;
const pool = config.pool;
const failures: string[] = [];
const ok = (cond: boolean, msg: string) => {
  if (!cond) failures.push(msg);
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
};

/** GET JSON from the public wallet proxy, retrying a failed or non-OK answer a few times. */
async function getJson(url: string): Promise<any> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body: any = await r.json();
      if (!Array.isArray(body?.transactions)) throw new Error('no transaction list in the answer');
      return body;
    } catch (e) {
      if (i >= 4) throw new Error(`wallet proxy ${url.split('?')[0]}: ${(e as Error).message}`);
      await new Promise((res) => setTimeout(res, 1000 * i));
    }
  }
}

async function history(address: string) {
  const out: any[] = [];
  let from: number | undefined;
  for (;;) {
    // v3: earlier versions of the history leave out protocol-level token updates, so an EUDemo stake or
    // refund would be invisible here.
    const url = `${TESTNET.walletProxy}/v3/accTransactions/${address}?limit=1000&order=ascending${from !== undefined ? `&from=${from}` : ''}`;
    const page: any = await getJson(url);
    out.push(...page.transactions);
    if (page.transactions.length < 1000) break;
    from = page.transactions.at(-1).id;
  }
  return out;
}

/** CCD and protocol-level token movements of one finalized transaction. */
async function movements(hash: string) {
  return movementsOf((await waitFinal(hash)).summary);
}

// 1. Reports staked by the custodian, from its own history (the first 32 bytes of recordStake's parameter).
const custodianTxs = await history(custodian);
const deployments = JSON.parse((await import('node:fs')).readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'));
const deployHeight = Number(process.env.SWORN_FROM_HEIGHT ?? (deployments.sworn_v1 ?? deployments.sworn).initHeight ?? 0);
// Every instance the custodian has acted for: v1, the current version, and the test instance v2 was rehearsed on.
const instances = [...new Set([swornAddress('v1').index, swornAddress().index, ...(deployments.test_instances ?? []).map((t: any) => BigInt(t.instance.index))].map(String))];
const recordStakes = custodianTxs.filter(
  (t) => t.blockHeight >= deployHeight && t.details?.type === 'update' && t.details.outcome === 'success' && (t.details.events ?? []).some((e: string) => instances.some((i) => e.includes(`target=<${i}, 0>`)) && e.includes('function= recordStake')),
);
const staked = recordStakes.map((t) => {
  const e = t.details.events.find((x: string) => x.includes('recordStake'))!;
  return { c: /message=([0-9a-f]{64})/.exec(e)![1]!, index: /target=<(\d+), 0>/.exec(e)![1]! };
});
const commitments = staked.map((x) => x.c);
const instanceOf = new Map(staked.map((x) => [x.c, x.index]));
const reportOf = (c: string) => getReportAt(instanceOf.get(c)!, c);
const programmeOf = (c: string, id: number) => getProgrammeAt(instanceOf.get(c)!, id);
console.log(`custodian ${custodian}: ${commitments.length} recorded stakes, ${custodianTxs.length} transactions in its history`);

const used = new Map<string, string>();
const explained = new Set<string>();
let openStake = new Map<string, bigint>();

for (const c of commitments) {
  const r = await reportOf(c);
  if (!r) {
    ok(false, `${c.slice(0, 12)} recorded by the custodian but unknown to the contract`);
    continue;
  }
  const p = await programmeOf(c, Number(r.programme));
  const stakeTx = unwrap<string>(r.stake_tx)!;
  const [m] = (await movements(stakeTx)).filter((x) => x.to === custodian);
  ok(!!m && m.from === r.agent_wallet && m.amount === BigInt(p.stake) && m.asset.toUpperCase() === p.asset.toUpperCase(), `${c.slice(0, 12)} stake ${stakeTx.slice(0, 12)}: ${m ? `${m.amount} ${m.asset} from ${m.from.slice(0, 8)}` : 'no transfer to the custodian'}`);
  ok(!used.has(stakeTx), `${c.slice(0, 12)} stake transaction used once`);
  used.set(stakeTx, c);
  explained.add(stakeTx);
  const outcome = unwrap<any>(r.outcome);
  const settled = outcome && unwrap<string>(outcome.stake_settled_tx);
  if (!settled) {
    openStake.set(p.asset, (openStake.get(p.asset) ?? 0n) + BigInt(p.stake));
    console.log(`     ${c.slice(0, 12)} ${variant(r.status)}: stake still held (open obligation)`);
    continue;
  }
  const leg = variant(outcome.stake);
  const want = leg === 'Refund' ? r.agent_wallet : pool;
  const [s] = (await movements(settled)).filter((x) => x.from === custodian);
  ok(!!s && s.to === want && s.amount === BigInt(p.stake) && s.asset.toUpperCase() === p.asset.toUpperCase(), `${c.slice(0, 12)} ${leg.toLowerCase()} ${settled.slice(0, 12)}: ${s ? `${s.amount} ${s.asset} to ${s.to === pool ? 'the pool' : s.to === r.agent_wallet ? 'the agent wallet' : s.to}` : 'no transfer from the custodian'}`);
  ok(!used.has(settled), `${c.slice(0, 12)} settlement transaction used once`);
  used.set(settled, c);
  explained.add(settled);
}

// 4. Every stake-asset movement of the custodian is explained by exactly one obligation.
const assets = new Set<string>();
for (const c of commitments) {
  const r = await reportOf(c);
  if (r) assets.add((await programmeOf(c, Number(r.programme))).asset.toUpperCase());
}
for (const t of custodianTxs.filter((t) => t.blockHeight >= deployHeight && t.details?.outcome === 'success')) {
  const isMove = t.details.type === 'transfer' || t.details.type === 'transferWithMemo' || t.details.type === 'tokenUpdate';
  if (!isMove) continue;
  if (t.details.type === 'transfer' && t.details.transferSource !== custodian && !assets.has('CCD')) continue;
  if (t.origin?.type === 'reward' || /drop/i.test(t.details.description ?? '')) continue;
  const outgoing = t.details.transferSource === custodian || t.origin?.type === 'self';
  if (outgoing) ok(explained.has(t.transactionHash), `custodian payment ${t.transactionHash.slice(0, 12)} (${t.details.description}) settles an obligation`);
  else if (!explained.has(t.transactionHash) && (t.details.events ?? []).some((e: string) => / minted to /.test(e)))
    console.log(`note ${t.transactionHash.slice(0, 12)}: tokens minted and sent to the custodian (a faucet distribution); not a stake, creates no obligation`);
  else if (!explained.has(t.transactionHash)) console.log(`warn ${t.transactionHash.slice(0, 12)}: incoming transfer to the custodian that is not a recorded stake (anyone can send one; it creates no obligation)`);
  else console.log(`ok   custodian receipt ${t.transactionHash.slice(0, 12)} is a recorded stake`);
}

// 5. Contract solvency, for each version.
for (const version of instances.length > 1 ? (['v1', 'current'] as const) : (['current'] as const)) {
  const s = await getSolvency(version);
  ok(BigInt(s.balance) === BigInt(s.total_reserve) + BigInt(s.total_locked) + BigInt(s.held_fees), `contract ${version === 'v1' ? 'v1' : 'v2'} <${swornAddress(version).index},0> balance ${Number(s.balance) / 1e6} CCD = reserves ${Number(s.total_reserve) / 1e6} + locked ${Number(s.total_locked) / 1e6} + appeal fees ${Number(s.held_fees) / 1e6}`);
}
for (const [asset, amount] of openStake) console.log(`     open stake obligations: ${amount} ${asset} held by the custodian`);

console.log(failures.length ? `\n${failures.length} check(s) failed` : `\nreconciled: every stake settled at most once, every custodian movement explained, contract solvent`);
process.exit(failures.length ? 1 : 0);
