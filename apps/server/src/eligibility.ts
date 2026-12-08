/**
 * Payout eligibility (Verify and Access V1), verified by Sworn and recorded on the contract.
 *
 * Statement, against the owner's account credential: age at least 18, nationality and country of
 * residence not in the programme's excluded lists. The request is anchored before the owner proves and
 * the audit record after; the proof is bound to the agent owner's account by resolving its credential.
 * This is an eligibility check on attributes an identity provider verified, not sanctions screening.
 */
import { randomBytes } from 'node:crypto';
import { IdentityProviderDID, TransactionHash, VerifiablePresentationV1, VerificationAuditRecordV1, VerificationRequestV1, type AttributeKey } from '@concordium/web-sdk';
import { checkEligibility, fetchTerms, grpc, signerFor, swornCall, waitFinal } from '@sworn/chain';
import { Collection } from './store.js';

interface EligibilityRecord {
  id: string;
  programme: number;
  account: string;
  request: unknown;
  request_tx: string;
  audit_tx?: string;
  record_tx?: string;
  state: 'requested' | 'verified' | 'rejected';
  /** When the request was anchored (ms), to hand an open one back instead of paying for another. */
  at?: number;
  reason?: string;
}

const store = new Collection<EligibilityRecord>('eligibility');
const VALIDITY_MS = 30 * 24 * 3600 * 1000;

let issuers: IdentityProviderDID[] | undefined;
async function identityProviders() {
  if (!issuers) {
    issuers = [];
    for await (const ip of grpc().getIdentityProviders()) issuers.push(new IdentityProviderDID('Testnet', ip.ipIdentity));
  }
  return issuers;
}

export async function createEligibilityRequest(programme: number, account: string, mayAnchor: () => boolean = () => true) {
  const { terms } = await fetchTerms(programme);
  const e = terms.eligibility;
  const claims = VerificationRequestV1.claimsBuilder()
    .addAccountClaims(await identityProviders(), (b) =>
      b.addMinimumAge(e.minimum_age).addNonMembership('nationality' as AttributeKey, e.excluded_nationality).addNonMembership('countryOfResidence' as AttributeKey, e.excluded_residence),
    )
    .getClaims();
  // An open request for the same owner and programme is handed back instead of anchoring another, so asking
  // again costs nothing; a new anchor is paid only once the earlier request is an hour old or used.
  const open = store.all().find((r) => r.programme === programme && r.account === account && r.state === 'requested' && Date.now() - (r.at ?? 0) < 60 * 60_000);
  if (open) return { id: open.id, request: open.request, request_tx: open.request_tx };
  if (!mayAnchor()) throw new Error('eligibility request rate limit reached; an open request is reused for an hour');
  const id = `p${programme}-${randomBytes(8).toString('hex')}`;
  const context = VerificationRequestV1.createSimpleContext(randomBytes(32), id, `${terms.sworn_api}/eligibility/${id}`, `Sworn payout eligibility for programme ${programme}`);
  // Anchors are paid by the sponsor (the fee account), never by the custodian that holds stakes.
  const operator = signerFor('sponsor');
  const request = await VerificationRequestV1.createAndAnchor(grpc(), { sender: operator.address, signer: operator.signer }, context, claims, { programme, purpose: 'sworn-eligibility' });
  const final = await waitFinal(request.transactionRef.toString());
  const json = request.toJSON();
  store.put(id, { id, programme, account, request: json, request_tx: final.hash, state: 'requested', at: Date.now() });
  return { id, request: json, request_tx: final.hash };
}

export async function submitEligibilityPresentation(id: string, presentationJson: unknown) {
  const rec = store.get(id);
  if (!rec) throw new Error('unknown eligibility request');
  if (rec.state !== 'requested') throw new Error(`request already ${rec.state}`);
  const request = VerificationRequestV1.fromJSON(rec.request as any);
  const presentation = VerifiablePresentationV1.fromJSON(presentationJson as any);
  const result = await checkEligibility(`sworn-audit-${id}`, request, presentation, rec.account);
  if (!result.ok || !result.record) {
    // The request stays open: anyone who learns its id could send a bad presentation, and that must not force
    // the operator to pay for a new anchor. The owner can still answer it with a valid one.
    store.put(id, { ...rec, reason: result.reason });
    throw new Error(`eligibility refused: ${result.reason}`);
  }
  const operator = signerFor('sponsor');
  const auditTx = await VerificationAuditRecordV1.registerAnchor(result.record, grpc(), { sender: operator.address, signer: operator.signer }, { programme: rec.programme, account: rec.account });
  const audit = await waitFinal(TransactionHash.toHexString(auditTx));
  const recorded = await swornCall(
    'recordEligibility',
    { programme: rec.programme, account: rec.account, request_anchor: rec.request_tx, audit_anchor: audit.hash, expires_at: new Date(Date.now() + VALIDITY_MS).toISOString() },
    'custodian',
    { sponsor: 'sponsor' },
  );
  store.put(id, { ...rec, state: 'verified', audit_tx: audit.hash, record_tx: recorded.hash });
  return { account: rec.account, request_tx: rec.request_tx, audit_tx: audit.hash, record_tx: recorded.hash };
}

/** The public list: which account proved eligibility for which programme, and the anchors. Request ids are left
 * out; they are not secret (an id is in its anchored request), and a wrong presentation leaves a request open. */
export const eligibilityRecords = () =>
  store.all().map((r) => ({ programme: r.programme, account: r.account, state: r.state, request_tx: r.request_tx, audit_tx: r.audit_tx, record_tx: r.record_tx, at: r.at }));
