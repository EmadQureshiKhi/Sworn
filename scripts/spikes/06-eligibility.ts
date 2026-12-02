/**
 * Spike 6: payout eligibility proof, bound to the agent owner's account, verified and anchored.
 *
 * Statement (one account credential): age >= 18, nationality NOT IN excluded, countryOfResidence NOT IN excluded.
 * Wording for users: "an eligibility check, not sanctions screening".
 *
 * Verifier (anchors request and audit record): deployer account in this spike, the programme in the product.
 * Holder: the hunter's owner account, proving headlessly from its own wallet seed (as a wallet would).
 */
import { randomBytes, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AccountAddress,
  CredentialRegistrationId,
  IdentityProviderDID,
  TransactionHash,
  createAccountCommitmentInputWithHdWallet,
  type AttributeKey,
} from '@concordium/web-sdk';
import { VerificationAuditRecordV1, VerifiablePresentationV1, VerificationRequestV1 } from '@concordium/web-sdk';
import { account, explorerTx, grpc, hdWallet, keysDir, loadIdentity, signerFor, waitFinal } from '@sworn/chain';

const EXCLUDED = ['CU', 'IR', 'KP', 'SY'];
const verifier = signerFor('deployer');
const holderRole = process.argv[2] ?? 'hunter';
const holder = account(holderRole);

// ---- verifier: build and anchor the request ----
const issuers: IdentityProviderDID[] = [];
for await (const ip of grpc().getIdentityProviders()) issuers.push(new IdentityProviderDID('Testnet', ip.ipIdentity));
const claims = VerificationRequestV1.claimsBuilder()
  .addAccountClaims(issuers, (b) =>
    b.addMinimumAge(18).addNonMembership('nationality' as AttributeKey, EXCLUDED).addNonMembership('countryOfResidence' as AttributeKey, EXCLUDED),
  )
  .getClaims();
const context = VerificationRequestV1.createSimpleContext(
  randomBytes(32),
  `sworn-eligibility-${Date.now()}`,
  'https://sworn.test/programmes/1/eligibility',
  'Sworn payout eligibility: adult, nationality and residence not in the programme excluded list',
);
const excludedHash = createHash('sha256').update(EXCLUDED.join(',')).digest('hex');
const request = await VerificationRequestV1.createAndAnchor(
  grpc(),
  { sender: verifier.address, signer: verifier.signer },
  context,
  claims,
  { programme: 1, excluded: excludedHash.slice(0, 16) },
);
const requestFinal = await waitFinal(request.transactionRef.toString());
console.log(`request anchor ${explorerTx(request.transactionRef.toString())} cost ${Number(requestFinal.costMicroCcd) / 1e6} CCD`);

// ---- holder: prove from the owner account's credential ----
const idObject: any = loadIdentity(holder.wallet, holder.ipIndex, holder.identityIndex);
const statements = claims[0]!.statements as any;
const accountClaims = VerifiablePresentationV1.createAccountClaims(
  'Testnet',
  CredentialRegistrationId.fromHexString(holder.credId),
  holder.ipIndex,
  statements,
);
const input = createAccountCommitmentInputWithHdWallet(
  statements,
  holder.ipIndex,
  idObject.attributeList,
  hdWallet(holder.wallet),
  holder.identityIndex,
  holder.credNumber,
);
const presentation = await VerifiablePresentationV1.createFromAnchor(grpc(), request, [accountClaims], [input], []);
console.log('presentation created by the holder; no attribute values are revealed');

// ---- verifier: check, bind to the account, anchor the audit record ----
const checked = await VerificationAuditRecordV1.createChecked(`sworn-audit-${Date.now()}`, request, presentation, grpc(), 'Testnet');
if (checked.type !== 'success') throw new Error(`presentation rejected: ${JSON.stringify(checked)}`);
const record = (checked as any).result as VerificationAuditRecordV1.Type;

const subjectId: string = (presentation as any).verifiableCredential[0].credentialSubject.id;
const credRegId = subjectId.split(':').pop()!;
const info = await grpc().getAccountInfo(CredentialRegistrationId.fromHexString(credRegId));
const boundAccount = AccountAddress.toBase58(info.accountAddress);
console.log(`proof is bound to account ${boundAccount}; equals the agent owner account: ${boundAccount === holder.address}`);

const auditTx = await VerificationAuditRecordV1.registerAnchor(record, grpc(), { sender: verifier.address, signer: verifier.signer }, {
  programme: 1,
  account: boundAccount,
});
const auditFinal = await waitFinal(TransactionHash.toHexString(auditTx));
console.log(`audit anchor ${explorerTx(auditFinal.hash)} cost ${Number(auditFinal.costMicroCcd) / 1e6} CCD`);
const anchorCheck = await VerificationAuditRecordV1.verifyAnchor(record, auditTx, grpc());
console.log(`audit anchor verifies against the record: ${!!anchorCheck}`);

writeFileSync(
  join(keysDir, '..', 'spikes', 'spike6-eligibility.json'),
  JSON.stringify(
    { request: request.toJSON(), presentation: (presentation as any).toJSON(), audit: (record as any).toJSON(), boundAccount, requestTx: requestFinal.hash, auditTx: auditFinal.hash },
    (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
    2,
  ),
);
