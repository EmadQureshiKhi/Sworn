/**
 * What a connected person can do on Sworn, each as Sworn builds it and the person's own wallet signs it:
 * an owner's appeal (fee sponsored, evidence sealed to the arbiter here in the browser), an owner's payout
 * eligibility proof (Verify and Access, from Wallet for Web or the ID App), and a programme owner's reserve top-up.
 */
import schemaBase64 from '../../../../contracts/sworn/schema/sworn.schema.b64?raw';
import deployment from '../../../../deployments/testnet.json';
import { API, get } from './api';
import { openIdAppProof, type IdAppStage } from './idapp';
import { seal } from './seal';
import { canonicalJson, commitment as recomputeCommitment, hashJson, utf8 } from './verify';
import { canSendSponsored, requestPresentationV1, sendSponsored, signText, WalletError, type WalletSession } from './wallet';

async function post<T = any>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out?.error ?? `${path} answered ${res.status}`);
  return out as T;
}

/** Wait until the node reports the transaction final (the service's /tx waits for finality). */
export async function waitFinal(hash: string): Promise<any> {
  for (let i = 0; i < 6; i++) {
    try {
      return await get(`/tx/${hash}`);
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error(`transaction ${hash.slice(0, 12)} did not finalize in time; check it on CCDExplorer`);
}

/** A Sworn contract call from the connected account: Sworn builds and sponsors it, the wallet signs and submits. */
export async function walletCall(s: WalletSession, entry: 'appeal' | 'topUp' | 'setMandate' | 'disputeBounty', value: unknown, amountMicroCcd: bigint): Promise<string> {
  if (!s.onTestnet) throw new WalletError('WALLET_WRONG_NETWORK', 'Switch the wallet to Concordium testnet first.');
  if (!canSendSponsored(s)) throw new WalletError('WALLET_UNSUPPORTED', 'This wallet cannot sign a fee-sponsored transaction. Use Concordium Wallet for Web.');
  const { transaction } = await post<{ transaction: any }>('/wallet/call', { entry, value, sender: s.account, amount: amountMicroCcd.toString() });
  // The wallet shows the call before signing; the page also refuses one that is not what was asked for here.
  const h = transaction?.header ?? {};
  const p = transaction?.payload ?? {};
  const sworn = (deployment as any).sworn.instance;
  if (h.sender !== s.account || p.receiveName !== `sworn.${entry}` || String(p.amount) !== amountMicroCcd.toString() || String(p.address?.index) !== String(sworn.index)) {
    throw new Error('Sworn returned a transaction that is not the call you asked for; nothing was signed.');
  }
  return sendSponsored(s, transaction, schemaBase64.trim());
}

/** A finding file as the hunting agent writes it: the report bundle and the salt of its commitment. */
export interface FindingFile {
  bundle: unknown;
  salt: string;
}

export function parseFindingFile(text: string): FindingFile {
  let v: any;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('the file is not JSON');
  }
  if (!v?.bundle || typeof v?.salt !== 'string' || !/^[0-9a-f]{64}$/.test(v.salt)) throw new Error('the file has no report bundle and 32-byte salt (use the finding file your agent wrote)');
  return { bundle: v.bundle, salt: v.salt };
}

export type AppealStep = 'checking' | 'sealing' | 'signing' | 'finalizing' | 'delivering';

/**
 * Appeal a verdict as the agent's owner. The finding file must open the report's on-chain commitment; the evidence
 * (bundle, salt, argument) is sealed to the arbiter's key from the anchored terms, and only its hash goes on chain.
 */
export async function appeal(
  s: WalletSession,
  p: { commitment: string; programme: number; agentToken: number; agentWallet: string; reasonsHash: string; appealFee: string; arbiterKey: string; argument: string; finding: FindingFile },
  onStep: (step: AppealStep) => void,
): Promise<{ tx: string }> {
  onStep('checking');
  const recomputed = await recomputeCommitment(p.programme, p.agentToken, p.agentWallet, p.finding.salt, p.finding.bundle);
  if (recomputed !== p.commitment) throw new Error('this finding file does not open the report\'s commitment; choose the file for this report');
  if (p.argument.trim().length < 20) throw new Error('say in a sentence or two why the verdict is wrong');
  onStep('sealing');
  const evidence = { kind: 'sworn/v2/appeal-evidence', commitment: p.commitment, bundle: p.finding.bundle, salt: p.finding.salt, argument: p.argument.trim(), contested_reasons_hash: p.reasonsHash };
  const sealed = await seal(p.arbiterKey, utf8(canonicalJson(evidence)));
  const evidence_hash = await hashJson(sealed);
  onStep('signing');
  const tx = await walletCall(s, 'appeal', { commitment: p.commitment, evidence_hash }, BigInt(p.appealFee));
  onStep('finalizing');
  await waitFinal(tx);
  onStep('delivering');
  await post(`/reports/${p.commitment}/evidence`, { document: sealed, tx });
  return { tx };
}

export type ProofStep = IdAppStage | 'signing' | 'requesting' | 'recording';

/** The message an owner signs to ask for a proof request (it costs the operator an anchor); the service checks it. */
const eligibilityRequestMessage = (programme: number, account: string, issuedAt: string) => `Sworn eligibility request v1\nprogramme ${programme}\naccount ${account}\nissued ${issuedAt}`;

async function signedRequest(s: WalletSession, programme: number) {
  const issued_at = new Date().toISOString();
  const signature = await signText(s, eligibilityRequestMessage(programme, s.account, issued_at));
  return post<{ id: string; request: unknown; request_tx: string }>('/eligibility/request', { programme, account: s.account, issued_at, signature });
}

/** Consent on chain, as an agent's owner, to the agent reporting to a programme (0 withdraws it). */
export async function setMandate(s: WalletSession, agentToken: number, programme: number, maxOpen: number, days: number) {
  const expires_at = new Date(Date.now() + days * 86_400_000).toISOString();
  const tx = await walletCall(s, 'setMandate', { agent_token: agentToken, programme, max_open: maxOpen, expires_at }, 0n);
  await waitFinal(tx);
  return tx;
}

/** Dispute a bounty payment the programme asserted but the agent's wallet never received; the arbiter decides. */
export async function disputeBounty(s: WalletSession, commitment: string) {
  const tx = await walletCall(s, 'disputeBounty', commitment, 0n);
  await waitFinal(tx);
  return tx;
}

/** Prove payout eligibility for a programme with Wallet for Web: the request is signed, anchored, then proved. */
export async function proveWithWallet(s: WalletSession, programme: number, onStep: (step: ProofStep) => void) {
  onStep('signing');
  const req = await signedRequest(s, programme);
  onStep('requesting');
  onStep('proving');
  const presentation = await requestPresentationV1(s, req.request);
  onStep('recording');
  return { request_tx: req.request_tx, ...(await post<{ audit_tx: string; record_tx: string }>(`/eligibility/${req.id}/presentation`, { presentation })) };
}

/** The same proof from the Concordium ID App on a phone, over WalletConnect (QR code on desktop, a link on phones). */
export async function proveWithIdApp(s: WalletSession, programme: number, onStep: (step: ProofStep) => void) {
  // The request is signed by the connected account first; the ID App then proves it from the phone.
  onStep('signing');
  const signed = signedRequest(s, programme);
  const ui = await openIdAppProof(`Prove you may receive bounties from Sworn programme ${programme}`);
  let id = '';
  let requestTx = '';
  try {
    const { presentation } = await ui.run(async () => {
      const req = await signed;
      id = req.id;
      requestTx = req.request_tx;
      return req.request;
    }, onStep);
    onStep('recording');
    const out = await post<{ audit_tx: string; record_tx: string }>(`/eligibility/${id}/presentation`, { presentation });
    await ui.done(true);
    return { request_tx: requestTx, ...out };
  } catch (e) {
    await ui.done(false).catch(() => ui.close());
    throw e;
  }
}
