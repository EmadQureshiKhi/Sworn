/**
 * End-to-end run on Concordium testnet (contract v2), each role in its own process with only its own keys:
 *
 *   arbiter         accepts the appointment on chain (once per programme)
 *   owners          sign each agent's mandate for the programme on chain
 *   hunting agent   hunt (unless findings are already confirmed), then commit, stake and deliver each
 *   junk reporter   one confident report about an entrypoint it never checked
 *   triage agent    acknowledges delivery (locking its bond), has a model read each report against the code, and
 *                   posts a bonded verdict on every report
 *   hunter's owner  reads each verdict, appeals the ones its agent's own evidence contradicts, and proves payout
 *                   eligibility (owner.ts, with the owner's key only)
 *   arbiter         reviews each appeal (oracle replay; a model's second opinion for review findings) and applies
 *                   the recommendation
 *   triage agent    pays each valid bounty from its own wallet over A2A once the verdicts are final
 *   Sworn service   (already running) records stakes, finalizes, refunds or forfeits, closes undisputed assertions
 *
 * Each role runs with a keys directory that holds only its own key files.
 * The owner's approvals (--yes) and the arbiter's decision (--apply, the recommendation) are scripted here;
 * interactively, each asks a person.
 * Needs the Sworn service on SWORN_API (default http://localhost:4300). Bounties are claimed over A2A at the endpoint
 * the hunting agent's pinned card names (SWORN_HUNTER_CLAIMS forces the plain HTTP claim server instead). Writes a public summary with every transaction to deployments/e2e-<programme>.json.
 *
 * Usage: tsx e2e.ts [--programme N] [--skip-hunt] [--until verdicts]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetBalance, explorerTx, getEligibility, getMandate, getProgramme, getReport, unwrap, variant } from '@sworn/chain';

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const value = (n: string, d: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1]! : d);
const P = value('programme', '0');
const API = process.env.SWORN_API ?? 'http://localhost:4300';
const root = new URL('..', import.meta.url).pathname;

import { api, role, until } from './lib/roles.js';
const run = role(P, API);

const health = await api(API, '/health');
if (!health.ok) throw new Error('Sworn service is not healthy');
console.log(`Sworn service up; contract <${health.contract.index},${health.contract.subindex}>; sponsor holds ${health.sponsor.ccd} CCD`);

const findingsDir = join(root, 'internal', 'hunter', `programme-${P}`);
const pending = () => (existsSync(findingsDir) ? readdirSync(findingsDir).filter((f) => f.startsWith('finding-')).map((f) => JSON.parse(readFileSync(join(findingsDir, f), 'utf8'))) : []);
// --since <ISO time> resumes a run: it skips submission and picks up every report submitted after that time.
const since = argv.includes('--since') ? value('since', '') : new Date().toISOString();
const d0 = await api(API, '/deployments');
if (!(await getProgramme(Number(P)))?.arbiter_accepted) run('arbiter.ts', 'accept');
if (!(await getMandate(d0.agents['hunting-agent'].tokenId, Number(P)))) run('owner.ts', 'mandate', '--yes', '--max', '8');
if (!(await getMandate(d0.agents['junk-agent'].tokenId, Number(P)))) run('junk-owner', 'mandate', '--yes', '--max', '4');
if (!argv.includes('--since')) {
  if (!flag('skip-hunt') || !pending().some((f) => !f.submitted)) run('hunter.ts', 'hunt');
  run('hunter.ts', 'submit', '--yes');
  run('junk.ts', 'submit');
}
const mine = ((await api(API, `/reports?programme=${P}`)) as any[]).filter((r) => r.submitted_at >= since).map((r) => r.commitment as string);
console.log(`run started ${since}`);
console.log(`${mine.length} new reports`);

await until('stakes recorded on chain', async () => {
  const states = await Promise.all(mine.map(async (c) => variant((await getReport(c))?.status)));
  return states.every((s) => s !== 'Committed') || undefined;
});
run('triage.ts', 'run');
// The hunting agent checks the triage agent on chain and asks it for each verdict over A2A.
run('hunter.ts', 'ask-verdicts');
if (value('until', '') === 'verdicts') {
  // Leave the verdicts open, for a person to appeal or prove eligibility from the account page with a real wallet.
  for (const c of mine) console.log(`  ${c.slice(0, 12)} ${variant(unwrap<any>((await getReport(c))?.verdict)?.verdict)}, open to appeal until ${unwrap<any>((await getReport(c))?.verdict)?.appeal_due}`);
  console.log('stopped after the verdicts (--until verdicts); nothing appealed, nothing recorded in deployments/');
  process.exit(0);
}

// The owner reads each verdict and appeals the ones its agent's own evidence contradicts; the arbiter reviews each.
run('owner.ts', 'review', '--apply', '--yes');
for (const c of mine) {
  if (variant((await getReport(c))?.status) === 'Appealed') run('arbiter.ts', 'review', c, '--apply');
}
const owner = (await api(API, '/deployments')).agents['hunting-agent'].owner;
if (!(await getEligibility(Number(P), owner))) run('owner.ts', 'prove-eligibility');

await until('every verdict final and every stake settled', async () => {
  const rs = await Promise.all(mine.map((c) => getReport(c)));
  return rs.every((r) => variant(r?.status) === 'Final' && unwrap(unwrap<any>(r?.outcome)?.stake_settled_tx)) || undefined;
});
// The triage agent pays each owed bounty from its own wallet over A2A to the hunting agent's keyless endpoint; the
// hunting agent's own process confirms receipt as payee.
const owed = (await Promise.all(mine.map(async (c) => unwrap<any>(unwrap<any>((await getReport(c))?.outcome)?.bounty)))).filter((b) => b && !unwrap(b.settled_tx) && !b.collateral_paid && !b.lapsed);
if (owed.length) {
  const p = await getProgramme(Number(P));
  const need = owed.reduce((t, b) => t + BigInt(b.amount), 0n);
  const have = await assetBalance(p.asset, d0.agents['triage-agent'].wallet);
  // The owner tops up its paying agent's wallet to what it owes now: the agent never holds more than it needs.
  if (have < need) run('programme.ts', 'fund-agent', String(Number(need - have) / 1e6));
  run('triage.ts', 'run', '--pay');
}
run('hunter.ts', 'confirm-bounties');
await until('bounties confirmed on chain', async () => {
  const rs = await Promise.all(mine.map((c) => getReport(c)));
  return rs.every((r) => {
    const b = unwrap<any>(unwrap<any>(r?.outcome)?.bounty);
    return !b || unwrap(b.settled_tx) || b.collateral_paid || b.lapsed;
  }) || undefined;
});

const summary: any = { programme: Number(P), contract_version: 'v2', at: new Date().toISOString(), contract: health.contract, reports: [] };
for (const c of mine) {
  const rec = await api(API, `/reports/${c}`);
  const r = rec.onchain;
  const o = unwrap<any>(r.outcome);
  const b = unwrap<any>(o?.bounty);
  summary.reports.push({
    commitment: c,
    agent: Number(r.agent_token),
    finding_key: r.finding_key,
    rule: rec.reasons?.rule,
    model: rec.reasons?.model?.name,
    first_verdict: variant(unwrap<any>(r.verdict)?.verdict),
    final_verdict: variant(unwrap<any>(o?.verdict)),
    reason: variant(o?.reason),
    commit_tx: rec.commit_tx,
    stake_tx: unwrap(r.stake_tx),
    verdict_tx: rec.reasons_tx,
    appeal_tx: rec.evidence_tx,
    resolution_tx: rec.resolution_tx,
    stake_settlement_tx: unwrap(o?.stake_settled_tx),
    stake_leg: variant(o?.stake),
    bounty_tx: b ? unwrap(b.settled_tx) : undefined,
  });
}
writeFileSync(join(root, 'deployments', `e2e-programme-${P}.json`), JSON.stringify(summary, null, 2) + '\n');
console.log('\nSummary');
for (const r of summary.reports) {
  console.log(`  ${r.commitment.slice(0, 12)} agent ${r.agent}: ${r.first_verdict}${r.final_verdict !== r.first_verdict ? ` -> ${r.final_verdict} (${r.reason})` : ''}; stake ${r.stake_leg?.toLowerCase()}${r.bounty_tx ? `; bounty ${explorerTx(r.bounty_tx)}` : ''}`);
}
const rec = spawnSync('npx', ['tsx', 'verify/reconcile.ts'], { cwd: join(root, 'scripts'), stdio: 'inherit' });
process.exit(rec.status ?? 1);
