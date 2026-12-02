/**
 * Payout eligibility verification on top of Concordium Verify and Access V1.
 *
 * Do not rely on `VerificationAuditRecordV1.createChecked` alone: in @concordium/web-sdk 12.1.0 it calls the
 * async context comparison without awaiting it, so a presentation made for one anchored request is reported
 * as `success` against another (the mismatch surfaces only as an unhandled rejection). `checkEligibility`
 * compares the request and presentation contexts itself, awaited, before trusting the result.
 */
import { AccountAddress, CredentialRegistrationId, VerificationAuditRecordV1, type VerifiablePresentationV1, type VerificationRequestV1 } from '@concordium/web-sdk';
import { grpc } from './client.js';

const canon = (items: unknown[]) => items.map((i) => JSON.stringify(i, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).sort();

/** Every given context item of the request (nonce, connection, resource, context string) must appear verbatim in the presentation. */
export function contextMatches(request: VerificationRequestV1.Type, presentation: VerifiablePresentationV1.Type): { ok: boolean; reason?: string } {
  const req: any = request.toJSON().context;
  const pres: any = (presentation as any).toJSON().presentationContext;
  const want = canon(req.given);
  const have = new Set(canon(pres.given));
  const missing = want.filter((g) => !have.has(g));
  if (missing.length) return { ok: false, reason: `presentation lacks request context ${missing.map((m) => JSON.parse(m).label).join(', ')}` };
  const requested = new Set((pres.requested ?? []).map((r: any) => r.label));
  const absent = (req.requested ?? []).filter((l: string) => !requested.has(l));
  if (absent.length) return { ok: false, reason: `presentation does not fill requested context ${absent.join(', ')}` };
  return { ok: true };
}

export interface EligibilityResult {
  ok: boolean;
  reason?: string;
  account?: string;
  record?: VerificationAuditRecordV1.Type;
}

/**
 * Full check: own context comparison, SDK cryptographic and anchor checks, then resolve the single account
 * credential to its account, which must equal `expectedAccount` (the agent owner read from the registry).
 */
export async function checkEligibility(
  auditId: string,
  request: VerificationRequestV1.Type,
  presentation: VerifiablePresentationV1.Type,
  expectedAccount: string,
): Promise<EligibilityResult> {
  const ctx = contextMatches(request, presentation);
  if (!ctx.ok) return { ok: false, reason: ctx.reason };
  let checked: any;
  try {
    checked = await VerificationAuditRecordV1.createChecked(auditId, request, presentation, grpc(), 'Testnet');
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  if (checked.type !== 'success') return { ok: false, reason: checked.error?.message ?? 'presentation rejected' };
  const creds = (presentation as any).verifiableCredential as any[];
  if (creds.length !== 1) return { ok: false, reason: `expected one credential, got ${creds.length}` };
  const subject: string = creds[0].credentialSubject.id;
  if (!subject.includes(':cred:')) return { ok: false, reason: 'proof is not against an account credential' };
  const info = await grpc().getAccountInfo(CredentialRegistrationId.fromHexString(subject.split(':').pop()!));
  const account = AccountAddress.toBase58(info.accountAddress);
  if (account !== expectedAccount) return { ok: false, reason: `proof is bound to ${account}, expected ${expectedAccount}`, account };
  return { ok: true, account, record: checked.result };
}
