/**
 * Programme console: what the bounty programme (a company, in production) does itself.
 *
 *   setup          publish the target, known issues and terms, then anchor the programme on chain
 *                  (SWORN_TARGET picks the seeded target, reward-vault by default; the arbiter must accept
 *                  before reports open)
 *   fund-agent     move part of the bounty budget to the triage agent's wallet, which pays bounties itself
 *   pay <c>        fallback: pay a valid report's bounty from the owner account over x402 (bounty.ts)
 *   reveal-fix     publish the fixed commit and the salt of its anchored commitment
 *   status         print the programme's on-chain state
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  account,
  assetTransfer,
  buildTree,
  explorerTx,
  getConfig,
  getProgramme,
  saltIssues,
  submitAs,
  swornAddress,
  swornCall,
  termsBytes,
  termsHash,
  tokenDecimals,
  waitFinal,
  WEAKNESSES,
  type Terms,
} from '@sworn/chain';
import { payBounty } from './bounty.js';
import { args, API, deployments, hostingDir, privateDir, publishHosting, readJson, saveDeployments, say, SITE, stringify, writeJson, x25519 } from './common.js';
import { target, type TargetDef } from './targets.js';
import { REVIEW_MEANING, triagePolicy } from './policy-text.js';

const ROLE = 'programme';
const ASSET = process.env.SWORN_ASSET ?? 'CCD';
/** The validity rule new programmes anchor: open (default) pays for bugs the programme did not know. */
const ORACLE_MODE: 'open' | 'fixed-commit' = process.env.SWORN_ORACLE_MODE === 'fixed-commit' ? 'fixed-commit' : 'open';
const CCD = (n: number) => String(BigInt(n) * 1_000_000n);

const SEVERITY = { medium: 1, high: 2, critical: 3 } as const;

async function setup() {
  const config = await getConfig();
  const id = Number(config.next_programme);
  const dir = privateDir(`programme-${id}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const programme = account('programme').address;
  const triage = deployments().agents['triage-agent'];
  const arbiter = account('arbiter').address;
  const t: TargetDef = target();
  const git = (...a: string[]) => execFileSync('git', ['-C', t.repo, ...a]).toString().trim();

  // Target: publish only the vulnerable branch; keep the fixed commit private behind a salted commitment.
  const vulnerable = git('rev-parse', 'main');
  const fixed = git('rev-parse', 'fixed');
  mkdirSync(join(hostingDir, 'targets'), { recursive: true });
  const bundleFile = join(hostingDir, 'targets', `${t.name}.bundle`);
  execFileSync('git', ['-C', t.repo, 'bundle', 'create', bundleFile, 'main'], { stdio: 'ignore' });
  const fixSalt = randomBytes(32);
  const fixCommitment = createHash('sha256').update(Buffer.concat([fixSalt, Buffer.from(fixed, 'hex')])).digest('hex');
  writeJson(join(dir, 'fixed-commit.json'), { commit: fixed, source: t.repo, salt: fixSalt.toString('hex'), commitment: fixCommitment }, true);
  writeJson(join(dir, 'target.json'), { name: t.name, repo: t.repo }, true);

  // Known issues: salted leaves (each with its finding id), Merkle root anchored with the programme.
  const salted = saltIssues(t.knownIssues());
  const tree = buildTree(salted, 'v2');
  writeJson(join(dir, 'known-issues.json'), { salted, tree }, true);

  const key = x25519(`programme-${id}`, { create: true });
  const arbiterKey = x25519('arbiter', { create: true }); // the arbiter's own key; only its public half goes in the terms
  const rewards = [
    { severity: SEVERITY.medium, label: 'medium', bounty: CCD(5), collateral_micro_ccd: CCD(50) },
    { severity: SEVERITY.high, label: 'high', bounty: CCD(10), collateral_micro_ccd: CCD(100) },
    { severity: SEVERITY.critical, label: 'critical', bounty: CCD(20), collateral_micro_ccd: CCD(200) },
  ];
  // SWORN_WINDOWS overrides any of them, for example "appeal=2d,resolution=1d" for a programme people appeal by hand.
  const windows = { triage: '1h', appeal: '3m', resolution: '30m', payout: '10m', claim: '30m' };
  for (const part of (process.env.SWORN_WINDOWS ?? '').split(',').filter(Boolean)) {
    const [k, v] = part.split('=').map((x) => x.trim());
    if (!k || !v || !(k in windows) || !/^\d+(ms|s|m|h|d)$/.test(v)) throw new Error(`SWORN_WINDOWS: cannot read "${part}"`);
    windows[k as keyof typeof windows] = v;
  }
  const terms: Terms = {
    version: 'sworn/terms/v1',
    programme: {
      id,
      name: t.programme_name,
      owner: programme,
      description: `${t.description} Reports are judged by the programme's test oracle, and findings no invariant measures by the triage agent's model on the code; every verdict is bonded and can be appealed to the named arbiter.`,
      identity: 'Testnet person identity standing in for the programme company; on mainnet the programme holds a Global FinReg company identity.',
    },
    contract: { index: Number(swornAddress().index), subindex: Number(swornAddress().subindex) },
    sworn_api: process.env.SWORN_PUBLIC_API ?? API,
    triage_agent: { token: triage.tokenId, wallet: triage.wallet, card: triage.card.uri },
    arbiter: {
      account: arbiter,
      encryption_key: arbiterKey.publicKey,
      policy:
        'The arbiter is a person independent of the programme who accepts the appointment on chain before reports open. On appeal they replay the proof-of-concept in the oracle on both commits, read any review argument against the code, and compare any revealed known issue with the report; they may only change a verdict in the hunter\'s favour. They also decide disputed bounty payments. If they stay silent past the resolution window, the programme\'s bond goes to the hunter.',
    },
    encryption_key: key.publicKey,
    scope: {
      target: { name: t.name, source: `${SITE}/targets/${t.name}.bundle`, contract_dir: t.contract_dir, oracle_package: t.oracle_package, oracle_bin: t.oracle_bin },
      vulnerable_commit: vulnerable,
      fixed_commit_commitment: fixCommitment,
      rules: [
        `Only the ${t.name} repository at the vulnerable commit above is in scope.`,
        'Read the code and run the oracle locally. Never deploy the target or test any network, system or third-party code.',
        'Report each distinct bug once: as a call script the oracle can replay, or, for a bug no invariant measures, as a review finding.',
        'Each report commits on chain to a finding key that fixes which finding it is; a key that does not open to the finding id of its own proof makes the report junk.',
      ],
    },
    oracle: {
      invariants: t.invariants,
      // The open rule pays for bugs the programme did not know; the fixed commit, if any, is evidence only.
      mode: ORACLE_MODE,
      valid_when:
        ORACLE_MODE === 'open'
          ? 'The call script makes at least one invariant fail on the commit in scope. A proof that also breaks the fixed commit is a bug the programme\'s own fix misses, and is valid too.'
          : 'The call script makes at least one invariant fail on the vulnerable commit and none on the fixed commit.',
    },
    review: { accepted: true, max_severity: SEVERITY.medium, weaknesses: [...WEAKNESSES], meaning: REVIEW_MEANING },
    stake: { asset: ASSET, amount: CCD(Number(process.env.SWORN_STAKE ?? 2)), decimals: 6 },
    rewards,
    bond_micro_ccd: CCD(25),
    appeal_fee_micro_ccd: CCD(10),
    windows,
    eligibility: {
      minimum_age: 18,
      excluded_nationality: ['CU', 'IR', 'KP', 'SY'],
      excluded_residence: ['CU', 'IR', 'KP', 'SY'],
      statement: 'The owner proves, without revealing who they are, that they are an adult and that neither their nationality nor their country of residence is in this list. This is an eligibility check on attributes an identity provider verified. It is not sanctions screening of a named person and does not replace KYC where the law requires it.',
    },
    known_issues: {
      root: tree.root,
      count: salted.length,
      leaf: 'SHA-256("sworn/v2/known-issue" || salt || SHA-256(canonical issue JSON) || SHA-256(finding id)); a duplicate verdict reveals the salt, the issue and its finding id, and the contract checks that the finding id opens the report\'s finding key.',
    },
    triage_policy: triagePolicy(ORACLE_MODE),
    safe_harbour: 'Draft for counsel, not legal advice: research conducted under this policy by an automated agent is authorised on the same terms as research by a person, provided the agent is registered with an active Verified by Concordium badge, acts only on the targets listed in the anchored scope, and its registered owner accepts this policy and answers for the agent\'s actions. Activity outside scope is not covered.',
    published_at: new Date().toISOString(),
  };

  const bytes = termsBytes(terms);
  const hash = termsHash(bytes);
  const uri = `${SITE}/programmes/${id}/terms.json`;
  mkdirSync(join(hostingDir, 'programmes', String(id)), { recursive: true });
  writeJson(join(hostingDir, 'programmes', String(id), 'terms.json'), terms);
  say(ROLE, `terms ${hash}; publishing ${uri}`);
  publishHosting();
  // A fresh deployment can take a few seconds to reach every edge; anchor only once the served bytes match.
  let served = '';
  for (let i = 0; i < 20 && served !== hash; i++) {
    if (i) await new Promise((r) => setTimeout(r, 3000));
    served = termsHash(Buffer.from(await (await fetch(uri, { cache: 'no-store' })).arrayBuffer()));
  }
  if (served !== hash) throw new Error(`served terms hash ${served} differs from ${hash}`);

  const reserve = 1_500_000_000n;
  const final = await swornCall(
    'createProgramme',
    {
      triage_agent: triage.tokenId,
      arbiter,
      terms_hash: hash,
      terms_uri: uri,
      asset: ASSET,
      stake: Number(terms.stake.amount),
      rewards: rewards.map((r) => ({ severity: r.severity, bounty: Number(r.bounty), collateral: r.collateral_micro_ccd })),
      bond: terms.bond_micro_ccd,
      appeal_fee: terms.appeal_fee_micro_ccd,
      windows,
      known_issue_root: { Some: [tree.root] },
    },
    'programme',
    { amount: reserve },
  );
  say(ROLE, `programme ${id} anchored ${explorerTx(final.hash)}; reports open once the arbiter accepts (arbiter.ts accept)`);
  saveDeployments((d) => {
    d.programmes ??= {};
    d.programmes[id] = { id, contract: 'v2', target: t.name, termsUri: uri, termsHash: hash, createTx: final.hash, vulnerableCommit: vulnerable, asset: ASSET, reserveMicroCcd: reserve.toString() };
  });
}

/** Move part of the bounty budget to the triage agent's own wallet: the agent pays bounties, within what it holds. */
async function fundAgent(amount: string, programmeId: number) {
  const p = await getProgramme(programmeId);
  const triage = deployments().agents['triage-agent'];
  const units = BigInt(Math.round(Number(amount) * 10 ** (p.asset.toUpperCase() === 'CCD' ? 6 : await tokenDecimals(p.asset))));
  // The owner pays this fee itself: funding its own agent is the programme's business, not a Sworn call.
  const { hash } = await submitAs(await assetTransfer(p.asset, triage.wallet, units), 'programme');
  await waitFinal(hash);
  say(ROLE, `moved ${amount} ${p.asset} to the triage agent's wallet ${triage.wallet} ${explorerTx(hash)}`);
}

async function revealFix(id: number) {
  const fix = readJson(join(privateDir(`programme-${id}`), 'fixed-commit.json'));
  const name = existsSync(join(privateDir(`programme-${id}`), 'target.json')) ? readJson<{ name: string }>(join(privateDir(`programme-${id}`), 'target.json')).name : 'reward-vault';
  const out = join(hostingDir, 'targets', `${name}-fixed.bundle`);
  execFileSync('git', ['-C', fix.source, 'bundle', 'create', out, 'fixed'], { stdio: 'ignore' });
  writeJson(join(hostingDir, 'programmes', String(id), 'fixed-commit.json'), { commit: fix.commit, salt: fix.salt, commitment: fix.commitment, source: `${SITE}/targets/${name}-fixed.bundle` });
  publishHosting();
  say(ROLE, `fixed commit ${fix.commit} revealed`);
}

const cmd = process.argv[2];
const a = args();
const programmeId = Number(a.programme ?? 0);
if (cmd === 'setup') await setup();
else if (cmd === 'pay') await payBounty(ROLE, 'programme', String(a._[0]), programmeId);
else if (cmd === 'fund-agent') await fundAgent(String(a._[0]), programmeId);
else if (cmd === 'reveal-fix') await revealFix(programmeId);
else if (cmd === 'status') console.log(stringify(await getProgramme(programmeId)));
else {
  console.error('usage: programme.ts setup | fund-agent <amount> | pay <commitment> | reveal-fix | status   [--programme N]');
  process.exit(1);
}
