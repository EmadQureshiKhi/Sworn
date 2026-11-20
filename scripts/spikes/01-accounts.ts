/**
 * Spike 1: create the testnet identities and accounts for every role, then request the one-time
 * test CCD drop for each account before anything else can reach it.
 *
 * Idempotent: identities and accounts that already exist in internal/keys are skipped.
 * All attributes are synthetic test data typed into Concordium's testnet IP; none belong to a real person.
 *
 * Usage: tsx spikes/01-accounts.ts [wallet ...]   (default: every person wallet in PLAN)
 */
import {
  account,
  createAccount,
  explorerAccount,
  grpc,
  issueTestIdentity,
  readAccounts,
  saveAccount,
  TESTNET,
  walletPhrase,
  identityPath,
  type TestPersonAttributes,
} from '@sworn/chain';
import { AccountAddress, TransactionHash } from '@concordium/web-sdk';
import { existsSync } from 'node:fs';

const person = (first: string, last: string, country: string, dob: string, doc: string): TestPersonAttributes => ({
  firstName: first,
  lastName: last,
  sex: '0',
  dob,
  countryOfResidence: country,
  nationality: country,
  idDocType: '1',
  idDocNo: doc,
  idDocIssuer: country,
  idDocIssuedAt: '20240101',
  idDocExpiresAt: '20340101',
  nationalIdNo: `TEST-${doc}`,
  taxIdNo: `TEST-TAX-${doc}`,
  expiry: '2031-12',
});

/** Role plan. EU nationalities so every person-held account can pass the EUDemo faucet's nationality proof. */
export const PLAN: Record<string, { attrs: TestPersonAttributes; roles: string[] }> = {
  operator: { attrs: person('Test', 'Operator', 'DE', '19850315', 'SWORN-OP-1'), roles: ['sponsor', 'custodian', 'pool', 'deployer', 'tokengov'] },
  hunter: { attrs: person('Test', 'Hunter', 'NL', '19920704', 'SWORN-HU-1'), roles: ['hunter', 'hunter-agent'] },
  arbiter: { attrs: person('Test', 'Arbiter', 'IE', '19780211', 'SWORN-AR-1'), roles: ['arbiter'] },
  junk: { attrs: person('Test', 'Junkreporter', 'FR', '19990909', 'SWORN-JU-1'), roles: ['junk', 'junk-agent'] },
  // Person identity for the programme while the Global FinReg company identity is blocked (stated openly in the README).
  programme: { attrs: person('Test', 'Programme', 'DK', '19800520', 'SWORN-PR-1'), roles: ['programme', 'triage-agent'] },
};

async function waitFinal(hash: string) {
  // The wallet proxy relays the drop, so the node may not know the hash for a few seconds.
  for (let attempt = 0; ; attempt++) {
    try {
      return await grpc().waitForTransactionFinalization(TransactionHash.fromHexString(hash));
    } catch (e: any) {
      if (e?.code !== 'NOT_FOUND' || attempt > 20) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function requestDrop(address: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const res = await fetch(`${TESTNET.walletProxy}/v0/testnetGTUDrop/${address}`, { method: 'PUT' });
    if (res.ok) return ((await res.json()) as { submissionId: string }).submissionId;
    if (res.status !== 404) throw new Error(`Drop for ${address} failed: ${res.status} ${await res.text()}`);
    await new Promise((r) => setTimeout(r, 4000)); // account not yet finalized in the proxy's view
  }
  throw new Error(`Drop for ${address} kept returning 404`);
}

async function balance(address: string) {
  const info = await grpc().getAccountInfo(AccountAddress.fromBase58(address));
  return Number(info.accountAmount.microCcdAmount) / 1e6;
}

const wallets = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PLAN);
for (const wallet of wallets) {
  const plan = PLAN[wallet];
  if (!plan) throw new Error(`Unknown wallet ${wallet}`);
  walletPhrase(wallet, { create: true });
  if (!existsSync(identityPath(wallet, 0, 0))) {
    console.log(`[${wallet}] requesting testnet identity`);
    await issueTestIdentity(wallet, 0, plan.attrs);
    console.log(`[${wallet}] identity issued`);
  }
  for (const [credNumber, role] of plan.roles.entries()) {
    let rec = readAccounts()[role];
    if (!rec) {
      rec = await createAccount(role, wallet, 0, 0, credNumber);
      console.log(`[${role}] account deployment sent: ${rec.deployTx}`);
      await waitFinal(rec.deployTx!);
      console.log(`[${role}] account finalized: ${rec.address}`);
    }
    if (!rec.dropRequested) {
      rec.dropRequested = await requestDrop(rec.address);
      saveAccount(rec);
      await waitFinal(rec.dropRequested);
      console.log(`[${role}] test CCD drop finalized: ${rec.dropRequested}`);
    }
    console.log(`[${role}] ${account(role).address} balance ${await balance(rec.address)} CCD  ${explorerAccount(rec.address)}`);
  }
}
