/**
 * Scenario run on Concordium testnet: the contract v2 paths an ordinary run never takes, each with real agents,
 * real stakes and real deadlines, on a programme with short windows. Each role runs as its own process with only its
 * own keys (scripts/lib/roles.ts), as in the end-to-end run.
 *
 *   upheld     a junk report; its owner appeals anyway; the arbiter replays the oracle and upholds (fee to the pool)
 *   silent     a junk report; its owner appeals; the arbiter stays silent; at the deadline the programme's bond goes
 *              to the agent and the fee back to the owner (arbiter lapse counted against the programme)
 *   read       a real finding the triage agent reads (bond locked) and never judges; at the triage deadline the bond
 *              goes to the agent and the stake back (missed triage counted)
 *   declined   a junk report whose agent's registry entry changes after the commitment; the triage agent declines it
 *              and the contract checks the registry itself (stake refunded, nothing counted)
 *   lapsed     a valid report whose owner never proves eligibility; after the payout and claim windows the
 *              collateral goes back to the programme's reserve
 *   asserted   a valid report paid by the triage agent from its own wallet; the payee does not confirm; the payer
 *              asserts the payment on chain; nobody disputes; the keeper closes it after the dispute window
 *
 * Needs a programme created with short windows, for example
 *   SWORN_ASSET=CCD SWORN_STAKE=30 SWORN_WINDOWS=triage=10m,appeal=5m,resolution=4m,payout=2m,claim=4m programme.ts setup
 * and three confirmed hunting-agent findings in internal/hunter/programme-<N>/ (the vault's, reused).
 *
 * Usage: tsx paths.ts --programme N [--only asserted]       writes deployments/paths-programme-<N>.json
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { explorerTx, getMandate, getProgramme, getReport, unwrap, variant } from '@sworn/chain';
import { api, role, until } from './lib/roles.js';

const argv = process.argv.slice(2);
const P = argv.includes('--programme') ? argv[argv.indexOf('--programme') + 1]! : '';
if (!P) throw new Error('usage: tsx paths.ts --programme N');
const API = process.env.SWORN_API ?? 'http://localhost:4300';
const root = new URL('..', import.meta.url).pathname;
const run = role(P, API);
const findingsDir = join(root, 'internal', 'hunter', `programme-${P}`);
const findings = () => (existsSync(findingsDir) ? readdirSync(findingsDir).filter((f) => f.startsWith('finding-')).map((f) => JSON.parse(readFileSync(join(findingsDir, f), 'utf8'))) : []);
const reportsSince = async (since: string, token: number) => ((await api(API, `/reports?programme=${P}`)) as any[]).filter((r) => r.submitted_at >= since && r.agent_token === token).map((r) => r.commitment as string);
const status = async (c: string) => variant((await getReport(c, Number(P)))?.status);
const outcome = async (c: string) => unwrap<any>((await getReport(c, Number(P)))?.outcome);

const d = await api(API, '/deployments');
const hunter = d.agents['hunting-agent'];
const junk = d.agents['junk-agent'];
const p0 = await getProgramme(Number(P));
if (!p0) throw new Error(`programme ${P} does not exist`);
console.log(`programme ${P}: stake ${p0.stake} ${p0.asset}, windows ${JSON.stringify(p0.windows)}`);
if (!p0.arbiter_accepted) run('arbiter.ts', 'accept');
if (!(await getMandate(hunter.tokenId, Number(P)))) run('owner.ts', 'mandate', '--yes', '--max', '6');
if (!(await getMandate(junk.tokenId, Number(P)))) run('junk-owner', 'mandate', '--yes', '--max', '6');
if (findings().filter((f) => !f.submitted).length < (argv.includes('--only') ? 1 : 3)) throw new Error(`put confirmed findings in ${findingsDir}`);
const out: Record<string, any> = { programme: Number(P), contract_version: 'v2', at: new Date().toISOString(), scenarios: {} };

const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : undefined;
if (only !== 'asserted') {
// ---- phase 1: two junk reports and two hunter reports, then a third junk report whose agent changes ----------
const t1 = new Date().toISOString();
run('junk.ts', 'submit');
run('junk.ts', 'submit');
// Two of the three findings now; the third is held back for the assertion scenario in phase 2.
const pending = readdirSync(findingsDir).filter((f) => f.startsWith('finding-')).sort();
const heldPath = join(findingsDir, pending.at(-1)!);
const heldBody = readFileSync(heldPath, 'utf8');
writeFileSync(heldPath, JSON.stringify({ ...JSON.parse(heldBody), submitted: 'held for phase 2' }));
try {
  run('hunter.ts', 'submit', '--yes');
} finally {
  writeFileSync(heldPath, heldBody);
}
const [jUpheld, jSilent] = await reportsSince(t1, junk.tokenId);
// The report the programme reads and never judges is the one on a known issue; the lapsed one must be judged valid.
const submitted = findings().filter((f) => f.commitment && (f.submitted === true));
const onKnownIssue = submitted.find((f) => f.finding?.entrypoint === 'set_fee_collector')?.commitment;
const mine = await reportsSince(t1, hunter.tokenId);
const hRead = mine.find((c) => c === onKnownIssue) ?? mine[0];
const hLapsed = mine.find((c) => c !== hRead);
if (!jUpheld || !jSilent || !hRead || !hLapsed) throw new Error('phase 1 reports missing');
await until('phase 1 stakes recorded', async () => (await Promise.all([jUpheld, jSilent, hRead, hLapsed].map(status))).every((s) => s === 'Staked') || undefined);
// The triage agent judges these; it reads hRead and holds it without a verdict.
run('triage.ts', 'run', '--hold', hRead.slice(0, 16));

// upheld and silent: the junk agent's owner appeals both junk verdicts; the arbiter decides one and stays silent on the other.
for (const c of [jUpheld, jSilent]) run('junk-owner', 'appeal', c, '--yes', '--argument', 'The report describes a real re-entrancy pattern in the code; the oracle world may simply not exercise it.');
run('arbiter.ts', 'review', jUpheld, '--apply');
console.log(`arbiter stays silent on ${jSilent.slice(0, 12)}`);

// declined: a third junk report, then the junk agent's registry entry changes before triage reaches it.
const t1b = new Date().toISOString();
run('junk.ts', 'submit');
const [jDeclined] = await reportsSince(t1b, junk.tokenId);
if (!jDeclined) throw new Error('declined-scenario report missing');
await until('declined-scenario stake recorded', async () => ((await status(jDeclined)) === 'Staked') || undefined);
const move = (where: string) => spawnSync('npx', ['tsx', '--env-file-if-exists=../.env', 'dev/move-card.ts', 'junk-agent', where], { cwd: join(root, 'scripts'), stdio: 'inherit' });
if (move('moved').status !== 0) throw new Error('could not move the junk agent card');
try {
  run('triage.ts', 'run', '--hold', hRead.slice(0, 16));
} finally {
  move('pinned');
}
out.scenarios.declined = { commitment: jDeclined, reason: variant((await outcome(jDeclined))?.reason) };

await until(
  'read report expired, silent appeal expired, lapse window reached for the valid report',
  async () => {
    const [a, b, c] = await Promise.all([outcome(hRead), outcome(jSilent), outcome(hLapsed)]);
    return (a && variant(a.reason) === 'TriageExpired' && b && variant(b.reason) === 'AppealExpired' && c && unwrap<any>(c.bounty)?.lapsed) || undefined;
  },
  25 * 60_000,
);
out.scenarios.upheld = { commitment: jUpheld, reason: variant((await outcome(jUpheld))?.reason) };
out.scenarios.silent = { commitment: jSilent, reason: variant((await outcome(jSilent))?.reason) };
out.scenarios.read = { commitment: hRead, reason: variant((await outcome(hRead))?.reason) };
out.scenarios.lapsed = { commitment: hLapsed, lapsed: !!unwrap<any>((await outcome(hLapsed))?.bounty)?.lapsed };

}

// ---- phase 2: the asserted payment -------------------------------------------------------------------------
const t2 = new Date().toISOString();
run('hunter.ts', 'submit', '--yes');
const [hAsserted] = await reportsSince(t2, hunter.tokenId);
if (!hAsserted) throw new Error('phase 2 report missing');
await until('phase 2 stake recorded', async () => ((await status(hAsserted)) === 'Staked') || undefined);
run('triage.ts', 'run');
run('owner.ts', 'prove-eligibility');
await until('phase 2 verdict final', async () => ((await status(hAsserted)) === 'Final') || undefined);
const p = await getProgramme(Number(P));
const owed = BigInt(unwrap<any>((await outcome(hAsserted))!.bounty).amount);
if (p.asset.toUpperCase() !== 'CCD') run('programme.ts', 'fund-agent', String(Number(owed) / 1e6));
// The triage agent pays and asserts the payment as soon as it is final; the hunting agent's process is not asked to
// confirm here, so the assertion closes the bounty once nobody disputes it within the window.
run('triage.ts', 'run', '--pay');
await until('asserted payment closed after its dispute window', async () => (unwrap(unwrap<any>((await outcome(hAsserted))?.bounty)?.settled_tx) ? true : undefined), 15 * 60_000);
const b = unwrap<any>((await outcome(hAsserted))!.bounty);
out.scenarios.asserted = { commitment: hAsserted, settled_tx: unwrap(b.settled_tx), asserted_by: unwrap<any>(b.asserted)?.by };

const after = await getProgramme(Number(P));
out.programme_counters = { missed_triage: after.missed_triage, arbiter_lapses: after.arbiter_lapses, declined: after.declined, defaults: after.defaults };
writeFileSync(join(root, 'deployments', `paths-programme-${P}.json`), JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n');
console.log('\nScenarios');
for (const [k, v] of Object.entries<any>(out.scenarios)) console.log(`  ${k.padEnd(9)} ${v.commitment.slice(0, 12)} ${JSON.stringify({ ...v, commitment: undefined })}`);
console.log(`  counters ${JSON.stringify(out.programme_counters)}`);
console.log(explorerTx(out.scenarios.asserted.settled_tx ?? ''));
const rec = spawnSync('npx', ['tsx', 'verify/reconcile.ts'], { cwd: join(root, 'scripts'), stdio: 'inherit' });
process.exit(rec.status ?? 1);
