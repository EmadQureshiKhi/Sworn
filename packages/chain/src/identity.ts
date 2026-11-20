/**
 * Headless testnet identity issuance and account creation, following the same protocol as
 * Concordium Wallet for Web so that every identity and account here can be restored in a real
 * wallet from its phrase.
 *
 * Flow (testnet IP, index 0):
 *   1. build an identity object request from the wallet seed (createIdentityRequest)
 *   2. open the IP's issuance URL with a redirect_uri; the IP redirects to its test form
 *   3. submit the form with typed test attributes; the IP redirects to redirect_uri#code_uri=...
 *   4. poll code_uri until the identity object is ready
 *   5. build, sign and submit a credential deployment per account (createCredentialPayload)
 */
import {
  createCredentialPayload,
  createIdentityRequest,
  getAccountAddress,
  serializeCredentialDeploymentPayload,
  signCredentialTransaction,
} from '@concordium/web-sdk/wasm';
import { TransactionExpiry, type IdentityObjectV1 } from '@concordium/web-sdk';
import { grpc } from './client.js';
import { TESTNET } from './network.js';
import { hdWallet, saveAccount, saveIdentity, loadIdentity, walletSeedHex, writeAccountExport, type AccountRecord } from './keys.js';

export interface IpEntry {
  ipInfo: any;
  arsInfos: Record<string, any>;
  metadata: { issuanceStart: string; recoveryStart: string; icon?: string; support?: string };
}

export async function identityProviders(): Promise<IpEntry[]> {
  const res = await fetch(`${TESTNET.walletProxy}/v2/ip_info`);
  if (!res.ok) throw new Error(`ip_info ${res.status}`);
  return res.json() as Promise<IpEntry[]>;
}

export async function identityProvider(ipIndex: number): Promise<IpEntry> {
  const ip = (await identityProviders()).find((p) => p.ipInfo.ipIdentity === ipIndex);
  if (!ip) throw new Error(`Identity provider ${ipIndex} not listed on testnet`);
  return ip;
}

export const REDIRECT_URI = 'http://localhost:4999/identity-callback';

/** Step 1 and the start of step 2: returns the URL a browser (or this process) opens to begin issuance. */
export async function identityIssuanceUrl(wallet: string, ipIndex: number, identityIndex: number) {
  const ip = await identityProvider(ipIndex);
  const globalContext = await grpc().getCryptographicParameters();
  const arCount = Object.keys(ip.arsInfos).length;
  const request = createIdentityRequest({
    ipInfo: ip.ipInfo,
    globalContext,
    arsInfos: ip.arsInfos,
    arThreshold: Math.max(1, Math.min(arCount - 1, 255)),
    seed: walletSeedHex(wallet),
    net: 'Testnet',
    identityIndex,
  });
  const params = new URLSearchParams({
    scope: 'identity',
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    state: JSON.stringify({ idObjectRequest: request }),
  });
  return `${ip.metadata.issuanceStart}?${params.toString()}`;
}

/** Typed test attributes for the Concordium testnet IP form. Dates are YYYYMMDD, countries ISO 3166-1 alpha-2. */
export interface TestPersonAttributes {
  firstName: string;
  lastName: string;
  /** ISO/IEC 5218: 0 not known, 1 male, 2 female, 9 not applicable */
  sex: '0' | '1' | '2' | '9';
  dob: string;
  countryOfResidence: string;
  nationality: string;
  /** 0 n/a, 1 passport, 2 national ID card, 3 driving licence, 4 immigration card */
  idDocType: '0' | '1' | '2' | '3' | '4';
  idDocNo: string;
  idDocIssuer: string;
  idDocIssuedAt: string;
  idDocExpiresAt: string;
  nationalIdNo: string;
  taxIdNo: string;
  /** identity validity, YYYY-MM */
  expiry: string;
}

const short = (u: string) => u.replace(/state=[^&]+/, 'state=<elided>').slice(0, 200);

/**
 * Steps 2 to 4 for the testnet IP (index 0): follow the issuance redirect to the test form, submit typed
 * attributes, follow redirects until the IP sends us back to REDIRECT_URI#code_uri=..., then fetch the object.
 */
export async function issueTestIdentity(
  wallet: string,
  identityIndex: number,
  attrs: TestPersonAttributes,
): Promise<IdentityObjectV1> {
  const start = await identityIssuanceUrl(wallet, 0, identityIndex);
  const r1 = await fetch(start, { redirect: 'manual' });
  const formLoc = r1.headers.get('location');
  if (r1.status !== 302 || !formLoc) throw new Error(`Unexpected IP response ${r1.status} for ${short(start)}`);
  const formUrl = new URL(formLoc, start);
  const html = await (await fetch(formUrl)).text();
  const hidden = Object.fromEntries(
    [...html.matchAll(/<input[^>]*type="hidden"[^>]*>/gs)].flatMap((m) => {
      const name = /name="([^"]+)"/.exec(m[0])?.[1];
      const value = /value="([^"]*)"/.exec(m[0])?.[1];
      return name && value !== undefined ? [[name, value]] : [];
    }),
  );
  if (!hidden.id_cred_pub || !hidden.id_cred_pub_signature) throw new Error('Test IP form is missing its hidden fields');
  const body = new URLSearchParams({ ...hidden, ...attrs });
  let res = await fetch(new URL('/api/submit', formUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    redirect: 'manual',
  });
  let url = new URL('/api/submit', formUrl).toString();
  for (let hop = 0; hop < 10; hop++) {
    const loc = res.headers.get('location');
    if (!loc) throw new Error(`IP flow stopped at ${res.status} ${short(url)}: ${(await res.text()).slice(0, 300)}`);
    url = new URL(loc, url).toString();
    if (url.startsWith(REDIRECT_URI)) {
      const codeUri = new URLSearchParams(new URL(url).hash.slice(1)).get('code_uri');
      if (!codeUri) throw new Error(`IP redirected back without code_uri: ${short(url)}`);
      const idObject = await fetchIdentityObject(codeUri);
      storeIdentity(wallet, 0, identityIndex, idObject);
      return idObject;
    }
    res = await fetch(url, { redirect: 'manual' });
  }
  throw new Error('Too many redirects in the identity flow');
}

/** Step 4: poll the code_uri the IP handed back until the identity object is done. */
export async function fetchIdentityObject(codeUri: string, { timeoutMs = 120_000 } = {}): Promise<IdentityObjectV1> {
  const start = Date.now();
  for (;;) {
    const res = await fetch(codeUri);
    const body = (await res.json()) as any;
    if (body.status === 'done') return body.token.identityObject.value as IdentityObjectV1;
    if (body.status === 'error') throw new Error(`Identity provider refused: ${body.detail ?? JSON.stringify(body)}`);
    if (Date.now() - start > timeoutMs) throw new Error(`Identity still ${body.status} after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

export function storeIdentity(wallet: string, ipIndex: number, identityIndex: number, idObject: IdentityObjectV1) {
  saveIdentity(wallet, ipIndex, identityIndex, idObject);
}

/** Step 5: deploy one account credential and record the account under a role. */
export async function createAccount(
  role: string,
  wallet: string,
  ipIndex: number,
  identityIndex: number,
  credNumber: number,
): Promise<AccountRecord> {
  const ip = await identityProvider(ipIndex);
  const globalContext = await grpc().getCryptographicParameters();
  const idObject = loadIdentity<IdentityObjectV1>(wallet, ipIndex, identityIndex);
  const expiry = TransactionExpiry.futureMinutes(10);
  const payload = createCredentialPayload(
    {
      ipInfo: ip.ipInfo,
      globalContext,
      arsInfos: ip.arsInfos,
      idObject,
      revealedAttributes: [],
      credNumber,
      seedAsHex: walletSeedHex(wallet),
      net: 'Testnet',
      identityIndex,
    },
    expiry,
  );
  const signKey = hdWallet(wallet).getAccountSigningKey(ipIndex, identityIndex, credNumber).toString('hex');
  const signature = await signCredentialTransaction(payload, signKey);
  const raw = serializeCredentialDeploymentPayload([signature], payload);
  const hash = await grpc().sendCredentialDeploymentTransaction(raw, expiry);
  const credId = payload.unsignedCdi.credId;
  const address = getAccountAddress(credId).address;
  const rec: AccountRecord = {
    role,
    wallet,
    ipIndex,
    identityIndex,
    credNumber,
    address,
    credId,
    deployTx: hash.toString(),
  };
  saveAccount(rec);
  writeAccountExport(rec);
  return rec;
}
