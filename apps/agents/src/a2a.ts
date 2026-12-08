/**
 * The agents' public A2A endpoints. Holds no keys: it reads the chain, asks for payment, and has Sworn's facilitator
 * verify and settle a payment the payer signed. What needs a key (confirming a bounty as payee) stays with the agent's
 * own process (`hunter.ts confirm-bounties`).
 *
 *   GET  /<agent>/.well-known/agent-card.json   the agent's registered card, byte for byte as pinned on chain
 *   POST /<agent>                               A2A JSON-RPC: SendMessage / GetTask (1.0), message/send / tasks/get (0.3)
 *
 * Skills (the message's data part names the skill and its input):
 *   hunting-agent  bounty-claim {commitment}   a2a-x402: asks for the owed bounty, settles it to this agent's wallet
 *                  report-status {commitment}
 *   triage-agent   verdict {commitment}         the verdict, its published reasons and whether they match the hash on chain
 *                  report-status {commitment}
 *   junk-agent     report-status {commitment}
 *
 * Usage: tsx src/a2a.ts [--port 4600]      SWORN_A2A_PUBLIC is the public base URL (for resource URLs in payments).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { type Request, type Response } from 'express';
import { canonicalJson, getProgramme, getReport, sha256Hex, TESTNET, unwrap, variant } from '@sworn/chain';
import { A2A_X402_EXTENSIONS, dataOf, taskOnWire, type Task, type TaskState, type Wire } from './a2a-protocol.js';
import { api } from './api.js';
import { args, deployments, hostingDir, say } from './common.js';

const ROLE = 'a2a';
const a = args();
const PORT = Number(a.port ?? process.env.PORT ?? 4600);
const PUBLIC = (process.env.SWORN_A2A_PUBLIC ?? `http://localhost:${PORT}`).replace(/\/$/, '');
const AGENTS = ['hunting-agent', 'triage-agent', 'junk-agent'] as const;
type AgentLabel = (typeof AGENTS)[number];
const SKILLS: Record<AgentLabel, string[]> = {
  'hunting-agent': ['bounty-claim', 'report-status'],
  'triage-agent': ['verdict', 'report-status'],
  'junk-agent': ['report-status'],
};

/* ---------- x402 merchant side (bounty claims) ---------- */

const { x402ResourceServer, HTTPFacilitatorClient } = await import('@x402/core/server');
const { ExactConcordiumScheme } = await import('@x402/concordium/exact/server');
const API = (process.env.SWORN_API ?? 'http://localhost:4300').replace(/\/$/, '');
const rs = new x402ResourceServer(new HTTPFacilitatorClient({ url: `${API}/facilitator` })).register(TESTNET.caip2 as any, new ExactConcordiumScheme());
let ready: Promise<void> | undefined;
const initialized = () => (ready ??= rs.initialize().catch((e: unknown) => ((ready = undefined), Promise.reject(e))));

/** The bounty this agent is owed for report `c`, or why there is none. */
async function owed(label: AgentLabel, c: string) {
  if (!/^[0-9a-f]{64}$/.test(c)) throw new Error('commitment must be 32 bytes of hex');
  const r = await getReport(c);
  const wallet = deployments().agents[label]?.wallet;
  const bounty = unwrap<any>(unwrap<any>(r?.outcome)?.bounty);
  if (!r || r.agent_wallet !== wallet) throw new Error('that report is not this agent\'s');
  if (!bounty) throw new Error(`no bounty is owed for that report (status ${variant(r.status)})`);
  if (unwrap(bounty.settled_tx) || bounty.collateral_paid || bounty.lapsed) throw new Error('that bounty is already settled');
  return { r, bounty, p: await getProgramme(Number(r.programme)), wallet: wallet as string };
}

/* ---------- tasks ---------- */

interface Held extends Task {
  agent: AgentLabel;
  commitment?: string;
  requirements?: any[];
  expires: number;
}
const tasks = new Map<string, Held>();
const now = () => new Date().toISOString();
function put(t: Omit<Held, 'updatedAt' | 'expires'>): Held {
  const held = { ...t, updatedAt: now(), expires: Date.now() + 60 * 60_000 };
  tasks.set(t.id, held);
  for (const [id, x] of tasks) if (x.expires < Date.now()) tasks.delete(id);
  return held;
}
const newTask = (agent: AgentLabel, contextId: string | undefined, state: TaskState, text: string, extra: Partial<Held> = {}) =>
  put({ id: crypto.randomUUID(), contextId: contextId ?? crypto.randomUUID(), agent, state, text, artifacts: [], ...extra });

/* ---------- skills ---------- */

const isCommitment = (c: unknown): c is string => typeof c === 'string' && /^[0-9a-f]{64}$/.test(c);

async function reportStatus(agent: AgentLabel, input: any, contextId?: string): Promise<Held> {
  if (!isCommitment(input?.commitment)) return newTask(agent, contextId, 'rejected', 'Send "commitment" as 32 bytes of lowercase hex.');
  const r = await getReport(input.commitment);
  if (!r) return newTask(agent, contextId, 'rejected', 'No report with that commitment is on the Sworn contract.');
  const v = unwrap<any>(r.verdict);
  const o = unwrap<any>(r.outcome);
  return newTask(agent, contextId, 'completed', `Report is ${variant(r.status)}.`, {
    artifacts: [{ artifactId: crypto.randomUUID(), name: 'report-status', data: { commitment: input.commitment, programme: Number(r.programme), status: variant(r.status), verdict: v ? variant(v.verdict) : null, final_verdict: o ? variant(o.verdict) : null } }],
  });
}

async function verdict(input: any, contextId?: string): Promise<Held> {
  if (!isCommitment(input?.commitment)) return newTask('triage-agent', contextId, 'rejected', 'Send "commitment" as 32 bytes of lowercase hex.');
  const c = input.commitment;
  const r = await getReport(c);
  const v = unwrap<any>(r?.verdict);
  if (!r || !v) return newTask('triage-agent', contextId, 'rejected', 'No verdict has been posted on that report.');
  const record = await api(`/reports/${c}`).catch(() => undefined);
  const reasons = record?.reasons;
  const matches = !!reasons && sha256Hex(canonicalJson(reasons)) === v.reasons_hash;
  return newTask('triage-agent', contextId, 'completed', `Verdict ${variant(v.verdict)}; the published reasons ${matches ? 'match' : 'do not match'} the hash on chain.`, {
    artifacts: [{ artifactId: crypto.randomUUID(), name: 'verdict', data: { commitment: c, verdict: variant(v.verdict), severity: v.verdict?.Valid?.severity !== undefined ? Number(v.verdict.Valid.severity) : null, reasons_hash: v.reasons_hash, reasons_match_chain: matches, reasons: reasons ?? null, verdict_tx: record?.reasons_tx ?? null, bond_micro_ccd: String(v.bond) } }],
  });
}

/** a2a-x402, merchant side: ask for the owed bounty, then verify and settle the payer's signed payment. */
async function bountyClaim(input: any, msg: any, contextId?: string): Promise<Held> {
  const meta = msg?.metadata ?? {};
  const status = meta['x402.payment.status'];
  const prior = msg?.taskId ? tasks.get(String(msg.taskId)) : undefined;
  if (msg?.taskId && !prior) throw Object.assign(new Error('task not found'), { rpc: -32001 });
  await initialized();

  if (!prior) {
    const c = String(input?.commitment ?? '');
    let o;
    try {
      o = await owed('hunting-agent', c);
    } catch (e) {
      return newTask('hunting-agent', contextId, 'rejected', (e as Error).message);
    }
    const requirements = await rs.buildPaymentRequirements({ scheme: 'exact', network: TESTNET.caip2 as any, payTo: o.wallet, price: { amount: String(o.bounty.amount), asset: o.p.asset } as any, maxTimeoutSeconds: 120 } as any);
    const required = await rs.createPaymentRequiredResponse(requirements, { url: `${PUBLIC}/hunting-agent/bounty/${c}`, description: `Bounty for Sworn report ${c}`, mimeType: 'application/json' });
    say(ROLE, `bounty claim for ${c.slice(0, 12)}: asking ${o.bounty.amount} ${o.p.asset} to ${o.wallet.slice(0, 8)}`);
    return newTask('hunting-agent', contextId, 'input-required', `Payment is required: the bounty for report ${c}.`, {
      commitment: c,
      requirements,
      metadata: { 'x402.payment.status': 'payment-required', 'x402.payment.required': required },
    });
  }

  const fail = (code: string, text: string) => put({ ...prior, state: 'failed', text, metadata: { 'x402.payment.status': 'payment-failed', 'x402.payment.error': code } });
  if (prior.state !== 'input-required') return prior;
  if (status === 'payment-rejected') return put({ ...prior, state: 'canceled', text: 'The payer declined.', metadata: { 'x402.payment.status': 'payment-rejected' } });
  if (status !== 'payment-submitted' || !meta['x402.payment.payload']) return fail('INVALID_PAYLOAD', 'Expected x402.payment.status payment-submitted with x402.payment.payload.');
  try {
    await owed('hunting-agent', prior.commitment!); // still owed: not paid or attested in the meantime
  } catch (e) {
    return fail('SETTLEMENT_FAILED', (e as Error).message);
  }
  const payload = meta['x402.payment.payload'];
  const req = rs.findMatchingRequirements(prior.requirements!, payload);
  if (!req) return fail('INVALID_AMOUNT', 'The payment does not match the requirements this agent asked for.');
  const verified: any = await rs.verifyPayment(payload, req);
  if (!verified?.isValid) return fail(/signature/i.test(String(verified?.invalidReason)) ? 'INVALID_SIGNATURE' : 'SETTLEMENT_FAILED', `Payment refused: ${verified?.invalidMessage ?? verified?.invalidReason}`);
  const settled: any = await rs.settlePayment(payload, req);
  if (!settled?.success) return fail('SETTLEMENT_FAILED', `Settlement failed: ${settled?.errorReason ?? 'unknown'}`);
  say(ROLE, `bounty for ${prior.commitment!.slice(0, 12)} settled in ${settled.transaction}`);
  return put({
    ...prior,
    state: 'completed',
    text: `Bounty received in ${settled.transaction}. Finality is for the payee to confirm on the node.`,
    metadata: { 'x402.payment.status': 'payment-completed', 'x402.payment.receipts': [settled] },
    artifacts: [{ artifactId: crypto.randomUUID(), name: 'bounty-receipt', data: { commitment: prior.commitment, transaction: settled.transaction, network: settled.network, payer: settled.payer } }],
  });
}

/* ---------- JSON-RPC ---------- */

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, a2a-version, a2a-extensions, x-a2a-extensions');
  res.setHeader('Access-Control-Expose-Headers', 'a2a-version, a2a-extensions, x-a2a-extensions');
  if (req.method === 'OPTIONS') return void res.sendStatus(204);
  next();
});

const isAgent = (s: string): s is AgentLabel => (AGENTS as readonly string[]).includes(s);
const cardBytes = (label: AgentLabel) => readFileSync(join(hostingDir, 'agents', `${label}.json`));

app.get('/', (_req, res) => void res.json({ agents: AGENTS.map((l) => ({ agent: l, endpoint: `${PUBLIC}/${l}`, card: `${PUBLIC}/${l}/.well-known/agent-card.json`, skills: SKILLS[l] })) }));
app.get('/health', (_req, res) => void res.json({ ok: true }));
app.get('/:agent/.well-known/agent-card.json', (req, res) => {
  if (!isAgent(req.params.agent)) return void res.status(404).json({ error: 'unknown agent' });
  res.type('application/json').send(cardBytes(req.params.agent));
});

// A2A speaks JSON-RPC over POST; a person who opens an agent's endpoint in a browser is shown its card.
app.get('/:agent', (req, res, next) => {
  const agent = req.params.agent;
  if (!(AGENTS as readonly string[]).includes(agent)) return next();
  res.redirect(302, `${PUBLIC}/${agent}/.well-known/agent-card.json`);
});
app.post('/:agent', async (req: Request, res: Response) => {
  const body = req.body ?? {};
  const id = body.id ?? null;
  // Chain values decode as bigint (u64 amounts, severities); JSON carries them as decimal strings.
  const send = (body: unknown) => res.type('application/json').send(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  const reply = (result: unknown, wire: Wire) => {
    if (wire === '1.0') res.setHeader('A2A-Version', '1.0');
    send({ jsonrpc: '2.0', id, result });
  };
  const error = (code: number, message: string) => send({ jsonrpc: '2.0', id, error: { code, message } });
  const agent = String(req.params.agent);
  if (!isAgent(agent)) return void error(-32601, `no agent ${agent} here`);
  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string') return void error(-32600, 'not a JSON-RPC 2.0 request');
  const wire: Wire = body.method === 'SendMessage' || body.method === 'GetTask' || req.get('a2a-version') === '1.0' ? '1.0' : '0.3';
  const asked = `${req.get('a2a-extensions') ?? ''},${req.get('x-a2a-extensions') ?? ''}`;
  const x402 = A2A_X402_EXTENSIONS.filter((u) => asked.includes(u));
  if (x402.length) res.setHeader(wire === '1.0' ? 'A2A-Extensions' : 'X-A2A-Extensions', x402.join(', '));
  try {
    if (body.method === 'GetTask' || body.method === 'tasks/get') {
      const t = tasks.get(String(body.params?.id));
      if (!t || t.agent !== agent) return void error(-32001, 'task not found');
      return void reply(taskOnWire(t, wire), wire);
    }
    if (body.method !== 'SendMessage' && body.method !== 'message/send') return void error(-32601, `method ${body.method} is not supported`);
    const msg = body.params?.message;
    if (!msg || !Array.isArray(msg.parts)) return void error(-32602, 'params.message with parts is required');
    const prior = msg.taskId ? tasks.get(String(msg.taskId)) : undefined;
    const input = dataOf(msg);
    const skill = String(input?.skill ?? (prior?.commitment ? 'bounty-claim' : ''));
    if (!SKILLS[agent].includes(skill)) return void error(-32602, `${agent} offers ${SKILLS[agent].join(', ')}; name one as "skill" in a data part`);
    let task: Held;
    if (skill === 'bounty-claim') {
      if (!x402.length && !prior) return void error(-32008, `bounty-claim needs the a2a-x402 extension; send ${A2A_X402_EXTENSIONS[0]} in X-A2A-Extensions`);
      task = await bountyClaim(input, msg, msg.contextId);
    } else if (skill === 'verdict') task = await verdict(input, msg.contextId);
    else task = await reportStatus(agent, input, msg.contextId);
    reply(wire === '1.0' ? { task: taskOnWire(task, wire) } : taskOnWire(task, wire), wire);
  } catch (e) {
    const code = (e as { rpc?: number }).rpc ?? -32603;
    error(code, (e as Error).message);
  }
});

app.listen(PORT, () => say(ROLE, `A2A endpoints for ${AGENTS.join(', ')} on :${PORT} (public ${PUBLIC}); no keys held`));
