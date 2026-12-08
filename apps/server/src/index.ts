/**
 * Sworn service: the REST API and MCP endpoint any agent framework can use to submit to a Sworn
 * programme, plus Sworn's x402 facilitator, the encrypted inbox, the eligibility verifier, and the
 * custodian and keeper worker. Agents keep their keys: the service never signs for them, it only
 * co-signs (sponsors) transactions that match its policy.
 */
import { randomBytes } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { paymentMiddleware } from '@x402/express';
import { x402ResourceServer } from '@x402/core/server';
import { ExactConcordiumScheme as ServerScheme } from '@x402/concordium/exact/server';
import { AccountAddress, CcdAmount, Energy, ReceiveName, Transaction, TransactionExpiry, verifyMessageSignature } from '@concordium/web-sdk';
import {
  account,
  canonicalJson,
  checkBadge,
  decodeError,
  requireAgent,
  agentOnChain,
  verifyAgent,
  encode,
  fetchTerms,
  getConfig,
  getProgramme,
  getReport,
  getSolvency,
  grpc,
  isTransient,
  mcp as registry,
  sha256Hex,
  signerFor,
  swornAddress,
  TESTNET,
  unwrap,
  variant,
  NonceAllowance,
  sponsorRequestMessage,
  eligibilityRequestMessage,
  bountyPayers,
  firstCurrentProgramme,
  publicClaimsUrl,
  swornEvents,
  waitFinal,
} from '@sworn/chain';
import { createEligibilityRequest, eligibilityRecords, submitEligibilityPresentation } from './eligibility.js';
import { bountyPaymentInFlight, createFacilitator, paymentJournal } from './facilitator.js';
import { journalEntries } from './journal.js';
import { mountMcp } from './mcp.js';
import { challengeMessage, challenges, reports, type ReportRecord } from './reports.js';
import { reportView } from './onchain.js';
import { startWorker } from './worker.js';

const PORT = Number(process.env.PORT ?? 4300);
const custodian = account('custodian').address;
const sponsorSigner = signerFor('sponsor');
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
const bad = (res: Response, status: number, error: string) => res.status(status).json({ error });

/** Fixed-window rate limit per key, in memory (one service instance). */
const windows = new Map<string, { start: number; count: number }>();
function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start > windowMs) {
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  return ++w.count <= max;
}

// ---- sponsor policy for x402 payments -------------------------------------------------------------

const facilitator = createFacilitator(async (payer, req, resource) => {
  if (!rateLimit(`pay:${payer}`, 60, 60 * 60_000)) throw new Error('payment rate limit reached for this payer');
  if (req.payTo === custodian) {
    // A stake names its report in the resource URL (…/reports?commitment=<c>), so the payment is tied to exactly that
    // report even when the same agent has several waiting for the same amount. Without one (older clients), the most
    // recently submitted waiting report from this payer with this exact amount and asset.
    const named = resource?.match(/commitment=([0-9a-f]{64})/)?.[1];
    const waiting = reports
      .all()
      .filter((r) => r.state === 'awaiting_stake' && r.agent_wallet === payer && (!named || r.commitment === named))
      .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
    for (const pending of waiting) {
      const p = await getProgramme(pending.programme);
      if (String(p.stake) === req.amount && p.asset.toUpperCase() === req.asset.toUpperCase()) return { kind: 'stake', ref: pending.commitment };
    }
    throw new Error(named ? 'that report is not waiting for a stake of this amount and asset from this payer' : 'no report from this payer is waiting for a stake of this amount and asset');
  }
  // A bounty claim names its report in the resource URL (…/claims/<c> over HTTP, …/bounty/<c> over A2A), so a payment
  // is tied to exactly one obligation even when several bounties of the same amount are owed to the same wallet.
  const named = resource?.match(/[0-9a-f]{64}/)?.[0];
  let inFlight = false;
  for (const r of reports.all().filter((x) => x.state === 'staked' && x.agent_wallet === req.payTo && (!named || x.commitment === named))) {
    const onchain = await getReport(r.commitment);
    const bounty = unwrap<any>(unwrap<any>(onchain?.outcome)?.bounty);
    if (!bounty || unwrap(bounty.settled_tx) || bounty.collateral_paid || String(bounty.amount) !== req.amount) continue;
    const p = await getProgramme(r.programme);
    // A bounty is paid by the programme's own paying agent (its triage agent's registry wallet) or its owner.
    if (!(await bountyPayers(p)).includes(payer) || p.asset.toUpperCase() !== req.asset.toUpperCase()) continue;
    // The contract learns of a payment only when someone attests it, so a payment this facilitator already
    // submitted for the same bounty blocks a second one unless the chain rejected it.
    if (await bountyPaymentInFlight(r.commitment)) {
      inFlight = true;
      continue;
    }
    return { kind: 'bounty', ref: r.commitment };
  }
  throw new Error(inFlight ? 'a payment for this bounty is already on its way' : 'no stake or bounty obligation matches this payment');
});

const resourceServer = new x402ResourceServer({
  verify: (p: any, r: any) => facilitator.verify(p, r),
  settle: (p: any, r: any) => facilitator.settle(p, r),
  getSupported: () => facilitator.getSupported(),
} as any).register(TESTNET.caip2 as any, new ServerScheme());

// ---- app ------------------------------------------------------------------------------------------

const app = express();
// Caddy is the only proxy in front of the service; trust its X-Forwarded-For so per-address limits see the client.
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, payment-signature, x-payment, authorization, mcp-session-id');
  res.setHeader('Access-Control-Expose-Headers', 'payment-required, payment-response, x-payment-response, mcp-session-id');
  if (req.method === 'OPTIONS') return void res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '256kb' }));

/** What lives here, for a person who opens the service's address in a browser. */
app.get('/', (_req, res) => {
  res.json({
    service: 'Sworn',
    network: 'testnet',
    contract: { index: Number(swornAddress().index), subindex: Number(swornAddress().subindex) },
    site: 'https://usesworn.vercel.app',
    endpoints: {
      health: '/health',
      programmes: '/programmes',
      reports: '/reports?onchain=1',
      agents: '/agents',
      journal: '/journal',
      transaction: '/tx/<hash>',
      mcp: 'POST /mcp',
      facilitator: '/facilitator/supported',
    },
  });
});

app.get('/health', async (_req, res) => {
  const bal = async (a: string) => Number((await grpc().getAccountInfo(AccountAddress.fromBase58(a))).accountAmount.microCcdAmount) / 1e6;
  res.json({
    ok: true,
    network: 'testnet',
    contract: { index: Number(swornAddress().index), subindex: Number(swornAddress().subindex) },
    sponsor: { address: facilitator.sponsor, ccd: await bal(facilitator.sponsor) },
    custodian: { address: custodian, ccd: await bal(custodian) },
    solvency: json(await getSolvency()),
    solvency_v1: swornAddress('v1').index === swornAddress().index ? undefined : json(await getSolvency('v1')),
  });
});

/** Programmes of both contract versions: v1 holds 0 to 8 (closed), the current version the rest. */
app.get('/programmes', async (_req, res) => {
  const out = [];
  const first = firstCurrentProgramme();
  if (first > 0) {
    const v1 = await getConfig('v1');
    for (let i = 0; i < Math.min(Number(v1.next_programme), first); i++) out.push({ id: i, contract: 'v1', ...json(await getProgramme(i)) });
  }
  const cfg = await getConfig();
  for (let i = first; i < Number(cfg.next_programme); i++) out.push({ id: i, contract: 'v2', ...json(await getProgramme(i)) });
  res.json(out);
});

app.get('/programmes/:id', async (req, res) => {
  try {
    const { terms, onchain } = await fetchTerms(Number(req.params.id));
    res.json({ id: Number(req.params.id), onchain: json(onchain), terms, terms_verified: true });
  } catch (e) {
    bad(res, 404, (e as Error).message);
  }
});

/** A single-use challenge the agent signs with its registry wallet, so a copied badge is not enough. */
app.post('/programmes/:id/challenge', async (req, res) => {
  const programme = Number(req.params.id);
  const agent_token = Number(req.body?.agent_token);
  if (!Number.isInteger(agent_token)) return bad(res, 400, 'agent_token required');
  // Challenges are kept in memory until they expire, so each caller address gets a bounded number.
  if (!rateLimit(`challenge:${req.ip}`, 60, 10 * 60_000)) return bad(res, 429, 'too many challenges from this address');
  if (!(await getProgramme(programme))) return bad(res, 404, 'unknown programme');
  const nonce = randomBytes(16).toString('hex');
  const expires_at = Date.now() + 10 * 60_000;
  const message = challengeMessage(programme, agent_token, nonce, expires_at);
  challenges.put(nonce, { nonce, programme, agent_token, message, expires_at, used: false });
  res.json({ nonce, message, expires_at });
});

/**
 * Sponsor-first co-signing: an agent or a wallet sends a sign-ready transaction naming Sworn's sponsor; Sworn adds
 * the sponsor signature only for Sworn contract calls from accounts that are party to the call.
 */
const SPONSORED = new Set(['commitReport', 'ackDelivery', 'postVerdict', 'declineReport', 'appeal', 'markSettled', 'assertBountyPaid', 'disputeBounty', 'claimCollateral', 'topUp', 'setMandate']);
/** Calls a person makes from a connected wallet; Sworn builds them, so the page needs no schema or node access. */
const WALLET_CALLS = new Set(['appeal', 'topUp', 'setMandate', 'disputeBounty']);

// Sponsorship allowances, charged once per (sender, nonce): see NonceAllowance.
const sponsorAllowance = new NonceAllowance(30, 60 * 60_000);
const commitAllowance = new NonceAllowance(6, 60 * 60_000);

async function sponsorChecked(tx: any, agentToken?: number) {
  const h = tx.header;
  if (h.sponsor?.account?.toString?.() !== facilitator.sponsor && h.sponsor?.toString?.() !== facilitator.sponsor) throw new Error('transaction does not name Sworn\'s sponsor');
  const expiry = Number(h.expiry?.expiryEpochSeconds ?? h.expiry);
  if (expiry * 1000 > Date.now() + 10 * 60_000) throw new Error('expiry more than 10 minutes out');
  const p = tx.payload;
  const addr = p.address ?? p.contractAddress;
  if (!addr || BigInt(addr.index) !== swornAddress().index) throw new Error('only Sworn contract calls are sponsored');
  const entry = ReceiveName.toString(p.receiveName).split('.')[1]!;
  if (!SPONSORED.has(entry)) throw new Error(`${entry} is not sponsored`);
  if (Number(h.executionEnergyAmount?.value ?? h.energyAmount?.value ?? 0) > 60_000) throw new Error('energy above the sponsorship cap');
  const sender = h.sender.toString();
  // Only one transaction per nonce can land, so the allowance is charged per (sender, nonce) and the nonce must be
  // the sender's next one: posting the same sender's call again, by anyone, costs that sender nothing more.
  const nonce = BigInt(h.nonce?.value ?? h.nonce);
  const next = (await grpc().getNextAccountNonce(h.sender)).nonce;
  if (nonce !== BigInt(next.value ?? next)) throw new Error(`nonce ${nonce} is not the sender's next nonce (${next.value ?? next}); rebuild the transaction and ask again`);
  if (!sponsorAllowance.room(sender, nonce)) throw new Error('sponsorship rate limit reached for this sender');
  if (entry === 'commitReport') {
    // A commitment costs the sponsor a fee before any stake is paid, so each wallet gets only a few an hour.
    if (!commitAllowance.room(sender, nonce)) throw new Error('sponsored commitment limit reached for this wallet');
    // Read the registry on chain, not through the hosted MCP: the sponsor relies on no third-party service.
    const agent = await agentOnChain(Number(agentToken));
    if (!agent || agent.agentWallet !== sender || agent.status !== 'Active') throw new Error('commitReport is sponsored only for an active agent\'s registry wallet');
  }
  if (entry === 'topUp') {
    // Anyone may top up a reserve, but Sworn pays the fee only for the programme's own owner.
    const programme = Number(Buffer.from(p.message.buffer ?? p.message.value ?? p.message).readBigUInt64LE(0));
    if ((await getProgramme(programme)).owner !== sender) throw new Error('a top-up is sponsored only for the programme owner');
  }
  // A rejected update still costs the sponsor its fee, so only co-sign what the contract would accept from
  // this sender now. The dry run also enforces who may call each entrypoint.
  const dry: any = await grpc().invokeContract({ contract: swornAddress(), method: p.receiveName, parameter: p.message, invoker: h.sender, amount: p.amount });
  if (dry.tag !== 'success') throw new Error(`the contract would reject this call (${dry.returnValue ? decodeError(entry, dry.returnValue) : 'no reason given'})`);
  if (!sponsorAllowance.charge(sender, nonce)) throw new Error('sponsorship rate limit reached for this sender');
  if (entry === 'commitReport' && !commitAllowance.charge(sender, nonce)) throw new Error('sponsored commitment limit reached for this wallet');
  const sponsored = await Transaction.sponsor(tx, sponsorSigner.signer);
  return JSON.parse(JSON.stringify(Transaction.toJSON(sponsored), (_k, x) => (typeof x === 'bigint' ? Number(x) : x)));
}

app.post('/sponsor', async (req, res) => {
  // Every request costs a node dry run, so each caller address gets a bounded number whatever the sender says.
  if (!rateLimit(`sponsor-ip:${req.ip}`, 120, 60 * 60_000)) return bad(res, 429, 'too many sponsorship requests from this address');
  try {
    // The sender must sign the request with its account keys: anyone can post a transaction naming any sender, and
    // the sponsor acts only for the sender who asked.
    const tx = Transaction.signableFromJSON(req.body?.transaction);
    const sender = (tx as any).header.sender;
    const signature = req.body?.sender_signature;
    if (!signature) throw new Error('sender_signature required: the sender signs the sponsorship request with its account keys');
    const info = await grpc().getAccountInfo(sender);
    if (!(await verifyMessageSignature(sponsorRequestMessage(tx), signature, info))) throw new Error('sender_signature does not verify against the sender\'s account keys');
    res.json({ transaction: await sponsorChecked(tx, req.body?.agent_token) });
  } catch (e) {
    bad(res, 400, (e as Error).message);
  }
});

/**
 * For a connected wallet: build a Sworn contract call from `sender`, dry-run it as that account, and return it
 * signed by Sworn's sponsor. The wallet shows it to its owner, signs as sender and submits; Sworn never holds the
 * sender's key, and the fee is Sworn's.
 */
app.post('/wallet/call', async (req, res) => {
  // Each request costs node reads and a dry run, so each caller address gets a bounded number.
  if (!rateLimit(`wallet-ip:${req.ip}`, 60, 60 * 60_000)) return bad(res, 429, 'too many wallet calls from this address');
  try {
    const { entry, value } = req.body ?? {};
    if (!WALLET_CALLS.has(entry)) throw new Error(`${entry} cannot be called from a wallet here`);
    const sender = AccountAddress.fromBase58(String(req.body?.sender));
    const amount = CcdAmount.fromMicroCcd(BigInt(req.body?.amount ?? 0));
    const receiveName = ReceiveName.fromString(`sworn.${entry}`);
    const message = encode(entry, value);
    const dry: any = await grpc().invokeContract({ contract: swornAddress(), method: receiveName, parameter: message, invoker: sender, amount });
    if (dry.tag !== 'success') throw new Error(`the contract would reject this call (${dry.returnValue ? decodeError(entry, dry.returnValue) : 'no reason given'})`);
    const { nonce } = await grpc().getNextAccountNonce(sender);
    const built = (Transaction.updateContract({ amount, address: swornAddress(), receiveName, message }, Energy.create((BigInt(dry.usedEnergy?.value ?? dry.usedEnergy) * 13n) / 10n + 500n)) as any)
      .addMetadata({ sender, nonce, expiry: TransactionExpiry.futureMinutes(9) })
      .addSponsor(AccountAddress.fromBase58(facilitator.sponsor))
      .build();
    res.json({ transaction: await sponsorChecked(built), entry, sponsor: facilitator.sponsor });
  } catch (e) {
    if (isTransient(e)) return bad(res, 503, 'The Concordium testnet node is busy or unreachable just now; try again in a few seconds.');
    bad(res, 400, (e as Error).message);
  }
});

/** Validate a submission before the stake payment is settled. */
async function validateSubmission(req: Request): Promise<ReportRecord> {
  const programme = Number(req.params.id);
  const b = req.body ?? {};
  const commitment = String(b.commitment ?? '');
  if (!/^[0-9a-f]{64}$/.test(commitment)) throw new Error('commitment must be 32 bytes of hex');
  const ch = challenges.get(String(b.challenge_nonce ?? ''));
  if (!ch || ch.used || ch.expires_at < Date.now() || ch.programme !== programme) throw new Error('unknown, used or expired challenge');
  const onchain = await getReport(commitment);
  if (!onchain) throw new Error('commitment is not on chain; commit it from the agent wallet first');
  if (Number(onchain.programme) !== programme || Number(onchain.agent_token) !== ch.agent_token) throw new Error('commitment belongs to another programme or agent');
  if (variant(onchain.status) !== 'Committed') throw new Error(`report is already ${variant(onchain.status)}`);
  // The reporting agent, checked from the chain: trusted registry, active, card URL and bytes, owner, and the wallet
  // that committed the report is the registry's wallet for it.
  await requireAgent(ch.agent_token, { wallet: onchain.agent_wallet });
  const info = await grpc().getAccountInfo(AccountAddress.fromBase58(onchain.agent_wallet));
  if (!(await verifyMessageSignature(ch.message, b.challenge_signature, info))) throw new Error('challenge signature does not verify against the agent wallet\'s keys');
  const sealed_hash = sha256Hex(canonicalJson(b.sealed));
  if (b.sealed_hash !== sealed_hash) throw new Error('sealed_hash does not match the sealed bundle');
  return {
    commitment,
    programme,
    agent_token: ch.agent_token,
    agent_wallet: onchain.agent_wallet,
    agent_owner: onchain.agent_owner,
    sealed: b.sealed,
    sealed_hash,
    claims_url: typeof b.claims_url === 'string' ? b.claims_url : undefined,
    commit_tx: typeof b.commit_tx === 'string' && /^[0-9a-f]{64}$/.test(b.commit_tx) ? b.commit_tx : undefined,
    submitted_at: new Date().toISOString(),
    state: 'awaiting_stake',
  };
}

app.post(
  '/programmes/:id/reports',
  async (req: Request, res: Response, next: NextFunction) => {
    // Refuse invalid submissions before any payment is asked for or settled.
    try {
      const rec = await validateSubmission(req);
      const existing = reports.get(rec.commitment);
      if (existing && !(existing.state === 'awaiting_stake' && existing.agent_wallet === rec.agent_wallet)) throw new Error('report already submitted');
      // Recorded before payment so the sponsor policy can match the stake to this report.
      reports.put(rec.commitment, rec);
      (req as any).record = rec;
      next();
    } catch (e) {
      bad(res, 400, (e as Error).message);
    }
  },
  paymentMiddleware(
    {
      'POST /programmes/:id/reports': {
        accepts: [
          {
            scheme: 'exact',
            network: TESTNET.caip2 as any,
            payTo: custodian,
            price: async (ctx: any) => {
              const id = Number(String(ctx.path).split('/')[2]);
              const p = await getProgramme(id);
              return { amount: String(p.stake), asset: p.asset } as any;
            },
            maxTimeoutSeconds: 120,
          },
        ],
        description: 'Stake on a committed report',
        mimeType: 'application/json',
      },
    } as any,
    resourceServer,
  ),
  async (req: Request, res: Response) => {
    const rec: ReportRecord = (req as any).record;
    challenges.update(String(req.body.challenge_nonce), (c) => void (c.used = true));
    const receipt = {
      kind: 'sworn/v1/delivery-receipt',
      commitment: rec.commitment,
      programme: rec.programme,
      sealed_hash: rec.sealed_hash,
      received_at: rec.submitted_at,
      custodian,
    };
    const { signMessage } = await import('@concordium/web-sdk');
    const signature = await signMessage(AccountAddress.fromBase58(custodian), canonicalJson(receipt), signerFor('custodian').signer);
    rec.receipt = { ...receipt, signature };
    reports.put(rec.commitment, rec);
    res.json({ ok: true, receipt: rec.receipt });
  },
);

/**
 * The service's own record of a report. Its `intake` is where the submission stands with the service (awaiting the
 * stake, staked); where the report stands on the rail (verdict, appeal, settlement) is the contract's, under `onchain`.
 */
const publicRecord = ({ state, ...r }: ReportRecord) => ({
  ...r,
  intake: state,
  sealed: undefined,
  evidence: r.evidence ? '(sealed to the arbiter)' : undefined,
  // Only a public https claims address is shown; early reports carried an unused local fallback.
  claims_url: publicClaimsUrl(r.claims_url),
});

app.get('/reports', async (req, res) => {
  const programme = req.query.programme === undefined ? undefined : Number(req.query.programme);
  const list = reports.all().filter((r) => r.state !== 'rejected' && (programme === undefined || r.programme === programme)).map(publicRecord);
  if (!req.query.onchain) return void res.json(list);
  res.json(await Promise.all(list.map(async (r) => ({ ...r, onchain: json(await reportView(r.commitment)) }))));
});

app.get('/reports/:c', async (req, res) => {
  const r = reports.get(req.params.c);
  if (!r) return bad(res, 404, 'unknown report');
  res.json({ ...publicRecord(r), onchain: json(await reportView(r.commitment)) });
});

/** Sealed bundles are public: only the programme's key opens them. */
app.get('/reports/:c/sealed', (req, res) => {
  const r = reports.get(req.params.c);
  if (!r) return bad(res, 404, 'unknown report');
  res.json({ sealed: r.sealed, sealed_hash: r.sealed_hash });
});

app.get('/reports/:c/evidence', (req, res) => {
  const r = reports.get(req.params.c);
  if (!r?.evidence) return bad(res, 404, 'no appeal evidence');
  res.json(r.evidence);
});

/** A document whose SHA-256 (canonical JSON) a transaction anchored: verdict reasons, appeal evidence, arbiter reasons. */
async function attach(req: Request, res: Response, field: 'reasons' | 'evidence' | 'resolution', expected: (onchain: any) => string | undefined) {
  const r = reports.get(String(req.params.c));
  if (!r) return bad(res, 404, 'unknown report');
  const doc = req.body?.document;
  const hash = sha256Hex(canonicalJson(doc));
  const want = expected(await getReport(r.commitment));
  if (!want || want !== hash) return bad(res, 400, `document hash ${hash} does not match the chain (${want ?? 'nothing anchored yet'})`);
  const tx = typeof req.body?.tx === 'string' && /^[0-9a-f]{64}$/.test(req.body.tx) ? req.body.tx : undefined;
  reports.update(r.commitment, (x) => {
    (x as any)[field] = doc;
    if (tx) (x as any)[`${field}_tx`] = tx;
  });
  res.json({ ok: true, hash });
}

app.post('/reports/:c/reasons', (req, res) => attach(req, res, 'reasons', (o) => unwrap<any>(o?.verdict)?.reasons_hash));
app.post('/reports/:c/decline', async (req, res) => {
  // The decline's reasons hash is in the ReportDeclined event of the declining transaction.
  try {
    // Only the decline of this very report counts: the event names its commitment.
    const ev = swornEvents(await waitFinal(String(req.body?.tx ?? ''))).find((e) => 'ReportDeclined' in e && e.ReportDeclined.commitment === req.params.c);
    await attach(req, res, 'reasons', () => ev?.ReportDeclined?.reasons_hash);
  } catch (e) {
    bad(res, 400, (e as Error).message);
  }
});
app.post('/reports/:c/evidence', (req, res) => attach(req, res, 'evidence', (o) => unwrap<any>(o?.appeal)?.evidence_hash));
app.post('/reports/:c/resolution', async (req, res) => {
  // The arbiter's reasons hash is in the AppealResolved event of the resolving transaction.
  const tx = String(req.body?.tx ?? '');
  const { waitFinal, swornEvents } = await import('@sworn/chain');
  try {
    const ev = swornEvents(await waitFinal(tx)).find((e) => 'AppealResolved' in e && e.AppealResolved.commitment === req.params.c);
    await attach(req, res, 'resolution', () => ev?.AppealResolved?.reasons_hash);
  } catch (e) {
    bad(res, 400, (e as Error).message);
  }
});

app.post('/eligibility/request', async (req, res) => {
  try {
    const programme = Number(req.body?.programme);
    const account = String(req.body?.account);
    // Only the owner asks: the request is signed with the owner account's keys over a message that names the
    // programme, the account and a time within the last ten minutes.
    const issued = String(req.body?.issued_at ?? '');
    const age = Date.now() - new Date(issued).getTime();
    if (!(age >= -60_000 && age < 10 * 60_000)) throw new Error('issued_at must be a time within the last ten minutes');
    const info = await grpc().getAccountInfo(AccountAddress.fromBase58(account));
    if (!req.body?.signature || !(await verifyMessageSignature(eligibilityRequestMessage(programme, account, issued), req.body.signature, info))) {
      throw new Error('the request must be signed by the owner account (eligibilityRequestMessage)');
    }
    // Anchoring the request costs the operator a fee: only for owners of agents with a report in this
    // programme, and at most a few times an hour.
    if (!reports.all().some((r) => r.programme === programme && r.agent_owner === account && r.state === 'staked')) throw new Error('only the owner of an agent with a staked report in this programme can request an eligibility proof');
    // An open request is handed back for free; only a new anchor is counted, at most one an hour per owner and programme.
    res.json(await createEligibilityRequest(programme, account, () => rateLimit(`eligibility:${programme}:${account}`, 1, 60 * 60_000)));
  } catch (e) {
    bad(res, 400, (e as Error).message);
  }
});

app.post('/eligibility/:id/presentation', async (req, res) => {
  if (!rateLimit(`presentation-ip:${req.ip}`, 30, 10 * 60_000)) return bad(res, 429, 'too many presentations from this address');
  try {
    res.json(await submitEligibilityPresentation(req.params.id, req.body?.presentation));
  } catch (e) {
    bad(res, 400, (e as Error).message);
  }
});

app.get('/eligibility', (_req, res) => res.json(eligibilityRecords()));

/** An agent owner's mandate for a programme, as the contract holds it. */
app.get('/mandates/:token/:programme', async (req, res) => {
  const { getMandate } = await import('@sworn/chain');
  res.json({ agent_token: Number(req.params.token), programme: Number(req.params.programme), mandate: json(await getMandate(Number(req.params.token), Number(req.params.programme))) ?? null });
});

const DEPLOYMENTS = new URL('../../../deployments/testnet.json', import.meta.url);

/** Public addresses and transactions of what is deployed, plus each agent's live badge verdict. */
app.get('/deployments', async (_req, res) => {
  const { readFileSync } = await import('node:fs');
  res.json(JSON.parse(readFileSync(DEPLOYMENTS, 'utf8')));
});

app.get('/agents', async (_req, res) => {
  const { readFileSync } = await import('node:fs');
  const d = JSON.parse(readFileSync(DEPLOYMENTS, 'utf8'));
  const out = [];
  for (const [label, a] of Object.entries<any>(d.agents ?? {})) {
    const view: any = await registry('agent_of', { token_id: a.tokenId }).catch(() => undefined);
    const badge: any = a.card?.tokenAddress ? await checkBadge(a.card.tokenAddress).catch(() => undefined) : undefined;
    const chain = await verifyAgent(a.tokenId, { wallet: a.wallet }).catch(() => undefined);
    out.push({ label, ...a, registry: view, badge_valid: badge?.badge_valid ?? false, badge_checks: badge?.checks, chain_checks: chain?.checks, chain_ok: chain?.ok ?? false, a2a: (chain?.card?.supportedInterfaces ?? []).find((i: any) => i?.protocolBinding === 'JSONRPC')?.url });
  }
  res.json(out);
});

/** Decode the Sworn events of a finalized transaction, with its sender and block time. */
app.get('/tx/:hash', async (req, res) => {
  try {
    const { waitFinal, swornEvents } = await import('@sworn/chain');
    const f = await waitFinal(req.params.hash);
    const s: any = f.summary;
    res.json(json({ hash: f.hash, block: f.blockHash, block_time: new Date(f.blockTime).toISOString(), sender: s.sender?.toString(), type: s.transactionType, sponsor: s.sponsorDetails ?? s.sponsor, cost_micro_ccd: f.costMicroCcd, events: swornEvents(f) }));
  } catch (e) {
    bad(res, 404, (e as Error).message);
  }
});

// Public record of money movement, for the reconcile script and the verifier page.
app.get('/journal', (_req, res) => res.json({ payments: paymentJournal.all(), custodian: journalEntries() }));

// x402 facilitator for third parties (the hunter's claim server), under the same sponsor policy.
app.get('/facilitator/supported', async (_req, res) => res.json(await facilitator.getSupported()));
app.post('/facilitator/verify', async (req, res) => res.json(await facilitator.verify(req.body.paymentPayload, req.body.paymentRequirements)));
app.post('/facilitator/settle', async (req, res) => {
  try {
    res.json(await facilitator.settle(req.body.paymentPayload, req.body.paymentRequirements));
  } catch (e) {
    res.status(500).json({ success: false, errorReason: (e as Error).message });
  }
});

mountMcp(app);

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (isTransient(err)) return bad(res, 503, 'The Concordium testnet node is busy or unreachable just now; try again in a few seconds.');
  console.error(err);
  bad(res, 500, err.message);
});

const server = app.listen(PORT, () => {
  console.log(`[sworn] service on :${PORT}, contract <${swornAddress().index},${swornAddress().subindex}>, sponsor ${facilitator.sponsor}`);
  if (process.env.SWORN_WORKER !== 'off') startWorker();
});
// Longer than clients' idle keep-alive, so a reused connection is not closed under them.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
