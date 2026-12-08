/**
 * Development only. The local half of the stand-in wallet (apps/web/src/dev/standin.ts): signs, as a test account,
 * the Sworn calls the account page asks for, and builds Verify and Access proofs from that account's own testnet
 * credential, so the page can be tested end to end on testnet without the browser extension.
 * Listens on 127.0.0.1 only and accepts requests only from the local dev server. Keys stay in this process.
 * STANDIN_ORIGINS adds origins (comma separated) for a recording browser that injects a stand-in provider into the
 * public site; the browser must also grant that origin local-network access.
 *
 * Usage: tsx dev/standin-signer.ts            (roles: hunter = the hunting agent's owner, programme)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { CredentialRegistrationId, Transaction, VerifiablePresentationV1, VerificationRequestV1, createAccountCommitmentInputWithHdWallet } from '@concordium/web-sdk';
import { account, blockItemHash, grpc, hdWallet, loadIdentity, signerFor } from '@sworn/chain';

const ROLES = new Set(['hunter', 'programme']);
const ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', ...(process.env.STANDIN_ORIGINS ?? '').split(',').filter(Boolean)]);
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  const origin = String(req.headers.origin ?? '');
  if (origin && !ORIGINS.has(origin)) return void res.status(403).json({ error: 'only the local dev server may use the stand-in signer' });
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  // A public https page calling 127.0.0.1 is a private-network request: Chrome asks for this in the preflight.
  if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') return void res.sendStatus(204);
  next();
});
const roleOf = (r: unknown) => {
  const role = String(r);
  if (!ROLES.has(role)) throw new Error(`unknown role ${role}`);
  return role;
};

app.get('/account', (req, res) => {
  try {
    res.json({ account: account(roleOf(req.query.role)).address });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

/** Sign as sender a transaction Sworn's sponsor already signed, and submit it, as Wallet for Web would. */
app.post('/sponsored', async (req, res) => {
  try {
    const role = roleOf(req.body?.role);
    const me = signerFor(role);
    const tx: any = Transaction.signableFromJSON(req.body.transaction);
    if (tx.header.sender.toString() !== me.address.toString()) throw new Error('the transaction is not from this account');
    if (!tx.signatures?.sponsor || !Object.keys(tx.signatures.sponsor).length) throw new Error('the transaction carries no sponsor signature');
    const finalized = Transaction.finalize(await Transaction.sign(tx, me.signer));
    const hash = blockItemHash(finalized);
    const remote = (await grpc().sendTransaction(finalized)).toString();
    if (remote !== hash) throw new Error(`hash mismatch: local ${hash} node ${remote}`);
    console.log(`[stand-in] ${role} signed and sent ${hash}`);
    res.json({ hash });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

/** Sign a text message with the account's keys, as Wallet for Web's signMessage does. */
app.post('/sign', async (req, res) => {
  try {
    const role = roleOf(req.body?.role);
    const me = signerFor(role);
    const { signMessage } = await import('@concordium/web-sdk');
    res.json({ signature: await signMessage(me.address, String(req.body?.message ?? ''), me.signer) });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

/** An anchored V1 proof from this account's own credential, as the wallet would build it. */
app.post('/presentation', async (req, res) => {
  try {
    const role = roleOf(req.body?.role);
    const owner = account(role);
    const request = VerificationRequestV1.fromJSON(req.body.request);
    const statements = (request as any).subjectClaims[0].statements;
    const idObject: any = loadIdentity(owner.wallet, owner.ipIndex, owner.identityIndex);
    const claims = VerifiablePresentationV1.createAccountClaims('Testnet', CredentialRegistrationId.fromHexString(owner.credId), owner.ipIndex, statements);
    const input = createAccountCommitmentInputWithHdWallet(statements, owner.ipIndex, idObject.attributeList, hdWallet(owner.wallet), owner.identityIndex, owner.credNumber);
    const presentation = await VerifiablePresentationV1.createFromAnchor(grpc(), request, [claims], [input], []);
    console.log(`[stand-in] ${role} proved ${statements.length} statement(s)`);
    res.json({ presentation: JSON.parse(JSON.stringify((presentation as any).toJSON(), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

/** The hunting agent's finding file for a commitment, so a test can hand it to the appeal form as its owner would. */
app.get('/finding', (req, res) => {
  const c = String(req.query.commitment ?? '');
  if (!/^[0-9a-f]{64}$/.test(c)) return void res.status(400).json({ error: 'commitment must be 32 bytes of hex' });
  const root = new URL('../../internal/hunter/', import.meta.url).pathname;
  for (const dir of readdirSync(root).filter((d) => d.startsWith('programme-'))) {
    for (const f of readdirSync(join(root, dir)).filter((x) => x.startsWith('finding-'))) {
      const v = JSON.parse(readFileSync(join(root, dir, f), 'utf8'));
      if (v.commitment === c) return void res.type('application/json').send(JSON.stringify({ bundle: v.bundle, salt: v.salt, commitment: c }));
    }
  }
  res.status(404).json({ error: 'no finding file for that commitment' });
});

app.listen(4399, '127.0.0.1', () => console.log('[stand-in] signer on 127.0.0.1:4399 for the local dev server only'));
