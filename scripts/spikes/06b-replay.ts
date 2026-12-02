/**
 * Spike 6, negative cases: a presentation made for one anchored request must not verify against another,
 * and the proven account must be the registry's owner of the agent (not just our own key index).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IdentityProviderDID, VerifiablePresentationV1, VerificationAuditRecordV1, VerificationRequestV1, type AttributeKey } from '@concordium/web-sdk';
import { checkEligibility, grpc, keysDir, mcp, signerFor, waitFinal } from '@sworn/chain';

const saved = JSON.parse(readFileSync(join(keysDir, '..', 'spikes', 'spike6-eligibility.json'), 'utf8'));
const deployments = JSON.parse(readFileSync(new URL('../../deployments/testnet.json', import.meta.url), 'utf8'));
const presentation = VerifiablePresentationV1.fromJSON(saved.presentation);
const original = VerificationRequestV1.fromJSON(saved.request);

// Replay: same claims, fresh anchored request (new nonce and connection id).
const verifier = signerFor('deployer');
const issuers: IdentityProviderDID[] = [];
for await (const ip of grpc().getIdentityProviders()) issuers.push(new IdentityProviderDID('Testnet', ip.ipIdentity));
const EXCLUDED = ['CU', 'IR', 'KP', 'SY'];
const claims = VerificationRequestV1.claimsBuilder()
  .addAccountClaims(issuers, (b) =>
    b.addMinimumAge(18).addNonMembership('nationality' as AttributeKey, EXCLUDED).addNonMembership('countryOfResidence' as AttributeKey, EXCLUDED),
  )
  .getClaims();
const fresh = await VerificationRequestV1.createAndAnchor(
  grpc(),
  { sender: verifier.address, signer: verifier.signer },
  VerificationRequestV1.createSimpleContext(randomBytes(32), `sworn-eligibility-${Date.now()}`, 'https://sworn.test/programmes/1/eligibility', 'Sworn payout eligibility'),
  claims,
  { programme: 1 },
);
await waitFinal(fresh.transactionRef.toString());

// web-sdk 12.1.0 createChecked calls the async compareContexts without await, so a context mismatch escapes
// as an unhandled rejection while createChecked carries on. Record those escapes to see what createChecked returns.
const escaped: string[] = [];
process.on('unhandledRejection', (e) => { escaped.push((e as Error).message); });
// createChecked can throw (not just return 'failed') on a context mismatch; both count as a refusal.
const check = async (id: string, req: VerificationRequestV1.Type) => {
  try {
    return await VerificationAuditRecordV1.createChecked(id, req, presentation, grpc(), 'Testnet');
  } catch (e) {
    return { type: 'failed' as const, error: e as Error };
  }
};
const sameRequest = await check('replay-control', original);
const replayed = await check('replay-attempt', fresh);
await new Promise((r) => setTimeout(r, 500));
console.log(`escaped context errors: ${JSON.stringify(escaped)}`);
console.log(`original request still verifies: ${sameRequest.type === 'success'}`);
console.log(`old presentation against a new request: ${replayed.type}${replayed.type === 'failed' ? ` (${(replayed as any).error?.message})` : ''}`);

const agent: any = await mcp('agent_of', { token_id: deployments.agents['hunting-agent'].tokenId });
const ours = await checkEligibility('sworn-control', original, presentation, agent.owner_account);
const oursReplay = await checkEligibility('sworn-replay', fresh, presentation, agent.owner_account);
console.log(`Sworn checkEligibility, original request: ${ours.ok ? 'accepted' : 'refused: ' + ours.reason}`);
console.log(`Sworn checkEligibility, replayed against new request: ${oursReplay.ok ? 'ACCEPTED (bad)' : 'refused: ' + oursReplay.reason}`);
console.log(`proven account ${saved.boundAccount} equals the registry owner of token ${agent.token_id ?? deployments.agents['hunting-agent'].tokenId}: ${agent.owner_account === saved.boundAccount}`);
process.exit(ours.ok && !oursReplay.ok && agent.owner_account === saved.boundAccount ? 0 : 1);
