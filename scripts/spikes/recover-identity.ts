/**
 * Check that an identity can be recovered from its wallet phrase alone through the identity provider's
 * recovery endpoint, which is what Concordium Wallet for Web does on "restore". Prints no secrets.
 * Usage: tsx spikes/recover-identity.ts <wallet> [ipIndex] [identityIndex]
 */
import { createIdentityRecoveryRequest } from '@concordium/web-sdk/wasm';
import { grpc, identityProvider, loadIdentity, walletSeedHex } from '@sworn/chain';

const [wallet = 'operator', ip = '0', idx = '0'] = process.argv.slice(2);
const provider = await identityProvider(Number(ip));
const req = createIdentityRecoveryRequest({
  ipInfo: provider.ipInfo,
  globalContext: await grpc().getCryptographicParameters(),
  timestamp: Math.floor(Date.now() / 1000),
  seedAsHex: walletSeedHex(wallet),
  net: 'Testnet',
  identityIndex: Number(idx),
});
const url = `${provider.metadata.recoveryStart}?state=${encodeURIComponent(JSON.stringify({ idRecoveryRequest: req }))}`;
const res = await fetch(url);
const body = (await res.json()) as any;
const recovered = body?.value ?? body;
const stored = loadIdentity(wallet, Number(ip), Number(idx)) as any;
const same =
  JSON.stringify(recovered?.preIdentityObject?.idCredPub ?? recovered?.value?.preIdentityObject?.idCredPub) ===
  JSON.stringify(stored.preIdentityObject.idCredPub);
console.log(`recovery HTTP ${res.status}; recovered identity matches stored idCredPub: ${same}`);
if (!same) console.log('response keys:', Object.keys(body ?? {}));
