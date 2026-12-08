/**
 * Claim EUDemo for Sworn's accounts through Concordium's public testnet faucet, the way its page does it:
 * an EU-nationality proof (identity provider 0) built from the account's own credential, checked by
 * Concordium's hosted verifier, then the faucet's distribute call. Distribute is never called unless the
 * proof verified; an account already on the allow list is skipped.
 *
 * Usage: tsx eudemo-claim.ts <role> [<role> ...]     e.g. custodian pool hunter-agent junk-agent programme
 */
import crypto from 'node:crypto';
import { AccountAddress, Cbor, createAccountCommitmentInputWithHdWallet, createAccountDID, StatementTypes } from '@concordium/web-sdk';
import { getVerifiablePresentation } from '@concordium/web-sdk/wasm';
import { account, grpc, hdWallet, loadIdentity } from '@sworn/chain';

const TOKEN = 'EUDemo';
const FAUCET = 'https://allowlistapi.testnet.concordium.com/token-distribution';
const VERIFIER = 'https://web3id-verifier.testnet.concordium.com/v0/verify';
const EU = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function holding(address: string) {
  const info: any = await grpc().getAccountInfo(AccountAddress.fromBase58(address));
  const t = (info.accountTokens ?? []).find((x: any) => String(x.id?.value ?? x.id) === TOKEN || x.id?.toString?.() === TOKEN);
  const state: any = t?.state?.moduleState ? Cbor.decode(t.state.moduleState) : undefined;
  return { allowed: state?.allowList === true, balance: t ? Number(t.state.balance.value) / 10 ** t.state.balance.decimals : 0 };
}

async function claim(role: string) {
  const a = account(role);
  const before = await holding(a.address);
  if (before.allowed) return console.log(`${role}: already on the allow list with ${before.balance} ${TOKEN}; skipped`);

  // The statement the faucet page asks for: nationality in the EU, from identity provider 0.
  const statement = [{ type: StatementTypes.AttributeInSet, attributeTag: 'nationality', set: EU }] as any;
  const globalContext = await grpc().getCryptographicParameters();
  const id = loadIdentity(a.wallet, a.ipIndex, a.identityIndex);
  const request = { challenge: crypto.randomBytes(32).toString('hex'), credentialStatements: [{ id: createAccountDID('Testnet', a.credId), statement }] };
  const commitmentInputs = [createAccountCommitmentInputWithHdWallet(statement, a.ipIndex, id.attributeList, hdWallet(a.wallet), a.identityIndex, a.credNumber)];
  const vp = getVerifiablePresentation({ request, globalContext, commitmentInputs } as any);

  const v = await fetch(VERIFIER, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: vp.toString() });
  if (!v.ok) throw new Error(`${role}: Concordium's verifier rejected the proof (HTTP ${v.status}): ${(await v.text()).slice(0, 300)}`);
  console.log(`${role}: EU-nationality proof verified by Concordium's hosted verifier`);

  const r = await fetch(`${FAUCET}/distribute`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userAccount: a.address, tokenId: TOKEN }) });
  const st: any = await r.json().catch(() => ({}));
  if (!st.processId) throw new Error(`${role}: faucet HTTP ${r.status}: ${JSON.stringify(st).slice(0, 300)}`);
  for (let i = 0; i < 60; i++) {
    await sleep(3000);
    const s: any = await (await fetch(`${FAUCET}/status/${st.processId}`)).json();
    const status = String(s.status).toLowerCase();
    if (['completed', 'failed', 'error'].includes(status)) {
      if (status !== 'completed') throw new Error(`${role}: faucet ${s.status}: ${s.error ?? s.message ?? ''}`);
      console.log(`${role}: faucet completed, transaction ${s.transactionHash ?? '(none reported)'}`);
      break;
    }
  }
  // Read the result from the node, never from the faucet's answer.
  const after = await holding(a.address);
  console.log(`${role}: on chain now allow-listed ${after.allowed}, ${after.balance} ${TOKEN}`);
  if (!after.allowed) throw new Error(`${role}: not on the allow list after the faucet call`);
}

const roles = process.argv.slice(2);
if (!roles.length) {
  console.error('usage: tsx eudemo-claim.ts <role> [<role> ...]');
  process.exit(2);
}
let failed = 0;
for (const role of roles) {
  try {
    await claim(role);
  } catch (e) {
    failed++;
    console.error((e as Error).message);
  }
}
process.exit(failed ? 1 : 0);
