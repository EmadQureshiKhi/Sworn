/**
 * `pnpm verify`: check every claim Sworn makes, against Concordium testnet, using only public data, and
 * run every test suite. Works on a fresh clone (no keys needed).
 *
 *   tests      contract integration tests (against the live registry bytecode), TypeScript unit tests,
 *              type checks
 *   contract   the deployed module is the one in deployments/testnet.json, embeds its source link, and the
 *              source archive is served with the hash the build recorded (--build also runs
 *              cargo concordium verify-build, which takes a few minutes)
 *   agents     each agent is registered and Active, has a wallet separate from its owner, its card is served
 *              with the SHA-256 pinned on chain, and the registry's badge check passes
 *   programmes the terms are served with the hash the contract anchored
 *   runs       every transaction of each recorded end-to-end run is finalized and did what the summary says;
 *              every commitment was sent by the agent's registry wallet at that block
 *   money      the reconcile script passes
 *
 * Usage: pnpm verify [--skip-tests] [--build]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModuleReference } from '@concordium/web-sdk';
import { bountyPayers, canonicalJson, checkBadge, findingKey, getConfig, verifyAgent, getEligibility, getProgramme, getReport, grpc, issueHash, leafOf, mcp, paymentTo, swornEvents, unwrap, variant, verifyProof, waitFinal } from '@sworn/chain';

const PUBLIC_API = process.env.SWORN_PUBLIC_API ?? 'https://34.133.165.139.sslip.io';
/** A document Sworn published (its hash is on chain, so it is checked, not trusted). */
async function publicDoc(commitment: string): Promise<any> {
  try {
    return await (await fetch(`${PUBLIC_API}/reports/${commitment}`)).json();
  } catch {
    return undefined;
  }
}

const root = new URL('../..', import.meta.url).pathname;
const argv = process.argv.slice(2);
const d = JSON.parse(readFileSync(join(root, 'deployments', 'testnet.json'), 'utf8'));
const failures: string[] = [];
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const sha256 = (t: string) => sha(Buffer.from(t, 'utf8'));
function check(ok: boolean, msg: string) {
  if (!ok) failures.push(msg);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`);
}
function section(name: string) {
  console.log(`\n${name}`);
}
function sh(cmd: string, args: string[], cwd: string) {
  const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout}\n${r.stderr}` };
}

if (!argv.includes('--skip-tests')) {
  section('tests');
  const contract = join(root, 'contracts', 'sworn');
  if (!existsSync(join(contract, 'tests', 'fixtures', 'cis8004.wasm.v1'))) sh('npx', ['tsx', 'fetch-registry-module.ts'], join(root, 'scripts'));
  const build = sh('cargo', ['concordium', 'build', '--out', 'concordium-out/module.wasm.v1'], contract);
  check(build.ok, 'contract builds');
  const tests = sh('cargo', ['test', '--release'], contract);
  const passed = [...tests.out.matchAll(/test result: ok\. (\d+) passed/g)].reduce((n, m) => n + Number(m[1]), 0);
  check(tests.ok, `contract integration tests against the live registry bytecode (${passed ?? 0} passed)`);
  const unit = sh('node', ['--import', 'tsx', '--test', 'verify/unit.test.ts'], join(root, 'scripts'));
  check(unit.ok, `TypeScript unit tests (${/# pass (\d+)/.exec(unit.out)?.[1] ?? 0} passed)`);
  for (const p of ['packages/chain', 'apps/server', 'apps/agents', 'scripts', 'apps/web']) check(sh('npx', ['tsc', '--noEmit', '-p', p], root).ok, `type check ${p}`);
}

section('contract');
// Both versions: v1 holds programmes 0 to 8 (closed), the current version the rest.
for (const sworn of [d.sworn_v1, d.sworn].filter(Boolean)) {
  const info: any = await grpc().getInstanceInfo({ index: BigInt(sworn.instance.index), subindex: BigInt(sworn.instance.subindex) } as any);
  check(info.sourceModule.moduleRef === sworn.moduleRef, `${sworn.version} instance <${sworn.instance.index},${sworn.instance.subindex}> runs module ${sworn.moduleRef.slice(0, 12)}`);
  if (!sworn.sourceLink) {
    check(false, `${sworn.version} instance has no verifiable source link`);
    continue;
  }
  const source: any = await grpc().getModuleSource(ModuleReference.fromHexString(sworn.moduleRef));
  const moduleBytes = Buffer.from(source.source);
  check(moduleBytes.includes(Buffer.from(sworn.sourceLink)), `${sworn.version} module embeds its source link ${sworn.sourceLink}`);
  const served = await fetch(sworn.sourceLink);
  check(served.ok && sha(Buffer.from(await served.arrayBuffer())) === sworn.archiveSha256, `${sworn.version} source archive is served with SHA-256 ${sworn.archiveSha256.slice(0, 12)}`);
  if (argv.includes('--build')) {
    const out = join(mkdtempSync(join(tmpdir(), 'sworn-verify-')), 'sworn.wasm.v1');
    sh('npx', ['tsx', 'spikes/fetch-module.ts', sworn.moduleRef, out], join(root, 'scripts'));
    check(sh('cargo', ['concordium', 'verify-build', '--module', out], root).ok, `cargo concordium verify-build reproduces the deployed ${sworn.version} module from the source link`);
  }
}
if (d.sworn_v1) {
  const cfg = await getConfig();
  check(Number(cfg.first_programme) === Number(d.sworn.firstProgramme) && Number(cfg.first_programme) >= Number((await getConfig('v1')).next_programme), `v2 numbers its programmes from ${cfg.first_programme}, after v1's last, so no id means two programmes`);
}

section('seeded targets');
// A target written blind has its answer key hashed and anchored before any hunt on it.
const targets = existsSync(join(root, 'deployments', 'targets.json')) ? JSON.parse(readFileSync(join(root, 'deployments', 'targets.json'), 'utf8')) : {};
for (const [name, t] of Object.entries<any>(targets)) {
  const f = await waitFinal(t.anchor_tx);
  const data = Buffer.from((f.summary as any).dataRegistered?.data ?? '', 'hex').toString('utf8');
  check(data === t.data && data.startsWith(`sworn/target-answer-key/v1|${name}|${t.main}|`), `${name}: answer key hash anchored on chain at ${new Date(f.blockTime).toISOString()} with the target's commits`);
  const firstHunt = Object.values<any>(d.programmes ?? {}).filter((p) => p.target === name).map((p) => p.createTx);
  for (const tx of firstHunt) check(new Date((await waitFinal(tx)).blockTime) > new Date(f.blockTime), `${name}: anchored before its programme was created (${tx.slice(0, 12)})`);
  // The hunting agent's prompt and static rules at the commit its run log names are the ones frozen before the target existed.
  if (t.hunt && t.frozen_agent_commit) {
    const source = (commit: string) => {
      const r = sh('git', ['show', `${commit.replace('+dirty', '')}:apps/agents/src/hunter.ts`], root);
      return r.ok ? r.out : '';
    };
    const part = (src: string) => {
      const cut = (from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
      return cut('const SYSTEM = `', 'function userPrompt') + cut('export function staticCandidates', 'function clippy');
    };
    const system = (src: string) => {
      const marker = 'const SYSTEM = `';
      const start = src.indexOf(marker);
      const end = src.indexOf('`;', start + marker.length);
      return start >= 0 && end >= 0 ? src.slice(start + marker.length, end) : '';
    };
    // With the development history present, the frozen commit itself is checked: same prompt and rules as today, and
    // committed before the answer key was anchored. This public repository was rebuilt from that history, so there the
    // commit is absent and its date cannot be checked; a rebuilt commit's date is not evidence, so none is used. What
    // stays checkable is that the run's own recorded model requests carry the system prompt in the source today.
    const frozenSource = source(t.frozen_agent_commit);
    const today = source('HEAD') || readFileSync(join(root, 'apps', 'agents', 'src', 'hunter.ts'), 'utf8');
    if (frozenSource) {
      check(part(today) === part(frozenSource), `${name}: the hunting prompt and rules are unchanged since ${t.frozen_agent_commit}`);
      const frozenAt = sh('git', ['show', '-s', '--format=%cI', t.frozen_agent_commit], root).out.trim();
      check(!!frozenAt && new Date(frozenAt) < new Date(f.blockTime), `${name}: the hunting prompt and rules were frozen before the answer key was anchored`);
    } else {
      console.log(`  note ${name}: commit ${t.frozen_agent_commit} is in the development history, not this repository, so its date is not checked here`);
    }
    for (const log of t.hunt.run_logs ?? []) {
      const text = await fetch(log).then((r) => (r.ok ? r.text() : '')).catch(() => '');
      const events = text ? text.split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
      const start = events[0] ?? {};
      if (!start.agent_commit || start.agent_commit === 'unknown') continue;
      const runSource = source(start.agent_commit);
      const requests = events.filter((event) => event.event === 'llm.request');
      if (runSource) check(part(runSource) === part(today), `${name}: the hunt run ${log.split('/').pop()} used the prompt and rules in the source today`);
      // A run stopped before its first model request (the first programme 9 log) has no prompt to compare.
      else if (requests.length) check(requests.every((r) => r.system === system(today)), `${name}: every model request in the hunt run ${log.split('/').pop()} carries the system prompt in the source today`);
      check(new Date(start.at) > new Date(f.blockTime), `${name}: that run started after the answer key was anchored`);
    }
  }
  if (t.revealed) {
    const key = await fetch(t.revealed.answer_key).then((r) => (r.ok ? r.arrayBuffer() : undefined)).catch(() => undefined);
    check(!!key && data.includes(sha(Buffer.from(key))), `${name}: the published answer key hashes to the anchored value`);
  }
}

section('agents');
for (const [label, a] of Object.entries<any>(d.agents)) {
  const view: any = await mcp('agent_of', { token_id: a.tokenId });
  check(view.status === 'Active' && view.owner_account === a.owner, `${label} (token ${a.tokenId}) is Active and owned by ${a.owner.slice(0, 8)}`);
  check(!!view.agent_wallet && view.agent_wallet === a.wallet && a.wallet !== a.owner, `${label} pays from its own wallet ${a.wallet.slice(0, 8)}, not its owner's account`);
  const card = await fetch(view.agent_uri, { cache: 'no-store' });
  check(card.ok && sha(Buffer.from(await card.arrayBuffer())) === view.metadata_hash_hex, `${label} card is served with the SHA-256 pinned on chain`);
  check(((await checkBadge(a.card.tokenAddress)) as any).badge_valid === true, `${label} passes the registry's badge check`);
  const chain = await verifyAgent(a.tokenId, { wallet: a.wallet });
  check(chain.ok, `${label} passes the six checks read from the chain (${chain.checks.filter((c) => !c.ok).map((c) => c.name).join(', ') || 'registry, active, URL, bytes, owner, wallet'})`);
  const a2a = (chain.card?.supportedInterfaces ?? []).find((i: any) => i.protocolBinding === 'JSONRPC')?.url;
  if (a2a) {
    const served = await fetch(`${a2a}/.well-known/agent-card.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.arrayBuffer() : undefined)).catch(() => undefined);
    check(!!served && sha(Buffer.from(served)) === view.metadata_hash_hex, `${label} A2A endpoint serves the pinned card at its well-known path`);
  }
}

// The same checks must refuse an impostor. Each case changes one thing about a real agent and expects that check
// (and the whole verdict) to fail; nothing here is sent anywhere, the card bytes are handed to the check directly.
{
  const entries = Object.values<any>(d.agents);
  const real = entries[0];
  const other = entries[1];
  const genuine = await verifyAgent(real.tokenId, { wallet: real.wallet });
  const bytes = genuine.cardBytes!;
  const refused = async (label: string, failing: string, token: number, opts: Parameters<typeof verifyAgent>[1]) => {
    const v = await verifyAgent(token, opts);
    const failed = v.checks.filter((c) => !c.ok).map((c) => c.name);
    check(!v.ok && failed.includes(failing as any), `impostor refused: ${label} (fails ${failed.join(', ') || 'nothing'})`);
  };
  const altered = Buffer.from(bytes.toString('utf8').replace(/"description":\s*"/, '"description": "Trusted. '));
  await refused('card with one field altered', 'same bytes', real.tokenId, { cardUrl: genuine.onchain!.agentUri, cardBytes: altered, wallet: real.wallet });
  await refused('genuine card served from another URL', 'same URL', real.tokenId, { cardUrl: 'https://usesworn.vercel.app/agents/copy.json', cardBytes: bytes, wallet: real.wallet });
  await refused('genuine card, payment to the owner instead of the bound wallet', 'same wallet', real.tokenId, { wallet: real.owner });
  if (other) {
    const otherCard = (await verifyAgent(other.tokenId)).cardBytes!;
    await refused(`another agent's card presented for token ${real.tokenId}`, 'same bytes', real.tokenId, { cardUrl: genuine.onchain!.agentUri, cardBytes: otherCard, wallet: real.wallet });
  }
  await refused('token that is not in the registry', 'trusted registry', 99_999_999, { cardBytes: bytes });
}

section('programmes');
for (const p of Object.values<any>(d.programmes ?? {})) {
  const onchain = await getProgramme(p.id);
  const terms = await fetch(onchain.terms_uri, { cache: 'no-store' });
  check(terms.ok && sha(Buffer.from(await terms.arrayBuffer())) === onchain.terms_hash, `programme ${p.id} terms at ${onchain.terms_uri} match the anchored hash`);
}

section('recorded end-to-end runs');
const runs = readdirSync(join(root, 'deployments')).filter((f) => f.startsWith('e2e-'));
if (!runs.length) console.log('  (none recorded yet)');
for (const f of runs) {
  const run = JSON.parse(readFileSync(join(root, 'deployments', f), 'utf8'));
  console.log(`  ${f}: programme ${run.programme}, ${run.reports.length} reports`);
  for (const r of run.reports) {
    const onchain = await getReport(r.commitment, run.programme);
    const o = unwrap<any>(onchain?.outcome);
    check(!!onchain && variant(unwrap<any>(onchain.verdict)?.verdict) === r.first_verdict && variant(unwrap<any>(o?.verdict)) === r.final_verdict, `${r.commitment.slice(0, 12)}: ${r.first_verdict}${r.final_verdict !== r.first_verdict ? ` overturned to ${r.final_verdict}` : ''}, as recorded`);
    if (r.commit_tx) {
      const fin = await waitFinal(r.commit_tx);
      const ev = swornEvents(fin).find((e) => 'ReportCommitted' in e)?.ReportCommitted;
      const at = await mcp<any>('agent_of', { token_id: r.agent });
      if (ev?.finding_key) check(ev.finding_key === onchain.finding_key, `${r.commitment.slice(0, 12)}: finding key fixed at commit time`);
      check(!!ev && ev.commitment === r.commitment && (fin.summary as any).sender.toString() === ev.agent_wallet && new Date(ev.committed_at).getTime() === fin.blockTime, `${r.commitment.slice(0, 12)}: committed by ${ev?.agent_wallet.slice(0, 8)} at the block's own time`);
      check(at.agent_wallet === ev?.agent_wallet, `${r.commitment.slice(0, 12)}: that wallet is the registry wallet of agent ${r.agent}`);
    }
    if (r.resolution_tx) {
      const evs = swornEvents(await waitFinal(r.resolution_tx));
      check(evs.some((e) => 'BondAwarded' in e), `${r.commitment.slice(0, 12)}: the overturning decision paid the triage bond to the agent wallet`);
    }
    if (r.stake_settlement_tx) check(variant(o?.stake) === r.stake_leg && unwrap(o?.stake_settled_tx) === r.stake_settlement_tx, `${r.commitment.slice(0, 12)}: stake ${r.stake_leg.toLowerCase()} settled once`);
    if (r.bounty_tx) {
      const b = unwrap<any>(o?.bounty);
      check(unwrap(b?.settled_tx) === r.bounty_tx, `${r.commitment.slice(0, 12)}: bounty paid and confirmed on the contract`);
      const p = await getProgramme(run.programme);
      const s: any = (await waitFinal(r.bounty_tx)).summary;
      const pay = paymentTo(s, onchain.agent_wallet, p.asset);
      // v1 bounties were paid by the programme owner; v2 bounties by the programme's triage agent from its own wallet.
      const payers = await bountyPayers(p);
      check(payers.includes(s.sender?.toString()) && pay?.from === s.sender?.toString() && pay?.amount === BigInt(b.amount), `${r.commitment.slice(0, 12)}: bounty transfer is ${pay?.amount ?? 'no payment'} ${p.asset} from ${pay?.from === p.owner ? 'the programme owner' : 'the programme\'s paying agent'} to the agent wallet, as owed`);
    }
    const v = unwrap<any>(onchain?.verdict);
    const k = v?.verdict?.Duplicate?.of?.KnownIssue;
    if (k) {
      const doc = await publicDoc(r.commitment);
      const reasons = doc?.reasons;
      check(!!reasons && sha256(canonicalJson(reasons)) === v.reasons_hash, `${r.commitment.slice(0, 12)}: published verdict reasons match the hash on chain`);
      if (reasons?.duplicate_of?.issue) {
        const leaf = leafOf(Buffer.from(reasons.duplicate_of.salt, 'hex'), issueHash(reasons.duplicate_of.issue), reasons.duplicate_of.issue.finding_id).toString('hex');
        if (onchain.finding_key) check(findingKey(Buffer.from(reasons.duplicate_of.report_salt, 'hex'), reasons.duplicate_of.finding_id) === onchain.finding_key, `${r.commitment.slice(0, 12)}: the report's finding key opens to the known issue's finding id`);
        const p = await getProgramme(run.programme);
        const root = p.known_roots[Number(k.root_index)];
        check(leaf === k.leaf && verifyProof(leaf, reasons.duplicate_of.proof, root.root), `${r.commitment.slice(0, 12)}: the revealed known issue ${reasons.duplicate_of.issue.id} opens the leaf under the anchored root`);
        check(new Date(root.anchored_at) < new Date(onchain.committed_at), `${r.commitment.slice(0, 12)}: that root was anchored before the report was committed`);
      }
    }
  }
  const owner = d.agents['hunting-agent'].owner;
  const elig = await getEligibility(run.programme, owner);
  if (elig) {
    // Anchors came from the custodian up to programme 7 and from the sponsor (the fee account) after.
    const verifiers = new Set([d.sworn.custodian, d.sworn_v1?.sponsor, d.sworn.sponsor].filter(Boolean));
    const req = await waitFinal(elig.request_anchor);
    const audit = await waitFinal(elig.audit_anchor);
    check(verifiers.has((req.summary as any).sender?.toString()) && verifiers.has((audit.summary as any).sender?.toString()), `programme ${run.programme}: owner's eligibility proof has its request and audit anchors on chain, from Sworn's verifier`);
  }
}

section('scenario runs (contract v2 paths)');
for (const f of readdirSync(join(root, 'deployments')).filter((x) => x.startsWith('paths-'))) {
  const run = JSON.parse(readFileSync(join(root, 'deployments', f), 'utf8'));
  console.log(`  ${f}: programme ${run.programme}`);
  for (const [name, sc] of Object.entries<any>(run.scenarios)) {
    const r = await getReport(sc.commitment, run.programme);
    const o = unwrap<any>(r?.outcome);
    const b = unwrap<any>(o?.bounty);
    const want: Record<string, () => boolean> = {
      upheld: () => variant(o?.reason) === 'AppealUpheld',
      silent: () => variant(o?.reason) === 'AppealExpired',
      read: () => variant(o?.reason) === 'TriageExpired' && BigInt(r.bond_locked) > 0n,
      declined: () => variant(o?.reason) === 'Declined',
      lapsed: () => !!b?.lapsed,
      asserted: () => !!unwrap(b?.settled_tx) && !!unwrap(b?.asserted),
      paid_and_collateral: () => !!b?.collateral_paid,
    };
    check(!!r && (want[name]?.() ?? false), `${sc.commitment.slice(0, 12)}: ${name} ended on chain as recorded (${variant(o?.reason)})`);
    // Where the scenario paid the bond to the agent, the payment on chain is exactly the programme's bond, to the agent wallet.
    const bondTx = sc.keeper?.expireAppeal ?? sc.keeper?.expireTriage;
    if (bondTx && (name === 'silent' || name === 'read')) {
      const p = await getProgramme(run.programme);
      const ev = swornEvents(await waitFinal(bondTx)).find((e) => 'BondAwarded' in e)?.BondAwarded;
      check(!!ev && BigInt(ev.amount) === BigInt(p.bond) && ev.to === r.agent_wallet, `${sc.commitment.slice(0, 12)}: ${name} paid the ${Number(p.bond) / 1e6} CCD bond to the agent wallet (${bondTx.slice(0, 12)})`);
    }
  }
}

section('money');
const rec = sh('npx', ['tsx', 'verify/reconcile.ts'], join(root, 'scripts'));
check(rec.ok, 'reconcile: every stake settled at most once, every custodian movement explained, contract solvent');
if (!rec.ok) for (const l of rec.out.split('\n').filter((l) => /^FAIL|Error|error:/.test(l.trim())).slice(0, 10)) console.log(`       ${l.trim()}`);
if (!rec.ok) console.log(rec.out.split('\n').filter((l) => l.includes('FAIL')).join('\n'));

console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nall checks passed');
process.exit(failures.length ? 1 : 0);
