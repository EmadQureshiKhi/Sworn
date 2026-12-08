/**
 * The hunting agent's owner: the identity-verified person who answers for the agent.
 *
 *   mandate             consent on chain to the agent reporting to the programme under its anchored terms:
 *                       at most --max reports open at once (default 5), for --days days (default 7)
 *   review              read each verdict on the agent's reports and say which the owner should appeal
 *   appeal <c>          appeal a verdict to the programme's arbiter, paying the appeal fee from the owner's
 *                       own account, with the report sealed to the arbiter's key
 *   prove-eligibility   prove payout eligibility from the owner's own account credential, without revealing
 *                       who they are (Verify and Access V1); the request is signed with the owner's key
 *   dispute <c>         dispute a bounty payment the programme asserted but the agent's wallet never received
 *
 * Runs with the owner's key and identity only; the agent's wallet key is not needed here.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { CredentialRegistrationId, VerifiablePresentationV1, VerificationRequestV1, createAccountCommitmentInputWithHdWallet, signMessage } from '@concordium/web-sdk';
import {
  account,
  canonicalJson,
  eligibilityRequestMessage,
  explorerTx,
  fetchTerms,
  getMandate,
  getReport,
  grpc,
  hdWallet,
  loadIdentity,
  paymentTo,
  seal,
  sha256Hex,
  signerFor,
  unwrap,
  variant,
  waitFinal,
} from '@sworn/chain';
import { api, sponsoredCall } from './api.js';
import { args, deployments, privateDir, readJson, say, stringify } from './common.js';

const ROLE = 'owner';
const a = args();
const programmeId = Number(a.programme ?? 0);
const AGENT = process.env.SWORN_AGENT ?? 'hunting-agent';
const agent = () => deployments().agents[AGENT] as { tokenId: number; wallet: string; owner: string; ownerRole: string };
// Each agent keeps its own submissions; the owner reads the ones of the agent it owns.
const findingsDir = () => join(privateDir(AGENT === 'junk-agent' ? 'junk' : 'hunter'), `programme-${programmeId}`);

async function confirmWithHuman(question: string): Promise<boolean> {
  if (a.yes) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

function pendingFindingsAll(): any[] {
  if (!existsSync(findingsDir())) return [];
  return readdirSync(findingsDir())
    .filter((f) => f.startsWith('finding-'))
    .map((f) => readJson(join(findingsDir(), f)));
}

/** Consent, as the agent's registry owner, to the agent reporting to this programme under its anchored terms. */
async function mandate() {
  const { terms } = await fetchTerms(programmeId);
  const max = Number(a.max ?? 5);
  const days = Number(a.days ?? 7);
  const expires_at = new Date(Date.now() + days * 86_400_000).toISOString();
  say(ROLE, `terms of programme ${programmeId}: stake ${Number(terms.stake.amount) / 10 ** terms.stake.decimals} ${terms.stake.asset} per report, scope ${terms.scope.target.name}@${terms.scope.vulnerable_commit.slice(0, 10)}`);
  if (!(await confirmWithHuman(`Allow agent ${agent().tokenId} up to ${max} open reports in programme ${programmeId} until ${expires_at}?`))) return say(ROLE, 'no mandate set');
  const f = await sponsoredCall('setMandate', { agent_token: agent().tokenId, programme: programmeId, max_open: max, expires_at }, agent().ownerRole);
  say(ROLE, `mandate signed on chain by the owner ${explorerTx(f.hash)}`);
}

/** The owner's view of each verdict: appeal when the agent's own evidence contradicts it. */
async function review(): Promise<string[]> {
  const out: string[] = [];
  for (const f of pendingFindingsAll().filter((x) => x.commitment)) {
    const r = await getReport(f.commitment, programmeId);
    if (!r || variant(r.status) !== 'Judged') continue;
    const v = unwrap<any>(r.verdict)!.verdict;
    const kind = variant(v);
    const reproduced = !!f.result?.vulnerable?.reproduced;
    const isReview = f.finding?.kind === 'review';
    const claimed = { low: 1, medium: 1, high: 2, critical: 3 }[f.finding?.severity_claim as 'low'] ?? 1;
    let why: string | undefined;
    if (kind === 'Junk' && (reproduced || isReview)) why = isReview ? 'the agent stands by its review argument' : 'the agent\'s own oracle run reproduced it';
    else if (kind === 'HonestMistake' && isReview) why = 'the agent stands by its review argument';
    else if (kind === 'Valid' && !isReview && Number(v.Valid.severity) < claimed && reproduced) why = `severity ${v.Valid.severity} is below the agent's claim`;
    say(ROLE, `${f.commitment.slice(0, 12)} "${f.finding.title}": ${kind}${why ? ` -> appeal (${why})` : ' -> accept'}`);
    if (why) out.push(f.commitment);
  }
  return out;
}

async function appeal(c: string) {
  const { terms, onchain: p } = await fetchTerms(programmeId);
  const r = await getReport(c, programmeId);
  if (!r || variant(r.status) !== 'Judged') throw new Error(`report is ${r ? variant(r.status) : 'unknown'}, not open to appeal`);
  const verdict = unwrap<any>(r.verdict)!;
  const record = await api(`/reports/${c}`);
  const finding = pendingFindingsAll().find((f) => f.commitment === c);
  if (!finding) throw new Error('this owner holds no bundle for that commitment');
  const reasons = record.reasons;
  say(ROLE, `verdict: ${variant(verdict.verdict)}; programme's reasons: ${stringify(reasons?.summary ?? reasons)}`);
  const fin = finding.bundle.finding;
  const dup = reasons?.duplicate_of;
  const argument =
    typeof a.argument === 'string'
      ? a.argument
      : dup?.issue
        ? `The verdict calls this report a duplicate of ${dup.issue.id} ("${dup.issue.title}"), which is marked ${dup.issue.status}: ${dup.issue.description} This report's root cause is different: ${fin.root_cause}`
        : finding.bundle.kind === 'review'
          ? `This is a review finding: ${fin.root_cause} Impact: ${fin.impact} Location: ${finding.bundle.review?.location}. Reproduction: ${finding.bundle.review?.reproduction}`
          : `The oracle reproduces this report on the commit in scope (${(finding.result?.vulnerable?.violations ?? []).map((x: any) => x.invariant).join(', ')}). Root cause: ${fin.root_cause} Impact: ${fin.impact}`;
  say(ROLE, `appeal argument:\n  ${argument}`);
  if (!(await confirmWithHuman(`Appeal to the arbiter ${terms.arbiter.account} for ${Number(p.appeal_fee) / 1e6} CCD?`))) return say(ROLE, 'not appealed');
  const evidence = { kind: 'sworn/v2/appeal-evidence', commitment: c, bundle: finding.bundle, salt: finding.salt, argument, contested_reasons_hash: verdict.reasons_hash };
  const sealed = seal(terms.arbiter.encryption_key, Buffer.from(canonicalJson(evidence)));
  const evidence_hash = sha256Hex(canonicalJson(sealed));
  const f = await sponsoredCall('appeal', { commitment: c, evidence_hash }, agent().ownerRole, { amount: BigInt(p.appeal_fee) });
  await api(`/reports/${c}/evidence`, { body: { document: sealed, tx: f.hash } });
  say(ROLE, `appealed by the owner ${explorerTx(f.hash)}; evidence sealed to the arbiter`);
}

async function proveEligibility() {
  const owner = account(agent().ownerRole);
  // The request costs the operator an anchor, so the owner signs it with the account's own keys.
  const issued_at = new Date().toISOString();
  const signature = await signMessage(signerFor(agent().ownerRole).address, eligibilityRequestMessage(programmeId, owner.address, issued_at), signerFor(agent().ownerRole).signer);
  const req = await api('/eligibility/request', { body: { programme: programmeId, account: owner.address, issued_at, signature } });
  const request = VerificationRequestV1.fromJSON(req.request);
  say(ROLE, `eligibility request anchored ${explorerTx(req.request_tx)}; proving from the owner's own credential`);
  const idObject: any = loadIdentity(owner.wallet, owner.ipIndex, owner.identityIndex);
  const statements = (request as any).subjectClaims[0].statements;
  const claims = VerifiablePresentationV1.createAccountClaims('Testnet', CredentialRegistrationId.fromHexString(owner.credId), owner.ipIndex, statements);
  const input = createAccountCommitmentInputWithHdWallet(statements, owner.ipIndex, idObject.attributeList, hdWallet(owner.wallet), owner.identityIndex, owner.credNumber);
  const presentation = await VerifiablePresentationV1.createFromAnchor(grpc(), request, [claims], [input], []);
  const out = await api(`/eligibility/${req.id}/presentation`, { body: { presentation: JSON.parse(stringify((presentation as any).toJSON())) } });
  say(ROLE, `eligible: audit anchor ${explorerTx(out.audit_tx)}, recorded on the contract ${explorerTx(out.record_tx)}`);
}

/** Dispute a payment the programme asserted when the agent's wallet never received it. */
async function dispute(c: string) {
  const r = await getReport(c, programmeId);
  const bounty = unwrap<any>(unwrap<any>(r?.outcome)?.bounty);
  const asserted = unwrap<any>(bounty?.asserted);
  if (!asserted) throw new Error('no asserted payment on that report');
  const final = await waitFinal(asserted.tx).catch(() => undefined);
  const p = (await fetchTerms(programmeId)).onchain;
  const pay = final && paymentTo(final.summary, r.agent_wallet, p.asset);
  if (pay && pay.amount >= BigInt(bounty.amount) && !a.force) return say(ROLE, `the asserted payment ${asserted.tx.slice(0, 12)} did reach the agent wallet; not disputing`);
  if (!(await confirmWithHuman(`Dispute the payment asserted in ${asserted.tx.slice(0, 12)}?`))) return;
  const f = await sponsoredCall('disputeBounty', c, agent().ownerRole);
  say(ROLE, `payment disputed to the arbiter ${explorerTx(f.hash)}`);
}

const cmd = process.argv[2];
if (cmd === 'appeal') await appeal(String(a._[0]));
else if (cmd === 'prove-eligibility') await proveEligibility();
else if (cmd === 'mandate') {
  if (a.check) say(ROLE, stringify(await getMandate(agent().tokenId, programmeId)));
  else await mandate();
} else if (cmd === 'review') {
  const toAppeal = await review();
  if (a.apply) for (const c of toAppeal) await appeal(c);
} else if (cmd === 'dispute') await dispute(String(a._[0]));
else {
  console.error('usage: owner.ts mandate [--max N] [--days N] | review [--apply] | appeal <commitment> [--argument text] | prove-eligibility | dispute <commitment>   [--yes] [--programme N]');
  process.exit(1);
}
