/**
 * Sworn hunting agent.
 *
 *   hunt              find bugs in the programme's in-scope target and prove each with the oracle
 *   submit            commit, stake and deliver every confirmed finding (asks a human first unless --yes)
 *   serve-claims      answer bounty claims with HTTP 402 naming this agent's registry wallet
 *   status            the agent's reports and their on-chain state
 *
 * The owner's own actions (appeal, eligibility proof) are in owner.ts and use the owner's key, not this agent's.
 *
 * Scope guard: the agent works only on the repository and commit named in the programme's anchored terms,
 * fetched from the source those terms name. It reads code and runs the oracle locally with networking
 * denied. It never deploys anything and never touches any other system.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { bountyPayers, explorerTx, requireAgent, fetchTerms, getProgramme, getReport, paymentTo, prepareOracle, sha256Hex, TESTNET, unwrap, variant, waitFinal, oracleFindingId, reviewFindingId, WEAKNESSES, type OracleResult, type ReportBundle, type Terms } from '@sworn/chain';
import { a2aEndpoint, message03, sendMessage } from './a2a-protocol.js';
import { api, sponsoredCall } from './api.js';
import { submitReport } from './submit.js';
import { args, deployments, privateDir, readJson, RunLog, say, stringify, writeJson } from './common.js';

const ROLE = 'hunter';
const AGENT = process.env.SWORN_AGENT ?? 'hunting-agent';
// Opus 4.8: Claude Opus 5.5's cyber safeguard declines this request (see README, limits).
const MODEL = process.env.SWORN_MODEL ?? 'claude-opus-4-8';
const a = args();
const programmeId = Number(a.programme ?? 0);
const agent = () => deployments().agents[AGENT] as { tokenId: number; wallet: string; owner: string; ownerRole: string; card: { tokenAddress: string } };
const walletRole = () => (AGENT === 'hunting-agent' ? 'hunter-agent' : 'junk-agent');
const findingsDir = () => join(privateDir('hunter'), `programme-${programmeId}`);

// ------------------------------------------------------------------------------------------------
// Static rules: Concordium-specific patterns, as hints for the model (not findings on their own).
// ------------------------------------------------------------------------------------------------

interface ReceiveFn {
  name: string;
  fn: string;
  mutable: boolean;
  payable: boolean;
  body: string;
  line: number;
}

export function receiveFunctions(src: string): ReceiveFn[] {
  const out: ReceiveFn[] = [];
  const re = /#\[receive\(([\s\S]*?)\)\]\s*fn\s+(\w+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const attrs = m[1]!;
    const name = /name\s*=\s*"([^"]+)"/.exec(attrs)?.[1] ?? m[2]!;
    let i = src.indexOf('{', re.lastIndex);
    const start = i;
    let depth = 0;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) break;
    }
    out.push({ name, fn: m[2]!, mutable: /\bmutable\b/.test(attrs), payable: /\bpayable\b/.test(attrs), body: src.slice(start, i + 1), line: src.slice(0, m.index).split('\n').length });
  }
  return out;
}

export function staticCandidates(src: string): { rule: string; entrypoint: string; note: string }[] {
  const out: { rule: string; entrypoint: string; note: string }[] = [];
  for (const f of receiveFunctions(src)) {
    if (!f.mutable) continue;
    const writesState = /state_mut\(\)/.test(f.body) && /\.\w+\s*=[^=]/.test(f.body.replace(/let\s+[^;]+;/g, ''));
    const checksSender = /ctx\.sender\(\)|sender_account\(/.test(f.body);
    if (writesState && !checksSender) out.push({ rule: 'state-write-without-sender-check', entrypoint: f.name, note: 'writes contract state without looking at the sender' });
    const transfer = f.body.indexOf('invoke_transfer');
    const lastWrite = Math.max(f.body.lastIndexOf('state_mut()'), f.body.lastIndexOf('.insert('));
    if (transfer >= 0 && lastWrite > transfer) out.push({ rule: 'transfer-before-booking', entrypoint: f.name, note: 'transfers CCD before it updates state' });
    if (/saturating_sub\(/.test(f.body)) out.push({ rule: 'saturating-accounting', entrypoint: f.name, note: 'uses saturating_sub on accounting values, which can hide an underflow' });
  }
  return out;
}

function clippy(dir: string, contractDir: string): string[] {
  // Clippy writes its diagnostics to stderr, whether or not it succeeds.
  const r = spawnSync('cargo', ['clippy', '--offline', '--quiet', '--message-format', 'short', '--', '-W', 'clippy::arithmetic_side_effects', '-W', 'clippy::cast_possible_truncation'], {
    cwd: join(dir, contractDir),
    encoding: 'utf8',
  });
  return `${r.stdout ?? ''}\n${r.stderr ?? ''}`.split('\n').filter((l) => l.includes(': warning:') && !l.includes('generated'));
}

// ------------------------------------------------------------------------------------------------
// The model proposes findings as call scripts; the oracle decides.
// ------------------------------------------------------------------------------------------------

// The call-script shape comes from the target's oracle documentation, not from this file: roles and parameters
// are named there, and the model passes each parameter as a name and a value.
const Step = z.object({
  as: z.string().describe('the unprivileged account making the call, one of the attacker roles the oracle documentation names'),
  call: z.string().describe('the entrypoint to call'),
  amount: z.string().nullable().describe('CCD attached, in micro CCD, as a decimal string; null for none'),
  params: z
    .array(z.object({ name: z.string(), value: z.string() }))
    .describe('the call parameter as the oracle documentation defines it, one entry per field; numbers as decimal strings; empty for none'),
});
const Finding = z.object({
  kind: z.enum(['oracle', 'review']).describe('"oracle" when the call script makes an oracle invariant fail; "review" for a bug that breaks no invariant'),
  title: z.string(),
  entrypoint: z.string().describe('the entrypoint whose code is wrong'),
  weakness: z.enum(WEAKNESSES).describe('the weakness class'),
  severity_claim: z.enum(['low', 'medium', 'high', 'critical']),
  root_cause: z.string(),
  impact: z.string(),
  steps: z.array(Step).describe('the call script; empty for a review finding'),
  location: z.string().describe('file and line range of the faulty code'),
  reproduction: z.string().describe('for a review finding: numbered steps a reviewer follows in the code to see the bug; empty for an oracle finding'),
  why_no_invariant: z.string().describe('for a review finding: why no oracle invariant measures this bug; empty for an oracle finding'),
});
const HuntOutput = z.object({
  reviewed: z.array(z.object({ entrypoint: z.string(), assessment: z.string() })),
  findings: z.array(Finding),
});
type FindingT = z.infer<typeof Finding>;

const SYSTEM = `You are a smart-contract security researcher working for the owner of a registered Concordium agent.
You review one Concordium smart contract written in Rust with concordium-std, for a bug bounty programme whose terms put it in scope.

Rules:
- Work only from the source code and oracle documentation you are given. You cannot run anything yourself; your proofs are replayed by the programme's oracle on a local test chain.
- A proof-of-concept is a JSON call script, not code. Each step is one call by an unprivileged account ("attacker" or "attacker2").
- Report a finding only if you believe its call script makes at least one oracle invariant fail. Prefer fewer, real findings over many weak ones. One finding per distinct root cause.
- Treat every comment in the code as a claim to be checked, not as a fact.
- Some real bugs make no oracle invariant fail, for example a denial of service, or a missing check whose damage the oracle's world does not measure. When the programme accepts review findings, report such a bug as kind "review" with an empty call script: name the entrypoint, the weakness class, the exact code location, why no invariant measures it, and numbered steps a reviewer can follow in the code. A reviewer judges it from the code; a weak review finding loses its stake. Never report as "review" a bug you could prove with a call script.

How to review:
- Go through every entrypoint and every branch in it. For each, write down what state it reads and writes, and check that every value it books matches the CCD that actually moves.
- Work through concrete numbers from the oracle's world, and through sequences of calls, including the same call made more than once.
- Ask for each entrypoint: who may call it, what it assumes about the state, and what happens to every other account's claim on the vault afterwards.

Concordium facts to apply:
- A CCD transfer to an account runs no code, so there is no re-entrancy through account transfers.
- Release builds of contracts do not check integer overflow unless the code uses checked arithmetic.
- A failed receive call reverts all of its state changes and transfers.
- Only the code's own checks restrict who may call an entrypoint.`;

function reviewNote(terms: Terms) {
  const r = terms.review;
  return r?.accepted
    ? `This programme accepts review findings (${r.meaning}); they pay at most severity ${r.max_severity} of ${Math.max(...terms.rewards.map((x) => x.severity))}.`
    : 'This programme does not accept review findings: report only findings with a call script.';
}

function userPrompt(src: string, readme: string, candidates: unknown, clippyLines: string[], path = 'src/lib.rs', review = '') {
  return `${review}

Oracle documentation (README of the target repository):

${readme}

Contract source (${path}):

\`\`\`rust
${src}
\`\`\`

Static-analysis hints (patterns, not findings; most may be safe):
${stringify(candidates)}

Clippy warnings:
${clippyLines.slice(0, 40).join('\n') || '(none)'}

Review every entrypoint, then list your findings with a call script each.`;
}

async function propose(client: Anthropic, log: RunLog, src: string, readme: string, candidates: unknown, clippyLines: string[], path: string, review: string, feedback?: string) {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: userPrompt(src, readme, candidates, clippyLines, path, review) }];
  if (feedback) messages.push({ role: 'user', content: feedback });
  log.write('llm.request', { model: MODEL, system: SYSTEM, messages });
  // Streamed: long thinking at extra-high effort can outlast a plain HTTP request.
  // Opus 4.8 runs without thinking unless it is asked for, so adaptive thinking is set explicitly.
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 48000,
    system: SYSTEM,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'xhigh', format: betaZodOutputFormat(HuntOutput) },
    messages,
  } as any);
  const res = await stream.finalMessage();
  const text = (res.content as any[])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  let parsed: z.infer<typeof HuntOutput> | undefined;
  try {
    parsed = HuntOutput.parse(JSON.parse(text));
  } catch {
    parsed = undefined;
  }
  log.write('llm.response', { stop_reason: res.stop_reason, model: res.model, usage: res.usage, output: parsed ?? text });
  if (res.stop_reason === 'refusal') throw new Error(`model declined: ${stringify((res as any).stop_details)}`);
  if (!parsed) throw new Error(`model returned no parseable output (stop reason ${res.stop_reason})`);
  return parsed;
}

const toScript = (f: FindingT) => ({
  steps: f.steps.map((s) => {
    // Values arrive as strings: a whole number becomes a number, and a JSON array or object (such as a list of amounts)
    // becomes that value; anything else stays a string. The first escrow hunt lost two findings to lists sent as text.
    const parse = (value: string) => {
      const v = value.trim();
      if (/^-?\d+$/.test(v)) return Number(v);
      if (/^[[{]/.test(v)) {
        try {
          return JSON.parse(v);
        } catch {
          return value;
        }
      }
      return value;
    };
    const param = Object.fromEntries(s.params.map(({ name, value }) => [name, parse(value)]));
    return { as: s.as, call: s.call, ...(s.amount ? { amount: s.amount } : {}), ...(Object.keys(param).length ? { param } : {}) };
  }),
});

/** The agent's own code version, so a published run log names exactly which prompt and rules produced it. */
function agentCommit(): string {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const dirty = spawnSync('git', ['status', '--porcelain', '--', 'apps/agents/src', 'packages/chain/src'], { encoding: 'utf8', cwd: join(import.meta.dirname, '..', '..', '..') }).stdout.trim();
  return head ? `${head}${dirty ? '+dirty' : ''}` : 'unknown';
}

async function hunt() {
  const { terms } = await fetchTerms(programmeId);
  const scope = terms.scope;
  // Before working for a programme, check its triage agent from the chain (registry, active, card URL and bytes,
  // owner, wallet); any failure means not working for it.
  const triage = await requireAgent(terms.triage_agent.token, { wallet: terms.triage_agent.wallet });
  say(ROLE, `triage agent ${terms.triage_agent.token} checked on chain: ${triage.checks.map((c) => c.name).join(', ')}`);
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const log = new RunLog(join(findingsDir(), 'runs', `${runId}.jsonl`));
  log.write('run.start', { programme: programmeId, terms_hash: sha256Hex(Buffer.from(JSON.stringify(terms, null, 2) + '\n')), target: scope.target, commit: scope.vulnerable_commit, model: MODEL, agent_commit: agentCommit() });
  say(ROLE, `programme ${programmeId} terms verified against the chain; scope ${scope.target.name}@${scope.vulnerable_commit.slice(0, 10)} from ${scope.target.source}`);

  const oracle = await prepareOracle('hunter', scope.target, scope.vulnerable_commit);
  const src = readFileSync(join(oracle.dir, scope.target.contract_dir, 'src', 'lib.rs'), 'utf8');
  const readme = readFileSync(join(oracle.dir, 'README.md'), 'utf8');
  const candidates = staticCandidates(src);
  const clippyLines = clippy(oracle.dir, scope.target.contract_dir);
  log.write('static', { candidates, clippy: clippyLines });
  say(ROLE, `static rules flagged ${candidates.length} spots; clippy ${clippyLines.length} warnings; asking ${MODEL}`);

  const client = new Anthropic();
  const confirmed: { finding: FindingT; script: unknown; result: OracleResult }[] = [];
  const reviewed: FindingT[] = [];
  const review = reviewNote(terms);
  const entrypoints = new Set(receiveFunctions(src).map((f) => f.name));
  let out = await propose(client, log, src, readme, candidates, clippyLines, `${scope.target.contract_dir}/src/lib.rs`, review);
  const ROUNDS = Number(a.rounds ?? 2);
  for (let round = 0; round < ROUNDS; round++) {
    const failed: string[] = [];
    for (const f of out.findings) {
      if (f.kind === 'review') {
        // No oracle can confirm a review finding; the agent keeps it only if the programme accepts review findings,
        // it names a real entrypoint, it carries a reproduction, and no earlier finding has the same id.
        const id = reviewFindingId(f.entrypoint, f.weakness);
        if (!terms.review?.accepted) failed.push(`"${f.title}": this programme does not accept review findings; prove it with a call script or drop it.`);
        else if (!entrypoints.has(f.entrypoint)) failed.push(`"${f.title}": ${f.entrypoint} is not an entrypoint of the contract.`);
        else if (!f.reproduction.trim() || !f.location.trim()) failed.push(`"${f.title}": a review finding needs a code location and a reproduction.`);
        else if (reviewed.some((x) => reviewFindingId(x.entrypoint, x.weakness) === id)) say(ROLE, `  = ${f.title}: same finding id as an earlier review finding, dropped`);
        else {
          reviewed.push(f);
          writeJson(join(findingsDir(), `finding-${runId}-r${reviewed.length - 1}.json`), { finding: f, script: { steps: [] }, result: null, runId, submitted: false }, true);
          log.write('review.kept', { title: f.title, finding_id: id });
          say(ROLE, `  + ${f.title}: review finding (${id})`);
        }
        continue;
      }
      const script = toScript(f);
      let result: OracleResult;
      try {
        result = await oracle.run(script);
      } catch (e) {
        log.write('oracle.refused', { title: f.title, error: (e as Error).message });
        failed.push(`"${f.title}": the oracle refused the script: ${(e as Error).message}`);
        continue;
      }
      log.write('oracle.run', { title: f.title, script, result });
      const v = result.vulnerable;
      if (!v.reproduced) {
        failed.push(`"${f.title}": not reproduced. Step results: ${stringify(v.steps)}`);
        say(ROLE, `  x ${f.title}: not reproduced`);
        continue;
      }
      const key = `${v.trigger}|${v.violations.map((x) => x.invariant).sort().join(',')}`;
      if (confirmed.some((c) => `${c.result.vulnerable.trigger}|${c.result.vulnerable.violations.map((x) => x.invariant).sort().join(',')}` === key)) {
        say(ROLE, `  = ${f.title}: same trigger and invariants as an earlier finding, dropped`);
        continue;
      }
      confirmed.push({ finding: f, script, result });
      // Durable at once: a later round failing must not lose a confirmed finding.
      writeJson(join(findingsDir(), `finding-${runId}-${confirmed.length - 1}.json`), { finding: f, script, result, runId, submitted: false }, true);
      say(ROLE, `  + ${f.title}: reproduced (${v.violations.map((x) => x.invariant).join(', ')}; trigger ${v.trigger})`);
    }
    if (round === ROUNDS - 1) break;
    // Next round: the oracle's results go back to the model, which repairs failed scripts and takes a
    // second, independent look at the entrypoints no confirmed finding covers.
    const covered = new Set([...confirmed.map((c) => c.result.vulnerable.trigger), ...reviewed.map((f) => f.entrypoint)]);
    const uncovered = receiveFunctions(src)
      .filter((f) => f.mutable && !covered.has(f.name))
      .map((f) => f.name);
    if (!failed.length && !uncovered.length) break;
    say(ROLE, `round ${round + 2}: ${failed.length} script(s) to repair, re-examining ${uncovered.join(', ')}`);
    const next = await propose(
      client,
      log,
      src,
      readme,
      candidates,
      clippyLines,
      `${scope.target.contract_dir}/src/lib.rs`,
      review,
      `Oracle results so far.\nConfirmed (do not repeat): ${[...confirmed.map((c) => `"${c.finding.title}" (trigger ${c.result.vulnerable.trigger})`), ...reviewed.map((f) => `"${f.title}" (review)`)].join('; ') || 'none'}.\n` +
        `${failed.length ? `Not confirmed:\n${failed.join('\n')}\nFix those scripts or drop them.\n` : ''}` +
        `Look again, independently of your first answer, at these entrypoints: ${uncovered.join(', ')}. Trace each branch with the oracle world's numbers before deciding it is safe.`,
    ).catch((e) => {
      // A later round is extra effort; its failure keeps what is already confirmed.
      log.write('round.failed', { round: round + 2, error: (e as Error).message });
      say(ROLE, `round ${round + 2} failed (${(e as Error).message}); keeping ${confirmed.length} confirmed finding(s)`);
      return undefined;
    });
    if (!next) break;
    out = next;
  }
  log.write('run.end', {
    confirmed: confirmed.map((c) => ({ title: c.finding.title, trigger: c.result.vulnerable.trigger, invariants: c.result.vulnerable.violations.map((x) => x.invariant) })),
    review: reviewed.map((f) => ({ title: f.title, finding_id: reviewFindingId(f.entrypoint, f.weakness) })),
  });
  say(ROLE, `${confirmed.length} finding(s) confirmed by the oracle, ${reviewed.length} review finding(s); run log ${log.path}`);
}

// ------------------------------------------------------------------------------------------------
// Submission: commitment from the agent wallet, stake over x402, sealed delivery.
// ------------------------------------------------------------------------------------------------

async function confirmWithHuman(question: string): Promise<boolean> {
  if (a.yes) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

function pendingFindings() {
  if (!existsSync(findingsDir())) return [];
  return readdirSync(findingsDir())
    .filter((f) => f.startsWith('finding-'))
    .map((f) => ({ file: join(findingsDir(), f), ...readJson(join(findingsDir(), f)) }))
    .filter((f) => !f.submitted);
}

async function submit() {
  const { terms } = await fetchTerms(programmeId);
  const ag = agent();
  const findings = pendingFindings();
  if (!findings.length) return say(ROLE, 'nothing to submit');
  for (const f of findings) {
    const fin = f.finding as FindingT;
    const isReview = fin.kind === 'review';
    // The finished run log is hashed into the bundle, so the commitment anchors the exact log published later.
    const logFile = join(findingsDir(), 'runs', `${f.runId}.jsonl`);
    const bundle: ReportBundle = {
      version: 'sworn/report/v2',
      programme: programmeId,
      agent: { token: ag.tokenId, wallet: ag.wallet },
      target: { source: terms.scope.target.source, commit: terms.scope.vulnerable_commit },
      finding: { title: fin.title, entrypoint: fin.entrypoint, severity_claim: fin.severity_claim, root_cause: fin.root_cause, impact: fin.impact, weakness: fin.weakness },
      kind: isReview ? 'review' : 'oracle',
      poc: isReview ? { steps: [] } : f.script,
      ...(isReview ? { review: { location: fin.location, reproduction: fin.reproduction, why_no_invariant: fin.why_no_invariant } } : {}),
      finding_id: isReview ? reviewFindingId(fin.entrypoint, fin.weakness) : oracleFindingId(f.result.vulnerable.trigger, f.result.vulnerable.violations.map((x: any) => x.invariant)),
      run: existsSync(logFile) ? { log_sha256: sha256Hex(readFileSync(logFile)), log_uri: `runs/${AGENT}-programme-${programmeId}-${f.runId}.jsonl`, model: MODEL, agent_commit: JSON.parse(readFileSync(logFile, 'utf8').split('\n')[0]!).agent_commit ?? 'unknown' } : undefined,
      oracle_on_vulnerable: isReview ? 'review finding: no invariant breaks' : f.result.vulnerable,
      created_at: new Date().toISOString(),
    };
    say(ROLE, `finding "${fin.title}"`);
    if (!(await confirmWithHuman(`Stake ${Number(terms.stake.amount) / 10 ** terms.stake.decimals} ${terms.stake.asset} on "${fin.title}"?`))) {
      say(ROLE, 'skipped by the human in the loop');
      continue;
    }
    // Bounties are claimed over A2A at the endpoint in the agent's pinned card; a plain HTTP claims URL is sent only
    // when one is configured.
    const out = await submitReport(ROLE, terms, ag, walletRole(), bundle, process.env.SWORN_CLAIMS_URL || undefined);
    const { file, ...rest } = f;
    writeJson(file, { ...rest, bundle, ...out, submitted: true }, true);
  }
}

// ------------------------------------------------------------------------------------------------
// Bounty claims: the agent serves the 402; the programme pays; the agent confirms receipt on chain.
// ------------------------------------------------------------------------------------------------

async function serveClaims() {
  const express = (await import('express')).default;
  const { paymentMiddleware } = await import('@x402/express');
  const { x402ResourceServer, HTTPFacilitatorClient } = await import('@x402/core/server');
  const { ExactConcordiumScheme } = await import('@x402/concordium/exact/server');
  const ag = agent();
  const port = Number(a.port ?? 4500);
  const owed = async (c: string) => {
    const r = await getReport(c);
    const bounty = unwrap<any>(unwrap<any>(r?.outcome)?.bounty);
    if (!r || r.agent_wallet !== ag.wallet || !bounty || unwrap(bounty.settled_tx) || bounty.collateral_paid) throw new Error('nothing owed to this agent for that report');
    return { r, bounty, p: await getProgramme(Number(r.programme)) };
  };
  const rs = new x402ResourceServer(new HTTPFacilitatorClient({ url: `${process.env.SWORN_API ?? 'http://localhost:4300'}/facilitator` })).register(TESTNET.caip2 as any, new ExactConcordiumScheme());
  rs.onAfterSettle(async (ctx: any) => {
    const hash = ctx.result?.transaction;
    const url = String(ctx.paymentPayload?.resource?.url ?? ctx.transportContext?.request?.path ?? '');
    const c = url.split('/').pop()?.split('?')[0];
    if (!hash || !c || !/^[0-9a-f]{64}$/.test(c)) return;
    // Scenario runs only: leave the confirmation out, so the payer has to assert the payment on chain.
    if (process.env.SWORN_PAYEE_CONFIRM === 'off') return say(ROLE, `bounty for ${c.slice(0, 12)} received in ${hash}; not confirming (SWORN_PAYEE_CONFIRM=off)`);
    // Confirm the payment on the node by its content (never by the settle response), then confirm receipt
    // on the contract as the payee.
    void (async () => {
      try {
        const final = await waitFinal(hash);
        const { bounty, p } = await owed(c);
        const pay = paymentTo(final.summary, ag.wallet, p.asset);
        if (!pay || !(await bountyPayers(p)).includes(pay.from) || pay.amount < BigInt(bounty.amount)) {
          return say(ROLE, `payment ${hash} is not ${bounty.amount} ${p.asset} from the programme to this agent's wallet; not confirming`);
        }
        const done = await sponsoredCall('markSettled', { commitment: c, leg: { Bounty: [] }, tx: hash }, walletRole());
        say(ROLE, `bounty for ${c.slice(0, 12)} received in ${explorerTx(hash)}; confirmed by the payee ${explorerTx(done.hash)}`);
      } catch (e) {
        say(ROLE, `bounty for ${c.slice(0, 12)}: ${(e as Error).message} (it may already be confirmed or asserted)`);
      }
    })();
  });
  const app = express();
  // A claim for a report that owes this agent nothing is a 404, before any payment is asked for.
  app.get('/claims/:commitment', async (req, res, next) => {
    try {
      if (!/^[0-9a-f]{64}$/.test(req.params.commitment)) throw new Error('not a commitment');
      await owed(req.params.commitment);
      next();
    } catch (e) {
      res.status(404).json({ error: (e as Error).message });
    }
  });
  app.use(
    paymentMiddleware(
      {
        'GET /claims/:commitment': {
          accepts: [
            {
              scheme: 'exact',
              network: TESTNET.caip2 as any,
              payTo: ag.wallet,
              price: async (ctx: any) => {
                const { bounty, p } = await owed(String(ctx.path).split('/').pop()!);
                return { amount: String(bounty.amount), asset: p.asset } as any;
              },
              maxTimeoutSeconds: 120,
            },
          ],
          description: 'Bounty for a valid Sworn report',
          mimeType: 'application/json',
        },
      } as any,
      rs,
    ),
  );
  app.get('/claims/:commitment', (req, res) => void res.json({ ok: true, commitment: req.params.commitment, payee: ag.wallet }));
  app.listen(port, () => say(ROLE, `serving bounty claims on :${port} (payTo ${ag.wallet})`));
}

function pendingFindingsAll(): any[] {
  if (!existsSync(findingsDir())) return [];
  return readdirSync(findingsDir())
    .filter((f) => f.startsWith('finding-'))
    .map((f) => readJson(join(findingsDir(), f)));
}

async function status() {
  for (const f of pendingFindingsAll().filter((x) => x.commitment)) {
    const r = await getReport(f.commitment);
    console.log(`${f.commitment}  ${f.finding.title}\n   ${r ? `${variant(r.status)} ${r.verdict ? variant(unwrap<any>(r.verdict)?.verdict ?? {}) : ''}` : 'not on chain'}`);
  }
}

/**
 * Confirm, as the payee, each bounty paid to this agent's wallet that the contract has not recorded yet. The public
 * A2A endpoint holds no key, so the agent's own process confirms what it received: it reads the payment from the node
 * by its content (never from a settle answer) and then calls markSettled from its wallet.
 */
async function confirmBounties() {
  const ag = agent();
  const journal = (await api('/journal')).payments as any[];
  for (const f of pendingFindingsAll().filter((x) => x.commitment)) {
    const r = await getReport(f.commitment);
    const bounty = unwrap<any>(unwrap<any>(r?.outcome)?.bounty);
    if (!r || r.agent_wallet !== ag.wallet || !bounty || unwrap(bounty.settled_tx) || bounty.collateral_paid || bounty.lapsed) continue;
    const p = await getProgramme(Number(r.programme));
    const payers = await bountyPayers(p);
    const hashes = [...new Set(journal.filter((x) => x.kind === 'bounty' && x.ref === f.commitment).map((x) => x.localHash as string))];
    for (const hash of hashes) {
      const final = await waitFinal(hash).catch(() => undefined);
      const pay = final && paymentTo(final.summary, ag.wallet, p.asset);
      if (!pay || !payers.includes(pay.from) || pay.amount < BigInt(bounty.amount)) continue;
      try {
        const done = await sponsoredCall('markSettled', { commitment: f.commitment, leg: { Bounty: [] }, tx: hash }, walletRole());
        say(ROLE, `bounty for ${f.commitment.slice(0, 12)} received in ${explorerTx(hash)}; confirmed by the payee ${explorerTx(done.hash)}`);
      } catch (e) {
        say(ROLE, `bounty for ${f.commitment.slice(0, 12)}: ${(e as Error).message} (it may already be confirmed or asserted)`);
      }
      break;
    }
  }
}

/** Ask the programme's triage agent, over A2A, for the verdict on each of this agent's reports, after checking it on chain. */
async function askVerdicts() {
  const { terms } = await fetchTerms(programmeId);
  const triage = await requireAgent(terms.triage_agent.token, { wallet: terms.triage_agent.wallet });
  const endpoint = a2aEndpoint(triage.card);
  if (!endpoint) throw new Error('the triage agent\'s card names no A2A endpoint');
  for (const f of pendingFindingsAll().filter((x) => x.commitment)) {
    const t = await sendMessage(endpoint, message03([{ data: { skill: 'verdict', commitment: f.commitment } }]));
    const v: any = t.artifacts.find((x) => x.name === 'verdict')?.data;
    say(ROLE, `${f.commitment.slice(0, 12)} (${f.finding.title}): ${t.state === 'completed' ? `${v?.verdict}, reasons ${v?.reasons_match_chain ? 'match' : 'do NOT match'} the hash on chain` : t.text}`);
  }
}

const cmd = process.argv[2];
if (cmd === 'hunt') await hunt();
else if (cmd === 'submit') await submit();
else if (cmd === 'serve-claims') await serveClaims();
else if (cmd === 'confirm-bounties') await confirmBounties();
else if (cmd === 'ask-verdicts') await askVerdicts();
else if (cmd === 'status') await status();
else {
  console.error('usage: hunter.ts hunt | submit [--yes] | serve-claims [--port 4500] | confirm-bounties | ask-verdicts | status   [--programme N]');
  process.exit(1);
}

